import test from 'node:test';
import assert from 'node:assert/strict';
import {Match} from '../src/match.js';

function setup(mode,...offsets){
  const m=new Match();
  const players=[0,...offsets].map(dx=>Object.assign(m.join(),{
    x:500+dx,y:450,root:999,ready:999,augment:'shaolin',
    cards:'S02 S04 S09 S12 S15 SU2'.split(' ')
  }));
  players[0].mode=mode;
  return [m,...players];
}
function until(m,tick){
  while(m.tick<tick)m.step();
}

test('S04 keeps the first mark after a miss, but not the opening width or a change of stance',()=>{
  for(const mode of ['attack','guard','evade']){
    const [m,p,q]=setup('attack',36);
    p.ready=0;
    m.step();
    q.y+=50; // Leave the announced line before release.
    until(m,5);
    assert.equal(p.punchSize.w,72);
    assert.equal(p.dealt,0);
    q.y=p.y;
    if(mode!=='attack'){
      assert.equal(m.choose(p,{type:'choose',mode,seq:1}),'applied');
      until(m,25);
      assert.equal(m.choose(p,{type:'choose',mode:'attack',seq:2}),'applied');
    }
    until(m,mode==='attack'?25:30);
    assert.equal(p.punchSize.w,36);
    assert.equal(p.dealt,33);
    assert.equal(p.marks.has(q),mode==='attack');
    until(m,m.tick+20);
    assert.equal(p.dealt,mode==='attack'?68:60);
    assert.equal(p.marks.has(q),mode==='attack');
  }
});

test('S09 charges six extra once per taunt on real HP loss, never on counter cooldown',()=>{
  const [m,p,a,b,far]=setup('guard',36,50,160);
  function hit(source){
    source.extra.push([source,p,5]); // Three after guard.
    m.step();
    return p.counter;
  }
  p.counterReady=2;
  assert.equal(hit(a),0);
  p.shield=3;p.shieldEnd=10;
  assert.equal(hit(a),0);
  assert.equal(hit(far),3);
  assert.equal(hit(a),12);
  assert.equal(hit(b),15);
});

test('S15 refreshes a 12-point shield for 40 ticks without charging a counter',()=>{
  const [m,p,q]=setup('evade',87);
  q.extra.push([q,p,20]);
  m.step();
  assert.deepEqual([p.hp,p.shield,p.counter],[292,0,0]);
  const change=mode=>assert.equal(m.choose(p,{type:'choose',mode,seq:p.seq+1}),'applied');
  change('attack');until(m,21);change('evade');m.step();
  assert.equal(p.shield,12);
  until(m,41);change('attack');until(m,61);change('evade');m.step();
  assert.deepEqual([p.shield,p.shieldEnd],[12,102]);
  until(m,101);
  assert.equal(p.shield,12);
  m.step();
  assert.equal(p.shield,0);
  assert.ok(!p.rebound);
});

test('H08 breaks only the flanked enemy’s pursuit for sixteen ticks after reaching the goal',()=>{
  const [m,p,q,other]=setup('guard',36,-120);
  Object.assign(p,{augment:'hwasan',cards:'H02 H04 H08 H10 H15 HU2'.split(' '),target:q});
  other.target=q.target=p;
  until(m,7);
  assert.equal(q.target,p);
  m.step();
  assert.ok(p.x>q.x);
  assert.notEqual(q.target,p);
  assert.equal(other.target,p);
  other.hidden=40; // Leave only the original target available for reacquisition.
  until(m,23);
  assert.equal(q.target,null);
  m.step();
  assert.equal(q.target,p);
});
