import { ZoneSelection, sites } from './zones.js';
import {privateState} from './effects.js';
import { choices } from './cards.js';
import { RULES, nearby } from './match.js';
import { distance2 } from './combat.js';

const hairChoices = {shaolin:[0, 1, 2], hwasan:[0, 1, 2, 3], tang:[0, 1, 2, 3]};
for (const [zone, points] of sites)
  if (points.length < RULES.capacity) throw new Error('Insufficient spawn sites in zone ' + zone);

const countdownMs = RULES.countdownSeconds * 1000;

function validBotPlan(plan) {
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) return false;
  return Object.entries(plan).every(([augment, preset]) =>
    RULES.augments.some(a => a.id === augment) &&
    Number.isInteger(preset?.count) && preset.count >= 1 &&
    preset.count <= RULES.capacity / RULES.augments.length &&
    Array.isArray(preset.cards) && preset.cards.length === RULES.selectionRounds &&
    preset.cards.every((id, i) => id === null ||
      choices({augment, cards:[]}, i + 1).some(card => card.id === id)));
}

function clean(value) {
  return value.toWellFormed().normalize('NFC')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/gu, ' ').trim();
}

function spectatorTarget(players, hits, self) {
  const watched = self.watching && players.find(p => p.id === self.watching);
  if (watched?.hp) return watched.id;

  const alive = players.filter(p => p.hp);
  if (!alive.length) return 0;
  // A former fighter follows from their own position only on first elimination.
  const origin = watched || (self.hp === 0 && self);
  if (origin) {
    return alive.reduce((best, p) =>
      distance2(p, origin) < distance2(best, origin) ? p : best).id;
  }

  // The snapshot contains the last three seconds of hits, oldest first.
  const byId = new Map(alive.map(p => [p.id, p]));
  for (let i = hits.length - 1; i >= 0; i--) {
    const {from, to} = hits[i];
    const attacker = byId.get(from), target = byId.get(to);
    if (attacker && target && attacker !== target && distance2(attacker, target) <= RULES.sight ** 2)
      return attacker.id;
  }

  let closest = alive[0], best = Infinity;
  for (let i = 0; i < alive.length; i++) {
    for (let j = i + 1; j < alive.length; j++) {
      const d = distance2(alive[i], alive[j]);
      if (d < best) {
        best = d;
        closest = alive[i];
      }
    }
  }
  return closest.id;
}

// Each browser owns one membership for the round. Only confirmed members get fighters.
export class Room {
  members = new Map();
  deadline = null;
  selectionEnd = null;
  zoneEnd = null;
  zones = null;
  notice = '';
  nextId = 1;
  fillBots = false;
  randomBots = false;

  constructor(match) {
    this.match = match;
  }

  get waiting() { return !this.started && this.deadline === null; }
  get started() { return this.match.players.length > 0; }
  get roster() { return [...this.members.values()].filter(m => m.nickname); }

  enter(token) {
    let member = this.members.get(token);
    if (!member) {
      member = {id:this.waiting ? this.nextId++ : 0, nickname:'', victoryLine:'',
        watching:0, hairBySect:new Map(), player:null, loadout:{augment:'', mode:'attack', seq:0}};
      this.members.set(token, member);
    }
    member.online = true;
    // Each connection starts with an empty queue, even when replacing a live tab.
    if (member.player) Object.assign(member.player, {online:true, skillCasts:[]});
    return member;
  }

  leave(member, now = performance.now()) {
    member.online = false;
    if (member.player) Object.assign(member.player, {online:false, skillCasts:null});
    if (member.player) this.checkSelection(now);
  }

  // Reserve empty slots until the deadline so a bot can never displace a person.
  fillWithBots() {
    if (this.waiting && this.match.fullRoster) this.fillBots = true;
  }

  startWithBots(now, target) {
    const count = this.roster.length;
    const seats = count < this.match.required ? this.match.required : RULES.capacity;
    if (!this.waiting || this.fillBots || count >= seats) return false;
    // Reject stale confirmations instead of silently changing the requested game size.
    if (target !== undefined && target !== seats) return false;
    this.botTarget = seats;
    this.fillBots = true;
    this.randomBots = true;
    return this.start(now);
  }

  start(now, botPlan = {}) {
    if (!this.waiting || (!this.fillBots && this.roster.length < this.match.required)) return false;
    if (this.fillBots && !this.roster.length && !validBotPlan(botPlan)) {
      this.notice = '봇 설정의 문파별 인원과 카드를 확인하세요.';
      return false;
    }
    this.botPlan = this.roster.length ? {} : botPlan;
    this.notice = '';
    this.deadline = now + countdownMs;
    return true;
  }

  save(member, request, now, uniqueName = false) {
    if (!member.id || this.started || (this.deadline !== null && now >= this.deadline)) return 'closed';
    const {nickname, victoryLine} = request;
    if (typeof nickname !== 'string' || typeof victoryLine !== 'string' ||
        nickname.length > RULES.nameLimit || victoryLine.length > RULES.lineLimit) return 'invalid';
    const name = clean(nickname);
    const hasName = /[^\s\p{Default_Ignorable_Code_Point}]/u.test(name);
    if (hasName && !member.nickname && this.roster.length >= RULES.capacity) return 'full';
    if (uniqueName && hasName) {
      const key = value=>value.normalize('NFKC').replace(/[\s\p{Default_Ignorable_Code_Point}]/gu,'').toLowerCase();
      const wanted = key(name);
      if (this.roster.some(m=>m!==member && key(m.nickname)===wanted)) return 'taken';
    }
    member.nickname = hasName ? name : '';
    member.victoryLine = clean(victoryLine);
    return 'saved';
  }

  assignAppearance(player) {
    const options = hairChoices[player.augment];
    if (options && player.hair === undefined)
      player.hair = options[Math.floor(Math.random() * options.length)];
  }

  canSelect(member, now) {
    return member.id && member.nickname && !this.started &&
      (this.deadline === null || now < this.deadline);
  }

  customize(member, request, now) {
    const {augment} = member.loadout;
    if (!this.canSelect(member, now) || request?.type !== 'custom' ||
        Object.keys(request).length !== 3 || request.augment !== augment ||
        !hairChoices[augment]?.includes(request.hair)) return 'invalid';
    member.hairBySect.set(augment, request.hair);
    member.loadout.hair = request.hair;
    return 'applied';
  }

  selectZone(member, request, now) {
    if (!member.player || this.zoneEnd === null || now >= this.zoneEnd ||
        request?.type !== 'zone' || Object.keys(request).length !== 2 ||
        !sites.has(request.zone)) return 'invalid';
    this.zones.choose(member.player, request.zone);
    return 'applied';
  }

  pick(member, request, now) {
    if (request?.type === 'augment') {
      if (!this.canSelect(member, now) || Object.keys(request).length !== 2 ||
          !RULES.augments.some(a => a.id === request.choice)) return 'invalid';
      if (member.loadout.augment === request.choice) return 'duplicate';
      member.loadout.augment = request.choice;
      member.loadout.hair = member.hairBySect.get(request.choice);
      return 'applied';
    }
    if (!member.player || this.selectionEnd === null || now >= this.selectionEnd) return 'invalid';
    const p = member.player;
    if (!member.online || request?.type !== 'card') return 'invalid';
    const round = p.cards.length + 1;
    if (request.round === p.cards.length && p.cards.length > 0)
      return p.cards.at(-1) === request.choice ? 'duplicate' : 'locked';
    if (round > RULES.selectionRounds || request.round !== round ||
        !choices(p, round).some(c => c.id === request.choice)) return 'invalid';
    p.cards.push(request.choice);
    if (round === RULES.selectionRounds) this.checkSelection(now);
    return 'applied';
  }

  assignDefaults() {
    this.match.assignSects();
    for (const player of this.match.players) this.assignAppearance(player);
  }

  autoPick(player, round, fixed) {
    const options = choices(player, round);
    player.cards.push(fixed ?? options[Math.floor((this.match.random ?? Math.random)() * options.length)].id);
  }

  prepareBots() {
    this.assignDefaults();
    const counts = new Map();
    for (const player of this.match.players) {
      const sect = player.augment;
      const index = counts.get(sect) ?? 0;
      counts.set(sect, index + 1);
      const preset = this.botPlan[sect];
      const cards = preset && index < preset.count ? preset.cards : [];
      for (let round = 1; round <= RULES.selectionRounds; round++) {
        this.autoPick(player, round, cards[round - 1]);
      }
    }
  }

  selectionProgress() {
    let selecting = 0, picked = 0;
    for (const member of this.members.values()) {
      if (!member.online || !member.player) continue;
      selecting++;
      if (member.player.cards.length === RULES.selectionRounds) picked++;
    }
    return {selecting, picked};
  }

  checkSelection(now) {
    if (this.selectionEnd === null) return;
    if (now < this.selectionEnd) {
      const {selecting, picked} = this.selectionProgress();
      if (!selecting || picked !== selecting) return;
    }
    for (const player of this.match.players) {
      while (player.cards.length < RULES.selectionRounds)
        this.autoPick(player, player.cards.length + 1);
    }
    this.zoneEnd = Math.min(now, this.selectionEnd) + RULES.zoneSeconds * 1000;
    this.zones = new ZoneSelection();
    this.selectionEnd = null;
  }

  step(now) {
    if (this.selectionEnd !== null) {
      if (now < this.selectionEnd) return;
      this.checkSelection(now);
    }
    if (this.zoneEnd !== null) {
      if (now < this.zoneEnd) return;
      this.zones.place(this.match.players, this.match.random);
      this.zoneEnd = null;
      this.zones = null;
      return;
    }
    if (this.started) return this.match.step();
    if (this.deadline === null || now < this.deadline) return;
    this.deadline = null;
    const roster = this.roster;
    if (!this.fillBots && roster.length < this.match.required) {
      this.notice = '참가자가 ' + this.match.required + '명 미만이라 대기실을 다시 열었습니다.';
      for (const m of this.members.values()) if (!m.id) m.id = this.nextId++;
      return;
    }
    for (const member of roster) {
      member.player = this.match.join(member);
      Object.assign(member.player, member.loadout, {online:member.online, skillCasts:member.online ? [] : null});
    }
    if (this.fillBots) this.match.fillWithBots(this.nextId, this.randomBots, this.botTarget);
    if (this.fillBots && !roster.length) {
      this.prepareBots();
      new ZoneSelection().place(this.match.players, this.match.random);
      return;
    }
    this.assignDefaults();
    this.selectionEnd = now + RULES.selectionSeconds * 1000;
  }

  snapshot(now) {
    const state = this.match.snapshot();
    const roster = this.started ? null : this.roster;
    const full = roster?.length === RULES.capacity;
    let entering = 0, spectators = 0;
    for (const member of this.members.values()) {
      if (!member.online || member.nickname) continue;
      if (member.id && !this.started && !full) entering++;
      else spectators++;
    }
    if (roster) {
      state.phase = this.waiting ? 'waiting' : 'countdown';
      state.remaining = this.waiting ? 0 : Math.max(1, Math.ceil((this.deadline - now) / 1000));
      state.notice = this.notice;
      state.roster = roster.map(({id, nickname, online}) => ({id, nickname, online}));
      state.bots = this.fillBots ? Math.max(0, (this.botTarget ?? this.match.required) - roster.length) : 0;
      state.count = roster.length + state.bots;
    }
    if (this.selectionEnd !== null) {
      state.phase = 'selection';
      Object.assign(state, this.selectionProgress());
      state.remaining = Math.max(0, Math.ceil((this.selectionEnd - now) / 1000));
    }
    if (this.zoneEnd !== null) {
      state.phase = 'zone';
      state.remaining = Math.max(0, Math.ceil((this.zoneEnd - now) / 1000));
      state.density = this.zones.levels(this.match.players.length);
    }
    state.canJoin = this.waiting && !full;
    return {...state, entering, spectators};
  }

  view(state, member, shot, viewport) {
    const {roster, selecting, picked, ...shared} = state;
    if (roster) return {...shared, editable:!!member.id && (!!member.nickname || roster.length < RULES.capacity),
      selfId:member.id, loadout:member.nickname ? member.loadout : null,
      registered:!!member.nickname, watching:0, record:null};
    if (this.zones) {
      return {type:'state', phase:'zone', tick:0, remaining:state.remaining, density:state.density,
        zone:this.zones.choices.get(member.player) ?? '', selfId:member.player?.id ?? 0,
        alive:state.alive, players:[], hits:[], swings:[], cues:[], walls:[], images:[], hazards:[]};
    }
    const self = member.player || member;
    let wide = false;
    if (state.phase === 'battle' && !self.hp) {
      if (shot) {
        if (!state.players.some(p=>p.hp && p.id===self.manualTarget)) self.manualTarget = 0;
        self.watching = self.manualTarget || shot.target;
        wide = state.alive<=2 || (!self.manualTarget && state.alive<=16);
      } else self.watching = spectatorTarget(this.match.players, state.hits, self);
    }
    const round = member.player && state.phase === 'selection'
      ? Math.min(self.cards.length + 1, RULES.selectionRounds) : undefined;
    return {...nearby(shared, self, wide, !!shot, viewport), round, cards:self.cards,...privateState(self),
      options:round && self.cards.length < round ? choices(self, round) : undefined, selfId:member.player?.id || 0};
  }
}
