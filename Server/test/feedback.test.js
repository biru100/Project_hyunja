import test from 'node:test';
import assert from 'node:assert/strict';
import {Match,nearby,RULES} from '../src/match.js';
import {ultimate} from '../src/effects.js';
import '../public/frame.js';

function duel(loadout,distance=54,mode='attack'){
  const m=new Match({random:()=>.5});
  const p=Object.assign(m.join(),{x:500,y:450,mode,cards:loadout.split(' '),
    augment:{H:'hwasan',S:'shaolin',T:'tang'}[loadout[0]]});
  const q=Object.assign(m.join(),{x:p.x+distance,y:p.y,ready:999,
    cards:'S02 S06 S07 S11 S13 SU1'.split(' '),augment:'shaolin'});
  return {m,p,q};
}

function advance(m,tick){
  while(m.tick<tick&&!m.result)m.step();
  assert.equal(m.tick,tick);
}

test('three blades keep their own cadence while charge and echo share a contact',()=>{
  const {m,p,q}=duel('H02 H04 H09 H10 H15 HU2',57,'guard');
  Object.assign(q,{cards:'H02 H05 H08 H11 H14 HU3'.split(' '),augment:'hwasan'});
  advance(m,6);
  p.stored=3;
  m.choose(p,{type:'choose',seq:1,mode:'attack'});
  const events=[];
  for(let t=7;t<=12;t++){
    m.step();
    events.push(...p.recentFeedback);
  }
  const rows=events.filter(e=>e.target===q.id);
  assert.deepEqual(rows.map(e=>[e.tick,e.kind,e.value]),[[7,'H10',29],[9,'hit',6],[11,'hit',6]]);
  assert.equal(rows.reduce((n,e)=>n+e.value,0),q.maxHp-q.hp);
  assert.ok(nearby(m.snapshot(),p).feedback.every(e=>e.tick===11));
  m.step();
  assert.ok(nearby(m.snapshot(),p).feedback.every(e=>e.tick>=12));
});

test('S05 reports faster attacks after a hit, without a second strike or delayed push',()=>{
  for(const [distance,value] of [[36,33],[96,27]]){
    const {m,p,q}=duel('S02 S05 S07 S11 S13 SU1',distance);
    advance(m,5);
    assert.deepEqual(p.recentFeedback.filter(e=>e.kind==='hit').map(e=>e.value),[value]);
    assert.equal(q.knockUntil,17);
    assert.equal(p.recentFeedback.filter(e=>e.kind==='S02').length,1);
    assert.equal(nearby(m.snapshot(),p).gauge.flags&7,1);
    advance(m,8);
    assert.equal(p.recentFeedback.length,0);
    assert.equal(q.hp,q.maxHp-value);
    advance(m,65);
    assert.equal((nearby(m.snapshot(),p).gauge?.flags||0)&7,0);
  }
});

test('H05 stacks and H02 speed share a phone gauge and both expire after two seconds',()=>{
  const {m,p}=duel('H02 H05 H09 H10 H15 HU2');
  advance(m,5);
  const {encodeFrame,decodeFrame}=globalThis.battleFrame;
  const view=nearby(m.snapshot(),p);
  const {gauge}=decodeFrame(encodeFrame(view,p,RULES),RULES,{},{});
  assert.equal(gauge.power>>2,3);
  assert.equal(gauge.flags&7,3);
  assert.equal(gauge.flags&8,8);
  p.ready=999;
  advance(m,45);
  assert.equal(nearby(m.snapshot(),p).gauge,undefined);
});

test('poison gauge is private, clears on detonation, and only effective healing counts',()=>{
  const {m,p,q}=duel('T02 T04 T07 T12 T13 TU1');
  p.hp-=2;
  advance(m,37);
  const view=nearby(m.snapshot(),p);
  assert.deepEqual(view.gauge,{power:4,timer:30,flags:0,target:q.id});
  assert.equal(nearby(m.snapshot(),{watching:p.id}).gauge,undefined);
  assert.equal(nearby(m.snapshot(),q).feedback.some(e=>e.kind==='stack'),false);
  advance(m,49);
  assert.equal(nearby(m.snapshot(),p).gauge,undefined);
  assert.deepEqual(p.recentFeedback.map(e=>[e.kind,e.value]),[['T04',90],['T12',2]]);
});

test('spray bonuses share a gauge with poison stacks without corrupting the count',()=>{
  const {m,p}=duel('T01 T05 T08 T11 T15 TU1');
  m.step();
  const before=nearby(m.snapshot(),p).gauge;
  assert.equal(before.power,8+2);
  assert.equal(before.flags,1);
  m.choose(p,{type:'choose',seq:1,mode:'guard'});
  m.step();
  const after=nearby(m.snapshot(),p).gauge;
  assert.equal(after.power&7,2);
  assert.equal(after.power&16,16);
  const wide=duel('T02 T04 T09 T12 T13 TU2');
  Object.assign(wide.m.join(),{augment:'shaolin',x:570,y:450,ready:999});
  wide.m.step();
  assert.equal(nearby(wide.m.snapshot(),wide.p).gauge.power,8+1);
});

function attackIntoShield(opening){
  const {m,p,q}=duel(opening+' H04 H09 H10 H15 HU2');
  Object.assign(q,{augment:'hwasan',cards:'H02 H05 H09 H12 H14 HU3'.split(' '),mode:'guard'});
  m.step();
  return {p,q};
}

test('both phones distinguish immunity from a block and real damage during defense',()=>{
  for(const [defense,damage,miss] of [
    [{invulnerable:10},0,true],[{mode:'guard'},0,false],
    [{shield:6,shieldEnd:20},0,false],[{shield:2,shieldEnd:20},4,false],
    [{mode:'evade'},6,false]
  ]){
    const {m,p,q}=duel('H02 H04 H09 H10 H15 HU2',36);
    Object.assign(q,defense);
    m.step();
    assert.equal(q.hp,q.maxHp-damage);
    assert.equal(p.dealt,damage);
    const state=m.snapshot();
    for(const self of [p,q,{watching:p.id}]){
      const view=nearby(state,self);
      const {encodeFrame,decodeFrame}=globalThis.battleFrame;
      const {hits}=decodeFrame(encodeFrame(view,self,RULES),RULES,{},{});
      assert.equal(hits.length,1);
      assert.deepEqual([hits[0].damage,!!hits[0].miss],[damage,miss]);
    }
  }
});

test('a released punch misses the original dodging fighter without adding a hit or replaying on cancellation',()=>{
  for(const cancel of [false,true]){
    const {m,p,q}=duel('S02 S05 S07 S11 S13 SU1',100);
    m.step();
    assert.ok(p.punch);
    if(cancel)m.choose(p,{type:'choose',seq:1,mode:'guard'});
    q.mode='evade';
    advance(m,5);
    assert.equal(m.hits.length,0);
    for(const self of [p,q]){
      const view=nearby(m.snapshot(),self);
      const {encodeFrame,decodeFrame}=globalThis.battleFrame;
      const events=decodeFrame(encodeFrame(view,self,RULES),RULES,{},{}).feedback;
      assert.deepEqual(events.filter(e=>e.kind==='evade').map(e=>[e.owner,e.target,e.tick]),cancel?[]:[[p.id,q.id,5]]);
    }
  }
});

test('a shield reports only the absorbed amount and no phantom strike on a full block',()=>{
  const {p,q}=attackIntoShield('H02');
  assert.equal(q.hp,q.maxHp);
  assert.equal(p.recentFeedback.length,0);
  assert.deepEqual(q.recentFeedback.map(e=>[e.kind,e.value]),[['charge',2],['guard',3]]);
  assert.equal(q.shield,5);
});

test('H01 and the next sword hit report only the damage left over after shielding',()=>{
  const {p,q}=attackIntoShield('H01');
  assert.equal(q.hp,q.maxHp-6);
  assert.equal(q.shield,0);
  assert.deepEqual(p.recentFeedback.map(e=>[e.kind,e.value]),[['H01',2],['hit',4]]);
  assert.deepEqual(q.recentFeedback.map(e=>[e.kind,e.value]),[['charge',3],['guard',8]]);
});

test('smoke stays at the departure point and invulnerability never reports damage',()=>{
  const {m,p,q}=duel('T02 T04 T07 T12 T13 TU1',54,'evade');
  Object.assign(q,{augment:'tang',cards:'T01 T05 T09 T11 T14 TU3'.split(' '),mode:'evade'});
  q.hidden=20;
  m.step();
  const smoke=p.recentFeedback.find(e=>e.kind==='T13');
  assert.equal(smoke.x,500);
  assert.notEqual(p.x,smoke.x);
  assert.equal(p.poison.size,0);
  assert.equal(q.recentFeedback[0].kind,'T14');
  assert.ok(p.recentFeedback.some(e=>e.kind==='evade'&&e.target===q.id));
  assert.equal(p.dealt,0);
});

test('a parry records guards left and no positive strike or kill',()=>{
  const {m,p,q}=duel('H01 H04 H09 H10 H15 HU2');
  Object.assign(q,{augment:'hwasan',cards:'H02 H05 H07 H11 H14 HU3'.split(' '),mode:'guard'});
  m.step();
  assert.equal(m.snapshot().cues.find(e=>e.kind==='H07Parry').guards,2);
  assert.ok(m.hits.some(h=>h.to===q.id&&h.damage===0&&!h.miss));
  assert.equal(p.recentFeedback.length,0);
  assert.equal(q.hp,q.maxHp);
});

test('wall collision and retaliatory poison preserve separate origins in one tick',()=>{
  const {m,p,q}=duel('S02 S05 S07 S11 S13 SU3',40,'guard');
  Object.assign(p,{x:400,y:300,counter:18,ready:100});
  Object.assign(q,{x:440,y:300,mode:'guard',augment:'tang',cards:'T02 T06 T08 T12 T13 TU1'.split(' '),retort:40});
  q.poison.set(p,{count:4,until:40});
  m.tick=20;
  m.walls=[{x:p.x,y:p.y,owner:p.id,until:100}];
  advance(m,25);
  assert.equal(q.hp,q.maxHp);
  m.step();
  assert.deepEqual(m.snapshot().feedback.filter(e=>e.target!==e.owner).map(e=>[e.owner,e.kind,e.value]),
    [[1,'hit',14],[1,'S11',25],[2,'T08',0],[2,'poison',19]]); // T06 retaliation: floor(54 * .6 guard * .6 wall).
});

test('a lethal rain burst keeps the last position and reports the actual HP loss',()=>{
  const {m,p,q}=duel('T02 T04 T07 T12 T13 TU3');
  p.ready=999;
  q.hp=24;
  m.step();
  assert.equal(ultimate(p,m.tick,m.players),'applied');
  advance(m,14);
  assert.deepEqual(p.recentFeedback.map(e=>[e.kind,e.value,e.x,e.y]),[['TU3',24,554,450],['kill',24,554,450]]);
});

test('H14 reports four contacts in a crowd of 149 without adding a range ring',()=>{
  const m=new Match({fullRoster:true,random:()=>.5});
  const p=Object.assign(m.join(),{x:500,y:450,mode:'evade',augment:'hwasan',cards:'H02 H04 H07 H11 H14 HU1'.split(' ')});
  while(m.canJoin)Object.assign(m.join(),{x:554,y:450,augment:'shaolin',ready:999});
  advance(m,2);
  const view=nearby(m.snapshot(),p);
  const {encodeFrame,decodeFrame}=globalThis.battleFrame;
  const copy=decodeFrame(encodeFrame(view,p,RULES),RULES,{},{}).feedback;
  assert.equal(copy.length,5);
  assert.equal(copy.find(e=>e.kind==='hit'&&!e.target).value,4);
  assert.ok(!copy.some(e=>e.kind==='H14'&&!e.target));
  assert.deepEqual(view.cues.filter(c=>c.kind==='H14'),[{kind:'H14',owner:p.id,start:1}]);
  assert.deepEqual(copy.filter(e=>e.kind==='H14'&&e.target).map(e=>e.value),[20,5,5,5]);
  assert.deepEqual(copy,view.feedback);
});

test('kill rewards report only the actual health restored in the lethal tick',()=>{
  const {m,p,q}=duel('T02 T04 T07 T12 T13 TU3');
  p.ready=999;
  q.hp=24;
  m.step();
  p.hp=p.maxHp-17;
  assert.equal(ultimate(p,m.tick,m.players),'applied');
  advance(m,14);
  assert.equal(p.hp,p.maxHp);
  assert.deepEqual(p.recentFeedback.filter(e=>e.kind==='heal').map(e=>[e.tick,e.value]),[[14,17]]);
});

test('a T05 detonation shows the full crest for six ticks before returning to two',()=>{
  const {m,p,q}=duel('T02 T05 T07 T12 T13 TU1');
  p.poison.set(q,{count:4,until:30});
  const stage=()=>nearby(m.snapshot(),q).players.find(v=>v.id===q.id).poisonStage;
  advance(m,1);
  assert.equal(p.poison.get(q).count,2);
  assert.equal(stage(),5);
  advance(m,6);
  assert.equal(stage(),5);
  advance(m,7);
  assert.equal(stage(),2);
});

test('T04 wins ties in either order, keeps its burst clock and releases the crest on expiry',()=>{
  const {m,p,q}=duel('T02 T04 T07 T12 T13 TU1');
  const other=Object.assign(m.join(),{x:1200,y:500,ready:999,augment:'tang'});
  const crest=()=>nearby(m.snapshot(),q).players.find(v=>v.id===q.id);
  other.poison.set(q,{count:4,until:30});
  p.poison.set(q,{count:2,until:30});
  assert.equal(crest().poisonStage,4);
  assert.equal(crest().poisonStrong,undefined);
  p.poison.set(q,{count:4,until:30});
  assert.equal(crest().poisonStrong,true);
  m.players.reverse();
  assert.equal(crest().poisonStrong,true);
  advance(m,1);
  for(let age=0;age<6;age++){
    advance(m,age+1);
    if(age===2)q.poisonBurstUntil=m.tick+6;
    const v=crest();
    assert.equal(v.poisonStage,5);
    assert.equal(v.poisonStrong,true);
    assert.equal(v.poisonAge,age);
  }
  advance(m,7);
  assert.equal(crest().poisonStage,5);
  assert.equal(crest().poisonStrong,undefined);
  advance(m,9);
  assert.equal(crest().poisonStage,4);
  assert.equal(crest().poisonStrong,undefined);
  other.hp=0;
  assert.equal(crest().poisonStage,undefined);
});
