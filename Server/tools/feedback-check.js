import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { Match, nearby, RULES } from '../src/match.js';
import { privateState, ultimate } from '../src/effects.js';
import { serve } from '../src/server.js';

function replay(loadout,ticks,mode='attack'){
  const m=new Match({random:()=>.5});
  const p=Object.assign(m.join({nickname:'현자'}),{x:500,y:450,mode,cards:loadout.split(' '),
    augment:{H:'hwasan',S:'shaolin',T:'tang'}[loadout[0]]});
  const q=Object.assign(m.join({nickname:'상대'}),{x:536,y:450,ready:999,
    cards:'S02 S06 S07 S11 S13 SU1'.split(' '),augment:'shaolin'});
  const pauseFlurry=mode==='guard'&&p.cards[5]==='SU1';
  if(pauseFlurry)p.mode='attack';
  const {encodeFrame,decodeFrame}=globalThis.battleFrame;
  return ticks.map(t=>{
    while(m.tick<t){
      if(m.tick===6&&p.augment==='hwasan'){
        p.stored=3;
        m.choose(p,{type:'choose',seq:1,mode:'attack'});
      }
      if(m.tick===1&&pauseFlurry){
        assert.equal(ultimate(p,m.tick,[p,q]),'applied');
        m.choose(p,{type:'choose',seq:1,mode:'guard'});
      }
      m.step();
    }
    const s=nearby(m.snapshot(),p);
    return decodeFrame(encodeFrame(s,p,RULES),RULES,
      {...s,...privateState(p),cards:p.cards,selfId:p.id},{1:p.nickname,2:q.nickname});
  });
}

function phoneFrame(m,p){
  const view=nearby(m.snapshot(),p);
  const {encodeFrame,decodeFrame}=globalThis.battleFrame;
  const names=Object.fromEntries(view.players.map(q=>[q.id,q.nickname]));
  return decodeFrame(encodeFrame(view,p,RULES),RULES,{...view,...privateState(p),cards:p.cards,selfId:p.id},names);
}

function poisonFrames(count,burst=false){
  const m=new Match({random:()=>.5});
  const p=Object.assign(m.join({nickname:'현자'}),{x:500,y:450,root:100,ready:21,augment:'tang',
    cards:'T02 T06 T07 T12 T15 TU2'.split(' ')});
  const enemy=(x,y)=>Object.assign(m.join(),{x,y,root:100,ready:999,augment:'shaolin',
    cards:'S02 S06 S07 S11 S13 SU1'.split(' ')});
  const q=enemy(556,450);
  if(count===-1){
    // The forced T15 spray runs first; the normal spray is due one tick later.
    p.hidden=21;p.ready=22;
  }else{
    p.poison.set(q,{count:4,until:60});
    for(let i=0;i<count;i++){
      const v=enemy(586,450+(i?37:-37));
      if(burst&&!i)p.poison.set(v,{count:3,until:60});
    }
  }
  m.tick=20;
  const before=phoneFrame(m,p);
  m.step();
  if(count===-1)m.step();
  const after=phoneFrame(m,p);
  assert.equal(after.feedback.filter(e=>e.kind==='T06').length,Math.max(0,count));
  return [before,after];
}

// Replay the actual rule engine through the current phone codec. The same
// contacts can arrive via the parry cue, impact flag and three-hit history.
function contactFrames(skill,attacks=0){
  const m=new Match({random:()=>.5});
  const parry=skill==='H07';
  const p=Object.assign(m.join({nickname:'현자'}),{x:500,y:450,root:100,ready:999,
    augment:parry?'hwasan':'shaolin',cards:(parry?'H02 H05 H07 H11 H15 HU2':'S01 S06 S08 S11 S14 SU3').split(' ')});
  const q=Object.assign(m.join({nickname:'상대'}),{x:536,y:450,root:100,ready:999,augment:'shaolin',
    cards:'S02 S06 S07 S11 S13 SU1'.split(' ')});
  m.tick=20;
  const frame=()=>phoneFrame(m,p);
  if(skill==='S14'){
    const before=frame();
    m.choose(p,{type:'choose',mode:'evade',seq:1});
    m.step();
    return [before,frame()];
  }
  if(skill==='S11'){
    m.walls.push({x:p.x,y:p.y,until:100,owner:p.id});
    if(attacks)m.choose(q,{type:'choose',mode:'guard',seq:1});
  }
  m.choose(p,{type:'choose',mode:'guard',seq:1});
  m.step();
  if(skill==='S11')for(let i=0;i<4;i++)m.step();
  if(parry&&!attacks)while(m.tick<44)m.step();
  const before=frame();
  for(let i=0;parry&&i<attacks;i++)q.extra.push([q,p,10]);
  m.step();
  if(parry&&attacks===4)assert.deepEqual(m.tickHits.map(h=>h.damage),[0,0,0,6]);
  if(skill==='S11')assert.deepEqual(m.tickHits.map(h=>h.damage),attacks?[0,0]:[17,30]);
  return [before,frame()];
}

const game=await serve({port:0,screenPort:0});
let browser;
try{
  await mkdir('../Logs/feedback',{recursive:true});
  browser=await chromium.launch({channel:process.env.BROWSER||'chrome'});
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(game.url);
  await page.waitForFunction(()=>frame&&rules&&background.naturalWidth&&characters.naturalWidth&&attack.naturalHeight&&thrust.naturalHeight&&skills.poison.image.naturalWidth&&skills.poisonStrong.image.naturalWidth);
  assert.equal(await page.evaluate(()=>ws.protocol),globalThis.battleFrame.protocol);
  await page.evaluate(()=>{ws.onmessage=null;});

  async function sample(name,states,expected,absent){
    const result=await page.evaluate(([before,after])=>{
      let now=0;
      performance.now=()=>now;
      frame=null;
      update(before);
      now=100;
      update(after);
      const original=ctx.fillText;
      const drawImage=ctx.drawImage;
      let labels=[],crests=[],branches=0;
      const stroke=ctx.stroke;
      ctx.stroke=function(...args){
        if(this.strokeStyle==='#67f3c0'&&this.lineWidth===2.5)branches++;
        return stroke.apply(this,args);
      };
      ctx.drawImage=function(image,...args){
        if(image===skills.poison.image)crests.push([1+args[1]/64,false,0]);
        if(image===skills.poisonStrong.image)crests.push([1+args[1]/128,true,args[1]===512?args[0]/128:0]);
        return drawImage.call(this,image,...args);
      };
      ctx.fillText=function(s,...args){labels.push(s);return original.call(this,s,...args);};
      const capture=ms=>{labels=[];now=ms;draw();return labels;};
      const initial=capture(170).slice();
      ctx.drawImage=drawImage;
      ctx.stroke=stroke;
      const winds=feedback.winds.map(w=>w.reach);
      now=200;
      update(after);
      const lingering=capture(660);
      const repeated=capture(910);
      ctx.fillText=original;
      // Paint the same immutable frame pair again for the screenshot.
      now=0;frame=null;update(before);now=100;update(after);now=170;draw();
      return {initial,lingering,repeated,crests,branches,winds};
    },states);
    await page.screenshot({path:'../Logs/feedback/'+name+'.png'});
    const expectedCrests=states[1].players.filter(p=>p.poisonStage).map(p=>[p.poisonStage,!!p.poisonStrong,p.poisonAge??0]);
    assert.deepEqual(result.crests,expectedCrests.reverse(),name);
    if(name.startsWith('transfer'))assert.equal(result.branches,states[1].feedback.filter(e=>e.kind==='T06').length,name);
    if(name==='sealed-double')assert.deepEqual(result.winds,[115.2,86.4]);
    for(const re of expected)assert.match(result.initial.join('|'),re,name+' '+JSON.stringify(result));
    if(absent)assert.doesNotMatch(result.initial.join('|'),absent,name);
    if(name==='block'||name==='shield')assert.equal(result.initial.filter(v=>v==='흡수 12').length,1);
    if(name==='parry-end'||name==='wall-guard')assert.equal(result.initial.filter(v=>v==='BLOCK').length,1);
    if(name==='parry-end')assert.equal(result.initial.filter(v=>v==='−6').length,1);
    const results=values=>values.filter(v=>/^(?:독 )?−[0-9]+$|^(MISS|BLOCK)$/.test(v));
    assert.deepEqual(results(result.lingering),results(result.initial),name);
    assert.doesNotMatch(result.repeated.join('|'),/−[0-9]|MISS|BLOCK|폭발 임박|차력·잔향|추가타|오독 폭발/);
    console.log(name,result.initial.join(' '));
  }

  await sample('charge',replay('H02 H04 H09 H10 H15 HU2',[6,7],'guard'),[/차력·잔향  29/,/−29/]);
  await sample('flurry-speed',replay('S02 S05 S07 S11 S13 SU1',[7,8]),[/나한연권 \+20%/],/추가타|−[0-9]/);
  await sample('swift',replay('H02 H05 H07 H11 H15 HU1',[1,5]),[/유운보 3\/5/]);
  await sample('normal-stack',replay('T02 T06 T07 T12 T13 TU1',[36,37]),[],/−[0-9]|독 [0-9]|폭발 임박/);
  await sample('stack',replay('T02 T04 T07 T12 T13 TU1',[36,37]),[],/−[0-9]|독 [0-9]|폭발 임박/);
  await sample('poison',replay('T02 T04 T07 T12 T13 TU1',[48,49]),[/오독 폭발  90/,/−90/],/독 4\/5/);
  await sample('poison-impact',replay('T02 T04 T07 T12 T13 TU1',[52,53]),[]);
  await sample('wait',replay('S02 S05 S07 S11 S13 SU1',[1,2],'guard'),[/연권 · 공격 대기 3\.0초/],/명중|−[0-9]/);
  await sample('finish',replay('S02 S05 S07 S11 S13 SU1',[61,62],'guard'),[],/연권|명중|−[0-9]/);
  await sample('parry-first',contactFrames('H07',1),[/패링 · 2회 남음/,/BLOCK/],/−[0-9]/);
  await sample('parry-end',contactFrames('H07',4),[/3회 차단 · 검막 종료/,/BLOCK/,/−6/],/0회 남음|패링/);
  await sample('parry-expired',contactFrames('H07'),[],/차단|패링|BLOCK/);
  await sample('retreat',contactFrames('S14'),[/후퇴/],/돌파|−[0-9]/);
  await sample('wall-hit',contactFrames('S11'),[/벽 충돌  30/,/−47/],/−30|−17/);
  await sample('wall-guard',contactFrames('S11',1),[/BLOCK/],/벽 충돌|−[0-9]/);
  await sample('transfer-none',poisonFrames(0),[/−84/],/전이/);
  await sample('transfer-one',poisonFrames(1),[/−54/,/전이 1명/],/−54.*−|−84/);
  await sample('transfer-two',poisonFrames(2),[/−54/,/전이 2명/],/−54.*−|−84/);
  await sample('transfer-burst',poisonFrames(2,true),[/−54/,/−41/]);
  await sample('sealed-double',poisonFrames(-1),[/봉독/],/−[0-9]/);
  const frames=replay('S02 S05 S07 S11 S13 SU1',[7,8]);
  const state=frames[1];
  const hit=(owner,target,kind,value)=>({owner,target,kind,value,tick:8,x:500,y:450});
  state.feedback=[hit(1,2,'hit',5),hit(2,1,'hit',7),hit(1,1,'guard',9),hit(1,1,'heal',4)];
  state.hits=[{id:1,tick:8,from:1,to:2,damage:5,hp:261},{id:2,tick:8,from:3,to:2,damage:30,hp:231}];
  await sample('exchange',frames,[/−5/,/−7/,/흡수 9/,/\+4/],/−30|−10|−5.*−5/);
  state.feedback=[hit(2,1,'poison',21)];
  state.hits=[];
  await sample('incoming-poison',frames,[/독 −21/]);
  state.feedback=[hit(1,1,'guard',12)];
  await sample('shield',frames,[/흡수 12/],/−[0-9]/);
  const blocked={id:2,tick:8,from:2,to:1,damage:0,hp:300};
  state.hits=[blocked,{...blocked,id:3}];
  await sample('block',frames,[/BLOCK/],/BLOCK.*BLOCK|−[0-9]/);
  state.feedback=[];
  state.hits=[{...blocked,from:1,to:2,miss:true}];
  await sample('miss',frames,[/MISS/],/BLOCK|−[0-9]/);
  state.feedback=[hit(1,2,'evade',0)];
  state.hits=[];
  await sample('outside',frames,[/MISS/],/BLOCK|−[0-9]/);
  state.feedback=[hit(1,1,'T14',0),hit(2,1,'evade',0)];
  await sample('immune',frames,[/MISS/],/MISS.*MISS|BLOCK|−[0-9]/);
  state.feedback=[hit(1,1,'guard',6)];
  const me=state.players.find(p=>p.id===state.selfId);
  me.impact=1;
  await sample('clipped-shield',frames,[/BLOCK/],/−[0-9]/);
  me.impact=0;
  state.feedback=[];
  state.cues=[{kind:'H07Parry',owner:me.id,start:8,guards:1,angle:0}];
  await sample('clipped-parry',frames,[/BLOCK/],/−[0-9]/);
  state.cues=[];
  state.feedback=[hit(1,1,'T12',3),hit(1,1,'T12',2),hit(2,1,'hit',9)];
  await sample('heal-sum',frames,[/\+5/,/−9/],/\+3|\+2(?:\||$)/);
  state.feedback=[hit(1,1,'T09',36),hit(2,1,'hit',11)];
  await sample('veil-reduction',frames,[/독막 −36%/,/−11/],/BLOCK/);
  state.feedback=[hit(1,2,'TU3',11),hit(1,2,'kill',11)];
  await sample('confirmed-kill',frames,[/만천화우 · 처치/,/−11/]);
  state.feedback=[hit(1,2,'TU3',11),hit(1,3,'kill',2)];
  await sample('another-kill',frames,[/처치/,/−11/],/만천화우 · 처치/);
  // Exercise the same canvas renderer with the public screen's unfiltered events.
  const wall=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');
    canvas.width=640;
    canvas.height=400;
    canvas.style.cssText='width:640px;height:400px;max-width:none';
    document.body.append(canvas);
    const context=canvas.getContext('2d');
    const feedback=createBattleFeedback(context,true);
    const event=(target,kind,value)=>({owner:1,target,kind,value,tick:8,x:target*80,y:230});
    const state={tick:8,alive:150,players:[{id:6,x:460,y:230}],hits:[{tick:8,from:1,to:6,damage:0}],
      feedback:[event(7,'evade',0),event(2,'hit',19),event(3,'hit',20),event(4,'SU1',6),
      event(5,'T04',35),event(1,'guard',27),event(0,'hit',149)]};
    feedback.collect(state,{tick:7},100,50);
    const output=[];
    context.fillText=function(value){output.push([value,this.fillStyle]);};
    function draw(now){
      output.length=0;
      feedback.world(now,new Map(),null,0,0,1,16,null,true);
      return output.slice();
    }
    const visible=draw(700);
    feedback.collect(state,state,710,50);
    const expired=draw(851);
    feedback.collect({...state,alive:2,hits:[],feedback:[event(2,'hit',6)]},{tick:7},900,50);
    const duel=draw(1000);
    feedback.reset();
    const sweep=Array.from({length:60},(_,i)=>({...event(i+2,'hit',5),x:300}));
    feedback.collect({...state,hits:[],broadcast:{focus:{id:1}},
      feedback:[{...event(1,'hit',13),owner:2},...sweep]},{tick:7},1000,50);
    const crowded=draw(1100);
    canvas.remove();
    return {visible,expired,duel,crowded};
  });
  assert.deepEqual(wall.visible,[['MISS','#67f3c0'],['BLOCK','#99dfff'],['−20','#ffda80'],['−6','#ffda80'],['−35','#d89bff']]);
  assert.deepEqual(wall.expired,[]);
  assert.deepEqual(wall.duel,[['−6','#ffffff']]);
  assert.equal(wall.crowded.length,32);
  assert.equal(wall.crowded.filter(([label])=>label==='−13').length,1);
  assert.deepEqual(errors,[]);
} finally {
  await browser?.close();
  game.close();
}
