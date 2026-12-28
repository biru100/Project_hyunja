// Replay real casts on a fixed clock in the public canvas, a phone and a spectator view.
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { Match, nearby, RULES } from '../src/match.js';
import { ultimate, prepare, punch } from '../src/effects.js';
import { serve } from '../src/server.js';

const dir = '../Logs/skills';
await mkdir(dir,{recursive:true});
const m = new Match();
const positions = [[342,412],[684,225],[984,370],[428,618],[765,693],[1072,570],[1082,348]];
const ids = ['SU1','SU2','SU3','TU1','TU2','TU3',null];
for (const [i,[x,y]] of positions.entries()) {
  const p=m.join();
  const cards = ids[i]?.startsWith('T') ? 'T01 T06 T07 T12 T14' : 'S01 S06 S08 S11 S15';
  Object.assign(p,{x,y,augment:cards[0]==='S'?'shaolin':'tang',cards:cards.split(' ').concat(ids[i]),ready:999});
}
m.tick=20;
const [caster]=m.players;
for (const p of m.players.slice(0,-1)) assert.equal(ultimate(p,m.tick,m.players),'applied');
const samples = new Map();
for(let age=0;age<=120;age++){
  m.tick++;
  prepare(m,m.players,[]);
  if(age===7 || age===59){
    caster.punch={x:1,y:0};
    punch(caster,m.players,[]);
  }
  if([8,12,16,23,24,30,40,54,60,63,74,79,80,120].includes(age))samples.set(age,structuredClone({...m.snapshot(),spectators:0}));
}
// Capture a real HU3 cast, including the first snapshot after landing.
const blinkMatch=new Match();
const blade=blinkMatch.join(),enemy=blinkMatch.join();
Object.assign(blade,{x:600,y:400,augment:'hwasan',cards:['H01','H02','H03','H04','H14','HU3']});
Object.assign(enemy,{x:690,y:400,augment:'shaolin'});
blinkMatch.tick=300;
assert.equal(ultimate(blade,blinkMatch.tick,blinkMatch.players),'applied');
for(let age=0;age<=60;age++){
  blinkMatch.tick++;
  blade.y=400+age*4;
  prepare(blinkMatch,blinkMatch.players,[]);
  if([0,1,5,11,12,13,24,59,60].includes(age))
    samples.set(300+age,structuredClone({...blinkMatch.snapshot(),spectators:0}));
}
// The closest opponent anchors the bloom. Each strike stays where its own target stood.
const group=new Match();
const blinkCaster=Object.assign(group.join(),{x:760,y:420,augment:'hwasan',cards:blade.cards});
for(const [x,y] of [[720,420],[680,380],[677,474],[800,472]])
  Object.assign(group.join(),{x,y,augment:'shaolin'});
group.tick=900;
assert.equal(ultimate(blinkCaster,group.tick,group.players),'applied');
for(let age=0;age<=60;age++){
  group.tick++;
  prepare(group,group.players,[]);
  if([0,8,10,11,14,25,60].includes(age))samples.set(900+age,structuredClone({...group.snapshot(),spectators:0}));
}
// One activation, then one block and two simultaneous blocks from opposite sides.
const veilMatch=new Match();
const guard=Object.assign(veilMatch.join(),{x:690,y:450,ready:999,mode:'guard',augment:'hwasan',
  cards:'H02 H04 H07 H10 H15 HU1'.split(' ')});
const right=Object.assign(veilMatch.join(),{x:795,y:450,ready:999,augment:'shaolin'});
const left=Object.assign(veilMatch.join(),{x:585,y:450,ready:999,augment:'shaolin'});
for(let age=0;age<=43;age++){
  if(age===8||age===10)right.extra.push([right,guard,10]);
  if(age===10)left.extra.push([left,guard,10]);
  veilMatch.step();
  if([0,6,8,10,26,40,43].includes(age))samples.set(400+age,structuredClone({...veilMatch.snapshot(),spectators:0}));
}
// Use the same 8 -> 6 absorption for the break and natural-expiry paths.
for(const finish of [false,true]){
  const qi=new Match();
  const p=Object.assign(qi.join(),{x:690,y:450,ready:999,mode:'guard',augment:'hwasan',
    cards:'H02 H04 H09 H12 H15 HU1'.split(' '),root:100});
  const a=Object.assign(qi.join(),{x:795,y:450,ready:999,augment:'shaolin',root:100});
  const b=Object.assign(qi.join(),{x:585,y:450,ready:999,augment:'shaolin',root:100});
  for(let age=0;age<=57;age++){
    if(age===16){
      qi.choose(p,{type:'choose',mode:'attack',seq:1});
      a.extra.push([a,p,1]);b.extra.push([b,p,1]);
    }
    if(finish && age===34)a.extra.push([a,p,8]);
    qi.step();
    if([0,12,16,18,32,34,36,40,46,50,57].includes(age))
      samples.set((finish?600:500)+age,{...qi.snapshot(),spectators:0});
  }
}
// Re-entering evade during the four-second cooldown must not restart either layer.
const whirlMatch=new Match();
const swordsman=Object.assign(whirlMatch.join(),{x:690,y:450,ready:999,mode:'evade',augment:'hwasan',
  cards:'H02 H04 H07 H10 H14 HU3'.split(' ')});
Object.assign(whirlMatch.join(),{x:795,y:450,ready:999,mode:'guard',augment:'shaolin'});
for(let age=0;age<=28;age++){
  // Isolate the card cooldown from the stance switch cooldown.
  if(age===7)swordsman.mode='attack';
  if(age===8)whirlMatch.choose(swordsman,{type:'choose',mode:'evade',seq:age});
  whirlMatch.step();
  if([0,2,6,8,10,18,27,28].includes(age))
    samples.set(700+age,structuredClone({...whirlMatch.snapshot(),spectators:0}));
}
// A moving swordsman leaves a right-facing pose at the start, even after turning.
const plumMatch=new Match();
const plum=Object.assign(plumMatch.join(),{x:690,y:450,ready:999,mode:'evade',augment:'hwasan',
  hair:1,walkTicks:7,bladeRight:true,cards:'H02 H04 H09 H10 H15 HU3'.split(' ')});
Object.assign(plumMatch.join(),{x:795,y:450,ready:999,mode:'guard',augment:'shaolin',root:100});
for(let age=0;age<=33;age++){
  plumMatch.step();
  if(age===0)plum.bladeRight=false;
  if([0,4,8,15,16,20,29,33].includes(age))
    samples.set(800+age,structuredClone({...plumMatch.snapshot(),spectators:0}));
}
// S03 pulls two targets with one release. Keep the return visible after the swing expires.
const shaolin=new Match();
const monk=Object.assign(shaolin.join(),{x:790,y:450,ready:999,augment:'shaolin',root:100,
  cards:'S03 S06 S08 S11 S15 SU1'.split(' ')});
for(const x of [645,695])Object.assign(shaolin.join(),{x,y:450,augment:'shaolin',ready:999,root:100,cards:['S02']});
shaolin.tick=20;
monk.first=true;
for(let age=0;age<=11;age++){
  if(age===1)monk.punch={x:-1,y:0,due:22};
  shaolin.step();
  samples.set(1000+age,structuredClone({...shaolin.snapshot(),spectators:0}));
}
assert.equal(samples.get(1001).swings[0].pull,145);
assert.equal(samples.get(1001).feedback.filter(e=>e.kind==='S03').length,2);
// SU1 does not displace opponents, so S03 must not draw a pull over the flurry.
const combo=new Match();
const casterS=Object.assign(combo.join(),{x:650,y:450,augment:'shaolin',root:100,ready:999,
  cards:monk.cards});
Object.assign(combo.join(),{x:750,y:450,augment:'shaolin',root:100,ready:999,cards:['S02']});
combo.tick=20;
assert.equal(ultimate(casterS,20,combo.players),'applied');
for(let age=0;age<=60;age++){
  if(age===1 || age===9)casterS.punch={x:1,y:0,due:combo.tick+1};
  combo.step();
  casterS.ready=999;
  if([0,1,2,9,60].includes(age))samples.set(1100+age,structuredClone({...combo.snapshot(),spectators:0}));
}
// S01 replaces only the first release, including during an ultimate.
for (const dir of [-1,1]) {
  const room=new Match();
  const actor=Object.assign(room.join(),{x:720,y:450,augment:'shaolin',ready:999,
    cards:'S01 S06 S08 S11 S15 SU1'.split(' ')});
  for(const d of [72,90])Object.assign(room.join(),{x:720+dir*d,y:450,augment:'shaolin',root:100,ready:999,cards:['S02']});
  room.tick=20;
  if(dir===1)assert.equal(ultimate(actor,20,room.players),'applied');
  actor.first=dir!==1;
  const base=dir===1?1300:1200;
  for(let age=0;age<=60;age++){
    if(age===1)actor.first=true;
    if(age===1 || (dir===1 && age===9))actor.punch={x:dir,y:0,due:room.tick+1};
    room.step();
    actor.ready=999;
    if(age===1)assert.equal(actor.x,dir===1 ? 738 : 720-28.8);
    if([0,1,3,9,10,60].includes(age))samples.set(base+age,structuredClone({...room.snapshot(),spectators:0}));
  }
  assert.equal(samples.get(base+1).swings[0].quick,true);
}
// Use the actual guard and damage branches, including a hit before the first broadcast.
for (const hitAt of [0,8,99]) {
  const duel=new Match();
  const monk=Object.assign(duel.join(),{x:690,y:450,mode:'guard',augment:'shaolin',hair:2,ready:999,
    cards:'S02 S06 S07 S11 S13 SU1'.split(' ')});
  const attacker=Object.assign(duel.join(),{x:795,y:450,mode:'guard',augment:'shaolin',ready:999});
  for(let age=0;age<=30;age++){
    if(age===hitAt)attacker.extra.push([attacker,monk,10]);
    duel.step();
    const state=duel.snapshot();
    state.players[0].walkFrame=4;
    samples.set(1400+hitAt*40+age,structuredClone({...state,spectators:0}));
  }
}
// S08 and a charged counter share one sheet. Move away after release to test the frozen center.
for(const automatic of [false,true]){
  const battle=new Match();
  const monk=Object.assign(battle.join(),{x:690,y:450,mode:'guard',augment:'shaolin',ready:999,root:100,
    cards:('S02 S06 '+(automatic?'S07':'S08')+' S12 S13 SU1').split(' ')});
  Object.assign(battle.join(),{x:760,y:450,ready:999,root:100,augment:'tang'});
  if(automatic){battle.tick=20; monk.counter=18;}
  for(let age=0;age<=13;age++){
    monk.x+=4;
    battle.step();
    samples.set((automatic?6100:6000)+age,structuredClone({...battle.snapshot(),spectators:0}));
  }
}
// Play the two guard and two evade variants with a nearby observer.
for(const [base,mode,cards] of [
  [7000,'evade','S09 S11 S13'],[7100,'guard','S09 S11 S13'],
  [7400,'guard','S08 S10 S13'],[7200,'guard','S08 S11 S13'],[7300,'evade','S09 S12 S15']
]){
  const m=new Match();
  const p=Object.assign(m.join(),{x:690,y:450,mode,augment:'shaolin',ready:999,hair:1,
    cards:('S02 S06 '+cards+' SU1').split(' ')});
  const enemy=Object.assign(m.join(),{x:740,y:450,ready:999,root:100,augment:'tang'});
  if(base===7200 || base===7400)m.walls.push({x:690,y:450,until:80,owner:p.id});
  for(let age=0;age<=41;age++){
    if(base===7300 && age===3)enemy.extra.push([enemy,p,4]);
    m.step();
    samples.set(base+age,structuredClone({...m.snapshot(),spectators:0}));
  }
}
// A split opener counts once toward a fourth blade. Reuse the same scene for a flank.
for(const [base,mode,count] of [[7500,'attack',1],[7600,'attack',2],[7700,'guard',1]]){
  const m=new Match();
  Object.assign(m.join(),{x:690,y:450,mode,augment:'hwasan',ready:999,longCount:3,
    cards:'H03 H06 H08 H10 H13 HU1'.split(' ')});
  for(let i=0;i<count;i++)Object.assign(m.join(),{x:790,y:450+i*45,ready:999,root:100,augment:'shaolin'});
  for(let age=0;age<=23;age++){
    m.step();
    if([1,4,7,22,23].includes(age))samples.set(base+age,structuredClone({...m.snapshot(),spectators:0}));
  }
}
// Follow one target, turn to a higher stack on the left, then disengage.
{
  const battle=new Match();
  const add=x=>Object.assign(battle.join(),{x,y:450,mode:'guard',ready:999,augment:'shaolin'});
  const owner=Object.assign(add(720),{mode:'attack',augment:'tang',cards:['T03']});
  const a=add(864), b=add(614);
  owner.poison.set(a,{count:3,until:99});
  owner.poison.set(b,{count:2,until:99});
  for(let i=0;i<=8;i++){
    if(i===6) owner.cards.push('T04');
    if(i===6) owner.poison.get(b).count=4;
    if(i===8) owner.mode='evade';
    battle.step();
    samples.set(8000+i,{...battle.snapshot(),spectators:0});
  }
}
// Replay a crossing arrow and a rock. Only the client keeps the last debris frames.
{
  const battle=new Match();
  for(const x of [690,770])Object.assign(battle.join(),{x,y:450,augment:'shaolin',mode:'guard'});
  const arrow={kind:'arrow',id:1,batch:1,x:546,y:480,endX:834,endY:480,radius:14,start:100,due:120,travel:16};
  const rock={kind:'rock',id:2,batch:2,x:740,y:410,radius:36,start:100,due:130};
  for(const age of [12,20,24,29,30,36,52]){
    battle.tick=100+age;
    const hazards=age<36 ? [arrow,rock] : [];
    samples.set(9000+age,{...battle.snapshot(),hazards,spectators:0});
  }
}
for(const [age,s] of samples) await writeFile(dir+'/'+age+'.json',JSON.stringify(s));
await writeFile(dir+'/rules.json',JSON.stringify({rules:RULES,url:'local'}));
const game=await serve({port:0,screenPort:0});
let browser;
try{
  browser=await chromium.launch({channel:process.env.BROWSER || 'chrome'});
  const errors=[];
  for(const mobile of [false,true]){
    const page=await browser.newPage({viewport:mobile?{width:390,height:844}:{width:1440,height:900},isMobile:mobile,hasTouch:mobile});
    page.on('pageerror',err=>errors.push(err.message));
    await page.goto(mobile?game.url:game.screen.replace('ws:','http:').replace('/screen','/'));
    await page.waitForFunction(()=>frame && rules && background.naturalWidth &&
      Object.values(skills).every(s=>s.image.naturalWidth && s.surface),null,{timeout:60000});
    // Rebuild each packed sheet and compare every pixel with its source.
    const packed=await page.evaluate(()=>{
      let area=0;
      for(const [name,{image,width,height,columns,surface,cells}] of Object.entries(skills)){
        const [source,copy]=[0,1].map(()=>Object.assign(document.createElement('canvas'),
          {width:image.naturalWidth,height:image.naturalHeight}).getContext('2d',{willReadFrequently:true}));
        source.drawImage(image,0,0);
        cells.forEach((c,i)=>{
          if(c)copy.drawImage(surface,c.sx,c.sy,c.w,c.h,i%columns*width+c.x,Math.floor(i/columns)*height+c.y,c.w,c.h);
        });
        const [a,b]=[source,copy].map(c=>c.getImageData(0,0,c.canvas.width,c.canvas.height).data);
        // Alpha must match. Blended color can round by one step in a GPU canvas.
        for(let i=0;i<a.length;i++){
          const alpha=i|3;
          if(a[alpha]!==b[alpha] || Math.abs(a[i]-b[i])*a[alpha]>=255*1.5)throw new Error('Packed '+name+' differs at '+i);
        }
        area+=surface.width*surface.height;
        // The timeline checks below read frame numbers from the source layout.
        skills[name].surface=null;
      }
      return Math.round(area*4/2**20);
    });
    assert.ok(packed<130,'packed sheets use '+packed+' MB');
    console.log('packed sheets match,',packed,'MB');
    // The fixed-clock replay must also stop the live connection watchdog. Otherwise
    // after six seconds of screenshots a reconnect can wipe the local punch tail.
    await page.evaluate(()=>{stopped=true;ws.onmessage=null;ws.close();frame=null;});
    let levels;
    const show=async (age,focus=1,watching=false)=>{
      const state=samples.get(age);
      let view=mobile?{...nearby(state,watching?{watching:focus}:state.players[focus-1]),
        selfId:watching?0:focus,ultimate:watching?undefined:(age>=900 && age<1000) || (age>=300 && age<=360)?'매화무영검':focus===1?'백팔나한권':'만천화우',used:!watching}:state;
      if(mobile && age>=1000){
        const {encodeFrame,decodeFrame}=globalThis.battleFrame;
        const names=Object.fromEntries(view.players.map(p=>[p.id,p.nickname]));
        view=decodeFrame(encodeFrame(view,{id:view.selfId},RULES),RULES,view,names);
      }
      const result=await page.evaluate(state=>{
        performance.now=()=>state.tick*rules.tickMs;
        update(state);
        if (!wall && awaitingEntrance) $('previewArena').click();
        if (!canvas.clientWidth) throw new Error('Skill replay needs a visible arena');
        const draws=[],levels={};
        const original=ctx.drawImage, badge=chargeIcon, ring=drawRing;
        drawRing=function(...args){
          if(args[3]==='#ffadc5')draws.push(['flank',1]);
          if(args[3]===undefined)draws.push(['shield',1]);
          return ring(...args);
        };
        // The HUD stamps the same rock/arrow twice to show charge progress.
        // Only count projectiles drawn in world space for the timeline checks.
        chargeIcon=function(...args) {
          const track=ctx.drawImage;
          ctx.drawImage=original;
          try { return badge(...args); } finally { ctx.drawImage=track; }
        };
        ctx.drawImage=function(image,x,y,w,h,...rest){
          const skill=Object.entries(skills).find(([,s])=>(s.surface || s.image)===image);
          if(skill)(levels[skill[0]]??=[]).push(ctx.globalAlpha);
          if(image===thrust)throw new Error("Overlapping base thrust during flurry");
          if(skill?.[0]==='afterimage' && ctx.getTransform().a>=0)throw new Error('Lost H15 facing');
          if(image===attack && whirls.size)draws.push(['blade'+draws.filter(([name])=>name.startsWith('blade')).length,
            Math.sign(ctx.getTransform().a)]);
          if(skill?.[0]==='wall' && (!frame.walls.length || draws.some(([name])=>name==='wall'))){
            const count=draws.filter(([name])=>name.startsWith('shock')).length;
            draws.push(['shock'+count,y/h*skill[1].columns+x/w]);
          } else if(skill?.[0]==='scent'||skill?.[0]==='strongScent'){
            draws.push(['strong',skill[0]==='strongScent']);
            const index=y/h*skill[1].columns+x/w;
            draws.push([index>=90?'trail':'coil',index]);
          } else if(skill?.[0]==='poison'||skill?.[0]==='poisonStrong'){
            draws.push([skill[0]+draws.length,y/h*skill[1].columns+x/w]);
          } else if(skill?.[0]==='blink'){
            draws.push(['blink'+draws.length,y/h*skill[1].columns+x/w]);
          } else if(skill?.[0]==='parry'||skill?.[0]==='qiGuardHit'){
            const {a,b}=ctx.getTransform();
            const key=skill[0]+draws.filter(([name])=>name.startsWith(skill[0])).length;
            draws.push([key,[y/h*skill[1].columns+x/w,(Math.round(Math.atan2(b,a)*180/Math.PI)+360)%360]]);
          } else if(skill && ['weight','step'].includes(skill[0])){
            const frameIndex=y/h*skill[1].columns+x/w;
            const layer=skill[0]==='weight'?(frameIndex<60?'anchor':'eye'):(frameIndex%53<26?'trail':'gather');
            draws.push([layer,frameIndex]);
          } else if(skill && draws.some(([name])=>name===skill[0]))throw new Error("Duplicate "+skill[0]);
          else if(skill)draws.push([skill[0],y/h*skill[1].columns+x/w]);
          original.call(this,image,x,y,w,h,...rest);
        };
        try{draw()}finally{ctx.drawImage=original;chargeIcon=badge;drawRing=ring}
        return {draws:Object.fromEntries(draws),levels};
      },view);
      levels=result.levels;
      return result.draws;
    };
    const screen = mobile?'phone':'wall';
    for(const age of [12,20,24,24,29,30,36,52]){
      const cast=await show(9000+age);
      assert.equal(cast.arrowPath,age<36?Math.min(19,age):undefined);
      assert.equal(cast.arrow,age>=20&&age<36?0:undefined);
      assert.equal(cast.fallingRock,age<52?age:undefined);
      if(age===24||age===29)await page.screenshot({path:dir+'/hazards-'+screen+'-'+age+'.png'});
    }
    await page.evaluate(()=>{frame=null;});
    const scent=await show(8005);
    assert.equal(scent.strong,false);
    assert.equal(scent.coil,41);
    assert.equal(scent.trail,100);
    await page.screenshot({path:dir+'/scent-'+screen+'.png'});
    assert.equal((await show(8006)).strong,true);
    assert.equal((await show(8006)).coil,36);
    const stopped=await show(8008);
    assert.ok(!('trail' in stopped || 'coil' in stopped));
    await page.evaluate(()=>{frame=null;});
    const first=await show(8);
    assert.equal(first.fist,12);
    if(!mobile){
      assert.deepEqual(first,{wall:8,fist:12,gold:6,fan:9,mint:6,rain:10});
      await page.screenshot({path:dir+'/active.png'});
    }
    assert.equal((await show(12,6)).rain,15);
    const rainPeak=levels.rain[0];
    assert.equal((await show(16,6)).rain,19);
    assert.ok(levels.rain[0]<rainPeak,'TU3 leaves a quieter tail at the origin');
    await page.screenshot({path:dir+'/burst-'+screen+'.png'});
    assert.equal((await show(23,4)).fan,27);
    const pullPeak=levels.fan[0];
    assert.equal((await show(24,4)).fan,28);
    assert.ok(levels.fan[0]<pullPeak,'TU1 clears the center for the final spray');
    assert.equal((await show(30,4)).fan,36);
    assert.ok(!('fan' in await show(40,4)));
    assert.equal((await show(54)).fist,81);
    const finish=await show(60);
    assert.equal(finish.fist,90);
    assert.ok(!('mint' in finish));
    if(!mobile) assert.equal(finish.wall,43);
    await page.screenshot({path:dir+'/finish-'+screen+'.png'});
    assert.equal((await show(63,1,true)).fist,94);
    assert.equal((await show(63,1,true)).fist,94);
    assert.ok(!('fist' in await show(74)));
    const lastBuffs=await show(79,2);
    assert.ok('gold' in lastBuffs);
    if(!mobile)assert.equal(lastBuffs.wall,59);
    const expiredBuffs=await show(80,2);
    assert.ok(!('gold' in expiredBuffs || 'wall' in expiredBuffs));
    assert.deepEqual(await show(120),{});
    // Replay the warning disappearing without sending a second cue.
    const base = samples.get(120);
    for (const age of [4,7,8,16,24,72,73]) {
      const tick = base.tick+1+age;
      const origin = {x:caster.x,y:caster.y,angle:0,start:tick-age};
      const cues = [];
      if (age<8) cues.push({...origin,owner:1,target:0,kind:'HU1',until:origin.start+8});
      if (age<24) cues.push({...origin,owner:2,target:1,kind:'HU2',until:origin.start+24});
      samples.set(200+age,{...base,phase:'battle',tick,cues});
    }
    for (const watching of [false,true]) {
      const replay = age => show(200+age,1,watching);
      assert.deepEqual(await replay(4),{ink:4,plum:6});
      assert.equal((await replay(7)).ink,7);
      assert.deepEqual(await replay(8),{ink:8,plum:12});
      assert.equal((await replay(8)).ink,8);
      assert.deepEqual(await replay(16),{ink:16,plum:24});
      if (!watching) await page.screenshot({path:dir+'/hua-'+screen+'.png'});
      assert.deepEqual(await replay(24),{ink:24});
      assert.deepEqual(await replay(72),{ink:72});
      assert.deepEqual(await replay(73),{});
    }
    for (const watching of [false,true]) {
      const blink=age=>show(300+age,1,watching);
      assert.deepEqual(await blink(0),{});
      assert.deepEqual(await blink(1),{blink0:0});
      assert.deepEqual(await blink(5),{blink0:6});
      assert.deepEqual(await blink(5),{blink0:6});
      assert.deepEqual(await blink(11),{blink0:15});
      assert.deepEqual(await blink(12),{blink0:16});
      assert.deepEqual(await blink(13),{blink0:256,blink1:18,blink2:328});
      assert.deepEqual(await blink(24),{blink0:273,blink1:34,blink2:345});
      assert.deepEqual(await blink(59),{blink0:325,blink1:397});
      assert.deepEqual(await blink(60),{});
    }
    await show(900); // Establish this group's positions before the first cut.
    await show(908);
    assert.deepEqual(await show(911),{blink0:15,blink1:74,blink2:134,blink3:193});
    assert.ok(levels.blink.slice(0,3).every(alpha=>alpha<levels.blink[3]),'Only the latest HU3 cut leads');
    await page.screenshot({path:dir+'/blink-'+screen+'.png'});
    assert.deepEqual(await show(914),{blink0:258,blink1:19,blink2:79,blink3:138,blink4:198,blink5:330});
    await show(925);
    await page.screenshot({path:dir+'/bloom-'+screen+'.png'});
    assert.deepEqual(await show(960),{});
    for (const watching of [false,true]) {
      const veil=age=>show(400+age,1,watching);
      const layers=i=>({veilBack:i,veilFront:i});
      assert.deepEqual(await veil(0),layers(144));
      assert.deepEqual(await veil(6),layers(153));
      if(!watching) await page.screenshot({path:dir+'/veil-'+screen+'.png'});
      assert.deepEqual(await veil(8),{...layers(116),parry0:[0,180]});
      const activeVeil=levels.veilFront[0];
      if(!watching) await page.screenshot({path:dir+'/parry-'+screen+'.png'});
      const triple={...layers(15),parry0:[3,180],parry1:[0,180],parry2:[0,0]};
      assert.deepEqual(await veil(10),triple);
      assert.ok(levels.parry[1]>levels.parry[0]);
      assert.ok(levels.parry[2]>levels.parry[0]+levels.parry[1],'Last parry leads even over two stacked contacts');
      assert.ok(levels.veilFront[0]<activeVeil,'Spent veil recedes behind the last parry');
      if(!watching)await page.screenshot({path:dir+'/parry-final-'+screen+'.png'});
      assert.deepEqual(await veil(10),triple);
      assert.deepEqual(await veil(26),layers(39));
      assert.deepEqual(await veil(40),layers(60));
      assert.deepEqual(await veil(43),{});
    }
    for (const [focus,watching] of [[1,false],[2,false],[2,true]]) {
      const sample=async key=>{
        const {forceStack,...guard}=await show(key,focus,watching);
        assert.equal(forceStack,19); // H09 starts charged while H12 shields the caster.
        return guard;
      };
      assert.deepEqual(await sample(500),{qiGuard:602});
      assert.deepEqual(await sample(512),{qiGuard:620});
      if(focus===1)await page.screenshot({path:dir+'/qi-'+screen+'.png'});
      const pair={qiGuard:457,qiGuardHit0:[3,180],qiGuardHit1:[3,0]};
      assert.deepEqual(await sample(518),pair);
      assert.deepEqual(await sample(518),pair);
      if(focus===1)await page.screenshot({path:dir+'/qi-hit-'+screen+'.png'});
      assert.deepEqual(await sample(532),{qiGuard:478});
      assert.deepEqual(await sample(540),{qiGuard:490});
      assert.deepEqual(await sample(557),{});
      assert.deepEqual(await sample(636),{qiGuardHit0:[27,180]});
      if(focus===1)await page.screenshot({path:dir+'/qi-break-'+screen+'.png'});
      assert.deepEqual(await sample(650),{});
    }
    for (const [focus,watching] of [[1,false],[2,false],[2,true]]) {
      // Focus on the other fighter so the phone must show a nearby cast even on a miss.
      const whirl=age=>show(700+age,focus,watching);
      const layers=i=>({whirlBack:i,whirlFront:i,...(i<9 && {blade0:1,blade1:-1})});
      assert.deepEqual(await whirl(0),layers(0));
      assert.deepEqual(await whirl(2),layers(3));
      if(focus===2 || mobile) await page.screenshot({path:dir+'/whirl-'+(mobile&&focus===1?'self':mobile&&watching?'watch':screen)+'.png'});
      assert.deepEqual(await whirl(6),layers(9));
      assert.deepEqual(await whirl(8),layers(12));
      assert.deepEqual(await whirl(10),layers(15));
      assert.deepEqual(await whirl(10),layers(15));
      assert.deepEqual(await whirl(18),layers(27));
      assert.deepEqual(await whirl(27),{});
      assert.deepEqual(await whirl(28),{});
    }
    for (const [focus,watching] of [[1,false],[2,false],[2,true]]) {
      const replay=age=>show(800+age,focus,watching);
      const image=i=>({afterimage:9*50+i}); // hair 1, walk pose 3
      assert.deepEqual(await replay(0),image(0));
      assert.deepEqual(await replay(4),image(6));
      assert.deepEqual(await replay(8),image(12));
      assert.deepEqual(await replay(8),image(12));
      assert.deepEqual(await replay(15),image(22));
      if(!watching && focus===1)await page.screenshot({path:dir+'/plum-'+screen+'.png'});
      assert.deepEqual(await replay(16),image(24));
      assert.deepEqual(await replay(20),image(30));
      if(!watching && focus===1)await page.screenshot({path:dir+'/petals-'+screen+'.png'});
      assert.deepEqual(await replay(29),image(43));
      assert.deepEqual(await replay(33),{});
    }
    // First snapshot partway through a cast. A duplicate cannot restart it.
    assert.deepEqual(await show(808),{afterimage:462});
    assert.deepEqual(await show(808),{afterimage:462});
    assert.deepEqual(await show(833),{});
    for(const [focus,watching] of mobile?[[1,false],[2,false],[1,true]]:[[1,false]]){
      await page.evaluate(()=>{frame=null;});
      const quick=age=>show(1200+age,focus,watching);
      assert.deepEqual(await quick(0),{});
      assert.deepEqual(await quick(1),{quickFist:0});
      assert.deepEqual(await quick(3),{quickFist:3});
      assert.deepEqual(await quick(3),{quickFist:3});
      if(!watching && focus===1)await page.screenshot({path:dir+'/quick-'+screen+'.png'});
      assert.equal(samples.get(1209).swings.length,0); // Last frame comes from the saved release.
      assert.deepEqual(await quick(9),{quickFist:12});
      assert.deepEqual(await quick(10),{});
      await page.evaluate(()=>{frame=null;});
      const pull=age=>show(1000+age,focus,watching);
      assert.deepEqual(await pull(0),{});
      assert.deepEqual(await pull(1),{hundredStep:0});
      assert.deepEqual(await pull(2),{hundredStep:1});
      assert.deepEqual(await pull(2),{hundredStep:1});
      if(!watching && focus===1)await page.screenshot({path:dir+'/pull-'+screen+'.png'});
      assert.deepEqual(await pull(3),{hundredStep:3});
      assert.deepEqual(await pull(9),{hundredStep:12});
      assert.deepEqual(await pull(11),{});
    }
    await page.evaluate(()=>{frame=null;});
    assert.deepEqual(await show(1300),{});
    assert.deepEqual(await show(1301),{quickFist:0});
    assert.deepEqual(await show(1303),{quickFist:3});
    assert.deepEqual(await show(1309),{fist:13});
    assert.deepEqual(await show(1360),{fist:90});
    await page.evaluate(()=>{frame=null;});
    assert.deepEqual(await show(1100),{});
    assert.deepEqual(await show(1101),{fist:1});
    assert.deepEqual(await show(1102),{fist:3});
    assert.deepEqual(await show(1109),{fist:13});
    assert.deepEqual(await show(1160),{fist:90});
    // Identical poses can occupy one position. A later cast has its own clock.
    const overlap=await page.evaluate(()=>{
      const image={x:690,y:450,walkFrame:0,hair:0,right:false,until:56};
      const batch=Array(150).fill(image);
      const counts=[];
      for(const [tick,images] of [[40,batch],[40,batch],[42,[...batch,{...image,until:58}]],
                                 [56,[{...image,until:58}]],[73,[]],[75,[]]]){
        update({...frame,tick,images});
        counts.push(afterimages.length);
      }
      return counts;
    });
    assert.deepEqual(overlap,[150,150,151,151,1,0]);
    // Two overlapping casts use independent clocks and centers. One caster
    // is outside the nearby player list, so only its cue has coordinates.
    const casts=await page.evaluate(()=>{
      const draws=[],original=ctx.drawImage;
      ctx.save();
      ctx.resetTransform();
      ctx.drawImage=function(image,x,y,w,h,...rest){
        if(image===skills.blink.image){
          const {e,f}=ctx.getTransform();
          draws.push([y/h*skills.blink.columns+x/w,e,f]);
        }
        original.call(this,image,x,y,w,h,...rest);
      };
      try {
        plumBlinks.clear();
        plumBlinks.set(1,{kind:'HU3',start:frame.tick-3,anchors:[],cuts:[{id:0,target:2,x:20,y:30}]});
        plumBlinks.set(3,{kind:'HU3',start:frame.tick-7,anchors:[],cuts:[{id:1,x:90,y:80}]});
        drawPlumBlinks(frame.tick,10,10,1,false,true,new Map([[2,{x:50,y:40}]]));
        drawPlumBlinks(frame.tick+2,10,10,1,false,true,new Map([[2,{x:150,y:140}]]));
        drawPlumBlinks(frame.tick+60,10,10,1,false,true);
      } finally { ctx.drawImage=original; ctx.restore(); }
      return draws;
    });
    assert.deepEqual(casts,[[3,50,40],[68,100,90],[6,50,40],[71,100,90]]);
    for(const [focus,watching] of [[1,false],[2,false],[2,true]]){
      const diamond=(hitAt,age)=>show(1400+hitAt*40+age,focus,watching);
      const base=(2*6+4)*72;
      assert.deepEqual(await diamond(99,6),{diamond:base+9});
      if(focus===2 && !watching)await page.screenshot({path:dir+'/diamond-'+screen+'.png'});
      assert.deepEqual(await diamond(99,22),{diamond:base+33});
      assert.deepEqual(await diamond(99,28),{});
      assert.deepEqual(await diamond(8,6),{diamond:base+9});
      assert.deepEqual(await diamond(8,8),{diamond:base+41});
      assert.deepEqual(await diamond(8,12),{diamond:base+47});
      if(focus===2 && !watching)await page.screenshot({path:dir+'/diamond-hit-'+screen+'.png'});
      assert.deepEqual(await diamond(0,0),{diamond:base+41});
      assert.deepEqual(await diamond(0,0),{diamond:base+41});
      assert.deepEqual(await diamond(0,21),{});
    }
    for(const [base,count] of [[7500,6],[7600,8]]){
      const rays=await show(base+1);
      assert.deepEqual(rays,Object.fromEntries(Array.from({length:count},(_,i)=>['blink'+i,1])));
      await page.screenshot({path:dir+'/split-'+base+'-'+screen+'.png'});
      assert.deepEqual(await show(base+4),{});
    }
    assert.equal((await show(7707,2)).flank,1);
    assert.equal((await show(7722,2)).flank,1);
    assert.equal((await show(7723,2)).flank,undefined);
    for(const base of [6000,6100]){
      for(const watching of [false,true]){
        for(const age of [0,3,5,5,7,12,13]){
          const draws=await show(base+age,1,watching);
          assert.equal(draws.rebound,age<13?Math.floor(age*1.5):undefined);
          assert.equal(draws.shock0,age>=5&&age<11?Math.floor((age-5)/2):undefined);
          if(age===5 && !watching && base===6000)
            await page.screenshot({path:dir+'/rebound-'+screen+'.png'});
        }
      }
      if(mobile)assert.equal((await show(base+5,2)).rebound,undefined);
    }
    for(const watching of [false,true]){
      for(const age of [0,5,6,6,12,23]){
        const {roar,shock0}=await show(7000+age,2,watching);
        assert.equal(shock0,age===6?0:undefined);
        assert.equal(roar,age<23?Math.floor(age*1.5):undefined);
        if(age===6&&!watching)await page.screenshot({path:dir+'/roar-'+screen+'.png'});
      }
      const guard=await show(7104,2,watching);
      assert.deepEqual([guard.anchor,guard.eye],[6,63]);
      assert.equal((await show(7124,2,watching)).eye,81);
      const ended=await show(7140,2,watching);
      assert.equal(ended.eye,undefined);
      assert.equal(ended.anchor,undefined);
      const enhanced=await show(7205,2,watching);
      assert.equal(enhanced.palm,27);
      assert.equal(enhanced.shock0,0);
      assert.equal(enhanced.wallImpact,undefined);
      const palmPeak=levels.palm[0];
      if(!watching)await page.screenshot({path:dir+'/palm-'+screen+'.png'});
      assert.equal((await show(7211,2,watching)).palm,36);
      assert.ok(levels.palm[0]<palmPeak,'S11 palm impression fades without moving');
      for(const age of [5,7,7,13,14]){
        const normal=await show(7400+age,2,watching);
        assert.equal(normal.wallImpact,age<14 ? 13+Math.floor((age-5)*1.5) : undefined);
        assert.equal(normal.palm,undefined);
        if(age===7&&!watching)await page.screenshot({path:dir+'/wall-impact-'+screen+'.png'});
      }
      const shield=await show(6005,2,watching);
      assert.equal(shield.guarding,0);
      assert.equal(shield.shield,1);
      const step=await show(7304,2,watching);
      assert.equal(step.trail%53,6);
      assert.equal(step.gather,undefined);
      assert.equal(step.shield,1);
      if(!watching)await page.screenshot({path:dir+'/step-'+screen+'.png'});
      const expired=await show(7340,2,watching);
      assert.equal(expired.trail,undefined);
      assert.equal(expired.shield,undefined);
    }
    // A moving body, the release point and the later body position must not be conflated.
    await show(6007);
    const centers=await page.evaluate(()=>{
      const saved=frame, original=ctx.drawImage, points=[];
      ctx.save();
      ctx.resetTransform();
      ctx.drawImage=function(image){
        if(image===skills.rebound.image){
          const {e,f}=ctx.getTransform();
          points.push([e,f]);
        }
      };
      try{
        const wave=frame.cues.find(c=>c.kind==='rebound');
        for(const age of [3,5,7]){
          frame={...saved,tick:wave.start+age};
          drawSkills(new Map([[wave.owner,{x:50+age,y:20}]]),0,0,1,16,false,tickArrived);
        }
      }finally{frame=saved;ctx.drawImage=original;ctx.restore();}
      return points;
    });
    assert.deepEqual(centers,[[53,20],[714,450],[714,450]]);

    // A wall impact may be fully absorbed. The compact phone cue intentionally
    // lacks the owner. Check the world stamp, not a hit number or a moving actor.
    await show(7205,2);
    const contact=()=>page.evaluate(()=>{
      const saved=frame, fill=ctx.fillRect, image=ctx.drawImage;
      const point=frame.cues.find(c=>c.kind==='S11');
      const positions=new Map([[1,{x:50,y:50}],[2,{x:80,y:20}]]);
      const shots=[];
      ctx.save();
      ctx.resetTransform();
      try {
        const start=frame.tick;
        const cues=[point,{kind:'SU2',owner:1,start},{kind:'HU2',owner:1,target:2,start}];
        for(const [ms,value] of [[0,0],[0,5],[65,5],[80,5]]){
          frame={...saved,cues,walls:[],feedback:[
            {owner:1,target:1,tick:start,kind:'SU2',value},
            {owner:1,target:2,tick:start,kind:'HU2',value}
          ]};
          const sample={};
          ctx.fillRect=()=>{
            const {e,f}=ctx.getTransform();
            sample.dot=[e,f];
          };
          ctx.drawImage=img=>{
            if(img===skills.palm.image)sample.palm=ctx.globalAlpha;
            if(img===skills.gold.image)sample.gold=ctx.globalAlpha;
            if(img===skills.plum.image)sample.plum=ctx.globalAlpha;
          };
          drawSkills(positions,10,20,1,16,false,tickArrived+ms);
          shots.push(sample);
        }
      }finally{ctx.restore();ctx.fillRect=fill;ctx.drawImage=image;frame=saved;}
      return shots;
    });
    const [empty,confirmed,held,late]=await contact();
    assert.deepEqual(empty.dot,[750,470]);
    assert.deepEqual(confirmed.dot,held.dot);
    assert.deepEqual(held.dot,[750,470]);
    assert.equal(late.dot,undefined);
    for(const layer of ['gold','plum']){
      assert.ok(confirmed[layer]>empty[layer]);
      assert.equal(late[layer],empty[layer]);
    }
    await page.emulateMedia({reducedMotion:'reduce'});
    const [still,pulse]=await contact();
    assert.equal(still.dot,undefined);
    assert.ok(still.palm>0);
    assert.deepEqual(pulse,still);
    await page.emulateMedia({reducedMotion:'no-preference'});

    // Reuse the renderer and camera, including the phone's real two-tick codec.
    const windMatch=new Match();
    const count=mobile ? 2 : 150;
    for(let i=0;i<count;i++)Object.assign(windMatch.join(),{
      augment:'tang',x:450+40*(i%15),y:280+36*Math.floor(i/15),ready:999
    });
    const windState=tick=>{
      windMatch.tick=tick;
      const state={...windMatch.snapshot(),phase:'battle',spectators:0};
      const p=state.players[0];
      if(tick===12){
        p.fivePoisons=true;
        for(const actor of state.players)Object.assign(actor,{spraying:true,actionMask:1});
        Object.assign(p,{actionMask:3,reach:86.4,width:36});
        state.feedback=[{owner:p.id,target:p.id,kind:'T13',tick:11,x:490,y:280,value:0}];
      }
      if(!mobile)return state;
      return {...nearby(state,p),selfId:p.id};
    };
    const result=await page.evaluate(({states,mobile})=>{
      const [before,cast,tail]=states.map(view=>{
        if(!mobile)return view;
        const {encodeFrame,decodeFrame}=globalThis.battleFrame;
        const names=Object.fromEntries(view.players.map(p=>[p.id,p.nickname]));
        return decodeFrame(encodeFrame(view,{id:view.selfId},rules),rules,view,names);
      });
      frame=null;
      let clock=500;
      performance.now=()=>clock;
      update(before);
      clock=600;
      update(cast);
      update(cast);
      const releases=feedback.winds.slice();
      clock=850;
      update(tail);
      const drawWind=()=>{
        const original=ctx.drawImage;
        let draws=0,strong=0;
        ctx.drawImage=function(image,...args){
          if(image===skills.strongWind.image)strong++;
          if(image===skills.wind.image)draws++;
          return original.call(this,image,...args);
        };
        try{draw()}finally{ctx.drawImage=original;}
        return [draws,strong];
      };
      const during=drawWind();
      clock=1050;
      const last=drawWind();
      clock=1100;
      const expired=drawWind();
      frame=null;
      clock=1500;
      update(before);
      clock=1600;
      if(mobile){
        cast.feedback=[];
        for(const p of cast.players)p.actionMask=p.id===cast.selfId ? 1 : 0;
      }
      update(cast);
      clock=1750;
      draw();
      return {during,last,expired,first:releases.slice(0,2)};
    },{states:[10,12,17].map(windState),mobile});
    await page.screenshot({path:dir+'/wind-'+screen+'.png'});
    assert.deepEqual(result,{during:[count-1,2],last:[count-1,1],expired:[0,0],first:[
      {x:490,y:280,reach:64.8,start:550,strong:true},{x:450,y:280,reach:86.4,start:600,strong:true}
    ]});
    await page.close();
  }
  // The web sheets are lossless WebP. shrink-sheets.py groups the colours of the listed ones and
  // stores GuardingQi with rows and columns of cells swapped. Read stored pixels through WebGL, because a 2D canvas
  // premultiplies alpha and rounds the two formats differently.
  const compare=await browser.newPage();
  const grouped=['Fan','Rain','InkSlash','PoisonWind','PoisonWindStrong','PoisonStack','PoisonStackStrong','SoulScent','SoulScentStrong'];
  for(const name of ['PoisonWind','PoisonWindStrong','PoisonStack','PoisonStackStrong','SoulScent','SoulScentStrong','QuickFist','MountainBreakFistMark','HundredStepFist','Fist','Gold','Mint','Fan','Rain','Wall','InkSlash','PlumSeal','PlumBlink','VeilBack','VeilFront','Parry','QiGuard','QiGuardHit','ForceStack','ForceCombo','WhirlBack','WhirlFront','PlumAfterimage','DiamondBody','Rebound','LionRoar','WallBreakPalm','WallImpact','ArrowShot','ArrowPath','FallingRock','ThousandWeight','DiamondStep','GuardingQi']){
    const web=await readFile('public/Skill'+name+'.webp','base64');
    const unity=await readFile('../Assets/Resources/Skill'+name+'.png.bytes','base64');
    const same=await compare.evaluate(async ({urls,mark,grouped,cell})=>{
      const [a,b]=await Promise.all(urls.map(async url=>{
        const image=new Image();
        image.src=url;
        await image.decode();
        const {naturalWidth:width,naturalHeight:height}=image;
        const gl=document.createElement('canvas').getContext('webgl');
        const texture=gl.createTexture();
        gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL,gl.NONE);
        gl.bindTexture(gl.TEXTURE_2D,texture);
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
        gl.bindFramebuffer(gl.FRAMEBUFFER,gl.createFramebuffer());
        gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,texture,0);
        const data=new Uint8Array(4*width*height);
        gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,data);
        return {width,height,data};
      }));
      // Mountain Break's WebP discards RGB only where both pixels are fully transparent.
      const swapped=cell && a.width===b.height && a.height===b.width;
      if(!a.data.some(v=>v) || (!swapped && (cell || a.width!==b.width || a.height!==b.height)))return false;
      if(grouped)return a.data.every((v,i)=>i%4===3 ? Math.abs(v-b.data[i])<=24 :
        Math.abs(v*a.data[i|3]-b.data[i]*b.data[i|3])<=32*255);
      return a.data.every((v,i)=>{
        let j=i;
        if(swapped){
          const pixel=i>>2, x=pixel%a.width, y=Math.floor(pixel/a.width);
          j=4*((Math.floor(x/cell)*cell+y%cell)*b.width+Math.floor(y/cell)*cell+x%cell)+i%4;
        }
        return v===b.data[j] || ((mark || swapped) && !a.data[i|3] && !b.data[j|3]);
      });
    },{urls:['data:image/webp;base64,'+web,'data:image/png;base64,'+unity],mark:name==='MountainBreakFistMark',grouped:grouped.includes(name),cell:name==='GuardingQi'?44:0});
    assert.ok(same,'Skill'+name+' differs from the Unity sheet');
  }
  assert.deepEqual(errors,[]);
  console.log('Verified 39 WebP sheets including Poison Wind, five Shaolin effects, Rebound, Mountain Break Fist, Diamond Body, Quick Fist, Hundred Step Fist, Plum Afterimage, Whirlwind Sword, Qi Guard, Sword Veil and three parries, burst/finisher frames, expiry, camera cut, repeated snapshot, contact timing, fading layers, reduced motion and parity with the Unity sheets');
}finally{
  await browser?.close();
  game.close();
}
