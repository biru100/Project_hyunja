import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Match, RULES} from '../src/match.js';
import {ultimate} from '../src/effects.js';

const decks = {
  hwasan: 'H02 H06 H09 H10 H15 HU1',
  shaolin: 'S01 S06 S08 S11 S15 SU3',
  tang: 'T03 T04 T07 T10 T14 TU3'
};

function fight(...sects) {
  const m = new Match({random:()=>0.4});
  const players = sects.map((augment,i)=>Object.assign(m.join(), {
    augment, cards:decks[augment].split(' '), x:600+36*i, y:450, root:1000, ready:1000
  }));
  m.tick = 20; // Skip opening skills and enable only the attacks under test.
  return [m,...players];
}

test('only the lethal attacker heals half of max HP after concurrent damage and gains +1 before guard and shield',()=>{
  const [m,a,b,c] = fight('hwasan','hwasan','hwasan');
  assert.equal(RULES.attackPerKill,1);
  assert.deepEqual(m.players.map(p=>p.kills),[0,0,0]);
  a.hp=70; b.hp=80; b.maxHp=320; c.hp=10;
  a.target=b.target=c; c.target=b;
  a.ready=b.ready=c.ready=0;
  m.step();
  assert.deepEqual(m.tickHits.map(h=>h.damage),[6,4,6]);
  assert.deepEqual([a.kills,b.kills,c.kills],[0,1,0]);
  assert.deepEqual([a.hp,b.hp,c.hp],[70,234,0]); // 80 - 6 + 320 / 2
  Object.assign(a,{mode:'guard',shield:2,shieldEnd:99});
  b.ready=0;
  m.step();
  assert.equal(a.hp,68); // floor((6 + 1) * 0.6) - 2 = 2
  assert.equal(a.shield,0);
});

test('simultaneous lethal attacks credit both kills without reviving either player',()=>{
  const [m,a,b] = fight('hwasan','hwasan');
  a.hp=b.hp=6;
  a.ready=b.ready=0;
  m.step();
  assert.deepEqual([a.kills,b.kills,a.hp,b.hp],[1,1,0,0]);
  assert.equal(m.result.reason,'draw');
});

test('poison can earn multiple kills with uncapped attack, without scaling later hits in the same tick',()=>{
  const [m,p,a,b,c] = fight('tang','hwasan','hwasan','hwasan');
  p.hp=30; p.kills=100; p.ready=0;
  a.hp=5; b.hp=10; c.x=p.x+54;
  for (const q of [a,b,c]) p.poison.set(q,{count:4,until:99});
  m.step();
  assert.deepEqual(m.tickHits.map(h=>h.damage),[5,10,154]); // Secondary T04 burst gets 54 + the original 100 kills.
  assert.deepEqual([p.kills,p.hp,p.dealt],[102,p.maxHp,169]);
});

test('ordinary blades and HU2 limit only the extra bonus above two kills',()=>{
  for(const [kills,follow] of [[0,6],[1,7],[2,8],[3,8],[5,8]]){
    const [m,p]=fight('hwasan','shaolin');
    p.kills=kills;
    p.ready=0;
    for(let i=0;i<7;i++)m.step();
    assert.deepEqual(m.hits.map(h=>h.damage),[6+kills,follow]);
    p.ready=1000;
    p.cards[5]='HU2';
    assert.equal(ultimate(p,m.tick,m.players),'applied');
    for(let i=0;i<=20;i++)m.step();
    assert.deepEqual(m.hits.slice(2).map(h=>h.damage),[6+kills,follow,follow,follow,follow,follow]);
  }
});

test('a third kill takes effect after the tick, even during H02 and HU2, with a fresh blade timer',()=>{
  const [m,p,q,other]=fight('hwasan','shaolin','shaolin');
  Object.assign(p,{kills:2,first:true,ready:0,target:q});
  p.cards[5]='HU2';
  assert.equal(ultimate(p,m.tick,m.players),'applied');
  other.hp=1;
  p.extra.push([p,other,1]);
  m.step();
  assert.equal(p.kills,3);
  assert.deepEqual(m.tickHits.map(h=>h.damage),[8,8,1]);
  while(m.tick<27)m.step();
  assert.deepEqual(m.hits.filter(h=>h.to===q.id).map(h=>[h.tick,h.damage]),
    [[21,8],[21,8],[23,8],[25,8],[25,8],[27,9]]);
});

test('same-target blades refresh at 20 ticks and switching targets starts a separate chain',()=>{
  const [m,p,a,b]=fight('hwasan','shaolin','shaolin');
  p.kills=5;
  p.cards=['H02']; // Isolate the kill timer from other blade bonuses.
  function cut(q){
    p.target=q;p.ready=0;
    m.step();
    assert.equal(m.tickHits.length,1);
    assert.equal(m.tickHits[0].to,q.id);
    p.ready=1000;
    return m.tickHits[0].damage;
  }
  assert.equal(cut(a),11);
  while(m.tick<39)m.step();
  assert.equal(cut(a),8);
  assert.equal(cut(a),11);
  assert.equal(cut(b),11);
  assert.equal(cut(b),8);
});

test('a repeated sword hit applies the retained two points before guard and shield',()=>{
  const [m,p,q]=fight('hwasan','shaolin');
  Object.assign(p,{kills:5,ready:0});
  m.step();
  assert.equal(m.tickHits[0].damage,11);
  Object.assign(q,{mode:'guard',shield:2,shieldEnd:99});
  p.ready=0;
  m.step();
  assert.equal(m.tickHits[0].damage,2); // floor((6 + 2) * 0.6) - 2
  assert.equal(q.shield,0);
});

test('HU2 retains two points on later cuts without carrying over a parried first bonus',()=>{
  for(const parry of [false,true]){
    const [m,p,q]=fight('hwasan','hwasan');
    p.cards[5]='HU2';p.kills=5;
    if(parry)Object.assign(q,{parry:30,blocks:1});
    assert.equal(ultimate(p,m.tick,m.players),'applied');
    for(let i=0;i<=20;i++)m.step();
    assert.deepEqual(m.hits.map(h=>h.damage),[parry?0:11,8,8,8,8,8]);
    p.ready=0;
    m.step();
    assert.equal(m.tickHits[0].damage,11);
  }
});

test('a delayed ultimate gets the bonus and heals its caster on the final elimination',()=>{
  const [m,p,q] = fight('hwasan','shaolin');
  p.hp=15; p.kills=2; q.hp=26;
  assert.equal(ultimate(p,m.tick,m.players),'applied');
  for (let i=0;i<9;i++) m.step();
  assert.deepEqual([p.dealt,p.kills,p.hp,q.hp],[26,3,165,0]);
  assert.equal(m.result.winner,p.id);
});

test('a Shaolin wall collision after ordinary damage grants the same kill reward',()=>{
  const [m,p,q] = fight('shaolin','hwasan');
  Object.assign(p,{hp:40,kills:1,mode:'guard',counter:17});
  m.walls.push({x:p.x,y:p.y,until:100,owner:p.id});
  q.ready=0; q.hp=49;
  m.step();
  assert.deepEqual(m.tickHits.map(h=>h.damage),[2]);
  for(let i=0;i<5;i++)m.step();
  assert.deepEqual(m.tickHits.map(h=>h.damage),[18,31]);
  assert.deepEqual([p.kills,p.hp,q.hp],[2,188,0]);
  assert.deepEqual(m.result.topKills,{nickname:'#1',value:2,sect:'shaolin'});
  assert.deepEqual(m.result.topDamage,{nickname:'#1',value:49,sect:'shaolin'});
});

test('a fatal environmental arrow grants no kill or healing',()=>{
  const [m,a,b] = fight('hwasan','hwasan');
  a.hp=70; b.mode='guard'; b.hp=7;
  m.hazards.action(a,[b],m.tick);
  for (let i=0;i<29;i++) m.step();
  assert.deepEqual([b.hp,b.environment,a.kills,a.hp],[0,7,0,70]);
});
