import '../public/phone-view.js';
import { arenaWidth, arenaHeight, spawn } from './arena.js';
import {
  augments, sword, fist, advanceThrust, tickMs, distance2, assignSects, acquire, planMove, expirePoison,
  resolveAttack, guardedDamage, applyPushes
} from './combat.js';

import * as fx from './effects.js';
import {note,landed,finishFeedback,personalFeedback,gauge} from './feedback.js';
import { Hazards, applyHazardPushes, inSight } from './hazards.js';

// Distances are in world units. All simulation time is counted in server ticks.
export const RULES = Object.freeze({
  width: arenaWidth, height: arenaHeight, sight: 300, capacity: 150, countdownSeconds: 5, zoneSeconds: 10, selectionRounds: 6, selectionSeconds: 60, nearbyEnemies: 12, augments,
  nameLimit: 12, lineLimit: 60,
  maxHp: 300, tickMs, speed: 5, reach:sword.reach, halfArc:sword.halfArc, windup:sword.windup,
  attackPerKill: 1
});
const second = 1000 / RULES.tickMs;
const strategies = new Set(['attack', 'guard', 'evade']);

function roundLeader(players, stat) {
  const best = players.reduce((a, b) => {
    if (a[stat] !== b[stat]) return a[stat] > b[stat] ? a : b;
    if (a.rank !== b.rank) return a.rank < b.rank ? a : b;
    return a.id < b.id ? a : b;
  });
  if (best[stat] > 0) return {nickname:best.nickname || '#' + best.id, value:best[stat], sect:best.augment};
}

// Highest first. Ties follow the same order as the round leaders.
function topFive(players, stat) {
  return players.filter(p => p[stat] > 0)
    .sort((a, b) => b[stat] - a[stat] || a.rank - b.rank || a.id - b.id)
    .slice(0, 5).map(p => ({id:p.id, nickname:p.nickname, value:p[stat]}));
}

function resolveDamage(hit, alive, cues) {
  const [source, target] = hit;
  if (source && hit[5]!=='noBonus') {
    // Only the bonus above the first two kills is gated on repeated sword hits.
    const kills=hit[5]==='followUp' ? Math.min(source.kills,fx.unrestrictedBladeKills) : source.kills;
    hit[2] += kills * RULES.attackPerKill;
  }
  if (target.cards.length) return fx.damage(hit, alive, cues);
  return hit[3] === 'rock' ? hit[2] : guardedDamage(target, hit[2]);
}

function applyDamage(source, target, amount, killers, skill) {
  target.hp -= amount;
  target.tickLoss += amount;
  if (!target.hp && source && source !== target) killers.push({source,target,skill});
  // Health damage wins over a shield block in the same tick, even if healed later.
  if (amount > 0) target.impact = (target.impact & 12) | 2;
}

export class Match {
  players = [];
  // The phone hit list can be clipped to three entries. Summarize before filtering.
  healthEvents = new Map();
  finishTickFeedback() {
    for (const p of this.players) {
      const heavy = p.tickLoss * 5 >= p.maxHp;
      const healed = p.hp + p.tickLoss > p.startHp;
      const previous = this.healthEvents.get(p.id) & 3;
      this.healthEvents.set(p.id, previous << 2 | healed << 1 | Number(heavy));
      finishFeedback(p);
    }
  }
  cues = [];
  walls = [];
  images = [];
  hits = [];
  tickHits = [];
  credits = [];
  tick = 0;
  event = 0;
  result = null;

  constructor({fullRoster = false, random} = {}) {
    this.random=random;this.hazards = new Hazards(random);
    this.fullRoster = fullRoster;
    this.required = fullRoster ? RULES.capacity : 2;
    this.bots = 0;
  }

  get canJoin() {
    return this.tick === 0 && this.players.length < RULES.capacity;
  }

  join({id, nickname = '', victoryLine = ''} = {}) {
    if (!this.canJoin) return null;
    const index = this.players.length;
    const [x,y] = spawn(index,this.fullRoster,RULES.capacity);
    const player = {
      id: id ?? index + 1, nickname, victoryLine, maxHp:RULES.maxHp, hp: RULES.maxHp, mode: 'attack', augment: '', cards:[], pendingSkills:[], jobs:[], lines:[], marks:new Map(), markReady:new Map(), retaliated:new Map(),
      shoves:[], extra:[], heals:[], impact:0, knockback:0, shield:0, counter:0, counterReady:0, recover:0,
      lastCombat:0, regenTicks:0, received:0, combo:0, speedStacks:0, count:0, seq: 0, online: true,
      x, y,
      target:null, turn:1, windup:null, swing:null, blades:[], punch:null, thrust:null, poison:new Map(), poisonBurstUntil:0, strongBurstUntil:0, sprayUntil:0, remainder:0,
      feedback:[], recentFeedback:[], previousFeedback:[], contacts:new Set(),
      walkTicks: 0, ready: 0, modeReady: 0, watching: 0,
      joined: this.tick, ended: null, rank: 0, tied: false, kills: 0, dealt: 0, environment: 0, stunUntil: 0
    };
    this.players.push(player);
    return player;
  }

  fillWithBots(nextId = Math.max(0, ...this.players.map(p => p.id)) + 1, randomize = false, target = this.required) {
    const random = this.random ?? Math.random;
    this.botTarget = target;
    const modes = ['attack','guard','evade'];
    while (this.canJoin && this.players.length < target) {
      const id = nextId++;
      const bot = this.join({id,nickname:'봇 ' + id});
      bot.bot = true;
      if (randomize) {
        bot.randomBot = true;
        bot.augment = augments[Math.floor(random() * augments.length)].id;
        bot.mode = modes[Math.floor(random() * modes.length)];
      } else {
        bot.mode = modes[Math.floor(this.bots / augments.length) % modes.length];
      }
      this.bots++;
    }
  }

  assignSects() { assignSects(this.players); }

  choose(player, message, inBattle = this.tick > 0) {
    if (!message || message.type !== 'choose' || Object.keys(message).length !== 3 ||
        !Number.isSafeInteger(message.seq) || message.seq < 1 || !strategies.has(message.mode)) {
      return 'invalid';
    }
    if (player.hp === 0) return 'out';
    if (this.result) return 'finished';
    if (message.seq <= player.seq) return 'stale';
    // Lobby choices can be revised freely. Only the final selection carries into tick zero.
    if (message.mode === 'evade' && this.tick < player.stunUntil) return 'stunned';
    const previous = player.mode;
    if (inBattle && previous !== message.mode) {
      if (this.tick < player.modeReady) return 'cooldown';
      player.modeReady = this.tick + second;
      if (message.mode === 'attack') {
        player.target = null;
        acquire(player, this.players.filter(p => p.hp > 0));
      }
    }
    player.mode = message.mode;
    if (player.mode !== 'attack') {
      player.punch = null;
      player.windup = null;
    }
    if (player.mode === 'evade' && previous !== player.mode) {
      player.evadeSince = this.tick;
      player.sprayUntil = 0;
      for (const p of this.players) if (p.target === player && !player.cards.length) p.target = null;
    }
    if(this.tick && previous!==player.mode)fx.transition(player,player.mode,this.tick);
    player.seq = message.seq;
    return 'applied';
  }

  watch(player, message) {
    if (this.result || player.hp || message?.type !== 'watch' || Object.keys(message).length !== 2 ||
        !Number.isInteger(message.target) || !this.players.some(p => p.id === message.target && p.hp > 0)) {
      return false;
    }
    player.watching = message.target;
    return true;
  }

  step() {
    if (this.result || this.players.length < (this.botTarget ?? this.required)) return;
    if (!this.tick && this.players.some(p=>!p.augment)) this.assignSects();
    this.tick++;
    this.tickHits.length = 0;
    this.credits.length = 0;
    // Two 50 ms ticks per broadcast. Low pair = current, high pair = previous.
    for (const p of this.players) {
      p.actionMask = (p.actionMask & 1) << 1; // Tang spray or Shaolin counter, previous tick.
      p.impact = (p.impact & 3) << 2;
      p.knockback = (p.knockback & 1) << 1;
      p.startHp = p.hp;
      p.tickLoss = 0;
      // Retain eight ticks of distinct breaks across delayed broadcasts.
      p.mountainBreaks = (p.mountainBreaks << 1) & 255;
      // Keep every blade through its 300 ms lifetime, including overlapping triple strikes.
      while (p.blades.length && this.tick - p.blades[0].tick >= 300/tickMs) p.blades.shift();
    }
    const alive = this.players.filter(p => p.hp > 0);
    const moves = [];
    const attacks = [];
    const pushes = new Map();
    // Return to attack after each defensive interval so small matches keep moving.
    if (this.tick % (3 * second) === 0) {
      for (const p of alive) {
        if (!p.randomBot) continue;
        const roll = (this.random ?? Math.random)();
        const mode = p.mode !== 'attack' || roll < 0.5 ? 'attack' : roll < 0.75 ? 'guard' : 'evade';
        if (mode !== p.mode) this.choose(p, {type:'choose',mode,seq:p.seq + 1});
      }
    }
    fx.prepare(this,alive,attacks);
    for (const p of alive) {
      expirePoison(p,this.tick);
      // A stopped fighter may finish the initial coil, but cannot emit a trail.
      if (p.scent && (p.mode !== 'attack' || !p.poison.has(p.scent.target) ||
          (p.scent.last < this.tick-1 && this.tick-p.scent.start >= 18))) p.scent = null;
      p.beforeX = p.x;
      p.beforeY = p.y;
      if (this.tick<p.stunUntil || p.returning) continue;
      let move = planMove(p,alive,RULES);
      if (p.mode==='evade' && (!move || (move[1]===p.x && move[2]===p.y))) {
        move = this.hazards.escape(p,this.tick,RULES);
      }
      if (move) moves.push(move);
    }
    for (const [p, x, y] of moves) {
      if (Math.round(x) !== Math.round(p.x) || Math.round(y) !== Math.round(p.y)) {
        p.lastMove = this.tick;
        p.walkTicks++;
      }
      fx.move(p,x,y);
      if (p.augment==='tang' && p.mode==='attack' && p.cards.includes('T03') &&
          p.poison.has(p.target) && (p.x!==p.beforeX || p.y!==p.beforeY)) {
        if (p.scent?.target !== p.target || p.scent.last !== this.tick-1)
          p.scent = {target:p.target,start:this.tick};
        p.scent.last = this.tick;
      }
      // Freeze the step pose in world space while the shield follows the body.
      if(p.mode==='evade' && p.gold>this.tick && (!p.stepTrail || this.tick-p.stepTrail.start>=14) &&
        (p.x!==p.beforeX || p.y!==p.beforeY)){
        p.stepTrail={kind:'S15',owner:p.id,start:this.tick,x:Math.round(p.beforeX),y:Math.round(p.beforeY),
          pose:(p.hair??0)*6+this.walkFrame(p),right:p.x>p.beforeX};
      }
    }
    for (const p of alive) fx.releaseRoar(p,alive,acquire);
    for (const p of alive) fx.releaseCounter(p,alive,attacks,this.cues);
    this.hazards.prune(this.tick);
    for (const p of this.players) {
      const wave = p.thrust;
      if (!wave) continue;
      const start = attacks.length;
      advanceThrust(p,alive,this.tick,attacks,pushes);
      if (p.hp && attacks.length>start) {
        const targets = attacks.slice(start).map(row=>row[1]);
        this.hazards.action(p,targets,this.tick);
      }
    }
    for (const p of alive) {
      if (!p.returning && p.mode !== 'evade' && this.tick>=p.stunUntil) {
        const contacts = resolveAttack(p,alive,this.tick,attacks,pushes);
        if (contacts) this.hazards.action(p,contacts,this.tick);
      }
      if (p.lastMove !== this.tick) p.walkTicks = 0;
    }
    this.hazards.resolve(this.tick,alive,attacks);
    for (const hit of attacks) hit[2] = resolveDamage(hit, alive, this.cues);
    for(const p of alive)for(const extra of p.extra.splice(0)){
      extra[2] = resolveDamage(extra, alive, this.cues);
      attacks.push(extra);
    }
    if (!attacks.length && !alive.some(p=>p.counter>=18)) {
      fx.finish(alive);
      this.finishTickFeedback();
      this.hazards.warn(this.tick,RULES,alive);
      return;
    }
    // No elimination or victory decision until every simultaneous hit has landed.
    const before = new Map(alive.map(p => [p.id, p.hp]));
    const killers = [];
    for (const attack of attacks) {
      const [source, target, amount, kind,,,raw] = attack;
      if (!target.hp) continue;
      const damage = Math.min(target.hp,amount);
      applyDamage(source, target, damage, killers, attack.signal);
      landed(source,target,damage,attack.signal);
      if (attack.signal === 'S04' && damage > 0) target.mountainBreaks |= 1;
      fx.record(target,source,damage,raw);
      if (source) source.dealt += damage;
      else target.environment += damage;
      this.tickHits.push({id: ++this.event, tick: this.tick, from: source?.id ?? 0, to: target.id,
        damage, hp: target.hp, ...(kind && {kind}), ...(attack.miss && {miss:true})});
    }
    // Preserve the full tick for combat checks, but bound the display history.
    this.hits.push(...this.tickHits);
    if (this.hits.length > RULES.capacity * 2) this.hits.splice(0, this.hits.length - RULES.capacity * 2);
    fx.finish(alive);
    for(const p of alive)for(const extra of p.extra.splice(0)){
      const [source,target,amount]=extra;
      if(!target.hp)continue;
      const collision=[source,target,amount,undefined,undefined,'collision'];
      const loss = Math.min(resolveDamage(collision,alive,this.cues),target.hp);
      applyDamage(source, target, loss, killers, extra.signal);
      landed(source,target,loss,extra.signal);
      source.dealt+=loss;target.received+=loss;
      const hit={id:++this.event,tick:this.tick,from:p.id,to:target.id,damage:loss,hp:target.hp,...(collision.miss && {miss:true})};
      this.tickHits.push(hit);this.hits.push(hit);
    }
    // Credit each lethal hit only after simultaneous attacks and counter collisions.
    // A mutual elimination still counts as two kills, but never revives a fighter.
    for (const {source:killer,target,skill} of killers) {
      killer.kills++;
      const credit={id:killer.id,target:target.id,skill,total:killer.kills,from:killer.hp,to:killer.hp};
      this.credits.push(credit);
      if (!killer.hp) continue;
      const restored = Math.min(killer.maxHp - killer.hp, Math.floor(killer.maxHp / 2));
      killer.hp += restored;
      credit.to=killer.hp;
      if (restored) note(killer,'heal',killer,restored);
    }
    this.finishTickFeedback();
    applyPushes(pushes);
    applyHazardPushes(attacks,RULES);
    this.hazards.prune(this.tick);
    this.hazards.warn(this.tick,RULES,alive);
    this.walls=this.walls.filter(w=>alive.some(p=>p.id===w.owner&&p.hp));
    const out = alive.filter(p => !p.hp);
    if (!out.length) return;

    const survivors = alive.filter(p => p.hp);
    for (const p of alive) {
      if (!p.target?.hp || !p.hp) p.target = null;
      if (p.poison.size) for (const q of out) p.poison.delete(q);
    }
    for (const p of out) {
      p.punch = null;
      p.windup = null;
      p.poisonBurstUntil = p.strongBurstUntil = 0;
      p.poison.clear();
      if(p.roar){
        this.cues=this.cues.filter(c=>c.kind!=='S13'||c.owner!==p.id);
        p.roar=null;
      }
      p.ended = this.tick;
      p.rank = survivors.length + 1;
      p.tied = out.length > 1;
    }
    if (survivors.length === 1) {
      const winner = survivors[0];
      winner.rank = 1;
      winner.ended = this.tick;
      this.result = {reason:'survivor', winner:winner.id, finalists:[]};
    } else if (survivors.length === 0) {
      const finalists = alive.map(p => ({id:p.id, hp:before.get(p.id)}))
        .sort((a,b) => b.hp - a.hp || a.id - b.id);
      for (const p of alive) {
        p.rank = finalists.findIndex(f => f.hp === before.get(p.id)) + 1;
        p.tied = finalists.filter(f => f.hp === before.get(p.id)).length > 1;
      }
      const draw = finalists[0].hp === finalists[1].hp;
      this.result = {reason:draw ? 'draw' : 'health', winner:draw ? 0 : finalists[0].id, finalists};
    }
    if (this.result) {
      this.hazards = new Hazards();
      this.result.topKills = roundLeader(this.players, 'kills');
      this.result.topDamage = roundLeader(this.players, 'dealt');
      this.result.ranking = {damage:topFive(this.players, 'dealt'), kills:topFive(this.players, 'kills')};
      for (const p of this.players) p.places = this.places(p);
    }
    if (this.result?.winner) {
      const winner = alive.find(p => p.id === this.result.winner);
      // Recaps can be opened without a live roster or the final battle frame.
      this.result.sect = winner.augment;
      this.result.nickname = winner.nickname;
      this.result.victoryLine = winner.victoryLine;
    }
    // Keep the last target until the next phone view can use its death position.
    if (this.result) for (const p of this.players) p.watching = 0;
  }

  // A phone's own places, or zero before it has scored.
  places(player) {
    const place = stat => player[stat] > 0 ? 1 + this.players.filter(p => p[stat] > player[stat]).length : 0;
    return {damage:place('dealt'), kills:place('kills')};
  }

  // Observers share one ranking, recalculated at most twice a second.
  liveRanking() {
    if (!this.ranking || this.tick - this.ranking.tick >= second / 2)
      this.ranking = {tick:this.tick, damage:topFive(this.players, 'dealt'), kills:topFive(this.players, 'kills')};
    return this.ranking;
  }

  // Snapshot the same six-frame cycle for live fighters and H15 before movement.
  walkFrame(p) {
    return p.hp && !this.result && p.walkTicks ? Math.floor((p.walkTicks - 1) * RULES.tickMs / 100) % 6 : 0;
  }

  snapshot() {
    // Aggregate before filtering the camera: a caster can be off screen.
    const marked = new Map(), poison = new Map();
    if (!this.result) for (const owner of this.players) {
      if (!owner.hp) continue;
      if (owner.poisonBurstUntil > this.tick) {
        const burst = {poisonStage:fx.poisonThreshold};
        if (owner.strongBurstUntil > this.tick) {
          burst.poisonStrong = true;
          burst.poisonAge = fx.poisonBurstTicks + this.tick - owner.strongBurstUntil;
        }
        poison.set(owner,burst);
      }
      const strong = owner.cards.includes('T04');
      for (const [target, stack] of owner.poison) {
        if (!target.hp || stack.until <= this.tick) continue;
        const best = poison.get(target)?.poisonStage ?? 0;
        if (stack.count > best || (stack.count === best && strong))
          poison.set(target,{poisonStage:stack.count,...(strong && {poisonStrong:true})});
      }
      if (!owner.cards.includes('S04')) continue;
      for (const [target, until] of owner.marks)
        if (target.hp && until > this.tick)
          marked.set(target, Math.max(marked.get(target) || 0, until - this.tick));
    }
    const players = this.players.map(p => ({
      id:p.id, nickname:p.nickname, x:Math.round(p.x), y:Math.round(p.y), hp:p.hp, impact:p.impact, mode:p.mode, augment:p.augment, hair:p.hair ?? 0, online:p.online, seq:p.seq,
      ...(p.knockback && {knockback:p.knockback}),
      ...(p.augment==='tang' && p.cards.includes('T04') && {fivePoisons:true}),
      ...(p.scent && !this.result && p.hp && p.mode==='attack' && p.scent.target===p.target &&
        p.target.hp && !fx.hidden(p.target) && p.poison.get(p.target)?.until>this.tick &&
        (p.scent.last===this.tick || this.tick-p.scent.start<18) && {
          scentTarget:p.target.id, scentAge:Math.min(18,this.tick-p.scent.start), scentMoving:p.scent.last===this.tick
        }),
      ...poison.get(p),
      ...(marked.has(p) && {mountainMark:marked.get(p)}),
      ...(p.mountainBreaks && {mountainBreaks:p.mountainBreaks}),
      ...(p.hp && !this.result && p.charged>this.tick && p.stored && {force:p.stored}),
      aim:p.punch ? (Math.round(Math.atan2(p.punch.y,p.punch.x)*180/Math.PI)+360)%360 : -1,
      ...(p.cards.length?{reach:p.augment==='shaolin'?(p.punch?36*fx.length(p):p.punchSize?.r||108):
        p.augment==='tang'?(p.sprayUntil>this.tick?p.sprayRadius:36*fx.range(p)):36*fx.reach(p),
        width:p.punch?36*fx.width(p):p.punchSize?.w||36,shield:p.shield,hidden:fx.hidden(p)}:{}),
      spraying:p.sprayUntil>this.tick,
      ...(p.hp && !this.result && p.actionMask && {actionMask:p.actionMask}),
      stunUntil:p.hp && !this.result && this.tick<p.stunUntil ? p.stunUntil : 0,
      ...(p.hp && !this.result && p.cut && this.tick-p.cut.tick<2 && {cut:p.cut}),
      walkFrame:this.walkFrame(p),
      bot:p.bot
    }));
    // The next warning can overlap the last 100 ms of a 300 ms blade.
    const swings = [];
    for (const {swing,windup,punchSize,cards,blades} of this.players) {
      for (const blade of blades) swings.push(blade);
      if (swing && this.tick - swing.tick < (swing.thrust ? fist.travel + fist.fade : 300/tickMs))
        swings.push({...swing,...(cards.length?{reach:punchSize?.r||108,width:punchSize?.w||36}:{}),x:Math.round(swing.x),y:Math.round(swing.y)});
      if (windup && !this.result)
        swings.push({...windup,x:Math.round(windup.x),y:Math.round(windup.y)});
    }
    // Use current positions even if the caster falls outside the phone viewport.
    const cues=[];
    for(const c of this.cues){
      if(c.kind==='H12'){
        // Copy the mutable blossom count. A broken ring has no natural fade.
        if(c.until>this.tick && this.players.find(v=>v.id===c.owner).hp)cues.push({...c});
        continue;
      }
      if(c.kind==='H07'||c.kind==='H07Parry'){
        const p=this.players.find(v=>v.id===c.owner);
        if(p.hp) cues.push(c.kind==='H07'?{...c,guards:p.parry>this.tick?p.blocks:0}:c);
        continue;
      }
      if(!followCaster.has(c.kind)){cues.push(c);continue;}
      const p=this.players.find(v=>v.id===c.owner);
      if(!p.hp)continue;
      const angle=c.kind==='SU1' && p.swing?.thrust && p.swing.tick>=c.start ? p.swing.angle : c.angle;
      cues.push({...c,x:p.x,y:p.y,...(c.kind!=='HU3' && {angle})});
    }
    const feedback=[];
    for(const p of this.players){
      for(const line of p.lines)if(line.until>this.tick)cues.push(line);
      // Follow the caster until release. Keep a fallen caster's last point for the visual only.
      if(p.rebound && this.tick-p.rebound.start<fx.reboundLifetime){
        const {start,x,y}=p.rebound;
        cues.push({kind:'rebound',owner:p.id,start,x:x??Math.round(p.x),y:y??Math.round(p.y)});
      }
      // The two layers share a one-second (20 tick) timeline, independent of hit feedback.
      if(p.hp && p.whirlStart && this.tick-p.whirlStart<20)
        cues.push({kind:'H14',owner:p.id,start:p.whirlStart});
      // Only the current phase survives a snapshot. The last eight guard ticks are visual fade.
      if(p.hp && p.ironHit!=null && this.tick-p.ironHit<21)
        cues.push({kind:'S07Hit',owner:p.id,start:p.ironHit});
      else if(p.hp && p.ironHit==null && p.mode==='guard' && p.iron && this.tick<p.iron+8)
        cues.push({kind:'S07',owner:p.id,start:p.iron-20});
      if(p.hp){
        if(p.anchor>this.tick && p.cards.includes('S09'))cues.push({kind:'S09',owner:p.id,start:p.anchor-40});
        if(p.tauntEnd>this.tick && p.taunt?.hp)cues.push({kind:'S09Eye',owner:p.id,start:p.tauntEnd-40});
        if(p.guardingQi && p.qiLeft>0)cues.push(p.guardingQi);
        if(p.gold>this.tick&&p.stepTrail&&this.tick-p.stepTrail.start<14)cues.push(p.stepTrail);
      }
      feedback.push(...p.previousFeedback,...p.recentFeedback);
    }
    return {type:'state', tick:this.tick, count:players.length, swings, cues, feedback, walls:this.walls, images:this.images,
      required:this.required, bots:this.bots,
      phase:this.result ? 'finished' : players.length < (this.botTarget ?? this.required) ? 'waiting' : 'battle',
      result:this.result, canJoin:this.canJoin,
      alive:players.filter(p => p.hp > 0).length, players,
      hazards:this.hazards.active.map(event=>event.data),
      hits:this.hits.filter(hit => this.tick - hit.tick <= 3 * second)};
  }
}

const followCaster=new Set(['HU3','SU1','SU2','TU1','TU2','TU3']);
const effectRadius={H03:144,H06:144,SU1:152,SU1Finish:180,TU1:144,TU2:172.8,TU3:144,TU3Burst:144};

// Room.view makes a shallow copy per connection. Index the shared, immutable
// snapshot once and discard the index with it, even across simultaneous rooms.
const fields = new WeakMap();
const cell = 150, columns = 1+Math.floor(RULES.width/cell), rows = 1+Math.floor(RULES.height/cell);
function fieldFor({players,hits,count,required,tick}) {
  let field=fields.get(players);
  if (field) return field;
  const cells=new Array(columns*rows), byId=new Map();
  for (const p of players) {
    byId.set(p.id,p);
    if (!p.hp) continue;
    const index=Math.floor(p.y/cell)*columns+Math.floor(p.x/cell);
    (cells[index] ??= []).push(p);
  }
  // The three-second combat log is shared too. Keep just the last three
  // personal hits once per fighter instead of scanning every hit on every phone.
  const recent=new Map(), fallen=[];
  if (required===RULES.capacity || count>16) {
    for (const hit of hits) {
      remember(hit.to,hit);
      if (hit.from && hit.from!==hit.to) remember(hit.from,hit);
    }
  } else {
    // Small matches show the last hit and the break of a mountain mark.
    // Keep a fallen actor only while those animations can still be playing.
    for (const p of players) {
      if (!p.hp && (p.impact || p.mountainBreaks ||
          hits.some(h=>h.to===p.id && !h.hp && tick-h.tick<6))) fallen.push(p);
    }
  }
  function remember(id,hit) {
    let log=recent.get(id);
    if (!log) recent.set(id,log=[]);
    if (log.length===3) log.shift();
    log.push(hit);
  }
  field={byId,cells,recent,fallen};
  fields.set(players,field);
  return field;
}

function personalView(field,center,{width,height},hideDetails) {
  // The closest opponent controls zoom. Beyond sight the camera stops pulling
  // back, but the long side of the screen can still show more of the arena.
  const camera=globalThis.phoneView;
  let nearest=RULES.sight**2;
  const x0=Math.max(0,Math.floor((center.x-RULES.sight)/cell));
  const x1=Math.min(columns-1,Math.floor((center.x+RULES.sight)/cell));
  const y1=Math.min(rows-1,Math.floor((center.y+RULES.sight)/cell));
  search: for (let y=Math.max(0,Math.floor((center.y-RULES.sight)/cell));y<=y1;y++) {
    for (let x=x0;x<=x1;x++) {
      const group=field.cells[y*columns+x];
      if (!group) continue;
      for (const p of group) {
        if (p===center) continue;
        nearest=Math.min(nearest,distance2(center,p));
        if (nearest<=camera.closeRange**2) break search;
      }
    }
  }
  const base=camera.scale(width,height,Math.sqrt(nearest));
  const half=width/2+camera.epsilon, up=height/2-camera.top+camera.epsilon, down=height/2-camera.bottom+camera.epsilon;
  const left=Math.max(0,Math.floor((center.x-half/base)/cell));
  const right=Math.min(columns-1,Math.floor((center.x+half/base)/cell));
  const bottom=Math.min(rows-1,Math.floor((center.y+down/base)/cell));
  const players=[];
  for (let y=Math.max(0,Math.floor((center.y-up/base)/cell));y<=bottom;y++) {
    for (let x=left;x<=right;x++) {
      const group=field.cells[y*columns+x];
      if (!group) continue;
      for (const p of group) {
        if (p===center || Math.abs(p.x-center.x)*base>half) continue;
        const dy=(p.y-center.y)*base;
        if (dy>=-up && dy<=down) players.push(p);
      }
    }
  }
  players.push(center);
  const scale=camera.fit(width,height,base,players,center,hideDetails);
  // Effects can cross the screen boundary independently of their owner.
  function intersects(p,radius=0,endX=p.x,endY=p.y) {
    const dx=Math.max(0,center.x-half/scale-Math.max(p.x,endX),Math.min(p.x,endX)-center.x-half/scale);
    const dy=Math.max(0,center.y-up/scale-Math.max(p.y,endY),Math.min(p.y,endY)-center.y-down/scale);
    return dx*dx+dy*dy<=radius*radius;
  }
  for (const p of field.fallen) if (p!==center && intersects(p)) players.push(p);
  return {players,scale,intersects};
}

// The server selects the view. Spectating changes only the camera, never the socket owner.
export function nearby(state, self, wide = false, spectator = false, viewport) {
  const field=viewport && state.phase==='battle' && !wide ? fieldFor(state) : null;
  const target = self.watching && !state.result && (field ?
    field.byId.get(self.watching) : state.players.find(p => p.id === self.watching));
  const watching = target?.hp ? target.id : 0;
  const focus = (watching && target) || (self.hp !== undefined ? self : null);
  let players, hits, view;
  if (!focus) {
    players = [];
    hits = [];
  } else if (wide && watching) {
    // Broadcast the entire closing field, including both sides of ranged attacks.
    players = state.players.filter(p => p.hp);
    const ids = new Set(players.map(p=>p.id));
    // Include the preceding update for a skipped frame, not the entire 3s log.
    hits = state.hits.filter(h => state.tick-h.tick<4 && (ids.has(h.to) || ids.has(h.from))).slice(-16);
  } else if (field) {
    const center=field.byId.get(focus.id);
    view=personalView(field,center,viewport,state.alive>16);
    players=view.players;
    if (state.required===RULES.capacity || state.count>16)
      hits=field.recent.get(center.id) ?? [];
  } else if (state.required === RULES.capacity || state.count > 16) {
    // Legacy clients have only four bits for a fighter reference.
    const center = state.players.find(p => p.id === focus.id);
    const others = state.players.filter(p => p.hp && p !== center && distance2(p,center) <= RULES.sight ** 2);
    others.sort((a,b) => distance2(a,center) - distance2(b,center) || a.id-b.id);
    players = others.slice(0,RULES.nearbyEnemies);
    // Keep the focus's actual prey in the bounded camera without adding a row.
    if (center.scentTarget && !players.some(p=>p.id===center.scentTarget)) {
      const prey = others.find(p=>p.id===center.scentTarget);
      if (prey) players[players.length-1] = prey;
    }
    players.push(center); // draw the focus last, even when everyone converges
    hits = state.hits.filter(h => h.to === center.id || h.from === center.id).slice(-3);
  } else {
    players = state.players.filter(p => distance2(p, focus) <= RULES.sight ** 2);
  }
  const visible = new Set(players.map(p => p.id));
  hits ??= state.hits.filter(h => h.to === focus.id || h.from === focus.id ||
    ((!h.from || visible.has(h.from)) && visible.has(h.to)));
  // Other hunters can point outside this camera. Keep the shared snapshot intact.
  for (const [i,p] of players.entries()) {
    if (!p.scentTarget || visible.has(p.scentTarget)) continue;
    const {scentTarget,scentMoving,scentAge,...body} = p;
    players[i] = body;
  }
  const swings = state.swings.filter(s => view ? view.intersects(s,s.reach ? Math.hypot(s.reach,s.width/2) :
    s.thrust ? Math.hypot(fist.reach,fist.width/2) : sword.reach) : visible.has(s.from) ||
    (focus && distance2(s,focus) <= (s.reach?s.reach**2+(s.width/2)**2:s.thrust ? fist.reach**2 + (fist.width/2)**2 : sword.reach**2)));
  const record = self.rank ? {
    rank:self.rank, tied:self.tied, dealt:self.dealt, environment:self.environment, received:self.received,
    seconds:Math.floor((self.ended - self.joined) / second),
    ...(state.result && {places:self.places})
  } : null;
  const live = !self.hp && !state.result ? state.players.filter(p => p.hp) : [];
  const hazards = wide ? state.hazards : focus ? state.hazards.filter(h=>{
    if (!view) return inSight(h,focus,RULES.sight);
    if (h.kind==='rock') return view.intersects(h,h.radius);
    // Reject an arrow if even its swept bounds miss the viewport.
    return view.intersects(h,h.radius,h.endX,h.endY);
  }) : [];
  const walls=view ? state.walls.filter(w=>view.intersects(w,72)) : state.walls;
  const images=view ? state.images.filter(i=>view.intersects(i,40/view.scale)) : state.images;
  // An area can reach the camera even if its owner isn't in the visible player list.
  const cues = state.cues.filter(c => {
    // A visible victim may be pushed by a monk outside the viewport.
    // Keep fixed impacts involving the camera, including a just-eliminated victim.
    if (wide && (visible.has(c.owner) || c.kind==='HU2' && visible.has(c.target))) return true;
    if (view && (c.kind==='wallImpact'||c.kind==='S11')) return view.intersects(c,72);
    if (view && c.kind==='S15') return view.intersects(c,90/view.scale);
    if (view && c.kind==='S13') return view.intersects(c,86.4);
    if (view && c.kind==='HU1') return view.intersects(c,164);
    if(c.kind==='wallImpact'||c.kind==='S11')
      return (visible.has(c.target)||visible.has(c.owner)) && distance2(c,focus)<=RULES.sight**2;
    if(c.kind==='S13')
      return focus && (visible.has(c.owner)||distance2(c,focus)<=86.4**2);
    if(['H08','S09','S09Eye','S12','S15'].includes(c.kind))return visible.has(c.owner);
    if(c.kind==='rebound')return c.owner===focus?.id;
    if(c.kind==='HU2')return visible.has(c.target);
    if(c.kind==='HU3'||c.kind==='HU3Bloom'){
      const inView=point=>view ? view.intersects(point,120) : distance2(point,focus)<=(RULES.sight+120)**2;
      return focus && (inView(c)||c.cuts.some(inView));
    }
    if(c.kind==='SU3')return spectator && visible.has(c.owner);
    if(c.kind==='SU2'||c.kind==='H07'||c.kind==='H07Parry'||c.kind==='H12'||c.kind==='H12Hit'||c.kind==='H14'||c.kind==='S07'||c.kind==='S07Hit')return visible.has(c.owner);
    const radius=effectRadius[c.kind];
    return radius===undefined || (view ? view.intersects(c,radius) : focus && distance2(c,focus)<=(RULES.sight+radius)**2);
  });
  // Only packed phone views displace sprites. Omit target IDs when no marker can use them.
  for(let i=0;i<cues.length;i++){
    const c=cues[i];
    // Point effects survive a missing/dead fighter row. No ID is needed to draw them.
    if(c.kind==='wallImpact'||c.kind==='S11'||c.kind==='S13'||c.kind==='S15'){
      const {owner,target,...point}=c;
      cues[i]=point;
    }
    if(c.kind==='H03'||c.kind==='H06'){
      const {owner,target,until,...line}=c;
      if(c.kind==='H03')line.radius=Math.round(line.radius/5)*5;
      cues[i]=line;
    }
    if(!c.cuts)continue;
    const packed=state.alive>16 || players.length>6;
    cues[i]={...c,cuts:c.cuts.map(cut=>packed && visible.has(cut.target) ?
      cut : {id:cut.id,x:cut.x,y:cut.y})};
  }
  const feedback=personalFeedback(state.feedback||[],focus,visible);
  const meter=!watching&&gauge(self,state.tick,visible);
  return {...state, cues, hazards, walls, images, players, hits, swings, watching, feedback, ...(meter&&{gauge:meter}), targets:live.map(p => p.id),
    targetNames:live.map(p => p.nickname), record};
}
