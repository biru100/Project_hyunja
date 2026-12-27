import test from 'node:test';
import assert from 'node:assert/strict';
import {Match,RULES} from '../src/match.js';
import {planMove} from '../src/combat.js';
import {spray,ultimate} from '../src/effects.js';

function setup(...offsets){
  const m=new Match();
  const p=Object.assign(m.join(),{x:720,y:450,augment:'tang',now:20,ready:999,
    cards:'T03 T06 T08 T11 T15 TU1'.split(' ')});
  const others=offsets.map(dx=>Object.assign(m.join(),{x:p.x+dx,y:p.y,augment:'shaolin',mode:'guard',ready:999}));
  m.tick=p.now;
  return [m,p,...others];
}

test('one full burst per spray by proximity then id, without reordering hits or scaling other skills',()=>{
  for(const [card,base,reduced] of [['T04',72,54],['T05',40,30],['T06',54,41]]){
    const [m,p,far,first,other]=setup(84,22,-22);
    p.cards[1]=card;
    const hits=[[p,other,18]];
    for(const q of [far,first,other])p.poison.set(q,{count:4,until:99});
    spray(p,[p,far,other,first],hits);
    assert.deepEqual(hits.map(h=>[h[1].id,h[2]]),[[other.id,18],[far.id,reduced],[other.id,reduced],[first.id,base]]);
    if(card==='T05')assert.equal(p.poison.get(far).count,2);
    p.now++;
    p.poison.clear();
    p.poison.set(far,{count:4,until:99});
    spray(p,m.players,hits);
    assert.equal(hits.at(-1)[2],base);
  }
});

test('only an isolated spray boosts a burst, including instant sprays, without scaling earlier hits',()=>{
  for(const [card,damage] of [['T04',90],['T05',56],['T06',84]]){
    for(const instant of [false,true]){
      const [m,p,q,out]=setup(36,160);
      p.cards[1]=card;
      p.poison.set(q,{count:4,until:99});
      const hits=[[p,out,18]];
      spray(p,m.players,hits,instant);
      spray(p,m.players,hits,instant);
      assert.deepEqual(hits.map(h=>h[2]),[18,damage]);
      assert.equal(p.poison.has(out),false);
    }
  }
});

test('a transfer outside the spray prevents the bonus even without another burst',()=>{
  const [m,p,q,edge]=setup(80,134),hits=[];
  p.poison.set(q,{count:4,until:99});
  spray(p,m.players,hits);
  assert.deepEqual(hits.map(h=>h[2]),[54]);
  assert.equal(p.poison.get(edge).count,2);
});

test('isolated burst damage receives kills once before guard and shield',()=>{
  const [m,p,q]=setup(36);
  Object.assign(p,{ready:0,kills:5});
  p.cards[1]='T04';
  p.poison.set(q,{count:4,until:99});
  Object.assign(q,{cards:['S02'],shield:3,shieldEnd:99});
  m.step();
  assert.deepEqual(m.tickHits.map(h=>h.damage),[Math.floor((90+5)*.6)-3]);
  assert.equal(q.shield,0);
});

test('T05 leaves two stacks and detonates again after three sprays',()=>{
  const [m,p,q]=setup(36),hits=[];
  p.cards[1]='T05';
  for(let i=1;i<=8;i++){
    spray(p,m.players,hits);
    assert.equal(hits.length,i<5?0:i<8?1:2);
    if(i===5||i===8)assert.equal(p.poison.get(q).count,2);
    p.now+=12;
  }
  assert.deepEqual(hits.map(h=>h[2]),[56,56]);
});

test('T06 spends one transfer on the first burst with neighbours, including the 1.5 boundary',()=>{
  const [m,p,alone,a,edge,out,b,other]=setup(-80,80,134,135,0,0);
  b.y+=80;other.y+=90;
  for(const q of [alone,a,b])p.poison.set(q,{count:4,until:99});
  const hits=[];
  spray(p,m.players,hits);
  assert.deepEqual(hits.map(h=>h[2]),[54,41,41]);
  assert.deepEqual([edge,out,other].map(q=>p.poison.get(q)?.count),[2,undefined,undefined]);
});

test('T06 transfers only to the two nearest enemies and a secondary burst cannot spread',()=>{
  const [m,p,a,third,second,first]=setup(80,110,100,90),hits=[];
  p.poison.set(a,{count:4,until:99});
  p.poison.set(first,{count:3,until:99});
  spray(p,m.players,hits);
  assert.deepEqual(hits.map(h=>[h[1].id,h[2]]),[[a.id,54],[first.id,41]]);
  assert.deepEqual([a,first,second,third].map(q=>p.poison.get(q)?.count),[undefined,undefined,2,undefined]);
});

test('TU1 sprays at tick 24 even while evading, never twice with a regular spray',()=>{
  for(const mode of ['evade','attack']){
    const [m,p,edge,out]=setup(36,72);
    p.mode=mode;
    assert.equal(ultimate(p,m.tick,m.players),'applied');
    m.step();
    for(let i=1;i<24;i++)m.step();
    assert.equal(p.poison.size,0);
    edge.x=p.x+2.4*36;out.x=edge.x+1;
    if(mode==='attack')p.ready=m.tick+1;
    m.step();
    assert.equal(p.poison.get(edge).count,1);
    assert.equal(p.poison.has(out),false);
    assert.equal(p.sprayRadius,2.4*36);
  }
});

test('T11 adds 6% then 2% per nearby poisoned enemy to evade, capped at four without T03 speed',()=>{
  const [m,p,...targets]=setup(100,110,120,130,140);
  p.mode='evade';
  for(let i=0;i<=targets.length;i++){
    if(i)p.poison.set(targets[i-1],{count:1,until:99});
    const [,x]=planMove(p,m.players,RULES);
    assert.ok(Math.abs(p.x-x-5.8*(1+[0,.06,.08,.10,.12,.12][i]))<1e-8);
  }
});

test('T15 and TU1 ending together give one wide spray, including enemies beyond 2.4',()=>{
  const [m,p,inner,outer,far]=setup(36,3*36,4*36);
  assert.equal(ultimate(p,m.tick,m.players),'applied');
  for(let i=0;i<4;i++)m.step();
  assert.equal(m.choose(p,{type:'choose',mode:'evade',seq:1}),'applied');
  m.step();
  assert.equal(p.hidden,p.pull);
  while(m.tick<p.pull-1)m.step();
  inner.x=p.x+36;outer.x=p.x+3*36;far.x=p.x+4*36;
  m.step();
  assert.deepEqual([inner,outer,far].map(q=>p.poison.get(q)?.count),[2,2,undefined]);
  assert.equal(p.sprayRadius,3.2*36);
  assert.ok(p.recentFeedback.some(e=>e.kind==='T15'));
});

test('T15 sprays out to 3.2 units only when stealth ends',()=>{
  const [m,p,edge,out]=setup(3.2*36,3.2*36+1);
  p.mode='guard';p.hidden=m.tick+2;
  m.step();
  assert.equal(p.poison.size,0);
  m.step();
  assert.equal(p.poison.get(edge).count,2);
  assert.equal(p.poison.has(out),false);
  assert.equal(p.sprayRadius,3.2*36);
});
