// Catalogue smoke test. Match generates every signal. Only starting positions,
// timers, stacks and incoming attacks are fixtures. See skill-vfx-check for atlas timing.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { cards,choices } from '../src/cards.js';
import { ultimate,privateState } from '../src/effects.js';
import { Match,nearby,RULES } from '../src/match.js';
import { phoneSession } from '../src/phone-session.js';
import { serve } from '../src/server.js';

const clips=[], verified=new Set();
function replay(ids,mode,ticks,check,{distance=48,move=false,hit=0,stack=0,second=false,wall=false,back=false}={}){
  const m=new Match({random:()=>.5});
  const p=Object.assign(m.join(),{x:600,y:450,hp:220,root:move?0:100,augment:cards.find(c=>c.id===ids.slice(0,3)).sect});
  for(let round=1;round<=6;round++){
    const list=choices(p,round);
    p.cards.push((list.find(c=>ids.split(' ').includes(c.id))||list[0]).id);
  }
  const enemy=x=>Object.assign(m.join(),{x,y:450,root:100,ready:999,augment:'shaolin'});
  const q=enemy(p.x+distance);
  if(second)enemy(q.x+36);
  if(wall)m.walls.push({owner:p.id,x:p.x,y:p.y,until:100});
  if(stack)p.poison.set(q,{count:stack,until:60});
  if(hit)q.extra.push([q,p,hit]);
  if(mode==='attack')p.mode='guard';
  if(mode==='guard'||(mode==='ultimate'&&p.cards[5]!=='TU2'))p.ready=999;
  p.skillCasts=[];
  m.tick=20;
  const frames=[];
  const {protocol,frameHistory,decodeFrame}=globalThis.battleFrame;
  // Exercise the production phone projection, including its history and filtering.
  const history=frameHistory(protocol), session=phoneSession({room:{match:m,started:true}});
  let phone,names;
  const ws={member:{player:p},protocol,readyState:1,frameHistory:frameHistory(protocol),send(data){
    if(typeof data==='string'){
      const message=JSON.parse(data);
      if(message.type==='names')names=message.names;
    }
    else phone=decodeFrame(data,RULES,JSON.parse(this.info),names,true,history);
  }};
  function capture(){
    const state=structuredClone({...m.snapshot(),spectators:0});
    session.sendView(ws,state,{...nearby(state,p),...privateState(p),cards:p.cards,selfId:p.id});
    assert.equal(phone.tick,state.tick);
    assert.equal(phone.players.find(v=>v.id===p.id).hp,p.hp);
    frames.push([state,phone]);
  }
  capture();
  const choose=mode=>assert.equal(m.choose(p,{type:'choose',mode,seq:p.seq+1}),'applied');
  if(mode==='ultimate')assert.equal(ultimate(p,m.tick,m.players),'applied');
  else if(mode)choose(mode);
  for(let i=1;i<=ticks;i++){
    if(i===21&&back){p.ready=0;choose('attack');}
    m.step();
    if(i%2===0)capture();
  }
  const both=fn=>frames.some(([state,phone])=>fn(state)&&fn(phone));
  const cue=kind=>both(s=>s.cues.some(c=>c.kind===kind));
  const event=kind=>both(s=>s.feedback.some(e=>e.owner===p.id&&e.kind===kind));
  const swing=test=>both(s=>s.swings.some(v=>v.from===p.id&&test(v)));
  const checks=check({p,q,m,both,cue,event,swing});
  if(mode)assert.ok(frames.some(([,view])=>view.skillCasts?.includes(['attack','guard','evade','ultimate'].indexOf(mode))),ids+' missing phone cast');
  for(const [id,ok] of Object.entries(checks)){
    assert.ok(p.cards.includes(id)||id===p.augment,id+' unavailable for '+p.cards);
    assert.ok(!verified.has(id),'Repeated claim for '+id);
    assert.ok(ok,id+' missing result in '+p.cards);
    verified.add(id);
  }
  clips.push({id:Object.keys(checks).join(' '),frames});
}

replay('H02',null,2,({swing,q})=>({hwasan:swing(s=>!s.strong)&&q.hp===294}));
replay('S01',null,6,({swing,q})=>({shaolin:swing(s=>s.thrust&&!s.quick)&&q.hp===273}));
replay('T02',null,2,({both,q,p})=>({tang:both(s=>s.players[0].spraying)&&p.poison.get(q)?.count===1}));
replay('H01','attack',2,({p,q,event})=>({H01:event('H01')&&p.x>q.x}));
replay('H02 H04','attack',8,({p,swing})=>({H02:p.speedStacks>=3,H04:swing(s=>s.strong)}));
replay('H03 H05','attack',8,({p,cue})=>({H03:cue('H03'),H05:p.swiftStacks>=2}));
replay('H03 H06','attack',16,({cue})=>({H06:cue('H06')}));
replay('H07 H11','guard',2,({p,cue})=>({H07:cue('H07Parry')&&p.blocks===2,H11:p.guardReady===140}),{hit:10});
replay('H08 H12','guard',8,({cue})=>({H08:cue('H08'),H12:cue('H12Hit')}),{hit:4});
replay('H09 H10 H02','guard',22,({swing,event})=>({H09:swing(s=>s.force===2),H10:event('H10')}),{hit:10,back:true});
replay('H13 H02','evade',22,({event})=>({H13:event('H13')}),{back:true});
replay('H14','evade',2,({event,cue})=>({H14:event('H14')&&cue('H14')}));
replay('H15','evade',2,({both})=>({H15:both(s=>s.images.length===1)}));
replay('S01 S04','attack',26,({event,swing})=>({S01:swing(s=>s.quick),S04:event('S04')}));
replay('S02 S05','attack',6,({event,p,q})=>({S02:event('S02')&&q.hp===267,S05:p.chainEnd>p.now}));
replay('S03 S06','attack',26,({p,swing})=>({S03:swing(s=>s.pull>0),S06:p.combo>=2&&p.punchSize.w>36}),{distance:120});
replay('S07','guard',2,({p,cue})=>({S07:cue('S07Hit')&&p.hp===220}),{hit:12});
replay('S08 S11','guard',6,({cue,event})=>({S08:cue('rebound')&&event('counter'),S11:cue('S11')&&event('S11')}),{wall:true});
replay('S09 S10','guard',2,({cue,event})=>({S09:cue('S09Eye'),S10:event('S10')}),{hit:20});
replay('S08 S12','guard',6,({cue,p})=>({S12:cue('S12')&&p.shield===12}));
replay('S13','evade',8,({cue,q})=>({S13:cue('S13')&&q.x>648}));
replay('S14','evade',2,({p,event})=>({S14:event('S14')&&p.x<600}));
replay('S15','evade',2,({p,cue})=>({S15:cue('S15')&&p.shield===12}),{move:true});
replay('T01 T10','attack',2,({p,q})=>({T01:p.poison.get(q)?.count===2,T10:p.poison.get(q)?.until===65}));
replay('T02','attack',2,({p})=>({T02:p.sprayRadius>115&&p.wide}),{second:true});
replay('T03 T11','attack',2,({p,both})=>({T03:both(s=>s.players[0].scentTarget===2),T11:p.x>600+2*RULES.speed*1.3}),{distance:120,stack:2,move:true});
replay('T04 T12',null,2,({event,p})=>({T04:event('T04'),T12:event('T12')&&p.hp===223}),{stack:4});
replay('T05',null,2,({event,p,q})=>({T05:event('T05')&&p.poison.get(q)?.count===2}),{stack:4});
replay('T06',null,2,({event,p,m})=>({T06:event('T06')&&p.poison.get(m.players[2])?.count===3}),{stack:4,second:true});
replay('T07','guard',2,({event})=>({T07:event('T07')}));
replay('T08','guard',2,({event})=>({T08:event('T08')}),{hit:12});
replay('T09','guard',2,({event})=>({T09:event('T09')}),{stack:4,hit:12});
replay('T13','evade',2,({event,p})=>({T13:event('T13')&&p.x<600}));
replay('T14','evade',2,({event,p})=>({T14:event('T14')&&p.hp===220}),{hit:20});
replay('T15','evade',22,({event})=>({T15:event('T15')}));
for(const card of cards.filter(c=>c.round===6)){
  replay(card.id,'ultimate',14,({p,cue,event,m,both})=>({
    [card.id]:p.used&&(card.id==='SU3'?both(s=>s.walls.length===1):cue(card.id))&&({
      HU1:()=>event('HU1'),HU2:()=>event('HU2'),HU3:()=>cue('HU3Bloom'),
      SU1:()=>event('SU1'),SU2:()=>event('SU2'),SU3:()=>m.walls.length===1,
      TU1:()=>p.pull>p.now&&m.players[1].x<648,TU2:()=>p.sprayRadius>172,TU3:()=>cue('TU3Burst')&&event('TU3')
    })[card.id]()
  }));
}
assert.deepEqual(verified,new Set(cards.flatMap(c=>[c.id,c.sect])));

const game=await serve({port:0,screenPort:0});
let browser;
try{
  browser=await chromium.launch({channel:process.env.BROWSER||'chrome'});
  const errors=[];
  await Promise.all([false,true].map(async mobile=>{
    const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(mobile?game.url:game.screen.replace('ws:','http:').replace('/screen','/'));
    await page.waitForFunction(()=>frame&&rules&&background.naturalWidth&&characters.naturalWidth&&
      attack.naturalWidth&&thrust.naturalWidth&&Object.values(skills).every(s=>s.image.naturalWidth));
    const runs=clips.map(({id,frames})=>({id,frames:frames.map(pair=>pair[Number(mobile)])}));
    await page.evaluate(runs=>{
      stopped=true;ws.onmessage=null;ws.close();
      const original=lighting.sprite;
      let clock=0,painted=0;
      performance.now=()=>clock;
      lighting.sprite=function(...args){
        painted++;
        return original.apply(this,args);
      };
      for(const {id,frames} of runs){
        frame=null;resetEffects();
        for(const s of frames){
          clock+=100;
          update(s);
          if(!wall&&awaitingEntrance)$('previewArena').click();
          painted=0;draw();
          if(frame.tick!==s.tick||!painted)throw Error(id+' failed to draw at tick '+s.tick);
        }
      }
      lighting.sprite=original;
    },runs);
    await page.close();
  }));
  assert.deepEqual(errors,[]);
  console.log('Verified '+verified.size+' distinct basics/cards in '+clips.length+' Match replays on both wall and binary phone views.');
}finally{
  await browser?.close();
  game.close();
}
