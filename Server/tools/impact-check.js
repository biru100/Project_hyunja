import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { poisonThreshold, ultimate } from '../src/effects.js';
import { Match, nearby, RULES } from '../src/match.js';
import { serve } from '../src/server.js';

// Replay real server snapshots on a fixed clock to sample effects shorter than a frame broadcast.
function scenario(points, attackers, action) {
  const m = new Match();
  for (const [x,y] of points) {
    const p = m.join({nickname:'현자' + (m.players.length+1)});
    const sword = attackers.includes(p.id);
    Object.assign(p,{x,y,mode:sword?'attack':'guard',augment:sword?'hwasan':'shaolin',ready:sword?0:100});
  }
  m.step();
  m.step();
  const warning = m.snapshot();
  for (const p of m.players) p.mode = 'attack';
  if (action === 'miss') m.players[1].x = 380;
  if (action === 'move') m.choose(m.players[1],{type:'choose',mode:'evade',seq:1});
  m.step();
  m.step();
  return [warning, m.snapshot()];
}

function otherSect(augment) {
  // Trigger the detonation on the third spray, before the first club hit.
  const m = new Match({random:()=>.5});
  const caster = Object.assign(m.join(), {x:480,y:300,augment});
  const target = Object.assign(m.join(), {x:540,y:300,ready:100,
    augment:augment==='shaolin'?'tang':'hwasan',mode:augment==='shaolin'?'attack':'guard'});
  if(augment==='tang') caster.poison.set(target,{count:poisonThreshold-3,until:30});
  const release = augment === 'shaolin' ? 7 : 25;
  while (m.tick < release-1) m.step();
  const setup = m.snapshot();
  assert.equal(setup.hits.length,0);
  m.step();
  return [setup,m.snapshot()];
}

// Use the normal six-card path. The second fighter stays in range without attacking.
function cardAttack(augment) {
  const cards = {
    hwasan:'H02 H04 H09 H10 H13 HU1', shaolin:'S02 S04 S07 S10 S13 SU1', tang:'T02 T04 T07 T10 T13 TU1'
  };
  const m = new Match({random:()=>.5});
  Object.assign(m.join(), {x:480,y:300,augment,cards:cards[augment].split(' ')});
  Object.assign(m.join(), {x:augment==='hwasan'?432:528,y:300,augment:'shaolin',cards:cards.shaolin.split(' '),ready:100});
  const states = [m.snapshot()];
  m.step();
  states.push(m.snapshot());
  if (augment==='shaolin') {
    while (m.tick<5) m.step();
    assert.equal(m.tickHits[0].damage,33); // S02 at close range
    states.push(m.snapshot());
  }
  return states;
}

function cardView(states) {
  const {encodeFrame,decodeFrame} = globalThis.battleFrame;
  const names = Object.fromEntries(states[0].players.map(p=>[p.id,p.nickname]));
  return view(states,1).map(s=>decodeFrame(encodeFrame(s,s.players.find(p=>p.id===1),RULES),RULES,s,names));
}

const fan = scenario([[480,300],[535,300],[490,234],[490,366],[415,300]], [1]);
// The four attackers are hidden by the 12-neighbour limit and the log keeps just three hits.
const group = scenario([[480,300],[420,300],[540,300],[480,240],[480,360],
  ...Array(145).fill([480,300])], [2,3,4,5]);
const miss = scenario([[480,300],[535,300]], [1], 'miss');
const moving = scenario([[480,300],[535,300]], [1], 'move');

function view(states, id, watching = 0) {
  return states.map(state => {
    const self = id ? state.players.find(p=>p.id === id) : {watching};
    return {...nearby(state,self), selfId:id};
  });
}

async function checkHealth(page,state) {
  const samples=await page.evaluate(state=>{
    frame=null;
    let now=0;
    performance.now=()=>now;
    const id=state.selfId||1;
    const actor=state.players.find(p=>p.id===id);
    actor.hp=rules.maxHp;
    update(structuredClone(state));
    const paints=[];
    const rect=ctx.fillRect;
    ctx.fillRect=function(x,y,w,h){
      if(h<=6) paints.push(this.fillStyle);
      rect.call(this,x,y,w,h);
    };
    function step(hp,damage,impact,events) {
      now+=50;
      state.tick++;
      Object.assign(actor,{hp,impact});
      if(!wall) actor.healthEvents=events;
      state.hits=damage.map((amount,i)=>({id:i+1,tick:state.tick,from:2,to:id,damage:amount,hp}));
      paints.length=0;
      update(structuredClone(state));
      const bar=healthBars.get(id);
      return {from:bar?.from,heavy:bar?.heavy,healed:bar?.healed,
        yellow:paints.includes('#ffda55'),red:paints.includes('#ff4658'),green:paints.includes('#baff76'),
        width:wall?null:parseFloat($('health').style.width),low:track?.classList.contains('critical'),
        tail:wall?null:parseFloat($('healthTrail').style.width)};
    }
    const shield=step(300,[],1,0);
    const first=step(264,[36],2,0),second=step(228,[36],2,0);
    const heal=step(258,[],0,2);
    const big=step(198,[30,30],2,1);
    now+=25;
    draw();
    const shake=track?.style.transform;
    const low=step(60,[138],2,1);
    const above=step(61,[],0,2);
    const dead=step(0,[61],2,1);
    now+=150;
    draw();
    ctx.fillRect=rect;
    return {shield,first,second,heal,big,shake,low,above,dead,expired:!healthBars.get(id)};
  },state);
  const {shield,first,second,heal,big,shake,low,above,dead,expired}=samples;
  assert.equal(shield.from,undefined);
  assert.ok(first.yellow && second.yellow && !second.heavy && second.from===300);
  assert.ok(heal.healed && heal.green && !heal.yellow);
  assert.ok(big.heavy && low.red && !above.red && !dead.yellow && expired);
  if(state.selfId) {
    assert.equal(second.width,76);
    assert.equal(second.tail,100);
    assert.equal(heal.tail,0);
    assert.ok(shake && low.low && !above.low && dead.width===0);
  }
}

async function inspect(page, states, capture = false) {
  await page.evaluate(([before,after]) => {
    frame = null;
    let time = 0;
    performance.now = () => time;
    window.paint = ms => {
      time = ms;
      let offset, warnings = 0;
      const arc = ctx.arc;
      ctx.arc = function(x,y,r,start,end) {
        if (Math.abs((end-start)*180/Math.PI - 170) < 0.001) warnings++;
        arc.apply(this,arguments);
      };
      const fill = ctx.fillRect;
      ctx.fillRect = function(...args) {
        if (!offset) {
          const t = this.getTransform();
          offset = [t.e/t.a,t.f/t.d];
        }
        fill.apply(this,args);
      };
      try {
        if (ms === 0) update(before);
        else if (ms === 100 || ms === 450) update(after);
        else draw();
      } finally {
        ctx.arc = arc;
        ctx.fillRect = fill;
      }
      return {shake:shake?.strength ?? 0, slashes:slashes.length, impacts:impacts.size,
        offset, warnings, buttons:buttons.map(b=>b.getBoundingClientRect().top)};
    };
    paint(0);
    if (!wall && awaitingEntrance) $('previewArena').click();
  }, states);
  await page.waitForFunction(()=>canvas.width>0 && canvas.clientWidth>0);
  const before = await page.evaluate(()=>paint(25));
  assert.deepEqual([before.shake,before.slashes,before.impacts],[0,0,0]);
  assert.equal(before.warnings,states[0].swings.filter(s=>!s.thrust).length);
  if (capture) await page.screenshot({path:'../Logs/browser/warning.png'});
  const at = await page.evaluate(()=>paint(100));
  assert.equal(at.warnings,0);
  assert.deepEqual(at.buttons,before.buttons);
  // Canvas stores transform components with single-precision rounding.
  assert.ok(Math.abs(at.offset[0] - 3*at.shake) < 1e-5);
  assert.equal(at.offset[1],0);
  if (capture) await page.screenshot({path:'../Logs/browser/strike.png'});
  assert.equal((await page.evaluate(()=>paint(149))).impacts,at.impacts);
  const release = await page.evaluate(()=>paint(150));
  assert.equal(release.impacts,at.impacts); // rebound is still running
  assert.equal(release.shake,at.shake);
  const rest = await page.evaluate(()=>paint(200));
  assert.deepEqual(rest.offset,[0,0]);
  assert.equal(rest.shake,0);
  assert.equal(rest.slashes,at.slashes);
  assert.equal((await page.evaluate(()=>paint(319))).impacts,at.impacts);
  assert.equal((await page.evaluate(()=>paint(320))).impacts,0);
  for (const ms of [400,450]) {
    const end = await page.evaluate(t=>paint(t),ms);
    assert.deepEqual([end.shake,end.slashes,end.impacts],[0,0,0]);
  }
  return [at.slashes,at.impacts,at.shake];
}

// Sample what was actually drawn, including the sprite transform, not the health bar.
async function checkRebound(page, state, own) {
  const {samples,tiers} = await page.evaluate(state=>{
    frame = null;
    let clock = 0;
    performance.now = () => clock;
    update(state);
    const next = structuredClone(state);
    next.tick += 2;
    const victim = next.players.find(p=>p.id===2);
    victim.impact = 6; // shield, then health damage
    victim.hp -= 4;
    const original = lighting.sprite;
    const draws = [];
    let time;
    lighting.sprite = function(c,layers,pose,at,x,y,size,flash) {
      original.apply(this,arguments);
      if (at.x !== victim.x || at.y !== victim.y) return;
      const t = c.getTransform(), dpr = canvas.width/canvas.clientWidth;
      const center = t.transformPoint(new DOMPoint(x+size/2,y+size/2));
      const pixels = c.getImageData(Math.round(center.x)-24,Math.round(center.y)-24,48,48).data;
      let tinted = 0, ink = 0;
      for (let i=0;i<pixels.length;i+=4) {
        if (pixels[i]===33 && pixels[i+1]===27 && pixels[i+2]===43) ink++;
        if (pixels[i]===(flash===1?141:255) && pixels[i+1]===(flash===1?229:255) && pixels[i+2]===255) tinted++;
      }
      draws.push({time,flash:flash||0,sx:Math.abs(t.a)/dpr,sy:t.d/dpr,tinted,ink});
    };
    const tiers = [];
    let samples;
    try {
      for (time of [0,31,32,50,81,82,170,270,280,290]) {
        clock = 100+time;
        if (time===0 || time===280) update(next);
        else if (time===290) {
          const overlapping=structuredClone(next);
          overlapping.tick++;
          overlapping.players.find(p=>p.id===2).impact=8; // already displayed
          update(overlapping);
        } else draw();
      }
      samples = draws.splice(0);
      if (!wall && state.selfId===2) for (const loss of [6,7,15,16,29,30]) {
        frame = null;
        update(state);
        victim.hp = state.players.find(p=>p.id===2).hp - loss;
        victim.impact = 2;
        clock += 100;
        update(next);
        const {sx,sy} = draws.at(-1);
        tiers.push([glide.get(2).hold,Math.round(100*sx),Math.round(100*sy)]);
      }
    } finally { lighting.sprite=original; }
    return {samples,tiers};
  },state);
  if (own) assert.deepEqual(tiers,[[40,112,88],[55,118,82],[55,118,82],[70,123,77],[70,123,77],[85,128,72]]);
  assert.deepEqual(samples.map(d=>d.flash),[1,1,0,2,2,0,0,0,0,0]);
  for (const d of samples.filter(d=>d.flash)) assert.ok(d.tinted>15 && d.ink>10,JSON.stringify(d));
  const strength = own ? 1 : .5;
  for (const [i,x,y] of [[0,.08,-.08],[3,.12,-.12],[6,-.06,.09],[7,0,0]]) {
    assert.ok(Math.abs(samples[i].sx-1-x*strength)<.002 && Math.abs(samples[i].sy-1-y*strength)<.002,
      JSON.stringify(samples[i]));
  }
}

// Drive the phone decoder and the public JSON renderer with the same positions.
// Measure the actor's actual transform, not just the target in the packet.
async function checkTravel(page,phone) {
  const m=new Match();
  for(const x of [500,580]) Object.assign(m.join(),{x,y:450,augment:'shaolin',ready:999});
  const baseline=m.snapshot();
  const result=await page.evaluate(base=>{
    let now=0, angle;
    performance.now=()=>now;
    const sprite=lighting.sprite;
    lighting.sprite=function(c,row,index,at,...args){
      if (at.x>=500 && at.x<570) {
        const t=c.getTransform();
        angle=t.c===0 ? 0 : Math.atan2(-t.c,t.d)*180/Math.PI;
      }
      return sprite.call(this,c,row,index,at,...args);
    };
    const send=state=>{
      if (wall) return update(state);
      const self=state.players.find(p=>p.id===1);
      const bytes=globalThis.battleFrame.encodeFrame(state,self,rules);
      update(decodeFrame(bytes,rules,state,{}));
    };
    const set=(time,tick,x,knockback=0,extras={})=>{
      now=time;
      const state=structuredClone(base);
      state.tick=tick;
      Object.assign(state.players.find(p=>p.id===1),{x,knockback});
      send(Object.assign(state,extras));
    };
    const sample=time=>{
      now=time; angle=null; draw();
      return [position(frame.players.find(p=>p.id===1)).x,angle];
    };
    try {
      frame=null;
      set(0,2,500);
      sizeMap(); // The phone canvas was hidden until this first battle state.
      set(100,4,510);
      const run=sample(200);
      set(200,6,510);
      const stop=sample(250), settled=sample(300);
      set(300,8,520);
      set(400,10,510);
      const turn=[sample(440),sample(500)];
      set(500,12,546,2);
      const push=[sample(516),sample(540)];
      set(550,12,546,2);
      push.push(sample(560),sample(580),sample(600));
      set(600,13,541,2);
      const overlap=sample(650);
      const pull=structuredClone(base);
      pull.tick=15;
      pull.players.find(p=>p.id===2).x=400; // pull toward the attacker on the left
      const actor=pull.players.find(p=>p.id===1);
      Object.assign(actor,{x:505,hp:273,knockback:1,impact:2});
      pull.hits=[{id:1,tick:15,to:1,from:2,damage:27,hp:273}];
      now=700;send(pull);
      const hit=[sample(716),sample(760),sample(800)];
      if (impactPose(impacts.get(1),716).x!==0) throw new Error('recoil opposes pull');
      set(800,17,555,0,{walls:[{x:555,y:450,owner:1,until:97}]});
      const landing=sample(800);
      set(900,19,505,1,{watching:2});
      const cut=sample(900);
      frame=null;
      set(910,19,550,1);
      const rejoin=sample(910);
      set(1010,21,555);
      set(1110,23,560);
      return {run,stop,settled,turn,push,overlap,hit,landing,cut,rejoin,slow:sample(1160)};
    } finally { lighting.sprite=sprite; }
  },phone?cardView([baseline])[0]:baseline);
  const {run,stop,settled,turn,push,overlap,hit,landing,cut,rejoin}=result;
  assert.ok(run[1]>3.9 && run[1]<4.1 && stop[1]>run[1] && stop[0]===510,JSON.stringify(result));
  assert.deepEqual(settled,[510,0]);
  assert.ok(Math.abs(result.slow[1]-2)<.01,'a slow, steady stride must not brake each packet');
  assert.ok(turn[0][1]>4 && turn[1][1]<-3.9);
  const xs=push.map(([x])=>x);
  assert.equal(xs[0],510);
  assert.equal(xs[4],546);
  const steps=xs.slice(1).map((x,i)=>x-xs[i]);
  assert.ok(steps.every((d,i)=>d>0 && (!i || d<steps[i-1])),JSON.stringify(xs));
  assert.equal(overlap[0],543.5);
  assert.ok(hit[0][0]===541 && hit[1][0]<523 && hit[2][0]===505,JSON.stringify(hit));
  assert.deepEqual([landing,cut,rejoin],[[555,0],[505,0],[550,0]]);
}

// Read the sprite's foot pivot and local axes on the phone. The camera stays on the caster.
async function checkMotion(page, states, expected) {
  const poses = await page.evaluate(([states,times])=>{
    frame = null;
    let now = 0, pose;
    performance.now = ()=>now;
    update(states[0]);
    const original = lighting.sprite;
    lighting.sprite = function(c,row,index,at,x,y,size) {
      original.apply(this,arguments);
      if (Math.abs(at.x-480)>10) return;
      const t = c.getTransform(), dpr = canvas.width/canvas.clientWidth;
      // Transform around the same unsnapped pivot as the renderer. Rounding the
      // sprite rectangle can otherwise move this point by up to .75 device px.
      const scale=personalScale(canvas.clientWidth,canvas.clientHeight,1,frame.players,false);
      const radius=Math.max(12,Math.min(24,scale*18));
      const foot = t.transformPoint(new DOMPoint(canvas.clientWidth/2,canvas.clientHeight/2+radius*.875));
      pose = [foot.x/dpr-canvas.clientWidth/2,Math.atan2(-t.c,t.d)*180/Math.PI,
        Math.sign(t.a)*Math.hypot(t.a,t.b)/dpr,Math.hypot(t.c,t.d)/dpr];
    };
    try {
      if (states.length===3) { now=100; update(states[1]); }
      return times.map(ms=>{
        now = (states.length===3 ? 400 : 100) + ms;
        pose = null;
        if (ms===0) update(states.at(-1));
        else draw();
        return pose;
      });
    } finally { lighting.sprite = original; }
  },[cardView(states),expected.map(row=>row[0])]);
  for (const [i,[ms,dx,angle,sx,sy]] of expected.entries()) {
    const [x,a,w,h] = poses[i];
    assert.ok(Math.abs(x-dx)<.6 && Math.abs(a-angle)<.1 &&
      Math.abs(w-sx)<.01 && Math.abs(h-sy)<.01,JSON.stringify({ms,expected:expected[i],actual:poses[i]}));
  }
}

// Sample real draws at all four frame boundaries. Duplicate packets, spectator
// changes and the initial snapshot must not replay a previous cut.
async function checkSectFrames(page, phone) {
  for (const [augment,base,count] of [['tang',16,4],['shaolin',20,3]]) {
    for (let hair=0;hair<count;hair++) {
      const fan = augment==='tang';
      const m = new Match({random:()=>.5});
      const cards = fan ? 'T02 T04 T07 T10 T13 TU3' : 'S01 S05 S08 S11 S15 SU1';
      const burst = fan && hair===3;
      const adjacent = fan && hair===2;
      const mode = burst || adjacent ? 'attack' : fan ? 'evade' : hair===2 ? 'guard' : 'attack';
      const actor=Object.assign(m.join(),{x:480,y:300,augment,hair,cards:cards.split(' '),mode});
      if(burst) actor.ready=100;
      Object.assign(m.join(),{x:516,y:300,augment:'hwasan',ready:100});
      if(mode==='guard') for(let i=0;i<5;i++)m.step();
      if(burst){
        m.step();
        assert.equal(ultimate(actor,m.tick,m.players),'applied');
        for(let i=0;i<12;i++)m.step();
      }
      const states=[m.snapshot()];
      m.step();
      if(adjacent){
        m.choose(actor,{type:'choose',mode:'evade',seq:1});
        m.step();
        assert.equal(actor.actionMask,3);
      }
      states.push(m.snapshot());
      const repeat = adjacent; // S05 grants attack speed, never a second punch.
      const duration = repeat ? 150 : fan ? 250 : 280;
      const result=await page.evaluate(([states,duration,repeat,base])=>{
        let now=0, pose;
        performance.now=()=>now;
        frame=null;
        update(states[0]);
        const original=lighting.sprite;
        lighting.sprite=function(ctx,row,index) {
          if(row>=base) pose=[row,index,ctx.globalAlpha];
          original.apply(this,arguments);
        };
        const samples=[];
        try {
          for(let i=0;i<=(repeat?8:4);i++){
            now=100+i*duration/4;
            if(i===0 || i===2) update(states[1]);
            pose=null;
            draw();
            samples.push(pose);
          }
          return samples;
        } finally { lighting.sprite=original; }
      },[phone?cardView(states):states,duration,repeat,base]);
      assert.deepEqual(result,[...Array.from({length:repeat?8:4},(_,i)=>[base+hair,i%4,fan ? .45 : 1]),null]);
    }
  }
}

async function checkSwordFrames(page, phone) {
  for (const hair of [0,1,2,3]) {
    const m = new Match({random:()=>.5});
    const right = hair%2 === 1;
    const p = Object.assign(m.join(), {x:480,y:350,augment:'hwasan',hair,
      cards:'H02 H04 H09 H10 H14 HU1'.split(' '),mode:hair===3?'evade':'attack'});
    Object.assign(m.join(), {x:right?528:432,y:350,augment:'shaolin',ready:100});
    const pair = [m.snapshot()];
    m.step();
    pair.push(m.snapshot());
    const duration = hair===3 ? 400 : 100;
    const samples = await page.evaluate(([states,duration])=>{
      let now = 0;
      performance.now = ()=>now;
      frame = null;
      update(states[0]);
      const original = lighting.sprite;
      let pose;
      lighting.sprite = function(c,row,index,at,x,y,size,flash,flip) {
        if (row>=12 || (row>=3 && row<=6)) pose = [row,index,!!flip];
        original.apply(this,arguments);
      };
      try {
        const result = [];
        for (let i=0;i<=4;i++) {
          now = 100 + i*duration/4;
          pose = null;
          if (i===0 || i===2) update(states[1]);
          draw();
          result.push(pose);
        }
        frame = null;
        update(states[1]);
        result.push(attackPoses.size);
        update({...states[0],watching:2});
        update({...states[1],watching:0});
        result.push(attackPoses.size);
        return result;
      } finally { lighting.sprite = original; }
    },[phone ? cardView(pair) : pair,duration]);
    assert.deepEqual(samples,[
      ...[0,1,2,3].map(index=>[12+hair,index,right]),
      [3+hair,m.walkFrame(p),right],0,0
    ]);
  }
}

// The triple repeats the sword frames while keeping the original body lunge.
async function checkPlum(page, phone) {
  const m = new Match({random:()=>.5});
  Object.assign(m.join({nickname:'매화'}),{x:440,y:350,augment:'hwasan',count:3,
    cards:'H02 H04 H09 H10 H15 HU1'.split(' ')});
  Object.assign(m.join({nickname:'소림'}),{x:490,y:350,augment:'shaolin',ready:100});
  const states = [m.snapshot()];
  for (let i=1;i<=5;i++) {
    m.step();
    if (i%2) states.push(m.snapshot());
  }
  for (const state of states) state.spectators = 0;
  const result = await page.evaluate(states=>{
    let now = 0;
    performance.now = ()=>now;
    frame = null;
    update(states[0]);
    now = 100;
    update(states[1]);
    const motion = attacks.get(1);
    now = 200;
    update(states[2]);
    const sameMotion = !!motion && motion === attacks.get(1);
    now = 300;
    update(states[3]);
    update(states[3]);
    const sequence = slashes.map(s=>!!s.strong);
    frame = null;
    update(states[0]);
    now = 600;
    update(states[3]);
    const drawn = [];
    const original = ctx.drawImage;
    ctx.drawImage = function(sheet,...args) {
      if (sheet === attack || sheet === attackStrong) drawn.push(sheet === attackStrong);
      original.call(this,sheet,...args);
    };
    try { draw(); } finally { ctx.drawImage = original; }
    now += 65;
    draw();
    return {sameMotion,sequence,drawn};
  },phone ? cardView(states) : states);
  const expected = [false,true,false];
  assert.deepEqual(result,{sameMotion:true,sequence:expected,drawn:expected});
  await page.screenshot({path:'../Logs/browser/plum-'+(phone?'phone':'wall')+'.png'});
}

function forceStates(n,side=1) {
  const m=new Match({random:()=>.5});
  const p=Object.assign(m.join({nickname:'매화'}),{x:690,y:450,ready:999,mode:'guard',augment:'hwasan',
    cards:'H03 H04 H09 H10 H15 HU1'.split(' ')});
  const q=Object.assign(m.join({nickname:'소림'}),{x:690+side*64,y:450,ready:999,augment:'shaolin'});
  const states=[];
  for(let t=1;t<=62;t++){
    if([3,13].slice(0,n-1).includes(t))q.extra.push([q,p,5]);
    if(t===37){
      m.choose(p,{type:'choose',mode:'attack',seq:1});
      Object.assign(p,{first:false,count:4,ready:0});
      q.x=p.x+side*54;
      q.y=p.y;
    }
    m.step();
    if(t===37)p.ready=999;
    if([1,3,13,23,36,37,40,45,62].includes(t))states.push(structuredClone({...m.snapshot(),spectators:0}));
  }
  return states;
}

async function checkForce(page,phone) {
  for(const n of [1,2,3]){
    const states=forceStates(n,n===2?-1:1);
    assert.deepEqual(states[4].players[0].force,n);
    assert.ok(states[5].swings[0].strong);
    assert.equal(states[5].swings[0].force,n);
    if(!phone && n===3)await writeFile('../Logs/browser/force.json',JSON.stringify(states));
    const views=phone?cardView(states):states;
    await page.evaluate(states=>{
      frame=null;
      let now=0;
      performance.now=()=>now;
      window.forceSample=(index,time,cut=false)=>{
        const state=states[index];
        now=time??state.tick*rules.tickMs;
        if(cut)frame=null;
        update(state);
        const draws=[];
        const original=ctx.drawImage;
        ctx.drawImage=function(image,x,y,w,h,...rest){
          if(image===attack||image===attackStrong)draws.push('base');
          for(const key of ['forceStack','forceCombo']){
            const s=skills[key];
            if(image===s.image)draws.push([key,y/h*s.columns+x/w,Math.sign(ctx.getTransform().a)]);
          }
          original.call(this,image,x,y,w,h,...rest);
        };
        try{draw();}finally{ctx.drawImage=original;}
        return draws;
      };
    },views);
    const sample=(...args)=>page.evaluate(a=>forceSample(...a),args);
    assert.deepEqual(await sample(0),[['forceStack',19,1]]);
    for(let i=1;i<=3;i++)assert.equal((await sample(i)).length,Math.min(i+1,n));
    const full=Array.from({length:n},(_,i)=>['forceStack',20*i+19,1]);
    assert.deepEqual(await sample(4),full);
    const capture=key=>page.screenshot({path:'../Logs/browser/force-'+key+'-'+(phone?'phone':'wall')+'.png'});
    if(n===3)await capture('stack');
    const combo=i=>[['forceCombo',(n-1)*33+i,n===2?1:-1]];
    assert.deepEqual(await sample(5),combo(0));
    assert.deepEqual(await sample(6),combo(4));
    assert.deepEqual(await sample(6,2100),combo(7));
    if(n===3)await capture('combo');
    assert.deepEqual(await sample(7),combo(12)); // Server no longer includes the swing.
    assert.deepEqual(await sample(8),[]);
    assert.deepEqual(await sample(4,null,true),full);
    assert.deepEqual(await sample(6,null,true),[]);
  }
}

// Stress the visible roster independently of the server's hit log and the
// live load probe. Every fighter releases three stacks in the same tick.
async function checkForceCrowd(wall,phone) {
  const m=new Match({fullRoster:true});
  m.fillWithBots();
  for (const p of m.players)
    Object.assign(p,{augment:'hwasan',mode:'guard',charged:80,stored:3});
  m.tick=20;
  const before={...m.snapshot(),spectators:0};
  m.tick++;
  for(const p of m.players) {
    p.stored=0;
    p.blades.push({from:p.id,tick:m.tick,x:Math.round(p.x),y:Math.round(p.y),angle:0,reach:72,width:36,force:3});
  }
  const after={...m.snapshot(),spectators:0};
  const local=cardView([before,after]);
  for (const [page,states] of [[wall,[before,after]],[phone,local]]) {
    const counts=await page.evaluate(([held,released])=>{
      frame=null;
      let now=1000;
      performance.now=()=>now;
      function count(state){
        update(state);
        let marks=0,combos=0;
        const original=ctx.drawImage;
        ctx.drawImage=function(sheet,...rest){
          if(sheet===skills.forceStack.image)marks++;
          if(sheet===skills.forceCombo.image)combos++;
          original.call(this,sheet,...rest);
        };
        try{draw();}finally{ctx.drawImage=original;}
        return [marks,combos,slashes.length];
      }
      const start=count(held);
      now+=50;
      count(released);
      now+=150;
      const repeated=count(released);
      now+=1100;
      return [start,repeated,count(released)];
    },states);
    const [held,released]=states;
    assert.deepEqual(counts,[[held.players.length*3,0,0],[0,released.swings.length,0],[0,0,0]]);
  }
}

const game = await serve({port:0,screenPort:0});
let browser;
try {
  await mkdir('../Logs/browser',{recursive:true});
  browser = await chromium.launch({channel:process.env.BROWSER || 'chrome'});
  const wall = await browser.newPage({viewport:{width:1440,height:900}});
  const phone = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await wall.goto(game.screen.replace('ws:', 'http:').replace('/screen','/'));
  await phone.goto(game.url);
  for (const page of [wall,phone]) {
    await page.waitForFunction(()=>frame && rules && background.naturalWidth && characters.naturalWidth && attack.naturalHeight && attackStrong.naturalHeight && thrust.naturalHeight &&
      skills.forceCombo.image.naturalWidth && skills.forceStack.image.naturalWidth);
    await page.evaluate(()=>{ ws.onmessage = null; });
  }
  await checkTravel(wall,false);
  await checkTravel(phone,true);
  await checkHealth(wall,fan[0]);
  await checkHealth(phone,view(fan,1)[0]);
  await checkSectFrames(wall,false);
  await checkSectFrames(phone,true);
  await checkSwordFrames(wall,false);
  await checkSwordFrames(phone,true);
  await checkPlum(wall,false);
  await checkPlum(phone,true);
  await checkForce(wall,false);
  await checkForce(phone,true);
  await checkForceCrowd(wall,phone);
  assert.deepEqual(await inspect(wall,fan),[1,3,0]);
  assert.deepEqual(await inspect(phone,view(fan,1)),[1,3,0]);
  assert.deepEqual(await inspect(phone,view(fan,2),true),[1,3,1.1]);
  assert.deepEqual(await inspect(phone,view(fan,0,2)),[1,3,0]);
  assert.deepEqual(await inspect(phone,view(miss,1)),[1,0,0]);
  await checkRebound(phone,view(fan,2)[0],true);
  await checkRebound(phone,view(fan,1)[0],false);
  await checkRebound(wall,fan[0],false);
  const movingView = view(moving,2);
  assert.deepEqual(await inspect(phone,movingView),[1,1,1.1]);
  const positions = await phone.evaluate(([before,after])=>{
    let now = 0;
    performance.now = () => now;
    frame = null;
    update(before);
    now = 100;
    update(after);
    const victim = frame.players.find(p=>p.id===2);
    return [100,139,170,200].map(ms=>{
      now = ms;
      return position(victim).x;
    });
  },movingView);
  assert.deepEqual(positions,[535,535,541,547]);
  // Shaolin deals 27, guarded Tang deals 14. Neither should create a sword blade.
  assert.deepEqual(await inspect(phone,view(otherSect('shaolin'),2)),[0,1,2]);
  assert.deepEqual(await inspect(phone,view(otherSect('tang'),2)),[0,1,1.7]);
  const punch = cardAttack('shaolin');
  await checkMotion(phone,cardAttack('hwasan'),[[0,0,0,1,1],[40,-4,-8,1,1],[90,2,4,1,1],[180,0,0,1,1]]);
  await checkMotion(phone,punch,[[-1,-3,0,-1,.9],[0,-3,0,-1,.9],[50,6,10,-1,1],[130,-3,-5,-1,1],[280,0,0,-1,1]]);
  await checkMotion(phone,cardAttack('tang'),[[0,0,0,1,1],[50,0,0,.92,.92],[130,0,0,1.1,1.1],[250,0,0,1,1]]);
  // Compare actual world lengths on the first cast frame, through extension and expiry.
  for (const page of [phone,wall]) for (const cards of [false,true]) {
    const pair = cards ? punch : otherSect('shaolin');
    const frames = page===wall ? pair : cards ? cardView(pair) : view(pair,1);
    const state = cards ? frames.at(-1) : frames[0];
    const {widths,light} = await page.evaluate(state=>{
      let time = 0;
      performance.now = () => time;
      frame = null;
      update(state);
      const original = ctx.drawImage;
      let scale, light;
      const widths = [];
      ctx.drawImage = function(image,...args) {
        if (image === background) scale = args[2]/rules.width;
        if (image === thrust) widths.push(args[6]/scale);
        original.call(this,image,...args);
      };
      try {
        draw();
        const tip = lighting.lights.findLast(l=>l.colour===gold);
        const swing = state.swings[0];
        light = tip && Math.hypot(tip.x-swing.x,tip.y-swing.y);
        for (time of [50,100,150,400-(state.tick-swing.tick)*rules.tickMs]) draw();
        update(state); // A repeated snapshot must not restart the effect.
      } finally { ctx.drawImage = original; }
      return {widths,light};
    },state);
    const expected = cards ? [108,108,108,108] : [110/3,220/3,110,110];
    assert.equal(widths.length,expected.length);
    assert.ok(Math.abs(light-expected[0])<1e-5);
    assert.ok(widths.every((w,i)=>Math.abs(w-expected[i])<1e-5),JSON.stringify(widths));
    await page.evaluate(()=>{ performance.now=()=>100; draw(); });
    await page.screenshot({path:'../Logs/browser/thrust-'+(cards?'cards-':'')+(page===phone?'phone':'wall')+'.png'});
  }
  const crowded = view(group,150);
  assert.equal(crowded[1].hits.length,3);
  assert.equal(crowded[1].players.length,13);
  assert.ok(crowded[1].swings.every(s=>!crowded[1].players.some(p=>p.id===s.from)));
  assert.deepEqual(await inspect(phone,crowded),[4,13,2]);
  assert.deepEqual(await phone.evaluate(()=>[2,5,10,20,300].map(shakeStrength)),[0.5,1,1.5,2,2]);
  const [previous, current] = view(fan,2);
  const watch = view(fan,0,3)[1];
  const baseline = await phone.evaluate(({previous,current,watch})=>{
    frame = null;
    update(current);
    const first = [slashes.length,impacts.size,shake];
    update(previous);
    update(current);
    update(watch);
    return [...first, slashes.length,impacts.size,shake];
  },{previous,current,watch});
  assert.deepEqual(baseline,[0,0,null,0,0,null]);
  console.log('H09 stacks, 150 concurrent combos, card and no-card attacks, sect motion, miss, victim-only shake, shield and white pixels with ink, four hit strengths, bounded rebound, grouped damage, repeat, reconnect and cut passed');
} finally {
  await browser?.close();
  game.close();
}
