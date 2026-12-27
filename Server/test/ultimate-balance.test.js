import test from 'node:test';
import assert from 'node:assert/strict';
import {Match} from '../src/match.js';
import {ultimate} from '../src/effects.js';
import {choices} from '../src/cards.js';

function fight(id){
  const m=new Match();
  const p=Object.assign(m.join(),{x:720,y:450,ready:999,root:999,
    augment:id[0]==='S'?'shaolin':'hwasan',
    cards:[...(id[0]==='S'?['S01','S04','S07','S11','S13']:['H02','H05','H07','H10','H14']),id]});
  const q=Object.assign(m.join(),{x:760,y:450,ready:999,root:999,augment:'shaolin'});
  m.tick=20;
  return [m,p,q];
}

test('HU2 starts on cast and delivers six spaced cuts unless interrupted',()=>{
  for(const interrupt of [false,true]){
    const [m,p,q]=fight('HU2');
    assert.equal(ultimate(p,m.tick,m.players),'applied');
    for(let i=0;i<=24;i++){
      if(interrupt&&i===8)q.x+=200;
      if(interrupt&&i===10)q.x-=200;
      m.step();
    }
    assert.deepEqual(m.hits.map(h=>h.tick),interrupt?[21,25]:[21,25,29,33,37,41]);
  }
});

test('SU1 rejects non-attack stances without spending the cast',()=>{
  for(const mode of ['evade','guard']){
    const [m,p]=fight('SU1');
    p.mode=mode;
    assert.equal(ultimate(p,m.tick,m.players),'invalid');
    assert.ok(!p.used&&!p.cast);
    assert.equal(m.choose(p,{type:'choose',seq:1,mode:'attack'}),'applied');
    assert.equal(ultimate(p,m.tick,m.players),'applied');
    assert.equal(ultimate(p,m.tick,m.players),'invalid');
    m.step();
    assert.equal(p.fury,m.tick+60);
  }
});

test('SU2 restores 40 immediately and 10 every second independent of the passive heal timer',()=>{
  const [m,p]=fight('SU2');
  Object.assign(p,{hp:100,regenTicks:19});
  assert.equal(ultimate(p,m.tick,m.players),'applied');
  for(let age=0;age<=100;age++){
    p.lastCombat=m.tick;
    m.step();
    assert.equal(p.hp,140+10*Math.min(4,Math.floor(age/20)));
    assert.equal(m.cues.some(c=>c.kind==='SU2'),age<80);
  }
});

test('Tang recommendations match the equipped transfer and stealth skills',()=>{
  for(const [id,expected] of [['T14','잠영술'],['T15','봉독술']]){
    const opts=choices({augment:'tang',cards:['T01','T06','T08','T12',id]},6);
    assert.deepEqual(opts[1].synergy,['만독전이']);
    assert.deepEqual(opts[2].synergy,[expected]);
  }
});
