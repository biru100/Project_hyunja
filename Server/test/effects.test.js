import test from 'node:test';
import assert from 'node:assert/strict';
import {Match} from '../src/match.js';
import {choices} from '../src/cards.js';
import * as fx from '../src/effects.js';

const presets={
  hwasan:'H02 H04 H09 H10 H15 HU1',
  shaolin:'S01 S06 S08 S11 S15 SU3',
  tang:'T01 T06 T07 T12 T14 TU3'
};
function setup(...sects){
  const m=new Match();
  m.tick=20;
  const ps=sects.map((augment,i)=>{
    m.tick=0;
    const p=m.join();
    m.tick=20;
    return Object.assign(p,{augment,cards:presets[augment].split(' '),x:400+36*i,y:300,
      now:20,walls:m.walls,ready:1000});
  });
  return [m,...ps];
}
// Stage cancellation at a fixed effect age, independent of the player's input timer.
function releaseGuardOrEvade(m,p){
  p.modeReady=0;
  assert.equal(m.choose(p,{type:'choose',mode:'attack',seq:2}),'applied');
}
const advance=(m,n)=>{while(n-->0)m.step();};

test('sprays and counters mark the release tick, including empty counters and stealth',()=>{
  for(const sect of ['shaolin','tang']){
    const [m,p,q]=setup(sect,'hwasan');
    q.x=700;
    if(sect==='tang')p.cards[4]='T13';
    m.choose(p,{type:'choose',mode:sect==='tang'?'evade':'guard',seq:1});
    if(sect==='shaolin'){
      advance(m,5);
      assert.equal(m.snapshot().players[0].actionMask,undefined);
    }
    for(const mask of [1,2,undefined]){
      m.step();
      const player=m.snapshot().players[0];
      assert.equal(player.actionMask,mask);
      if(sect==='tang')assert.ok(player.hidden);
    }
  }
});

test('only a connected opening S05 punch grants three seconds of speed without a second pose',()=>{
  for(const first of [true,false])for(const hit of [true,false]){
    const [m,p,q]=setup('shaolin','tang');
    p.cards[1]='S05';
    Object.assign(p,{first,punch:{x:1,y:0}});
    if(!hit)q.y+=100;
    fx.punch(p,m.players,[]);
    assert.equal(p.swing.doublePunch,undefined);
    assert.equal(p.chainEnd,first&&hit?m.tick+60:undefined);
    assert.equal(p.jobs.length,0);
  }
});

test('S05 never delays a pull or adds damage, and S01 never pushes',()=>{
  for(const [card,offset,first,second] of [['S01',96,96,96],['S03',120,79.2,79.2]]){
    const [m,p,q]=setup('shaolin','shaolin');
    const origin=p.x;
    p.cards[0]=card;p.cards[1]='S05';
    p.root=q.root=100;
    q.x=origin+offset;
    Object.assign(p,{first:true,punch:{x:1,y:0,due:m.tick+1}});
    m.step();
    assert.equal(q.hp,q.maxHp-27);
    assert.equal(q.x,origin+first);
    advance(m,2);
    assert.equal(q.x,origin+first);
    assert.equal(q.hp,q.maxHp-27);
    m.step();
    assert.equal(q.hp,q.maxHp-27);
    assert.equal(q.x,origin+second);
  }
});

test('S03 marks a single punch only after actual displacement, including later punches',()=>{
  for(const [first,range,anchor,expected] of [
    [true,151,0,150],[false,108,0,110],[false,90,0,90],[true,80,0,0],
    [true,125,99,0],[false,145,0,0],[true,160,0,0]
  ]){
    const [m,p,q]=setup('shaolin','shaolin');
    p.cards[0]='S03';
    Object.assign(p,{first,punch:{x:1,y:0}});
    Object.assign(q,{x:p.x+range,anchor});
    const hits=[];
    fx.punch(p,m.players,hits);
    assert.equal(p.swing.pull,undefined);
    assert.equal(p.punchSize.r,first?4.2*36:108);
    if(hits.length)assert.equal(hits[0][2],fx.punchDamage);
    fx.finish(m.players);
    assert.equal(p.swing.pull??0,expected);
    assert.equal(q.knockback,Number(q.x!==p.x+range));
    assert.equal(q.x,p.x+(expected?2.2*36:range===80?116:range));
  }
  const [m,p,q,r,s]=setup('shaolin','shaolin','shaolin','shaolin');
  p.cards[0]='S03';
  Object.assign(p,{first:true,punch:{x:1,y:0}});
  q.x=p.x+130;r.x=p.x+95;s.x=p.x+150;s.anchor=99;
  fx.punch(p,m.players,[]);
  fx.finish(m.players);
  assert.equal(m.snapshot().swings[0].pull,130);
  assert.equal(p.feedback.filter(e=>e.kind==='S03').length,2);
});

test('opening and chained H01 dashes each count once, hits and cooldown inputs do not',()=>{
  const [m,p,q,r]=setup('hwasan','shaolin','shaolin');
  m.tick=0;
  p.cards[0]='H01';
  p.cards[5]='HU2';
  p.skillCasts=[];
  q.skillCasts=[];
  q.hp=1;
  m.step();
  assert.deepEqual(p.skillCasts,[0]);
  assert.deepEqual(q.skillCasts,[0]);
  advance(m,10);
  assert.equal(p.dashTarget,r);
  assert.deepEqual(p.skillCasts,[0,0]);
  assert.equal(fx.ultimate(p,m.tick,m.players),'applied');
  assert.equal(fx.ultimate(p,m.tick,m.players),'invalid');
  m.step();
  advance(m,24);
  const choose=mode=>m.choose(p,{type:'choose',mode,seq:p.seq+1});
  choose('guard');m.step();
  choose('guard');advance(m,19);choose('attack');m.step();
  assert.deepEqual(p.skillCasts,[0,0,3,1]);
  assert.ok(!JSON.stringify(m.snapshot()).includes('skillCasts'));
});

test('only a new stealth activation counts for T14 and T15, while T13 always moves',()=>{
  for (const id of ['T13','T14','T15']) {
    const [m,p]=setup('tang','shaolin');
    p.cards[4]=id;
    p.skillCasts=[];
    const choose=mode=>m.choose(p,{type:'choose',mode,seq:p.seq+1});
    choose('evade');advance(m,20);
    choose('guard');advance(m,20);choose('evade');m.step();
    assert.deepEqual(p.skillCasts,id==='T13'?[2,1,2]:[2,1]);
  }
});

test('H14 only cuts enemies inside the starting radius, even while its petals follow the caster',()=>{
  for(const [card,radius] of [['H04',72],['H06',86.4]]){
    const [m,p,edge,out]=setup('hwasan','shaolin','shaolin');
    p.cards[1]=card;
    p.cards[4]='H14';
    Object.assign(edge,{x:p.x+radius,root:1000});
    Object.assign(out,{x:p.x-radius-1,root:1000});
    m.choose(p,{type:'choose',mode:'evade',seq:1});
    m.step();
    assert.ok(p.x<400);
    assert.equal(m.snapshot().players[0].cut.tick,m.tick);
    assert.ok(Math.abs(p.x-out.x)<radius);
    assert.equal(edge.hp,edge.maxHp-20);
    assert.equal(out.hp,out.maxHp);
    advance(m,10);
    assert.equal(edge.hp,edge.maxHp-20);
    assert.equal(out.hp,out.maxHp);
  }
});

test('H09 stores up to three charges before tick 40 and expires at tick 80',()=>{
  const [m,p,q]=setup('hwasan','shaolin');
  m.choose(p,{type:'choose',mode:'guard',seq:1});
  m.step();
  const start=m.tick;
  assert.equal(p.stored,1);
  assert.equal(p.charge,start+40);
  assert.equal(p.charged,start+80);
  const hit=()=>fx.damage([q,p,1],m.players);
  p.now=m.tick=start+39;
  hit();
  assert.equal(m.snapshot().players[0].force,2);
  p.now=m.tick=start+40;
  hit();
  assert.equal(m.snapshot().players[0].force,2);
  p.now=m.tick=start+79;
  assert.equal(m.snapshot().players[0].force,2);
  p.now=m.tick=start+80;
  assert.equal(m.snapshot().players[0].force,undefined);
  fx.slash(p,m.players,[],q);
  assert.equal(p.blades[0].force,undefined);
});

test('leaving guard stops H09 accrual but a release on tick 79 still spends the held stack',()=>{
  const [m,p,q]=setup('hwasan','shaolin');
  m.choose(p,{type:'choose',mode:'guard',seq:1});
  m.step();
  const start=m.tick;
  fx.damage([q,p,1],m.players);
  releaseGuardOrEvade(m,p);
  assert.equal(p.charge,0);
  fx.damage([q,p,1],m.players);
  assert.equal(m.snapshot().players[0].force,2);
  p.now=m.tick=start+79;
  fx.slash(p,m.players,[],q);
  assert.equal(p.blades[0].force,2);
  assert.equal(m.snapshot().players[0].force,undefined);
});

test('H09 marks only the consuming blade, even with H02 and H04',()=>{
  for(const n of [1,2,3]){
    const [m,p,q]=setup('hwasan','shaolin');
    Object.assign(p,{first:true,charge:60,charged:100,mode:'guard',count:4,stored:0});
    for(let i=0;i<(n===3?4:n);i++)fx.damage([q,p,1],m.players);
    assert.equal(m.snapshot().players[0].force,n);
    const hits=[];
    q.x+=500;
    fx.slash(p,m.players,hits,q);
    assert.equal(p.stored,n);
    q.x-=500;
    fx.slash(p,m.players,hits,q);
    assert.equal(m.snapshot().players[0].force,undefined);
    assert.deepEqual(hits.map(h=>h[2]),[13+5*n]);
    for(let i=0;i<4;i++){m.tick++;fx.prepare(m,m.players,hits);}
    assert.deepEqual(p.blades.map(b=>[b.tick,b.force]),[[20,n],[22,undefined],[24,undefined]]);
    assert.ok(p.blades[0].strong);
  }
});

test('Sword Veil plays once, counts simultaneous parries and leaves the fourth hit alone',()=>{
  const [m,p,q]=setup('hwasan','shaolin');
  p.cards[2]='H07';
  m.choose(p,{type:'choose',mode:'guard',seq:1});
  m.step();
  const start=m.tick;
  assert.deepEqual(m.snapshot().cues,[{kind:'H07',owner:p.id,start,until:start+43,guards:3}]);
  m.choose(p,{type:'choose',mode:'guard',seq:2});
  for(let i=0;i<4;i++)q.extra.push([q,p,10]);
  m.step();
  assert.deepEqual(m.tickHits.map(h=>h.damage),[0,0,0,6]);
  const cues=m.snapshot().cues;
  assert.equal(cues[0].guards,0);
  assert.deepEqual(cues.slice(1),[2,1,0].map(guards=>({
    kind:'H07Parry',owner:p.id,start:start+1,until:start+17,guards,angle:0
  })));
  assert.deepEqual(m.snapshot().cues,cues);
  advance(m,16);
  assert.deepEqual(m.snapshot().cues,[cues[0]]);
  advance(m,26);
  assert.deepEqual(m.snapshot().cues,[]);
});

test('losing a Plum Seal target does not cancel Sword Veil or an active parry',()=>{
  const [m,p,q]=setup('hwasan','shaolin');
  p.cards[2]='H07';p.cards[5]='HU2';
  m.choose(p,{type:'choose',mode:'guard',seq:1});
  assert.equal(fx.ultimate(p,m.tick,m.players),'applied');
  q.extra.push([q,p,10]);
  m.step();
  assert.deepEqual(m.snapshot().cues.map(c=>c.kind),['HU2','H07','H07Parry']);
  q.x=700;
  advance(m,4);
  assert.deepEqual(m.snapshot().cues.map(c=>c.kind),['H07','H07Parry']);
});

test('Sword Veil ignores immunity, poison, expiry and cancellation even when damage is zero',()=>{
  for(const cancel of [true,false]){
    const [m,p,q]=setup('hwasan','shaolin');
    p.cards[2]='H07';
    m.choose(p,{type:'choose',mode:'guard',seq:1});
    m.step();
    const start=m.tick;
    p.invulnerable=m.tick+2;
    q.extra.push([q,p,10]);
    m.step();
    p.shield=30;p.shieldEnd=m.tick+60;
    q.extra.push([q,p,10,undefined,undefined,'poison']);
    m.step();
    assert.equal(p.blocks,3);
    if(cancel)releaseGuardOrEvade(m,p);
    else advance(m,21);
    q.extra.push([q,p,10]);
    m.step();
    assert.equal(m.tickHits[0].damage,0);
    assert.deepEqual(m.snapshot().cues,[{kind:'H07',owner:p.id,start,until:start+43,guards:0}]);
  }
});

test('H12 separates simultaneous hits and breaks on both exact and excess damage',()=>{
  for(const last of [3,5]){
    const [m,p,right,left]=setup('hwasan','shaolin','shaolin');
    left.x=p.x-36;
    for(const f of m.players)f.root=m.tick+4; // Hold both impact directions fixed.
    p.cards[3]='H12';
    m.choose(p,{type:'choose',mode:'guard',seq:1});
    m.step();
    const first=m.snapshot();
    assert.equal(first.cues[0].guards,8);
    releaseGuardOrEvade(m,p);
    right.extra.push([right,p,1],[right,p,1]);
    left.extra.push([left,p,3]);
    m.step();
    const partial=m.snapshot();
    assert.deepEqual(partial.cues.map(c=>[c.kind,c.guards,c.angle]),[
      ['H12',3,undefined],['H12Hit',7,0],['H12Hit',6,0],['H12Hit',3,180]
    ]);
    right.extra.push([right,p,last]);
    m.step();
    assert.equal(p.hp,300-(last-3));
    assert.equal(p.shield,0);
    assert.deepEqual(m.snapshot().cues.map(c=>c.guards),[7,6,3,0]);
    assert.equal(first.cues[0].guards,8);
    assert.equal(partial.cues[0].guards,3);
    advance(m,16);
    assert.deepEqual(m.snapshot().cues,[]);
  }
});

test('H12 keeps the break on a lethal overflow without leaving the ring behind',()=>{
  const [m,p,q]=setup('hwasan','shaolin');
  p.cards[3]='H12';
  p.hp=1;
  m.choose(p,{type:'choose',mode:'guard',seq:1});
  q.extra.push([q,p,20]);
  m.step();
  assert.equal(p.hp,0);
  assert.deepEqual(m.snapshot().cues.map(c=>[c.kind,c.guards]),[['H12Hit',0]]);
});

test('H12 fades with its last blossoms and ignores invulnerability, parries and other shields',()=>{
  const [m,p,q]=setup('hwasan','shaolin');
  p.cards[2]='H07';p.cards[3]='H12';
  m.choose(p,{type:'choose',mode:'guard',seq:1});
  q.extra.push([q,p,10]);
  m.step();
  assert.deepEqual(m.snapshot().cues.map(c=>c.kind),['H12','H07','H07Parry']);
  p.invulnerable=m.tick+2;
  q.extra.push([q,p,10]);
  m.step();
  assert.equal(p.shield,8);
  assert.ok(!m.snapshot().cues.some(c=>c.kind==='H12Hit'));
  releaseGuardOrEvade(m,p);
  q.shield=8;q.shieldEnd=m.tick+30;
  q.extra.push([q,p,5],[p,q,5]);
  m.step();
  assert.deepEqual(m.snapshot().cues.filter(c=>c.kind==='H12Hit').map(c=>c.owner),[p.id]);
  advance(m,38);
  assert.equal(p.shield,0);
  assert.deepEqual(m.snapshot().cues.filter(c=>c.kind.startsWith('H12')).map(c=>c.guards),[3]);
  advance(m,17);
  assert.deepEqual(m.snapshot().cues,[]);
});

test('impact history separates shield and damage, merges simultaneous hits, and expires',()=>{
  const [m,p,q]=setup('hwasan','shaolin');
  const strike=(...amounts)=>{
    for(const n of amounts)p.extra.push([p,q,n]);
    m.step();
    return m.snapshot().players[1].impact;
  };
  q.shield=8;q.shieldEnd=30;
  assert.equal(strike(3,3),1);
  assert.equal(q.hp,300);
  assert.equal(strike(2,5,3),6);
  assert.equal(q.hp,292);
  assert.equal(strike(),8);
  q.shield=5;q.shieldEnd=m.tick+1;
  assert.equal(strike(),0);
  q.invulnerable=m.tick+2;
  assert.equal(strike(8),0);
  q.parry=m.tick+2;q.blocks=1;
  assert.equal(strike(8),0);
  q.shield=4;q.shieldEnd=m.tick+2;q.recover=3;
  assert.equal(strike(7),2);
  assert.equal(q.hp,292);
});
test('01 guard retry and subsequent evade transitions do not reset the guard skill',()=>{
  const [m,p]=setup('hwasan','shaolin');
  p.cards[3]='H12';
  const choose=mode=>m.choose(p,{type:'choose',mode,seq:p.seq+1});
  choose('guard');m.step();assert.equal(p.shield,8);
  p.shield=2;choose('guard');m.step();
  assert.equal(p.shield,2);
  advance(m,18);choose('evade');advance(m,60);assert.equal(p.mode,'evade');assert.equal(p.shield,0);
  choose('guard');advance(m,20);assert.equal(p.shield,0);
  assert.equal(choose('evade'),'applied');
});

test('a repeated evade does not reset stealth or stack multiple entries in one tick',()=>{
  const [m,p,q]=setup('tang','hwasan');
  const choose=mode=>m.choose(p,{type:'choose',mode,seq:p.seq+1});
  choose('evade');m.step();
  const end=p.hidden;
  advance(m,19);
  assert.ok(fx.hidden(p));
  m.step();
  assert.equal(p.mode,'evade');
  assert.equal(fx.hidden(p),false);
  q.target=p;
  choose('evade');
  assert.equal(q.target,p);
  m.step();
  assert.equal(p.hidden,end);
  advance(m,158);
  choose('guard');advance(m,20);
  q.target=p;
  assert.equal(choose('evade'),'applied');
  assert.equal(q.target,p);
  assert.equal(fx.hidden(p),false);
  assert.equal(choose('attack'),'cooldown');
  assert.equal(choose('evade'),'applied');
  assert.equal(p.pendingSkills.filter(id=>id==='T14').length,1);
  m.step();
  assert.ok(fx.hidden(p));
  assert.equal(p.hidden,end+200);
});
test('H01 deals 18 dash damage before the next sword attack',()=>{
  const [m,p,q]=setup('hwasan','shaolin');
  p.cards[0]='H01';
  fx.transition(p,'attack',m.tick);
  m.step();
  assert.equal(q.hp,q.maxHp-18);
});
test('H02 shortens the attack interval from six ticks to five at five stacks',()=>{
  for(const stacks of [4,5]){
    const [m,p,q]=setup('hwasan','shaolin');
    Object.assign(p,{ready:0,targetId:q.id,speedStacks:stacks,speedEnd:m.tick+40});
    m.step();
    assert.equal(p.ready,m.tick+(stacks===4?6:5));
    assert.equal(m.snapshot().players[0].cut.ticks,p.ready-m.tick);
  }
});
test('H03 no longer deals contact damage while moving',()=>{
  const [m,p,q]=setup('hwasan','shaolin');
  p.cards[0]='H03';
  q.x=p.x+10;
  m.step();
  assert.equal(q.hp,q.maxHp);
  assert.equal(m.snapshot().players[0].cut,undefined);
});

test('H13 returns to a moving pursuer after the regular stance cooldown',()=>{
  const [m,p,q]=setup('hwasan','shaolin');
  p.cards[4]='H13';
  assert.equal(m.choose(p,{type:'choose',mode:'evade',seq:1}),'applied');
  advance(m,20);
  assert.ok(p.x!==400&&q.x!==436);
  assert.equal(m.choose(p,{type:'choose',mode:'attack',seq:2}),'applied');
  m.step();
  assert.ok(p.recentFeedback.some(e=>e.kind==='H13'&&e.target===q.id));
  assert.equal(q.maxHp-q.hp,12);
});

test('H13 permits a return after the stance cooldown through age 43 but expires at 44 ticks',()=>{
  for(const age of [20,43,44]){
    const [m,p,q]=setup('hwasan','shaolin');
    p.cards[4]='H13';
    p.root=q.root=100; // Keep the original target in range while the real stance timer runs.
    assert.equal(m.choose(p,{type:'choose',mode:'evade',seq:1}),'applied');
    m.step();
    const start=m.tick;
    assert.equal(p.backUntil,start+44);
    advance(m,18);
    const attack={type:'choose',mode:'attack',seq:2};
    assert.equal(m.choose(p,attack),'cooldown');
    advance(m,age-19);
    assert.equal(m.choose(p,attack),'applied');
    m.step();
    assert.equal(m.tick,start+age);
    assert.equal(q.maxHp-q.hp,age<44?12:0);
    assert.deepEqual(p.recentFeedback.map(e=>e.kind),age<44?['H13']:[]);
  }
});

test('H13 cuts only on return, H01 faces through the target even if a normal slash follows',()=>{
  const [m,p,q]=setup('hwasan','shaolin');
  p.cards[4]='H13';
  m.choose(p,{type:'choose',mode:'evade',seq:1});
  m.step();
  assert.equal(p.cut,undefined);
  releaseGuardOrEvade(m,p);
  m.step();
  assert.equal(p.cut.tick,m.tick);
  assert.equal(p.cut.right,true);
  p.cards[0]='H01';
  p.pendingSkills.push('H01');
  Object.assign(q,{x:p.x-42,y:p.y});
  p.ready=0;
  m.step();
  assert.deepEqual(p.cut,{tick:m.tick,ticks:8,right:false});
  assert.deepEqual(m.snapshot().swings.map(s=>s.tick),[m.tick-1,m.tick]);
});

test('ultimates animate at HU1 breakthrough, each valid HU2 cut and HU3 landing',()=>{
  for(const [id,delay,ticks] of [['HU1',8,8],['HU2',0,4],['HU3',12,8]]){
    const [m,p,q]=setup('hwasan','shaolin');
    p.cards[5]=id;
    p.root=q.root=100;
    assert.equal(fx.ultimate(p,m.tick,m.players),'applied');
    advance(m,delay);
    assert.equal(m.snapshot().players[0].cut,undefined);
    m.step();
    assert.deepEqual(m.snapshot().players[0].cut,{tick:m.tick,ticks,right:id!=='HU3'});
    if(id==='HU2'){
      advance(m,4);
      assert.equal(p.cut.tick,m.tick);
      q.x+=250;
      advance(m,4);
      assert.equal(m.snapshot().players[0].cut,undefined);
    }
  }
});

test('H02 consumes H09 and H10 on the first of exactly three blades',()=>{
  const [m,p,q]=setup('hwasan','shaolin');
  Object.assign(p,{stored:3,charged:60,echo:60,first:true});
  const hits=[];
  fx.slash(p,m.players,hits,q);
  for(let i=0;i<5;i++){
    m.tick++;fx.prepare(m,m.players,hits);
    assert.deepEqual(m.snapshot().players[0].cut,{tick:m.tick-(m.tick%2),ticks:2,right:true});
  }
  assert.deepEqual(hits.map(h=>h[2]),[29,6,6]);
  assert.equal(p.speedStacks,3);
  assert.deepEqual(m.snapshot().swings.map(s=>[s.tick,!!s.strong]),[[20,false],[22,false],[24,false]]);
});

test('H02 keeps two kill bonuses on follow-ups while H09 and H10 stay on the first blade',()=>{
  for(const [kills,follow,total] of [[0,6,41],[1,7,44],[2,8,47],[3,8,48],[5,8,50],[149,8,194]]){
    const [m,p,q]=setup('hwasan','shaolin');
    p.cards[1]='H05'; // No strong blade.
    Object.assign(p,{kills,ready:0,first:true,stored:3,charged:60,echo:60});
    advance(m,5);
    assert.deepEqual(m.hits.map(h=>[h.tick,h.damage]),[[21,29+kills],[23,follow],[25,follow]]);
    assert.equal(q.maxHp-q.hp,total);
    assert.equal(p.dealt,total);
  }
});

test('only H04 marks a blade strong, even when charge damage is also present',()=>{
  for(const withH04 of [true,false]){
    const [m,p,q]=setup('hwasan','shaolin');
    if(!withH04)p.cards[1]='H05';
    Object.assign(p,{count:4,stored:1,charged:60});
    const hits=[];
    fx.slash(p,m.players,hits,q);
    assert.deepEqual(hits.map(h=>h[2]),[withH04?18:11]);
    assert.deepEqual(m.snapshot().swings.map(s=>!!s.strong),[withH04]);
  }
});

test('a defeated target cancels the remaining blades as well as the damage',()=>{
  const [m,p,q]=setup('hwasan','shaolin');
  Object.assign(p,{first:true,count:3});
  const hits=[];
  fx.slash(p,m.players,hits,q);
  q.hp=0;
  for(let i=0;i<4;i++){m.tick++;fx.prepare(m,[p],hits);}
  assert.equal(hits.length,1);
  assert.deepEqual(m.snapshot().swings.map(s=>s.tick),[20]);
});
test('03 HU1 endpoint is fixed even if targets leave or a wall appears after confirmation',()=>{
  for(let count=0;count<=2;count++){
    const [m,p,a,b]=setup('hwasan','shaolin','tang');
    assert.equal(fx.ultimate(p,m.tick,m.players),'applied');
    assert.equal(fx.ultimate(p,m.tick,m.players),'invalid');
    if(count<2)b.y+=90;
    if(count<1)a.y+=90;
    m.walls.push({x:515,y:300,owner:a.id,until:99});
    const hits=[];
    for(let i=0;i<9;i++){m.tick++;fx.prepare(m,m.players,hits);}
    assert.equal(p.x,562);assert.equal(hits.length,count);
  }
  const [m,p,q]=setup('hwasan','shaolin');
  p.x=1215;q.x=1230;p.y=q.y=450;
  assert.equal(fx.ultimate(p,20,m.players),'invalid');assert.ok(!p.used);
});
test('H15 freezes the last cut and pre-move pose for exactly 16 ticks',()=>{
  const [m,p,q]=setup('hwasan','shaolin');
  fx.slash(p,m.players,[],q);
  Object.assign(q,{x:p.x,y:p.y+30,target:p});
  fx.slash(p,m.players,[],q); // Vertical cut keeps the right-facing pose.
  Object.assign(p,{hair:3,walkTicks:11});
  const expected={x:p.x,y:p.y,hair:3,walkFrame:m.snapshot().players[0].walkFrame,
    right:true,owner:p.id,until:m.tick+17};
  assert.equal(expected.walkFrame,5);
  m.choose(p,{type:'choose',mode:'evade',seq:1});
  m.step();
  assert.equal(q.ignored.get(p),expected.until);
  assert.deepEqual(m.images,[expected]);
  Object.assign(p,{hair:0,bladeRight:false,walkTicks:1});
  advance(m,15);
  assert.deepEqual(m.images,[expected]);
  m.step();
  assert.deepEqual(m.images,[]);
});

test('04 afterimage breaks lock without area immunity',()=>{
  const [m,p,q]=setup('hwasan','shaolin');q.target=p;
  m.choose(p,{type:'choose',mode:'evade',seq:1});m.step();
  assert.equal(q.target,null);assert.equal(fx.damage([q,p,12],m.players),12);
});
test('05 taunt keeps guard and evade unchanged',()=>{
  const [m,p,a,b,c]=setup('shaolin','tang','hwasan','hwasan');
  c.x=480;p.cards[2]='S09';b.mode='guard';c.mode='evade';
  m.choose(p,{type:'choose',mode:'guard',seq:1});m.step();
  assert.equal(a.target,p);assert.equal(b.mode,'guard');assert.equal(c.mode,'evade');
});
test('S02 aims for four ticks and deals 33 close-range damage every 20 ticks',()=>{
  const [m,p,q]=setup('shaolin','tang');
  p.cards[0]='S02';p.ready=0;q.root=100;
  m.step();
  assert.equal(p.punch.due,m.tick+4);
  assert.equal(p.ready,m.tick+20);
  advance(m,4);
  assert.equal(q.hp,267);
});
test('06 width grows to 2 then resets after missing',()=>{
  const [m,p,q]=setup('shaolin','tang');
  function fire(){p.punch={x:1,y:0};fx.punch(p,m.players,[]);}
  for(let n=0;n<5;n++)fire();
  assert.equal(fx.width(p),2);q.y=420;fire();assert.equal(fx.width(p),1);
});
test('SU3 protects only its owner inside the active wall, including on the cast tick',()=>{
  const [m,p,q]=setup('shaolin','tang');
  p.root=q.root=100;
  assert.equal(fx.ultimate(p,m.tick,m.players),'applied');
  q.extra.push([q,p,72,undefined,undefined,'poison']);
  p.extra.push([p,q,20]);
  m.step();
  assert.deepEqual([p.hp,q.hp],[257,280]);
  const wall=m.walls[0];
  assert.equal(wall.until,m.tick+80);
  assert.equal(fx.damage([null,p,13,'arrow'],m.players),13);
  p.x=wall.x+72;
  assert.equal(fx.damage([q,p,20],m.players),20);
  p.x=wall.x;
  q.x=wall.x+72;
  assert.equal(fx.damage([q,p,20],m.players),20);
  q.x=wall.x;
  advance(m,79);
  p.mode='guard';
  p.shield=5;
  assert.equal(fx.damage([q,p,50],m.players),13); // 50 * 0.6 * 0.6 - 5
  p.mode='attack';
  q.extra.push([q,p,20]);
  m.step();
  assert.equal(m.walls.length,0);
  assert.equal(p.hp,237);
});

test('ordinary counter marks each wall impact once without palm damage',()=>{
  const [m,p,q,r]=setup('shaolin','tang','hwasan');
  p.cards=p.cards.filter(id=>id!=='S11');
  p.now=5;
  p.rebound={start:0};
  m.walls.push({x:p.x,y:p.y,until:100,owner:p.id});
  r.x=q.x;
  const hits=[],cues=[];
  fx.releaseCounter(p,m.players,hits,cues);
  assert.deepEqual(hits.map(h=>h[2]),[12,12]);
  assert.deepEqual(cues.map(c=>[c.kind,c.target,c.until-c.start]),
    [q,r].map(v=>['wallImpact',v.id,9]));
});

test('S08 deals one hit plus a separate S11 collision at the wall',()=>{
  const [m,p,q]=setup('shaolin','tang');
  m.walls.push({x:p.x,y:p.y,until:100,owner:p.id});
  m.choose(p,{type:'choose',mode:'guard',seq:1});m.step();
  advance(m,4);
  assert.equal(q.hp,300);
  m.step();
  assert.deepEqual(m.tickHits.map(h=>h.damage),[17,30]);
  assert.deepEqual(m.cues.filter(c=>c.kind==='S11'||c.kind==='wallImpact').map(c=>c.kind),['S11']);
  assert.equal(q.hp,253);
  m.step();
  assert.equal(q.hp,253);
});
test('S08 follows the moving caster, resolves once at tick five, then leaves the wave in place',()=>{
  const [m,p,leaving,entering]=setup('shaolin','tang','hwasan');
  for(const v of m.players)v.root=100;
  p.cards[3]='S12';
  p.counter=17;
  entering.x=560;
  m.choose(p,{type:'choose',mode:'guard',seq:1});
  m.step();
  const start=m.tick;
  assert.equal(p.counter,0);
  assert.equal(p.counterReady,start+40);
  assert.equal(p.guardReady,180);
  p.x=510;
  leaving.x=400;
  m.choose(p,{type:'choose',mode:'attack',seq:2});
  advance(m,4);
  assert.deepEqual(m.snapshot().cues,[{kind:'rebound',owner:p.id,start,x:510,y:300}]);
  assert.deepEqual([leaving.x,entering.x,p.shield],[400,560,0]);
  m.step();
  assert.deepEqual([leaving.x,entering.x,p.shield,p.shieldEnd],[400,603.2,12,m.tick+60]);
  assert.deepEqual([leaving.hp,entering.hp],[300,288]);
  assert.deepEqual(p.recentFeedback.filter(e=>e.kind==='counter').map(e=>e.value),[1]);
  p.x=520;
  advance(m,7);
  assert.equal(m.snapshot().cues[0].x,510);
  assert.equal(entering.x,603.2);
  assert.equal(p.shieldEnd,start+65);
  m.step();
  assert.deepEqual(m.snapshot().cues,[{kind:'S12',owner:p.id,start:start+5,guards:1}]);
});

test('charged rebound counts immune fighters for S12 and caps the shield at four',()=>{
  for(const count of [0,1,4,5]){
    const [m,p,...targets]=setup('shaolin','tang','tang','tang','tang','tang');
    Object.assign(p,{mode:'guard',counter:18,root:100});
    p.cards[3]='S12';
    targets.forEach((q,i)=>Object.assign(q,{x:i<count?450:600,root:100,anchor:100}));
    advance(m,5);
    assert.equal(p.shield,0);
    assert.equal(p.counterReady,61);
    assert.equal(m.snapshot().cues.length,1);
    m.step();
    assert.equal(p.shield,8+Math.min(count,4)*4);
    assert.deepEqual(targets.map(v=>v.hp),targets.map((_,i)=>i<count?288:300));
    assert.deepEqual(m.snapshot().cues.map(c=>c.kind),['rebound','S12']);
    if(count)assert.equal(m.snapshot().cues[1].guards,Math.min(count,4));
    assert.equal(p.recentFeedback.some(e=>e.kind==='counter'),false);
    assert.equal(targets[0].x,count?450:600);
    // A switch to S08 during the shared cooldown must not restart the wave.
    m.choose(p,{type:'choose',mode:'attack',seq:1});
    m.choose(p,{type:'choose',mode:'guard',seq:2});
    m.step();
    assert.equal(m.snapshot().cues[0].start,21);
    assert.equal(p.counterReady,61);
  }
});

test('elimination during windup leaves the full visual at the last point without combat effects',()=>{
  for(const perk of ['S11','S12']){
    const [m,p,q,v]=setup('shaolin','tang','hwasan');
    for (const fighter of m.players)fighter.root=100;
    v.x=600;
    p.cards[3]=perk;
    p.counter=18;
    m.step();
    p.x=412;
    m.walls.push({x:p.x,y:p.y,until:100,owner:q.id});
    v.extra.push([v,p,500]);
    m.step();
    assert.equal(p.hp,0);
    advance(m,4);
    assert.deepEqual(m.snapshot().cues,[{kind:'rebound',owner:p.id,start:21,x:412,y:300}]);
    assert.deepEqual([q.x,q.hp,p.shield],[436,300,0]);
    assert.deepEqual(m.tickHits,[]);
    advance(m,7);
    assert.equal(m.snapshot().cues.length,1);
    m.step();
    assert.deepEqual(m.snapshot().cues,[]);
  }
});

test('impulse history ignores a blocked shove and continuous suction but records a partial displacement',()=>{
  const [m,p,q]=setup('tang','shaolin');
  Object.assign(p,{x:600,y:450,root:50,pull:44});
  Object.assign(q,{x:700,y:450,root:50});
  advance(m,2);
  assert.ok(q.x<700);
  assert.equal(q.knockback,0);
  q.walls=[{x:q.x+80,y:450}];
  assert.equal(fx.shove(q,q.x+36,q.y),true);
  assert.equal(q.knockback,0);
  q.walls=[];
  assert.equal(fx.shove(q,2000,q.y),true);
  assert.equal(q.knockback,1);
});

test('S13 leaves a seal, then pushes once six ticks later using current targets',()=>{
  const [m,p,inside,leaving,entering,immune]=setup('shaolin','tang','tang','tang','tang');
  p.cards[4]='S13';
  for(const q of m.players){q.root=100;q.y=450;}
  inside.x=450;
  leaving.x=425;entering.x=510;immune.x=420;immune.anchor=100;
  m.choose(p,{type:'choose',mode:'evade',seq:1});m.step();
  assert.deepEqual(m.snapshot().cues,[{kind:'S13',owner:p.id,start:21,until:44,x:400,y:450}]);
  assert.deepEqual([inside.x,leaving.x],[450,425]);
  p.x=365;leaving.x=487;entering.x=313.6;
  assert.equal(m.choose(p,{type:'choose',mode:'attack',seq:2}),'cooldown');
  advance(m,5);
  assert.equal(inside.x,450);
  m.step();
  assert.deepEqual([inside.x,leaving.x,immune.x],[478.8,487,420]);
  assert.ok(Math.abs(entering.x-284.8)<1e-6);
  const masks=()=>m.snapshot().players.map(p=>p.knockback??0);
  assert.deepEqual(masks(),[0,1,0,1,0]);
  assert.equal(inside.hp,300);
  m.step();
  assert.deepEqual(masks(),[0,2,0,2,0]);
  m.step();
  assert.deepEqual(masks(),[0,0,0,0,0]);
  advance(m,15);
  assert.equal(inside.x,478.8);
  assert.deepEqual(m.snapshot().cues,[]);
});

test('eliminating the roaring monk before release cancels S13',()=>{
  const [m,p,q,r]=setup('shaolin','tang','tang');
  p.cards[4]='S13';
  for(const who of m.players)who.root=100;
  m.choose(p,{type:'choose',mode:'evade',seq:1});m.step();
  r.extra.push([r,p,500]);
  advance(m,7);
  assert.equal(p.hp,0);
  assert.equal(q.x,436);
  assert.deepEqual(m.snapshot().cues,[]);
});

test('08 iron guard counts original damage once, environment cannot charge counters',()=>{
  const [m,p,q]=setup('shaolin','hwasan');p.mode='guard';p.iron=40;p.ironLeft=90;
  const row=[q,p,30];const n=fx.damage(row,m.players);fx.record(p,q,n,row[6]);
  assert.equal(n,0);assert.equal(p.counter,30);
  for(const [kind,base,loss] of [['rock',20,20],['arrow',13,2]]){
    p.shield=5;
    assert.equal(fx.damage([null,p,base,kind],m.players),loss);
    assert.equal(p.counter,30);
  }
});
test('S10 carries small losses and restores the larger half now, the rest one second later',()=>{
  const [m,p,q]=setup('shaolin','hwasan');
  p.cards[3]='S10';
  p.mode='guard';
  q.extra.push([q,p,5]);
  m.step();
  assert.equal(p.hp,p.maxHp-3);
  q.extra.push([q,p,15]);
  m.step();
  assert.equal(p.hp,p.maxHp-10);
  assert.deepEqual(p.recentFeedback.map(e=>[e.kind,e.value]),[['S10',2]]);
  advance(m,19);
  assert.equal(p.hp,p.maxHp-10);
  m.step();
  assert.equal(p.hp,p.maxHp-9);
  assert.deepEqual(p.recentFeedback.map(e=>[e.kind,e.value]),[['S10',1]]);
  advance(m,40);
  assert.equal(p.hp,p.maxHp-9);
});

test('S10 never saves a fighter eliminated by simultaneous damage',()=>{
  const [m,p,q]=setup('shaolin','hwasan');
  p.cards[3]='S10';
  p.mode='guard';p.hp=12;
  q.extra.push([q,p,10],[q,p,10]);
  m.step();
  assert.equal(p.hp,0);
  assert.equal(m.result.winner,q.id);
  assert.ok(!p.recentFeedback.some(e=>e.kind==='S10'));
});

test('normal poison detonates only on the fifth stack for 36 damage',()=>{
  const [m,p,q]=setup('tang','shaolin');
  p.cards[0]='T02';
  p.cards[1]=null; // Isolate base poison from the three detonation modifiers.
  q.x=412;
  const hits=[];
  for(let i=1;i<=4;i++){
    fx.spray(p,m.players,hits);
    assert.equal(p.poison.get(q).count,i);
    assert.equal(hits.length,0);
    assert.equal(p.recover,0);
    p.now+=12;
  }
  fx.spray(p,m.players,hits);
  assert.deepEqual(hits.map(h=>h[2]),[36]);
  assert.equal(p.poison.has(q),false);
  assert.equal(p.recover,3);
});

test('09 poison belongs to its attacker and expires separately',()=>{
  const [m,p,q,v]=setup('tang','tang','shaolin');
  const hits=[];p.cards[1]='T05';p.first=true;v.x=412;
  fx.spray(p,m.players,hits);fx.spray(q,m.players,hits);
  assert.equal(p.poison.get(v).count,2);assert.equal(q.poison.get(v).count,1);
  for(let i=3;i<=4;i++){
    p.now++;fx.spray(p,m.players,hits);
    assert.equal(p.poison.get(v).count,i);
    assert.equal(hits.length,0);
  }
  p.now++;fx.spray(p,m.players,hits);
  assert.equal(hits.length,1);assert.equal(q.poison.get(v).count,1);
  assert.equal(hits[0][2],40);assert.equal(p.poison.get(v).count,2);
});
test('T07 sprays immediately and returns to the guard interval after 12 ticks',()=>{
  const [m,p]=setup('tang','shaolin');
  p.cards[0]='T02';
  m.choose(p,{type:'choose',mode:'guard',seq:1});
  m.step();
  assert.equal(p.sprayed,m.tick);
  assert.equal(p.fast,m.tick+12);
  assert.equal(p.ready,m.tick+12);
  advance(m,12);
  assert.equal(p.sprayed,m.tick);
  assert.equal(p.ready,m.tick+20);
});
test('T13 only poisons within 1.8 units and reports the same radius',()=>{
  const [m,p,edge,outside]=setup('tang','shaolin','shaolin');
  p.cards[4]='T13';
  edge.x=p.x+1.8*36;
  outside.x=edge.x+1;
  m.choose(p,{type:'choose',mode:'evade',seq:1});
  m.step();
  assert.ok(p.poison.has(edge));
  assert.ok(!p.poison.has(outside));
  assert.equal(m.snapshot().players[0].reach,64.8);
});
test('10 five poison explosions cap healing at nine and transfer once',()=>{
  const [m,p,...rest]=setup('tang',...Array(5).fill('shaolin'));
  for(const q of rest){q.x=415;p.poison.set(q,{count:4,until:99});}
  const hits=[];fx.spray(p,m.players,hits);
  assert.deepEqual(hits.map(h=>h[2]),[54,41,41,41,41]);
  assert.equal(p.feedback.filter(e=>e.kind==='T06').length,2);
  assert.equal(p.recover,9);
});
test('11 execution threshold and simulated zone bypass',()=>{
  const [m,p,a,b]=setup('tang','shaolin','hwasan');
  a.maxHp=b.maxHp=100;a.hp=23;b.hp=24;
  fx.ultimate(p,m.tick,m.players);
  const rows=[];
  for(let i=0;i<13;i++){m.tick++;fx.prepare(m,m.players,rows);}
  assert.deepEqual(rows.map(r=>fx.damage(r,m.players)),[23,18]);
  assert.equal(fx.damage([a,p,20],m.players),0);
  assert.equal(fx.damage([null,p,20,null,null,'zone'],m.players),20);
});
test('SU1 always ends with one visual at tick 60, even without a target, in guard or after elimination',()=>{
  for(const mode of ['no-target','guard','last-punch','multi-hit','eliminated']){
    const [m,p,a,b]=setup('shaolin','hwasan','shaolin');
    p.cards[5]='SU1';
    if(mode==='no-target')a.hidden=b.hidden=1000;
    assert.equal(fx.ultimate(p,m.tick,m.players),'applied');
    const hits=[];
    const step=()=>{m.tick++;fx.prepare(m,m.players.filter(v=>v.hp),hits);};
    step();
    const start=m.tick;
    assert.equal(p.fury,start+60);
    if(mode==='guard')assert.equal(m.choose(p,{type:'choose',mode:'guard',seq:1}),'applied');
    if(mode==='eliminated')p.hp=0;
    for(let i=0;i<59;i++)step();
    if(mode==='last-punch'){
      p.punch={x:0,y:-1};
      fx.punch(p,m.players,hits);
    }
    if(mode==='multi-hit'){
      p.punch={x:1,y:0};
      fx.punch(p,m.players,hits);
      assert.equal(hits.length,2);
    }
    const before=hits.length;
    assert.ok(!m.snapshot().cues.some(c=>c.kind==='SU1Finish'));
    step();
    const [cue]=m.snapshot().cues;
    assert.deepEqual(cue,{kind:'SU1Finish',owner:p.id,x:p.x,y:p.y,start:start+60,
      until:start+74,angle:mode==='last-punch'?-90:0,target:0});
    for(let i=0;i<14;i++){
      assert.deepEqual(m.snapshot().cues,[cue]);
      step();
    }
    assert.deepEqual(m.snapshot().cues,[]);
    assert.equal(hits.length,before);
  }
});

test('TU3 burst only follows a resolved cast and stays at the impact position during stealth',()=>{
  for(const cancelled of [false,true]){
    const [m,p]=setup('tang','shaolin','hwasan');
    assert.equal(fx.ultimate(p,m.tick,m.players),'applied');
    const hits=[];
    const step=()=>{m.tick++;fx.prepare(m,m.players.filter(v=>v.hp),hits);};
    for(let i=0;i<12;i++)step();
    assert.equal(m.snapshot().cues[0].kind,'TU3');
    if(cancelled)p.hp=0;
    p.x=415;
    step();
    p.x=460;
    assert.equal(hits.length,cancelled?0:2);
    if(cancelled)assert.deepEqual(m.snapshot().cues,[]);
    else {
      const [burst]=m.snapshot().cues;
      assert.equal(burst.kind,'TU3Burst');
      assert.equal(burst.x,415);
      assert.equal(burst.start,33);
      assert.equal(p.hidden,53);
      assert.ok(fx.hidden(p));
    }
  }
});

test('all builds survive strategy changes, casts and snapshots without invalid numeric state',()=>{
  for(const sect of Object.keys(presets)){
    for(let code=0;code<729;code++){
      const [m,p,q]=setup(sect,'shaolin');
      p.ready=0;p.cards=[];
      for(let r=1;r<=6;r++)p.cards.push(choices(p,r)[Math.floor(code/3**(r-1))%3].id);
      fx.transition(p,'attack',20);
      assert.equal(fx.ultimate(p,20,m.players),'applied');
      advance(m,5);
      m.choose(p,{type:'choose',mode:'guard',seq:1});advance(m,20);
      assert.equal(m.choose(p,{type:'choose',mode:'evade',seq:2}),'applied');advance(m,25);
      for(const v of m.snapshot().players)assert.ok([v.hp,v.x,v.y].every(Number.isFinite),p.cards.join(' '));
    }
  }
});

test('S04 aggregates active owners and ignores unrelated marks and expiration',()=>{
  const [m,a,b,c,q]=setup('shaolin','shaolin','hwasan','tang');
  a.cards[0]=b.cards[0]='S04';
  a.marks.set(q,21); b.marks.set(q,23); c.marks.set(q,30);
  const target=()=>m.snapshot().players.at(-1);
  assert.equal(target().mountainMark,3);
  m.tick=21;
  assert.equal(target().mountainMark,2);
  m.tick=23;
  assert.equal(target().mountainMark,undefined);
  assert.equal(target().mountainBreaks,undefined);
});

test('S04 emits one break per target tick only for HP loss, independent of remaining marks',()=>{
  for(const defense of [{},{mode:'guard',parry:50,blocks:1,shield:31,shieldEnd:50},{parry:50,blocks:2},{invulnerable:50}]){
    const [m,a,q,b]=setup('shaolin','shaolin','shaolin');
    Object.assign(q,defense);
    for(const p of [a,b]){
      p.cards=['S04'];
      p.marks.set(q,80);
      p.first=false;
      p.punch={x:Math.sign(q.x-p.x),y:0,due:21};
    }
    const hp=q.hp;
    m.step();
    assert.equal(a.marks.get(q),80);
    assert.equal(b.marks.get(q),80);
    const success=!Object.keys(defense).length;
    assert.equal(q.hp<hp,success);
    assert.equal(m.snapshot().players[1].mountainBreaks,success?1:undefined);
    b.marks.set(q,80);
    assert.equal(m.snapshot().players[1].mountainMark,59);
    advance(m,1);
    assert.equal(m.snapshot().players[1].mountainBreaks,success?2:undefined);
    advance(m,7);
    assert.equal(m.snapshot().players[1].mountainBreaks,undefined);
  }
});

test('S04 a new first punch can trigger and refresh the mark on the same tick',()=>{
  const [m,p,q]=setup('shaolin','shaolin');
  p.cards=['S04'];
  for (const expected of [undefined,1]) {
    Object.assign(p,{first:true,punch:{x:1,y:0,due:m.tick+1}});
    m.step();
    const target=m.snapshot().players[1];
    assert.equal(target.mountainMark,60);
    assert.equal(target.mountainBreaks,expected);
  }
});
