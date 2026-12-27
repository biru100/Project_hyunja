import {constrain,railSlope} from './arena.js';
import {cards} from './cards.js';
import {note,strike as contact} from './feedback.js';

export const poisonThreshold=5;
// Only a real detonation starts the six-tick highlight. Expiry never does.
export const poisonBurstTicks=6;
export function showPoisonBurst(target,tick,enhanced=false){
  target.poisonBurstUntil=tick+poisonBurstTicks;
  if(enhanced)target.strongBurstUntil=target.poisonBurstUntil;
}
export const punchDamage=27;
const unit=36;
const stealthTicks=20, stealthCooldown=200;
const healingTicks=80;
export const unrestrictedBladeKills=2;
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)/unit;
const has=(p,id)=>p.cards?.includes(id);
const near=(list,p,r,center=p)=>list.filter(q=>q!==p && q.hp && dist(q,center)<=r+1e-8);
const nearest=(list,p)=>list.sort((a,b)=>dist(p,a)-dist(p,b)||a.id-b.id)[0];
const angle=(p,q)=>Math.atan2(q.y-p.y,q.x-p.x);
const end=(p,a,r)=>({x:p.x+unit*r*Math.cos(a),y:p.y+unit*r*Math.sin(a)});
const direction=(p,q)=>dist(p,q)>0?angle(p,q):p.id<q.id?0:Math.PI;
const after=(p,n,run)=>p.jobs.push({due:p.now+n,run});
const addShield=(p,value,time)=>{p.shield=value;p.shieldEnd=p.now+time;};
// S12 and S15 overlap without adding their strengths or extending one another.
// Both absorb the same hit. Display only the stronger remaining shield.
function updateMonkShield(p){
  if(p.gold<=p.now)p.goldLeft=0;
  if(p.guardingQi?.start+60<=p.now){p.guardingQi=null;p.qiLeft=0;}
  p.shield=Math.max(p.qiLeft||0,p.goldLeft||0);
  p.shieldEnd=Math.max(p.qiLeft?p.guardingQi.start+60:0,p.goldLeft?p.gold:0);
}
function heal(p,n,kind){
  const before=p.hp;
  if(p.hp)p.hp=Math.min(p.maxHp,p.hp+n);
  if(p.hp>before)note(p,kind,p,p.hp-before);
}
function blocked(p,q,w){
  const dx=q.x-p.x,dy=q.y-p.y;
  if(dist(p,w)<2)return dist(q,w)>=2;
  const f=Math.max(0,Math.min(1,((w.x-p.x)*dx+(w.y-p.y)*dy)/(dx*dx+dy*dy||1)));
  return dist({x:p.x+dx*f,y:p.y+dy*f},w)<2;
}
export function move(p,x,y,force=false){
  if(force && (p.anchor>p.now || immune(p)))return false;
  const [nx,ny]=constrain(x,y);
  if(!p.returning && p.walls?.some(w=>blocked(p,{x:nx,y:ny},w)))return true;
  p.x=nx;p.y=ny;
  return Math.hypot(x-nx,y-ny)>1e-6;
}
// move returns collision, which includes fully blocked attempts. Only a real
// displacement starts the presentation impulse, never a continuous suction tick.
export function shove(p,x,y){
  const beforeX=p.x,beforeY=p.y;
  const collision=move(p,x,y,true);
  if(p.x!==beforeX || p.y!==beforeY)p.knockback|=1;
  return collision;
}
function shift(p,a,r,force=false){
  const q=end(p,a,r);
  return force?shove(p,q.x,q.y):move(p,q.x,q.y);
}
export const immune=p=>p.hidden>p.now && has(p,'T14');
export const hidden=p=>p.cards?.length?p.hidden>p.now:p.mode==='evade';
export const canTarget=(p,q)=>!!q?.hp&&q!==p&&!hidden(q)&&!(p.ignored?.get(q)>p.now);
export const reach=p=>has(p,'H06')?2.4:2;
export const range=p=>p.mist>p.now||p.casting==='TU2'?4.8:has(p,'T02')&&(p.first||p.wide)?3.2:2.4;
export const length=p=>!(p.fury>p.now)&&p.first&&has(p,'S03')?4.2:3;
export const width=p=>Math.min(3,(1+(p.combo||0)*0.2)*(p.first&&has(p,'S02')?2:1));
export function privateState(p){
  if(!p?.cards?.length)return {};
  return {ultimate:cards.find(c=>c.id===p.cards[5])?.name,used:!!p.used,
    attackReady:p.attackReady,guardReady:p.guardReady};
}
export function transition(p,mode,t){
  if(!p.cards.length || p.returning || p.stunUntil>t)return;
  p.now=t;
  const id=p.cards[mode==='attack'?0:mode==='guard'?2:4];
  if(mode!=='attack'){p.first=false;p.markPending=false;}
  if(mode!=='guard'){p.charge=0;p.iron=0;p.parry=0;p.anchor=0;p.retort=0;p.veil=0;p.fast=0;}
  if(mode==='attack'&&p.hidden>t)p.hidden=t+1;
  if(mode!=='guard')p.counter=0;
  if(mode!=='evade' && p[mode+'Ready']>t)return;
  if(id==='S08'&&p.counterReady>t)return;
  if(mode!=='evade')p[mode+'Ready']=t+(mode==='guard'&&has(p,'H11')?120:160);
  // Multiple mode changes in one server tick must not queue the same evade strike twice.
  if (!p.pendingSkills.includes(id)) p.pendingSkills.push(id);
}
export function ultimate(p,t,alive){
  const id=p.cards[5];
  if(!id||!t||!p.hp||p.used||p.returning||t<p.stunUntil)return 'invalid';
  if(id==='SU1'&&p.mode!=='attack')return 'invalid';
  const q=nearest(alive.filter(v=>canTarget(p,v)),p);
  if(!q&&!['SU1','SU2','TU1','TU2','TU3'].includes(id))return 'invalid';
  const a=q?direction(p,q):0;
  if(id==='HU1'){
    const goal=end(p,a,4.5),[x,y]=constrain(goal.x,goal.y);
    if(Math.hypot(goal.x-x,goal.y-y)>1e-5||p.walls?.some(w=>blocked(p,goal,w)))return 'invalid';
  }
  if((id==='SU3'&&dist(p,q)>4)||(id==='HU3'&&dist(p,q)>3)||(id==='HU2'&&dist(p,q)>reach(p)))return 'invalid';
  p.used=true;p.cast={id,q,a,x:p.x,y:p.y};
  return 'applied';
}

const reboundDelay=5;
export const reboundLifetime=13;
function counter(p){
  if(p.now<p.counterReady)return;
  p.counter=0;p.counterReady=p.now+40;
  p.rebound={start:p.now};
}

// A displaced fighter must choose again from its landing position. Independent
// deadlines prevent overlapping roars, afterimages and flanks undoing each other.
function loseLock(p,enemy,until){
  (p.ignored??=new Map()).set(enemy,Math.max(p.ignored.get(enemy)??0,until));
  if(p.target===enemy)p.target=null;
}
export function releaseRoar(p,list,retarget){
  const origin=p.roar;
  if(!origin || p.now-origin.start!==6)return;
  p.roar=null;
  const moved=[];
  for(const q of near(list,p,2.4,origin)){
    const {x,y}=q;
    shift(q,direction(origin,q),.8,true);
    if(q.x===x&&q.y===y)continue;
    loseLock(q,p,p.now+10);
    q.target=null;
    moved.push(q);
  }
  for(const q of moved)retarget(q,list,true);
}

export function releaseCounter(p,list,hits,cues){
  if(!p.rebound || p.now-p.rebound.start!==reboundDelay)return;
  p.rebound.x=Math.round(p.x);
  p.rebound.y=Math.round(p.y);
  p.actionMask |= 1;
  const victims=near(list,p,2.4);
  if(has(p,'S12')){
    const guards=Math.min(4,victims.length);
    p.qiLeft=8+4*guards;
    p.guardingQi={kind:'S12',owner:p.id,start:p.now,guards:Math.max(1,guards)};
    updateMonkShield(p);
  }
  const palm=has(p,'S11');
  let moved=0;
  for(const q of victims){
    contact(hits,p,q,palm?17:12,'hit');
    const x=q.x,y=q.y;
    const collision=shift(q,direction(p,q),1.2,true);
    if(collision){
      const slope=x===q.x && y===q.y ? 0 : railSlope(q.x,q.y);
      cues.push({kind:palm?'S11':'wallImpact',owner:p.id,target:q.id,start:p.now,until:p.now+(palm?18:9),
        x:Math.round(q.x),y:Math.round(q.y),angle:slope});
      if(palm) contact(hits,p,q,30,'S11','collision');
    }
    if(collision||x!==q.x||y!==q.y)moved++;
  }
  if(moved)note(p,'counter',p,moved);
}
const isolatedBurst={T04:90,T05:56,T06:84};
function poison(p,q,n,hits){
  if(immune(q)){note(q,'T14');note(p,'evade',q);return;}
  const count=(p.poison.get(q)?.count||0)+n;
  const enhanced=has(p,'T04');
  const until=p.now+(has(p,'T10')?44:30);
  if(count<poisonThreshold){p.poison.set(q,{count,until});note(p,'stack',q,count);return;}
  showPoisonBurst(q,p.now,enhanced);
  const residual=has(p,'T05');
  if(residual)p.poison.set(q,{count:2,until});else p.poison.delete(q);
  const amount=residual?40:enhanced?72:has(p,'T06')?54:36;
  contact(hits,p,q,amount,residual?'T05':enhanced?'T04':'poison','poison');
  if(residual)note(p,'stack',q,2);
  if(has(p,'T12')){
    p.heals=p.heals.filter(t=>p.now-t<20);
    if(p.heals.length<3){p.heals.push(p.now);p.recover+=3;}
  }
  return true;
}
export function spray(p,list,hits,instant=false,radius=instant?2.4:range(p),layers=1){
  if(p.sprayed===p.now)return;
  const targets=near(list,p,radius);
  if(!targets.length&&!instant)return;
  const first=!instant&&p.first;
  const extra=first&&has(p,'T01')&&nearest(targets,p);
  // Resolve the original spray first so simultaneous detonations cannot consume a transfer.
  const start=hits.length;
  let transfer;
  for(const q of targets){
    if(!poison(p,q,q===extra?2:layers,hits)||transfer||!has(p,'T06'))continue;
    const recipients=near(list,p,1.5,q).filter(v=>v!==q&&!immune(v))
      .sort((a,b)=>dist(q,a)-dist(q,b)||a.id-b.id).slice(0,2);
    if(recipients.length)transfer={origin:q,recipients};
  }
  if(transfer)for(const v of transfer.recipients){
    note(p,'T06',v,0,transfer.origin);
    poison(p,v,2,hits);
  }
  // A lone detonation in a crowd or a transfer that only adds stacks is not isolated.
  if(hits.length===start+1&&targets.length===1&&!transfer){
    hits[start][2]=isolatedBurst[p.cards[1]]??hits[start][2];
  }else if(hits.length>start+1){
    // The spray and its transfers share one full-strength burst. Keep hit order intact.
    const bursts=hits.slice(start);
    const primary=bursts.reduce((a,b)=>{
      const delta=dist(p,a[1])-dist(p,b[1]);
      return delta<0||(!delta&&a[1].id<b[1].id)?a:b;
    });
    for(const hit of bursts)if(hit!==primary)hit[2]=Math.round(hit[2]*.75);
  }
  p.actionMask |= 1;
  p.sprayRadius=radius*unit;p.sprayed=p.now;p.sprayUntil=p.now+4;
  if(!instant){p.first=false;p.wide=targets.length>=2;}
  if(!instant||p.ready<=p.now||p.fast>p.now){
    p.ready=p.now+(p.mode==='guard'&&!(p.fast>p.now)?20:has(p,'T01')&&targets.length===1?10:12);
  }
  return targets;
}
function strip(list,p,start,a,r,w){
  return near(list,p,Math.hypot(r,w/2),start).filter(q=>{
    const x=(q.x-start.x)/unit,y=(q.y-start.y)/unit;
    const along=x*Math.cos(a)+y*Math.sin(a);
    return along>=0&&along<=r+1e-8&&Math.abs(y*Math.cos(a)-x*Math.sin(a))<=w/2+1e-8;
  });
}
// One four-frame pose per released cut. Skill movement takes precedence over
// an automatic slash on the same tick, even on a miss or a multi-target hit.
export function swordPose(p,a,ticks=8){
  if(p.cut?.tick===p.now)return;
  const dx=Math.cos(a);
  if(Math.abs(dx)>.15)p.bladeRight=dx>0;
  p.cut={tick:p.now,ticks,right:!!p.bladeRight};
}

function cast(p,c,list,hits,game){
  const {id,a,q}=c;
  p.skillCasts?.push(3);
  const t=p.now;
  const duration={HU1:8,HU2:24,HU3:12,SU1:60,SU2:healingTicks,SU3:80,TU1:24,TU2:60,TU3:12}[id];
  const cue={kind:id,x:c.x,y:c.y,owner:p.id,start:t,until:t+duration};
  if(id==='HU3')cue.cuts=[];
  else Object.assign(cue,{angle:a*180/Math.PI,target:q?.id??0});
  game.cues.push(cue);
  switch(id){
    case 'HU1':
      p.root=t+8;
      after(p,8,(live,rows)=>{
        swordPose(p,a);
        const victims=strip(live,p,c,a,4.5,1.2).sort((x,y)=>dist(c,y)-dist(c,x));
        if(q?.hp&&!victims.includes(q))note(p,'evade',q);
        const last=victims[0];
        for(const v of victims){contact(rows,p,v,24,'HU1');shove(v,last.x,last.y);}
        Object.assign(p,end(c,a,4.5));
      });break;
    case 'HU2': {
      let stopped=false;
      for(let i=0;i<6;i++)after(p,i*4,(_,rows)=>{
        if(!canTarget(p,q)||dist(p,q)>reach(p)){
          stopped=true;
          game.cues=game.cues.filter(v=>v.owner!==p.id||v.kind!=='HU2');
        }
        if(!stopped){
          swordPose(p,direction(p,q),4);
          contact(rows,p,q,6,'HU2',i&&p.kills>unrestrictedBladeKills?'followUp':undefined);
        }
      });
      break;
    }
    case 'HU3': {
      const victims=near(list,p,3).sort((a,b)=>
        Number(b===q)-Number(a===q)||dist(p,a)-dist(p,b)||a.id-b.id).slice(0,4);
      p.invulnerable=t+12;
      victims.forEach((v,i)=>after(p,1+3*i,(_,rows)=>{
        if(!v.hp)return;
        // Keep earlier snapshots immutable, including gaps left by fallen targets.
        cue.cuts=[...cue.cuts,{id:i,target:v.id,x:Math.round(v.x),y:Math.round(v.y)}];
        contact(rows,p,v,16,'HU3');
      }));
      after(p,12,()=>{
        move(p,q.x+9,q.y);
        swordPose(p,direction(p,q));
        // Repeat the final positions for two phone snapshots, then let clients finish locally.
        game.cues.push({...cue,kind:'HU3Bloom',x:q.x,y:q.y,until:t+16});
      });
      break;
    }
    case 'SU1':
      p.fury=t+duration;
      p.ready=p.punch?Math.min(p.ready,p.punch.due+4):t;
      if(canTarget(p,q)&&dist(p,q)<=4){
        p.target=q;
        shift(p,direction(p,q),Math.max(0,dist(p,q)-1.5));
      }
      break;
    case 'SU2':
      heal(p,40,'SU2');
      p.regen=t+duration;p.regenTicks=0;
      break;
    case 'SU3':move(p,q.x,q.y);note(p,'SU3');game.walls.push({x:p.x,y:p.y,until:t+duration,owner:p.id});break;
    case 'TU1':p.pull=p.root=t+24;break;
    case 'TU2':p.mist=t+60;break;
    case 'TU3':
      after(p,12,(live,rows)=>{
        // The burst is locked to the damage origin, even when it hits nobody.
        game.cues.push({kind:'TU3Burst',owner:p.id,x:p.x,y:p.y,start:p.now,until:p.now+39,target:0,angle:0});
        for(const v of near(live,p,4))contact(rows,p,v,18,'TU3','execute');
        p.hidden=p.now+stealthTicks;
      });break;
  }
}

function swordLine(p,q,kind,radius,guards=0){
  p.lines.push({kind,owner:p.id,target:q.id,start:p.now,until:p.now+4,
    x:Math.round(p.x),y:Math.round(p.y),angle:Math.round(direction(p,q)*180/Math.PI),
    radius:Math.round(radius*unit),guards});
}
// Count an opening skill once, even when its blades are split between targets.
function longBlade(p,q,list,hits){
  if(!has(p,'H06'))return;
  p.longCount=((p.longCount||0)+1)%4;
  if(p.longCount)return;
  swordLine(p,q,'H06',4);
  for(const v of strip(list,p,p,direction(p,q),4,1))contact(hits,p,v,5,'H06');
}
function splitBlades(p,list,hits){
  const targets=near(list,p,4).filter(v=>canTarget(p,v)).sort((a,b)=>dist(p,a)-dist(p,b)||a.id-b.id).slice(0,7);
  if(!targets.length)return;
  const total=targets.length===1?5:7;
  for(const [i,v] of targets.entries()){
    const n=Math.ceil((total-i)/targets.length);
    swordLine(p,v,'H03',dist(p,v),n);
    for(let j=0;j<n;j++)contact(hits,p,v,4,'H03');
  }
  longBlade(p,targets[0],list,hits);
}
function skill(p,id,list,hits,game){
  const t=p.now;
  if(id==='H14'&&p.whirlReady>t)return;
  const q=canTarget(p,p.target)?p.target:nearest(list.filter(v=>canTarget(p,v)),p);
  const a=q?direction(p,q):0;
  // One event per activation, including H01's next dash, never per hit or block.
  // T14/T15 require a new stealth window. T13 still moves on cooldown.
  const stealthReady=t>=(p.stealthReady??0);
  if((id!=='T14' && id!=='T15' || stealthReady) && (id!=='H01' || q)){
    p.skillCasts?.push(id===p.cards[0] ? 0 : id===p.cards[2] ? 1 : 2);
  }
  if(id===p.cards[0]){
    p.first=true;
    if(id==='H01'&&q){
      swordPose(p,a);
      contact(hits,p,q,18,'H01');
      longBlade(p,q,list,hits);
      shift(p,a,dist(p,q)+.8);p.dashTarget=q;p.dashAt=t+10;
    }else if(id==='H03')splitBlades(p,list,hits);
  }
  if(id===p.cards[2]){
    if(has(p,'H12')){
      addShield(p,8,40);
      // Keep the last blossom count for the graph's 0.85s fade on natural expiry.
      p.qiGuard={kind:'H12',owner:p.id,start:t,until:p.shieldEnd+17,guards:p.shield};
      game.cues.push(p.qiGuard);
    }
    if(has(p,'H10'))p.echo=t+60;
  }
  if(id===p.cards[4]&&p.augment==='tang'&&stealthReady){
    p.hidden=t+stealthTicks;
    p.stealthReady=t+stealthCooldown;
    for(const v of list)if(v.target===p)v.target=null;
  }
  // Record the origin before evasive movement changes the caster's position.
  if(['H08','H15','S09','S13','S14','S15'].includes(id))note(p,id);
  switch(id){
    case 'H07':
      p.parry=t+24;p.blocks=3;
      // The last 19 ticks are the graph's petal fade, never extra guard time.
      game.cues.push({kind:'H07',owner:p.id,start:t,until:t+43});
      break;
    case 'H08':p.turn*=-1;if(q)p.flank={q,until:t+8,goal:end(q,(q.facing??(a+Math.PI))+Math.PI,1.8)};break;
    case 'H09':p.charge=t+40;p.charged=t+80;p.stored=1;break;
    case 'H13':shift(p,a+p.turn*Math.PI/2,1.4);p.back=q;p.backUntil=t+44;break;
    case 'H14': {
      p.whirlStart=t;p.whirlReady=t+80;
      swordPose(p,a);
      const targets=near(list,p,reach(p)).sort((x,y)=>dist(p,x)-dist(p,y)||x.id-y.id).slice(0,4);
      targets.forEach((v,i)=>contact(hits,p,v,i?5:20,'H14',i?'noBonus':undefined));
      break;
    }
    case 'H15':
      game.images.push({x:Math.round(p.x),y:Math.round(p.y),until:t+16,owner:p.id,
        hair:p.hair??0,walkFrame:game.walkFrame(p),right:!!p.bladeRight});
      for(const v of list)if(v.target===p)loseLock(v,p,t+16);
      break;
    case 'S07':p.iron=t+20;p.ironLeft=90;p.ironHit=null;break;
    case 'S08':counter(p);break;
    case 'S09':
      p.anchor=t+40;p.tauntBonus=true;
      for(const v of near(list,p,2.5).sort((x,y)=>dist(x,p)-dist(y,p)).slice(0,3)){
        v.taunt=p;v.tauntEnd=t+40;
      }
      break;
    case 'S13':
      p.roar={id:p.id,start:t,x:p.x,y:p.y};
      game.cues.push({kind:'S13',owner:p.id,start:t,until:t+23,x:Math.round(p.x),y:Math.round(p.y)});
      break;
    case 'S14':
      for(const v of strip(list,p,p,a+Math.PI,2,1))shift(v,a+Math.PI/2*Math.sign(Math.sin(angle(p,v)-a)||1),.6,true);
      shift(p,a,-2);break;
    case 'S15':
      p.gold=t+40;p.goldLeft=12;p.stepTrail=null;
      updateMonkShield(p);
      break;
    case 'T07':p.fast=t+12;if(spray(p,list,hits,true))note(p,'T07');break;
    case 'T08':p.retort=t+40;break;
    case 'T09':p.veil=t+40;break;
    case 'T13':if(spray(p,list,hits,true,1.8))note(p,'T13');shift(p,a,-1.2);break;
  }
}
export function prepare(game,list,hits){
  const t=game.tick;
  // The finisher is visual only. Unlike a damage job it survives the caster's elimination.
  for(const cue of game.cues){
    if(cue.kind!=='SU1'||cue.until!==t)continue;
    const p=game.players.find(player=>player.id===cue.owner);
    const angle=p.swing?.thrust && p.swing.tick>=cue.start ? p.swing.angle : cue.angle;
    game.cues.push({kind:'SU1Finish',owner:p.id,x:p.x,y:p.y,start:t,until:t+14,target:0,angle});
  }
  game.cues=game.cues.filter(v=>v.until>t);
  game.walls=game.walls.filter(w=>w.until>t&&list.some(p=>p.id===w.owner));
  game.images=game.images.filter(w=>w.until>t);
  for(const p of list){
    p.now=t;p.walls=game.walls;
    if(!p.cards.length)continue;
    if(t===1)transition(p,p.mode,t);
    if(p.guardingQi||p.goldLeft)updateMonkShield(p);
    else if(p.shieldEnd<=t){p.shield=0;p.qiGuard=null;}
    if(p.comboEnd<=t)p.combo=0;
    if(p.speedEnd<=t)p.speedStacks=0;
    if(p.swift<=t){p.swiftStacks=0;p.swiftRemainder=0;}
    if(p.ignored)for(const [q,end] of p.ignored)if(!q.hp||end<=t)p.ignored.delete(q);
    if(p.lines.length)p.lines=p.lines.filter(c=>c.until>t);
    if(has(p,'T15')&&p.hidden>t)for(const stack of p.poison.values())stack.until++;
  }
  for(const p of list){
    if(!p.cards.length)continue;
    if(p.returning){p.pendingSkills.length=0;continue;}
    if(p.cast){cast(p,p.cast,list,hits,game);p.cast=null;}
    // Resolve the larger stealth exit first when multiple instant sprays coincide.
    if(has(p,'T15')&&p.hidden===t){
      if(spray(p,list,hits,true,3.2,2))note(p,'T15');
    }else if(p.pull===t)spray(p,list,hits,true);
    for(const id of p.pendingSkills)skill(p,id,list,hits,game);
    p.pendingSkills.length=0;
    if(p.flank?.until>t){
      const {goal,until,q}=p.flank;
      const remaining=dist(p,goal);
      shift(p,angle(p,goal),remaining/(until-t));p.root=until;
      if(t===until-1&&dist(p,goal)<1e-8){
        loseLock(q,p,t+16);
        game.cues.push({kind:'H08',owner:p.id,start:t,until:t+16});
        // A stack belongs to its attacker. Cleanse one layer total, soonest expiry first.
        let owner;
        for(const v of list){
          const stack=v.poison.get(p);
          if(stack?.until>t&&(!owner||stack.until<owner.poison.get(p).until))owner=v;
        }
        if(owner){
          const stack=owner.poison.get(p);
          if(--stack.count===0)owner.poison.delete(p);
        }
      }
    }
    if(p.dashTarget?.hp&&t>p.dashAt-10)p.dashTarget=null;
    if(p.dashTarget&&!p.dashTarget.hp&&t>=p.dashAt){
      const next=nearest(near(list,p,4).filter(v=>canTarget(p,v)),p);
      p.dashTarget=null;
      if(next){p.target=next;skill(p,'H01',list,hits,game);}
    }
    if(p.mode==='attack'&&p.backUntil>t&&canTarget(p,p.back)&&dist(p,p.back)<=4){
      const a=direction(p,p.back);
      swordPose(p,a);
      shift(p,a,dist(p,p.back)-.25);
      p.blades.push({from:p.id,tick:t,x:Math.round(p.x),y:Math.round(p.y),
        angle:Math.round(a*18000/Math.PI)/100,reach:reach(p)*unit,width:unit});
      contact(hits,p,p.back,12,'H13');p.back=null;
    }
    if(p.pull>t)for(const v of near(list,p,4)){
      const goal=end(v,angle(v,p),Math.max(0,dist(p,v)-1.2)/(p.pull-t));
      move(v,goal.x,goal.y,true);
    }
    const jobs=p.jobs;p.jobs=[];
    for(const job of jobs)if(job.due<=t)job.run(list,hits);else p.jobs.push(job);
  }
}
export function slash(p,list,hits,q,period=6){
  const t=p.now;
  if(!canTarget(p,q)||dist(p,q)>reach(p))return [];
  const force=p.charged>t ? p.stored : 0;
  const triple=p.first&&has(p,'H02');
  const echo=p.echo>t;
  if(p.targetId!==q.id)p.speedStacks=0;
  p.targetId=q.id;
  const prime=p.first&&has(p,'H04');
  p.echo=0;p.first=false;
  for(let i=0;i<(triple?3:1);i++){
    const strike=(live,rows)=>{
      if(!q.hp)return;
      p.count=(p.count+1)%5;
      const strong=has(p,'H04')&&!p.count;
      // Charge and echo belong to the first blade, including for guard and kill bonuses.
      const charged=i===0?force:0, echoed=i===0&&echo;
      if(has(p,'H05')){
        p.swiftStacks=Math.min(5,(p.swiftStacks||0)+1);
        p.swift=p.now+40;
      }
      const bonus=5*charged+(echoed?8:0)+(has(p,'H02')&&p.swiftStacks===5?1:0);
      // Check on release, including delayed cuts. Earlier kills must not start the 20-tick timer.
      const limited=p.kills>unrestrictedBladeKills;
      const follow=limited&&(i>0||(p.bonusTarget===q&&p.bonusReady>p.now));
      if(limited&&!follow){
        p.bonusTarget=q;
        p.bonusReady=p.now+20;
      }
      contact(rows,p,q,6+(strong?7:0)+bonus,echoed?'H10':charged?'H09':strong?'H04':'hit',follow?'followUp':undefined);
      const degrees=Math.round(direction(p,q)*18000/Math.PI)/100;
      // The triple releases every two ticks. A regular attack uses its actual cooldown.
      swordPose(p,degrees*Math.PI/180,triple ? 2 : period);
      p.blades.push({from:p.id,tick:p.now,x:Math.round(p.x),y:Math.round(p.y),
        angle:degrees,reach:reach(p)*unit,width:unit,
        ...(strong&&{strong:true}),...(i&&{followUp:true}),...(!i&&force&&{force})});
      if(prime&&i===(triple?2:0))p.count=4;
      if(!i)longBlade(p,q,live,rows);
      if(has(p,'H02')){p.speedStacks=Math.min(6,p.speedStacks+1);p.speedEnd=p.now+40;}
    };
    if(i)after(p,2*i,strike);else strike(list,hits);
  }
  p.stored=0;
  return [q];
}
function queuePunchShove(p,q,a,amount){
  if(q.knockUntil>p.now)return;
  q.knockUntil=p.now+12;
  p.shoves.push({q,a,amount});
}
export function punch(p,list,hits){
  const t=p.now,a=Math.atan2(p.punch.y,p.punch.x);
  const origin={x:p.x,y:p.y},r=length(p),w=width(p);
  const targets=strip(list,p,origin,a,r,w);
  const aim=p.punch.target;
  if(aim?.hp&&!targets.includes(aim))note(p,'evade',aim);
  const fury=p.fury>t;
  const started=p.punch.started??t;
  p.punchSize={w:w*36,r:r*36};p.swing={...origin,angle:a*180/Math.PI,from:p.id,tick:t,thrust:true};
  if(p.first&&has(p,'S01'))p.swing.quick=true;
  p.punch=null;
  if(!targets.length)p.combo=0;
  // A missed opening loses its range/width bonus, but not the chance to mark.
  const mark=has(p,'S04')&&(p.first||p.markPending);
  p.markPending=mark&&!targets.length;
  if(targets.length&&has(p,'S06')){
    p.combo=Math.min(5,p.combo+1);p.comboEnd=t+60;
  }
  for(const q of targets){
    const d=dist(p,q);
    const marked=p.marks.get(q)>t&&!(p.markReady.get(q)>t);
    const bonus=(marked?8:0)+(has(p,'S02')&&d<=1.5+1e-8?6:0)+(p.combo===5?3:0);
    contact(hits,p,q,(fury?23:punchDamage)+bonus,marked?'S04':fury?'SU1':'hit');
    if(marked)p.markReady.set(q,t+18);
    if(mark)p.marks.set(q,t+60);
    if(fury||has(p,'S01'))continue;
    const amount=has(p,'S03')&&d>=2.4-1e-8?-Math.min(2,d-2.2):
      has(p,'S02')?1+Math.max(0,Math.min(.5,(3-d)/4)):1;
    queuePunchShove(p,q,a,amount);
  }
  if(targets.length&&p.first){
    if(has(p,'S05')&&!fury){
      p.chainEnd=t+60;
      // Recalculate from the start of the windup, not its release.
      p.ready=started+17;
      p.chainRemainder=-1/3;
    }
    if(p.swing.quick){
      note(p,'S01');
      p.chaseEnd=t+40;
      if(!fury)shift(p,a,.8);
    }
  }
  p.first=false;
  return targets;
}
export function damage(hit,list,cues){
  const [source,p,n,kind,,type]=hit,t=p.now;
  if(kind==='rock'||type==='zone')return n;
  if(immune(p)||p.invulnerable>t){
    hit.miss=true;
    note(p,immune(p)?'T14':'evade');
    return 0;
  }
  const direct=source&&type!=='poison';
  if(direct&&p.parry>t&&p.blocks>0){
    p.blocks--;
    cues?.push({kind:'H07Parry',owner:p.id,start:t,until:t+16,
      guards:p.blocks,angle:direction(p,source)*180/Math.PI});
    return 0;
  }
  let value=n;
  if(p.mode==='guard'){
    if(source&&p.charge>t&&p.stored<3){p.stored++;note(p,'charge',p,p.stored);}
    if(source&&p.iron>t&&p.ironLeft>0){
      const blocked=Math.min(n,p.ironLeft);
      p.ironLeft-=blocked;
      value-=blocked;
      note(p,'S07',p,blocked);
      p.ironHit=t;
      if(t>=p.counterReady)p.counter+=n;
      hit[6]=true;
      if(!value&&!(p.impact&2))p.impact|=1;
    }
    value*=p.augment==='tang'?.85:.6;
  }
  if(source&&p.walls?.some(w=>w.owner===p.id&&w.until>t&&dist(p,w)<2&&dist(source,w)<2))value*=.6;
  if(source&&p.veil>t){
    const ratio=Math.min(.48,.12*(p.poison.get(source)?.count||0));
    if(ratio)note(p,'T09',p,ratio*100);
    value*=1-ratio;
  }
  if(direct&&p.retort>t&&dist(p,source)<=2.4&&!(p.retaliated.get(source)>t)){
    p.retaliated.set(source,t+12);if(!immune(source))note(p,'T08',source);poison(p,source,1,p.extra);
  }
  const scaled=Math.round(value*100)+p.remainder;
  p.remainder=scaled%100;
  value=Math.floor(scaled/100);
  const absorbed=Math.min(p.shield,value);
  p.shield-=absorbed;value-=absorbed;
  if(absorbed){
    if(p.qiLeft)p.qiLeft=Math.max(0,p.qiLeft-absorbed);
    if(p.goldLeft)p.goldLeft=Math.max(0,p.goldLeft-absorbed);
    note(p,'guard',p,absorbed);
  }
  if(absorbed && p.qiGuard && t<p.shieldEnd){
    p.qiGuard.guards=p.shield;
    if(!p.shield)p.qiGuard.until=t;
    cues?.push({kind:'H12Hit',owner:p.id,start:t,until:t+16,guards:p.shield,
      angle:source?Math.round(direction(p,source)*180/Math.PI):180});
  }
  // Expiry, parry and immunity never count as a successful shield absorption.
  if(absorbed && !value && !(p.impact & 2))p.impact |= 1;
  return type==='execute'&&p.hp-value<=p.maxHp*.05?p.hp:value;
}
export function finish(list){
  for(const p of list){
    if(!p.hp||!p.cards.length)continue;
    if(p.counter>=18&&p.now>=p.counterReady)counter(p);
    if(p.regen>=p.now){
      const left=p.regen-p.now;
      if(left<healingTicks&&left%20===0)heal(p,10,'SU2');
    }else if(p.now-p.lastCombat>=80){
      if(++p.regenTicks>=20){heal(p,4,'heal');p.regenTicks=0;}
    }else p.regenTicks=0;
    heal(p,p.recover,has(p,'T12')?'T12':'S10');p.recover=0;
    for(const {q,a,amount} of p.shoves)if(q.hp){
      const origin={x:q.x,y:q.y};
      // Concurrent pulls may have already moved this victim toward the caster.
      const travel=amount<0 ? Math.max(amount,Math.min(0,2.2-dist(p,q))) : amount;
      if(!travel)continue;
      shift(q,a,travel,true);
      if((origin.x!==q.x||origin.y!==q.y)&&(amount<0||amount>1)){
        if(amount<0){
          // One fist per release, reaching the farthest successful pull along its axis.
          const s=p.swing;
          const along=(origin.x-s.x)*Math.cos(a)+(origin.y-s.y)*Math.sin(a);
          s.pull=Math.max(s.pull||5,Math.round(Math.min(along,p.punchSize.r)/5)*5);
        }
        note(p,amount<0?'S03':'S02',q,0,origin);
      }
    }
    p.shoves.length=0;
  }
}
export function record(p,source,n,raw){
  p.received+=n;
  if(!source||!n)return;
  source.lastCombat=p.lastCombat=p.now;
  if(p.augment!=='shaolin'||!p.cards.length)return;
  if(p.mode==='guard'){
    if(!raw&&p.now>=p.counterReady){
      p.counter+=n;
      if(p.tauntBonus&&source.taunt===p&&source.tauntEnd>p.now){
        p.counter+=6;p.tauntBonus=false;
      }
    }
    if(has(p,'S10')){
      const total=(p.guardLossRemainder??0)+n;
      p.guardLossRemainder=total%4;
      const recovery=Math.floor(total/4);
      // Apply the larger half after this tick's damage, never reviving a casualty.
      const delayed=Math.floor(recovery/2);
      p.recover+=recovery-delayed;
      if(delayed)after(p,20,()=>{p.recover+=delayed;});
    }
  }
}
