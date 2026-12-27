import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Match, RULES, nearby } from '../src/match.js';
import { sword } from '../src/combat.js';

function battle(count) {
  const m = new Match();
  for (let i=0; i<count; i++) {
    Object.assign(m.join(), {x:480+i*8,y:300,mode:i ? 'guard' : 'attack',
      augment:i ? 'shaolin' : 'hwasan',ready:i ? 1000 : 0});
  }
  return m;
}

function advance(m, ticks) {
  for (let i=0; i<ticks; i++) m.step();
}

// Use the announced direction after the initial orbit step.
function place(p,swing,distance,angle) {
  const radians = (swing.angle + angle) * Math.PI/180;
  p.x = swing.x + distance * Math.cos(radians);
  p.y = swing.y + distance * Math.sin(radians);
}

test('Hwasan locks a 100 ms warning and hits only occupants at release once per 300 ms', () => {
  const m = battle(5);
  const [source, original, rear, first, second] = m.players;
  rear.x=420;
  first.x=second.x=560;
  m.step();
  assert.equal(RULES.tickMs*RULES.windup,100);
  const [s] = m.snapshot().swings;
  assert.equal(s.tick,3);
  assert.equal(s.from,source.id);
  assert.ok(s.angle<0);
  place(original,s,10,180);
  place(first,s,30,0);
  m.step();
  assert.deepEqual(m.snapshot().swings,[s]);
  assert.equal(m.hits.length,0);
  place(second,s,72,0);
  m.step();
  assert.deepEqual(m.hits.map(h=>h.to),[first.id,second.id]);
  assert.deepEqual(m.snapshot().swings,[s]);
  advance(m,4);
  assert.equal(m.hits.length,2);
  assert.deepEqual(m.snapshot().swings.map(s=>s.tick),[3,9]);
  advance(m,2);
  assert.equal(m.hits.at(-1).tick,3+sword.period);
  assert.deepEqual(m.snapshot().swings.map(s=>s.tick),[9]);
});

test('apex, radial and angular boundaries included; behind and outside excluded', () => {
  const m = battle(8);
  const [a,aim,apex,top,bottom,far,wide,rear]=m.players;
  m.step();
  place(apex,a.windup,0,0);
  place(top,a.windup,72,-85);
  place(bottom,a.windup,72,85);
  place(far,a.windup,72.01,0);
  place(wide,a.windup,40,85.1);
  place(rear,a.windup,10,180);
  advance(m,2);
  assert.deepEqual(m.hits.map(h=>h.to),[aim.id,apex.id,top.id,bottom.id]);
});

test('miss consumes the full cycle; guard or evade cancels only a pending swing', () => {
  for (const mode of ['guard','evade']) {
    const m=battle(2);
    m.step();
    m.players[1].x=400;
    advance(m,2);
    assert.equal(m.hits.length,0);
    assert.equal(m.snapshot().swings[0].tick,m.tick);
    assert.deepEqual(m.snapshot().feedback.map(e=>[e.kind,e.owner,e.target]),[['evade',1,2]]);
    m.players[1].x=490;
    advance(m,sword.period-RULES.windup);
    assert.equal(m.players[0].windup.tick,9);
    assert.equal(m.choose(m.players[0],{type:'choose',mode,seq:1}),'applied');
    assert.deepEqual(m.snapshot().swings.map(s=>s.tick),[3]);
    advance(m,2);
    assert.equal(m.hits.length,0);
    assert.deepEqual(m.snapshot().swings,[]);
    assert.deepEqual(m.snapshot().feedback,[]);
  }
});

test('death during a warning cancels only the pending attack', () => {
  const m=battle(3);
  Object.assign(m.players[1],{augment:'hwasan',mode:'attack',ready:2,hp:1});
  advance(m,2);
  assert.equal(m.snapshot().swings.length,2);
  advance(m,2);
  assert.equal(m.players[1].hp,0);
  assert.deepEqual(m.snapshot().swings.map(s=>s.from),[1]);
  assert.equal(m.players[0].hp,300);
});

test('full sword damage per target, with guard and fractional carry applied individually', () => {
  const m=battle(6);
  const [a,b,c,d,e,f]=m.players;
  advance(m,2);
  for (const p of [b,c,d]) p.mode='attack';
  f.remainder=4;
  m.step();
  assert.deepEqual(m.hits.map(h=>h.damage),[6,6,6,2,3]);
  assert.deepEqual([a.dealt,e.remainder,f.remainder],[23,2,1]);
});

test('150 simultaneous sword attacks can wipe everyone independently of capped hit history', () => {
  const m = new Match({fullRoster:true});
  while (m.canJoin) Object.assign(m.join(),{x:480,y:300,augment:'hwasan'});
  advance(m,3);
  const state=m.snapshot();
  assert.equal(state.alive,0);
  assert.equal(state.swings.length,150);
  assert.equal(m.tickHits.length,150*50);
  assert.equal(state.hits.length,300);
  assert.equal(state.result.reason,'draw');
  assert.ok(m.players.every(p=>p.hp===0 && p.tied && p.rank===1));
  assert.equal(m.players.reduce((sum,p)=>sum+p.dealt,0),150*300);
  assert.equal(nearby(state,m.players[0]).record.received,300);
  assert.ok(Buffer.byteLength(JSON.stringify(state))<512*1024);
});
