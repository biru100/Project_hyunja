import test from 'node:test';
import assert from 'node:assert/strict';
import {Match,RULES} from '../src/match.js';
import {damage,finish,punch,releaseCounter,slash,transition,ultimate} from '../src/effects.js';
import {planMove} from '../src/combat.js';

// Start after draft with still opponents and no automatic attacks unless requested.
function fight(deck,...offsets){
  const m=new Match({random:()=>.5});
  const players=[0,...offsets].map(dx=>Object.assign(m.join(),{
    x:600+dx,y:450,root:999,ready:999,now:20,augment:'shaolin',cards:['S03']
  }));
  Object.assign(players[0],{cards:deck.split(' '),augment:{H:'hwasan',S:'shaolin',T:'tang'}[deck[0]]});
  m.tick=20;
  return [m,...players];
}
function advance(m,n){
  for(let i=0;i<n;i++){assert.ok(!m.result);m.step();}
}
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' != '+b);

test('H03 distributes five or seven blades only on activation and counts once towards H06',()=>{
  for(const [offsets,expected] of [[[144],[5]],[[72,36],[3,4]],[[36,72,90],[3,2,2]]]){
    const [m,p,...foes]=fight('H03 H06',...offsets,145);
    transition(p,'attack',m.tick);
    m.step();
    assert.deepEqual(foes.map(q=>q.maxHp-q.hp),[...expected.map(n=>4*n),0]);
    assert.equal(p.longCount,1);
    assert.deepEqual(m.snapshot().cues.map(c=>c.guards),[...expected].sort((a,b)=>b-a));
    advance(m,4);
    assert.equal(m.snapshot().cues.length,0);
    assert.equal(p.dealt,expected.length>1?28:20);
  }
});

test('H06 fourth contact pierces the full path once without striking beside or behind it',()=>{
  const [m,p,q,edge,beyond,side,behind]=fight('H01 H06',72,144,145,72,-10);
  side.y+=19;
  const hits=[];
  for(let i=0;i<4;i++)slash(p,m.players,hits,q);
  assert.deepEqual(hits.filter(h=>h.signal==='H06').map(h=>[h[1].id,h[2]]),[[q.id,5],[edge.id,5]]);
  assert.deepEqual([beyond,side,behind].map(v=>hits.some(h=>h[1]===v)),[false,false,false]);
  assert.equal(p.lines[0].radius,144);
  p.root=0;q.x=p.x+1.8*36;p.target=q;
  const [,x,y]=planMove(p,m.players,RULES);
  close(x,p.x);close(Math.abs(y-p.y),RULES.speed);
});

test('H05 increases orbit speed per stack, caps at five and swaps haste for damage with H02',()=>{
  for(const opening of ['H01','H02']){
    const [m,p,q]=fight(opening+' H05',1.8*36);
    p.root=0;
    for(let i=1;i<=6;i++){
      const hits=[];
      slash(p,m.players,hits,q);
      const stacks=Math.min(5,i);
      assert.equal(p.swiftStacks,stacks);
      assert.equal(hits[0][2],opening==='H02'&&i>=5?7:6);
      const [,,y]=planMove(p,m.players,RULES);
      close(Math.abs(y-p.y),RULES.speed*(1+.08*stacks));
    }
    p.speedStacks=0;p.ready=0;p.root=999;
    m.step();
    assert.equal(p.ready-m.tick,opening==='H02'?6:5);
    p.ready=999;
    advance(m,39);assert.equal(p.swiftStacks,5);
    m.step();assert.equal(p.swiftStacks,0);
  }
});

test('H08 removes one poison layer total and prevents direct targeting for 16 ticks',()=>{
  const [m,p,a,b]=fight('H02 H04 H08',36,-80);
  a.cards='S02 S04 S07 S10 S13 SU3'.split(' ');
  a.poison.set(p,{count:2,until:55});
  b.poison.set(p,{count:1,until:60});
  b.hidden=90;
  p.mode='guard';transition(p,p.mode,m.tick);
  advance(m,8);
  assert.deepEqual([a.poison.get(p).count,b.poison.get(p).count],[1,1]);
  assert.equal(ultimate(a,m.tick,m.players),'invalid');
  advance(m,15);assert.equal(a.target,null);
  m.step();assert.equal(a.target,p);
});

test('H14 grants the kill bonus only to the nearest and can slash again at tick 80',()=>{
  const [m,p,...foes]=fight('H03 H06 H09 H10 H14',36,20,50,30,52);
  p.kills=8;p.skillCasts=[];
  function evade(){p.mode='evade';transition(p,p.mode,m.tick);m.step();}
  evade();
  assert.deepEqual(foes.map(v=>v.maxHp-v.hp),[5,28,5,5,0]);
  advance(m,78);evade();
  assert.equal(p.dealt,43);
  assert.deepEqual(p.skillCasts,[2]);
  evade();
  assert.equal(p.dealt,86);
  assert.deepEqual(p.skillCasts,[2,2]);
});

test('S01 keeps the dash and speed on hit, removes all normal pushes but keeps counters',()=>{
  const [m,p,q]=fight('S01 S06',75);
  p.first=true;p.ready=0;m.step();
  close(p.x,628.8);assert.equal(q.x,675);
  p.root=0;q.x=800;
  close(planMove(p,m.players,RULES)[1]-p.x,6);
  p.now+=40;close(planMove(p,m.players,RULES)[1]-p.x,5);
  q.x=p.x+54;p.punch={x:1,y:0};
  punch(p,m.players,[]);finish(m.players);close(q.x,p.x+54);
  p.rebound={start:p.now-5};
  releaseCounter(p,m.players,[],[]);
  close(q.x,p.x+54+1.2*36);
});

test('S04 repeats per target only after 18 ticks without spending or extending the mark',()=>{
  const [m,p,q,r]=fight('S01 S04',80,81);
  p.first=true;
  function fire(t){
    p.now=t;
    p.punch={x:1,y:0};
    const hits=[];punch(p,m.players,hits);
    return hits.map(h=>h[2]);
  }
  assert.deepEqual(fire(20),[27,27]);
  r.y+=30;assert.deepEqual(fire(28),[35]);
  r.y-=30;assert.deepEqual(fire(36),[27,35]);
  assert.deepEqual(fire(46),[35,27]);
  assert.deepEqual(fire(64),[35,35]);
  assert.equal(p.marks.get(q),80);
  assert.deepEqual(fire(80),[27,27]);
  q.x=800;r.x=810;p.root=0;p.now=79;
  close(planMove(p,m.players,RULES)[1]-p.x,5.5);
  p.now=80;close(planMove(p,m.players,RULES)[1]-p.x,5);
});

test('S05 carries fractional ticks until expiry and S06 adds three only at full combo',()=>{
  const [m,p,q]=fight('S03 S05',65);
  q.anchor=999;p.ready=0;p.first=true;
  advance(m,92);
  assert.deepEqual(m.hits.filter(h=>h.from===p.id).map(h=>h.tick),[25,42,58,75,92,112]);
  const [game,a]=fight('S01 S06',65);
  const hits=[];
  for(let i=0;i<6;i++){a.punch={x:1,y:0};punch(a,game.players,hits);}
  assert.deepEqual(hits.map(h=>h[2]),[27,27,27,27,30,30]);
});

test('S07 absorbs 90 raw across attackers and guards only overflow, then expires',()=>{
  const [m,p,a,b]=fight('S01 S04 S07',36,-36);
  p.mode='guard';transition(p,p.mode,m.tick);m.step();
  assert.deepEqual([damage([a,p,50]),damage([b,p,60]),damage([a,p,10])],[0,12,6]);
  assert.equal(p.counter,110);
  assert.equal(p.ironLeft,0);
  assert.equal(p.feedback.find(e=>e.kind==='S07').value,90);
  p.ironLeft=90;p.now+=20;
  assert.equal(damage([a,p,10]),6);
});

test('S09 taunts the three nearest for two seconds including hidden foes without revealing them',()=>{
  const [m,p,a,b,c,d]=fight('S01 S04 S09',72,36,-60,88);
  a.hidden=100;
  p.mode='guard';transition(p,p.mode,m.tick);m.step();
  assert.equal(a.hidden,100);
  for(const q of [a,b,c]){
    assert.equal(q.taunt,p);
    assert.equal(q.tauntEnd,m.tick+40);
  }
  assert.equal(d.taunt,undefined);
});

test('S13 retargets from the landing position for displaced enemies only',()=>{
  const [m,p,a,b,c]=fight('S01 S04 S09 S10 S13',86.4,123,36);
  a.target=c.target=p;c.anchor=100;
  p.mode='evade';transition(p,p.mode,m.tick);advance(m,7);
  close(a.x,715.2);
  assert.equal(a.target,b);assert.equal(c.target,p);
  assert.equal(c.ignored,undefined);
  b.hidden=c.hidden=100;
  advance(m,9);assert.equal(a.target,null);
  m.step();assert.equal(a.target,p);
});

test('S15 and S12 do not stack or discard each other’s remaining time',()=>{
  const [m,p,q,r]=fight('S01 S04 S08 S12 S15',40,-40);
  q.anchor=r.anchor=999;
  p.mode='guard';transition(p,p.mode,m.tick);advance(m,6);
  assert.equal(p.shield,16);
  advance(m,30);
  p.mode='evade';transition(p,p.mode,m.tick);m.step();
  assert.equal(p.shield,16);
  q.extra.push([q,p,4]);m.step();assert.equal(p.shield,12);
  advance(m,28);assert.equal(p.shield,8);
  advance(m,11);assert.equal(p.shield,0);
});

test('SU1 closes at range four, tracks through windup, hits runners and orbiters without a push',()=>{
  for(const runner of [true,false]){
    const [m,p,q]=fight('S03 S05 S07 S10 S15 SU1',144);
    Object.assign(q,{augment:'hwasan',cards:['H02'],mode:runner?'evade':'attack',root:0});
    p.root=0;p.chainEnd=81;p.first=true;
    assert.equal(ultimate(p,m.tick,m.players),'applied');
    m.step();
    close(p.x,690);
    const before=p.x;
    m.step();assert.notEqual(p.x,before);
    if(runner)close(p.x-before,5.8);
    advance(m,58);
    const punches=m.hits.filter(h=>h.from===p.id);
    assert.deepEqual(punches.map(h=>h.tick),[25,33,41,49,57,65,73]);
    assert.ok(punches.every(h=>h.damage===23));
    assert.equal(q.knockUntil,undefined);
    assert.equal(p.punch,null);
    m.step();assert.equal(p.punch.due,m.tick+4);
    assert.equal(p.ready,m.tick+20);
  }
});

test('SU2 movement bonus lasts four seconds and T09 mitigation is multiplicative',()=>{
  const [m,p,q]=fight('S01 S04 S07 S10 S15 SU2',180);
  p.root=0;assert.equal(ultimate(p,m.tick,m.players),'applied');m.step();
  close(p.x,606);
  p.now+=80;
  close(planMove(p,m.players,RULES)[1]-p.x,5);
  const [game,t,v]=fight('T01 T04 T09 T11 T15 TU3',130);
  t.mode='guard';transition(t,t.mode,game.tick);game.step();
  t.poison.set(v,{count:4,until:100});
  assert.equal(damage([v,t,500]),221);
  t.mode='attack';t.root=0;
  close(planMove(t,game.players,RULES)[1]-t.x,5.6);
});
