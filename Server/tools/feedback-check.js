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
      let labels=[],crests=[];
      ctx.drawImage=function(image,...args){
        if(image===skills.poison.image)crests.push([1+args[1]/64,false,0]);
        if(image===skills.poisonStrong.image)crests.push([1+args[1]/128,true,args[1]===512?args[0]/128:0]);
        return drawImage.call(this,image,...args);
      };
      ctx.fillText=function(s,...args){labels.push(s);return original.call(this,s,...args);};
      const capture=ms=>{labels=[];now=ms;draw();return labels;};
      const initial=capture(170).slice();
      ctx.drawImage=drawImage;
      now=200;
      update(after);
      const repeated=capture(660);
      ctx.fillText=original;
      // Paint the same immutable frame pair again for the screenshot.
      now=0;frame=null;update(before);now=100;update(after);now=170;draw();
      return {initial,repeated,crests};
    },states);
    await page.screenshot({path:'../Logs/feedback/'+name+'.png'});
    assert.deepEqual(result.crests,states[1].players.filter(p=>p.poisonStage).map(p=>[p.poisonStage,!!p.poisonStrong,p.poisonAge??0]),name);
    for(const re of expected)assert.match(result.initial.join('|'),re,name+' '+JSON.stringify(result));
    if(absent)assert.doesNotMatch(result.initial.join('|'),absent,name);
    assert.doesNotMatch(result.repeated.join('|'),/−[0-9]|폭발 임박|차력·잔향|추가타|오독 폭발/);
    console.log(name,result.initial.join(' '));
  }

  await sample('charge',replay('H02 H04 H09 H10 H15 HU2',[6,7],'guard'),[/차력·잔향  29/,/−29/]);
  await sample('flurry-speed',replay('S02 S05 S07 S11 S13 SU1',[7,8]),[/나한연권 \+20%/],/추가타|−[0-9]/);
  await sample('swift',replay('H02 H05 H07 H11 H15 HU1',[1,5]),[/유운보 3\/5/]);
  await sample('normal-stack',replay('T02 T06 T07 T12 T13 TU1',[36,37]),[],/−[0-9]|독 [0-9]|폭발 임박/);
  await sample('stack',replay('T02 T04 T07 T12 T13 TU1',[36,37]),[],/−[0-9]|독 [0-9]|폭발 임박/);
  await sample('poison',replay('T02 T04 T07 T12 T13 TU1',[48,49]),[/오독 폭발  90/,/−90/],/독 4\/5/);
  await sample('poison-impact',replay('T02 T04 T07 T12 T13 TU1',[52,53]),[]);
  await sample('wait',replay('S02 S05 S07 S11 S13 SU1',[1,2],'guard'),[/연권 · 공격 대기/],/명중|−[0-9]/);
  await sample('finish',replay('S02 S05 S07 S11 S13 SU1',[61,62],'guard'),[],/연권|명중|−[0-9]/);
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
    const state={tick:8,players:[],feedback:[event(2,'hit',19),event(3,'hit',20),event(4,'SU1',6),
      event(5,'T04',35),event(1,'guard',27),event(0,'hit',149)]};
    feedback.collect(state,{tick:7},100,50);
    const output=[];
    context.fillText=function(value){output.push([value,this.fillStyle]);};
    function draw(now){
      output.length=0;
      feedback.world(now,new Map(),null,0,0,1,16,null,true);
      return output.slice();
    }
    const visible=draw(550);
    feedback.collect(state,state,560,50);
    const expired=draw(601);
    canvas.remove();
    return {visible,expired};
  });
  assert.deepEqual(wall.visible,[['−20','#ffda80'],['−6','#ffda80'],['−35','#d89bff']]);
  assert.deepEqual(wall.expired,[]);
  assert.deepEqual(errors,[]);
} finally {
  await browser?.close();
  game.close();
}
