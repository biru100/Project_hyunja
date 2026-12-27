// Server owns targeting and timing. The clients only draw the resolved pose and hits.
import * as fx from './effects.js';
import { note } from './feedback.js';
import { constrain } from './arena.js';

const unit = 36;
export const tickMs = 50;
const ticks = ms => ms / tickMs;
export const sword = {id:'hwasan', name:'화산파', reach:2*unit, period:ticks(300), damage:6,
  windup:ticks(100), halfArc:85, effect:'돌며 연속 베기'};
const fistWindup = ticks(200);
// The opaque thrust spans 219 by 90 pixels at full extension (half a world unit per pixel).
export const fist = {id:'shaolin', name:'소림', reach:110, width:45, travel:ticks(150), fade:ticks(250), period:ticks(1000), damage:fx.punchDamage,
  effect:'밀치기와 반격'};
const fan = {id:'tang', name:'사천당가', reach:2.4*unit, period:ticks(600), damage:36,
  effect:'독 폭발과 은신'};
export const augments = Object.freeze([sword, fist, fan]);
const orbitRadius = 1.8 * unit;
const expiry = ticks(1500);
const epsilon = 1e-8;
export const distance2 = (a,b) => (a.x-b.x)**2 + (a.y-b.y)**2;

export function assignSects(players) {
  const counts = augments.map(({id})=>players.filter(p=>p.augment===id).length);
  for (const p of players) {
    if (p.augment) continue;
    const index = counts.indexOf(Math.min(...counts));
    p.augment = augments[index].id;
    counts[index]++;
  }
}

export function acquire(p, alive, nearestOnly=false) {
  if(p.cards?.length&&!nearestOnly){
    const valid=q=>fx.canTarget(p,q);
    if(p.tauntEnd>p.now&&valid(p.taunt))return p.target=p.taunt;
    if(p.cards?.includes('T03')){
      const candidates=[...p.poison.keys()].filter(q=>valid(q)&&distance2(p,q)<=(4*unit)**2);
      candidates.sort((a,b)=>p.poison.get(b).count-p.poison.get(a).count||distance2(p,a)-distance2(p,b));
      if(candidates.length)return p.target=candidates[0];
    }
    if(!valid(p.target))p.target=null;
  }
  if (!nearestOnly && fx.canTarget(p,p.target)) return p.target;
  let nearest = null, best = Infinity;
  for (const other of alive) {
    if (!fx.canTarget(p,other)) continue;
    const d = distance2(p,other);
    if (d < best || (d === best && other.id < nearest.id)) {
      nearest = other;
      best = d;
    }
  }
  p.target = nearest;
  if (nearest) p.turn = (p.id + nearest.id) % 2 ? 1 : -1;
  return nearest;
}

function direction(p,target) {
  const distance = Math.sqrt(distance2(p,target));
  return distance ? {x:(target.x-p.x)/distance,y:(target.y-p.y)/distance,distance}
    : {x:p.id < target.id ? 1 : -1,y:0,distance};
}

// Compute all destinations from pre-move positions, including for orbiting fighters.
export function planMove(p,alive,rules) {
  const target = acquire(p,alive);
  const fury=p.fury>p.now&&p.mode==='attack';
  if (p.root>p.now || !target || p.mode==='guard' || (p.punch&&!fury) || p.windup) return;
  const {x,y,distance} = direction(p,target);
  let speed=rules.speed;
  if(p.augment==='tang'&&p.cards?.length){
    const count=p.cards?.includes('T11')?[...p.poison.keys()].filter(q=>distance2(p,q)<=(4.8*unit)**2).length:0;
    const nearby=Math.min(4,count);
    const pursuit=p.cards.includes('T03')&&p.poison.has(target) ? .2 : 0;
    const bonus=nearby ? .12+.04*(nearby-1) : 0;
    speed*=1+(p.mode==='evade' ? bonus/2 : Math.min(.4,bonus+pursuit));
  }else if(p.augment===fist.id){
    const marked=p.mode==='attack'&&p.marks?.get(target)>p.now;
    speed*=1+(fury ? .5:0)+(p.chaseEnd>p.now ? .2:0)+(p.regen>p.now ? .2:0)+(marked ? .1:0);
  }
  let forward = Math.min(speed,distance), sideways = 0;
  if (p.mode==='evade') {
    forward = -speed*1.16;
  } else if (fury) {
    forward=Math.max(-speed,Math.min(speed,distance-1.5*unit));
  } else if (p.augment===sword.id && distance<=fx.reach(p)*unit) {
    // Reserve sideways movement even when first entering reach or sharing a spawn point.
    const maxRadial = rules.speed * 0.8;
    forward = Math.max(-maxRadial,Math.min(maxRadial,distance-orbitRadius));
    sideways = (1+.08*(p.swiftStacks||0))*p.turn*Math.sqrt(rules.speed**2-forward**2);
  } else {
    const reach = p.cards?.length?unit*(p.augment===sword.id?fx.reach(p):p.augment===fist.id?fx.length(p):fx.range(p)):
      p.augment===sword.id ? sword.reach : p.augment===fist.id ? fist.reach : fan.reach;
    if (distance<=reach) return;
  }
  const [nextX,nextY] = constrain(p.x+x*forward-y*sideways,p.y+y*forward+x*sideways);
  return [p,nextX,nextY];
}

const arcCos = Math.cos(sword.halfArc * Math.PI / 180);

function prepareSwing(p, target, tick) {
  const dx = target.x - p.x, dy = target.y - p.y;
  // A coincident target is always in range. Give the visual a stable facing.
  const angle = dx || dy ? Math.atan2(dy, dx) * 180 / Math.PI : p.id < target.id ? 0 : 180;
  return {from:p.id, tick:tick + sword.windup, x:p.x, y:p.y, angle:Math.round(angle * 100) / 100};
}

function slash(p, swing, alive, attacks) {
  const radians = swing.angle * Math.PI / 180;
  const ux = Math.cos(radians), uy = Math.sin(radians);
  for (const target of alive) {
    if (target === p) continue;
    const dx = target.x - swing.x, dy = target.y - swing.y;
    const d2 = dx * dx + dy * dy;
    // Include the apex and both edges, even with floating point roundoff.
    if (d2 > sword.reach ** 2 + 1e-9 || dx * ux + dy * uy + 1e-9 < Math.sqrt(d2) * arcCos) continue;
    attacks.push([p,target,sword.damage]);
  }
}

// Once released, the wave no longer follows the caster or their strategy.
export function advanceThrust(p,alive,tick,attacks,pushes) {
  const {x,y,hit} = p.thrust;
  const origin = p.swing;
  const age = tick - origin.tick;
  const start = fist.reach * (age-1) / fist.travel;
  const end = fist.reach * age / fist.travel;
  for (const q of alive) {
    if (p===q || hit.has(q.id)) continue;
    const dx = q.x-origin.x, dy = q.y-origin.y;
    // A fighter moving toward the tip can cross a band boundary between ticks.
    // Intersect the two motions, excluding anyone who began behind the tip.
    const bx = q.beforeX-origin.x, by = q.beforeY-origin.y;
    const ahead = bx*x + by*y - start;
    const behind = end - (dx*x + dy*y);
    if (ahead < -epsilon || (age > 1 && ahead <= epsilon) || behind < -epsilon) continue;
    const t = Math.max(0,Math.min(1,ahead / (ahead + behind)));
    const across = (by + (dy-by)*t)*x - (bx + (dx-bx)*t)*y;
    if (Math.abs(across) > fist.width/2+epsilon) continue;
    hit.add(q.id);
    attacks.push([p,q,fist.damage]);
    const sum = pushes.get(q) || {x:0,y:0};
    sum.x += x;
    sum.y += y;
    pushes.set(q,sum);
  }
  if (age >= fist.travel) {
    const aim=p.thrust.target;
    if (aim?.hp && !hit.has(aim.id)) note(p,'evade',aim);
    p.thrust = null;
  }
}

// Stacks live on the attacker. Expiration runs even during evade.
export function expirePoison(p,tick) {
  for (const [target,stack] of p.poison) {
    if (stack.until <= tick) p.poison.delete(target);
  }
}

// Return contacts for one executed action. Damage rows alone miss poison stacks
// and would count a single multi-target attack more than once.
export function resolveAttack(p,alive,tick,attacks,pushes) {
  if(p.cards?.length){
    const q=p.target;
    if(p.augment==='tang')return tick>=p.ready?fx.spray(p,alive,attacks):undefined;
    if(p.mode!=='attack')return;
    if(p.punch){
      if(p.fury>tick&&q&&!fx.hidden(q)){
        const {x,y}=direction(p,q);
        p.punch.x=x;p.punch.y=y;p.punch.target=q;
      }
      return tick>=p.punch.due?fx.punch(p,alive,attacks):undefined;
    }
    if(tick<p.ready||!q||fx.hidden(q))return;
    const d=Math.sqrt(distance2(p,q))/unit;
    p.facing=Math.atan2(q.y-p.y,q.x-p.x);
    if(p.augment==='hwasan'&&d<=fx.reach(p)){
      let period=Math.round(sword.period/(1+.02*p.speedStacks));
      if(p.swiftStacks&&!p.cards.includes('H02')){
        // Carry fractional ticks so even +4% matters at 20 Hz.
        const exact=sword.period/(1+.04*p.swiftStacks)+(p.swiftRemainder||0);
        period=Math.max(5,Math.round(exact));
        p.swiftRemainder=exact-period;
      }
      p.ready=tick+period;
      return fx.slash(p,alive,attacks,q,period);
    }
    if(p.augment==='shaolin'&&d<=fx.length(p)){
      const {x,y}=direction(p,q);
      let period=fist.period;
      if(p.fury>tick){
        // A fist started on the last four ticks would land after the flurry
        // as a full-power, pushing punch with a stale accelerated cooldown.
        if(tick+fistWindup>=p.fury)return;
        period=8;
      }
      else if(p.chainEnd>tick){
        const exact=fist.period/1.2+(p.chainRemainder||0);
        period=Math.round(exact);
        p.chainRemainder=exact-period;
      }
      p.ready=tick+period;
      p.punch={x,y,target:q,started:tick,due:tick+fistWindup};
      if(p.first&&p.cards?.includes('S01'))return fx.punch(p,alive,attacks);
    }
    return;
  }
  // Hold the announced sector. Resolve all current occupants together, before knockback.
  if (p.windup) {
    if (tick >= p.windup.tick) {
      p.swing = p.windup;
      p.windup = null;
      const start = attacks.length;
      fx.swordPose(p,p.swing.angle*Math.PI/180,sword.period);
      slash(p,p.swing,alive,attacks);
      const targets=attacks.slice(start).map(row=>row[1]);
      if (p.swingTarget?.hp && !targets.includes(p.swingTarget)) note(p,'evade',p.swingTarget);
      p.swingTarget=null;
      return targets;
    }
    return;
  }
  if (p.punch) {
    if (tick>=p.punch.due) {
      const {x,y,target} = p.punch;
      p.punch = null;
      p.swing = {from:p.id,tick,x:p.x,y:p.y,angle:Math.round(Math.atan2(y,x)*18000/Math.PI)/100,thrust:true};
      p.thrust = {x,y,target,hit:new Set()};
      return [];
    }
    return;
  }
  if (tick<p.ready) return;
  const target = p.target;
  if (p.augment===fan.id) {
    const targets = [];
    for (const q of alive) {
      if (q===p || distance2(p,q)>fan.reach**2+epsilon) continue;
      targets.push(q);
      const count = (p.poison.get(q)?.count || 0)+1;
      if (count>=fx.poisonThreshold) {
        attacks.push([p,q,fan.damage]);
        fx.showPoisonBurst(q,tick);
        p.poison.delete(q);
      } else {
        p.poison.set(q,{count,until:tick+expiry});
      }
    }
    if (targets.length) {
      p.ready = tick+(p.mode==='guard' ? ticks(1000) : fan.period);
      p.actionMask |= 1;
      p.sprayUntil = tick+ticks(200);
      return targets;
    }
  } else if (p.mode==='attack' && target && target.mode!=='evade') {
    if (p.augment===sword.id && distance2(p,target)<=sword.reach**2+epsilon) {
      p.swingTarget = target;
      p.windup = prepareSwing(p,target,tick);
      p.ready = tick+sword.period;
    } else if (p.augment===fist.id && distance2(p,target)<=fist.reach**2+epsilon) {
      const {x,y} = direction(p,target);
      p.punch = {x,y,target,due:tick+fistWindup};
      p.ready = tick+fist.period;
    }
  }
}

export function applyPushes(pushes) {
  for (const [p,{x,y}] of pushes) {
    if (!p.hp) continue;
    const scale = unit/Math.max(1,Math.hypot(x,y));
    const [nx,ny] = constrain(p.x+x*scale,p.y+y*scale);
    if (p.x!==nx || p.y!==ny) p.knockback |= 1;
    p.x=nx;
    p.y=ny;
  }
}

// Carry fifths of a hit so that many small guarded hits lose no more to rounding.
export function guardedDamage(p,amount) {
  if (p.mode!=='guard') return amount;
  const fifths = 2*amount+p.remainder;
  p.remainder = fifths%5;
  return Math.floor(fifths/5);
}
