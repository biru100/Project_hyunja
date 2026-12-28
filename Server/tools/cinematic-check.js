// Exercise the presentation with normal snapshots and controlled tick sequences.
// Nothing is sent back to the match. The browser paths use the same server as the demo.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {Match, nearby, RULES} from '../src/match.js';
import {privateState} from '../src/effects.js';
import {serve} from '../src/server.js';

const match=new Match({random:()=>.5});
const hero=Object.assign(match.join({nickname:'검객'}),{x:500,y:450,augment:'hwasan',cards:'H02 H04 H07 H11 H15 HU1'.split(' ')});
const monk=Object.assign(match.join({nickname:'권사'}),{x:590,y:450,augment:'shaolin',cards:'S02 S06 S07 S11 S13 SU1'.split(' ')});
const game=await serve({port:0,screenPort:0});
const dir='../Logs/cinematic/';
let browser;
try {
  await mkdir(dir,{recursive:true});
  browser=await chromium.launch({channel:process.env.BROWSER||'chrome'});
  const phone=await browser.newPage({viewport:{width:390,height:844},isMobile:true});
  const wall=await browser.newPage({viewport:{width:1366,height:768}});
  const errors=[];
  for(const page of [phone,wall]){
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(page===wall ? game.screen.replace('ws:','http:').replace('/screen','/') : game.url);
    await page.waitForFunction(()=>frame && background.naturalWidth && characters.naturalWidth);
    await page.evaluate(()=>{ws.onmessage=null;stopped=true;});
  }
  const initial=match.snapshot();
  const {encodeFrame,decodeFrame}=globalThis.battleFrame;
  function personal(tick,hp,kills=0,feedback=[]){
    hero.hp=hp;
    hero.kills=kills;
    match.tick=tick;
    const s=nearby({...match.snapshot(),feedback},hero);
    return decodeFrame(encodeFrame(s,hero,RULES),RULES,
      {...s,...privateState(hero),cards:hero.cards,selfId:hero.id},{1:hero.nickname,2:monk.nickname});
  }
  const event=(kind,value)=>({tick:7,owner:1,target:kind==='kill'?2:1,x:500,y:450,kind,value});
  const show=async (page,state)=>page.evaluate(s=>update(s),state);
  const label=async()=>phone.evaluate(()=>{
    const seen=[], original=ctx.fillText;
    ctx.fillText=function(s,...a){seen.push(s);original.call(this,s,...a);};
    try {draw();} finally {ctx.fillText=original;}
    return seen.join('|');
  });
  for(const [tick,hp,level] of [[1,91,null],[2,90,'low'],[3,45,'critical'],[4,15,'last'],[5,8,'last']]){
    await show(phone,personal(tick,hp));
    assert.equal(await phone.locator('.arena').getAttribute('data-peril'),level);
  }
  await phone.screenshot({path:dir+'peril.png'});
  assert.deepEqual(await phone.evaluate(()=>{
    const strong={first:2,start:0,own:true,tier:damageTier(30)};
    const light={...strong,tier:damageTier(15)};
    const compression=(hit,ms)=>impactPose(hit,ms).sx;
    return [compression(strong,0)===compression(strong,50),
      compression(light,0)>compression(light,50),compression(strong,120)<1,
      compression(strong,220)===1];
  }),[true,true,true,true]);
  await show(phone,personal(6,8));
  const saved=personal(7,158,1,[event('kill',12),event('heal',150)]);
  await show(phone,saved);
  assert.match(await label(),/기사회생\s+8 → 158/);
  assert.equal(await phone.locator('.arena').getAttribute('data-peril'),null);
  await phone.screenshot({path:dir+'rescue.png'});
  await phone.evaluate(()=>{frame=null;});
  await show(phone,saved);
  assert.doesNotMatch(await label(),/기사회생/);
  await show(phone,personal(8,8,1));
  await show(phone,personal(9,12,1,[{...event('heal',4),tick:9}]));
  assert.doesNotMatch(await label(),/기사회생/);
  const opponent={kind:'HU1',owner:2,start:10,x:monk.x,y:monk.y,angle:180};
  await show(phone,{...personal(10,8,1),cues:[opponent]});
  assert.equal(await phone.evaluate(()=>spotlight),null);
  await show(phone,{...personal(11,8,1),skillCasts:[3]});
  assert.equal(await phone.evaluate(()=>spotlight?.kind),'HU1');
  await show(phone,{...personal(12,8),watching:2,targets:[2],selfId:0});
  assert.equal(await phone.evaluate(()=>spotlight),null);
  assert.equal(await phone.locator('.arena').getAttribute('data-peril'),null);
  console.log('PASS heavy pose hold, phone peril thresholds, confirmed reward, reload, regular heal, own cast and spectator cut');

  const live=tick=>({...initial,tick,broadcast:{kills:[1,0]}});
  const ending={...live(30),phase:'finished',alive:1,players:[initial.players[0],{...initial.players[1],hp:0}],
    result:{winner:1,sect:'hwasan',reason:'survivor',nickname:'검객',finalists:[],victoryLine:'여기까지다.'}};
  const duel=async()=>{
    for(let tick=12;tick<30;tick+=2)await show(wall,live(tick));
    assert.ok(await wall.locator('#duel').isVisible());
    assert.ok(await wall.locator('#desk').isHidden());
    await show(wall,ending);
  };
  const reset=()=>wall.evaluate(()=>{studio.reset();frame=null;});
  await show(wall,live(1));
  await show(wall,{...live(2),cues:[{kind:'HU1',owner:1,start:2,angle:0,x:500,y:450}]});
  assert.match(await wall.locator('#castName').textContent(),/검객.*일섬/);
  await wall.waitForTimeout(180);
  await wall.screenshot({path:dir+'cast.png'});
  await reset();
  // Sample the actual projected floor and count the painted bodies. Freeze the
  // browser clock, not the simulation: snapshots keep advancing during a cut.
  const scene = async (count,reduce=false) => {
    await reset();
    const state={...live(40),count,alive:count,players:Array.from({length:count},(_,i)=>({
      ...initial.players[i%2],id:i+1,nickname:i?'현자'+(i+1):'검객',
      x:i?200+((i-1)%15)*70:130,y:i?110+Math.floor((i-1)/15)*66:180
    }))};
    const event={seq:8,id:1,tick:42,title:'완벽한 검막',detail:'패링 3회'};
    const cut={...state,tick:42,broadcast:{focus:event},cues:[
      {kind:'SU1',owner:2,x:200,y:110,start:42,angle:0},
      ...[2,1,0].map((guards,i)=>({kind:'H07Parry',owner:1,start:42,angle:i*90,guards}))
    ]};
    await wall.evaluate(()=>{
      window.clock=1000;
      performance.now=()=>clock;
      const compose=studio.compose, sprite=lighting.sprite;
      window.sample=(ms,s)=>{
        clock=1000+ms;
        let view, painted=0;
        studio.compose=function(base,...rest){
          view=compose(base,...rest);
          return view;
        };
        lighting.sprite=function(...args){painted++;return sprite.apply(this,args);};
        try {
          if(s)update(s);
          painted=0;
          draw();
          return {scale:view.scale,painted,id:view.id,headline:$('headline').textContent,
            competing:!!spotlight || !$('castName').hidden};
        }finally{studio.compose=compose;lighting.sprite=sprite;}
      };
    });
    const sample=(ms,s)=>wall.evaluate(([ms,s])=>window.sample(ms,s),[ms,s]);
    const base=await sample(-100,state);
    assert.equal(base.painted,count);
    const start=await sample(0,cut);
    assert.equal(start.competing,false);
    assert.match(start.headline,/검객.*완벽한 검막/);
    assert.equal(start.scale,base.scale);
    for (const ms of [80,200,300]) {
      const peak=await sample(ms,{...cut,tick:42+Math.floor(ms/50)});
      assert.equal(peak.id,reduce?undefined:1);
      if(reduce) assert.equal(peak.scale,base.scale);
      else {
        assert.ok(peak.scale>base.scale*1.4);
        if(count>2) assert.ok(peak.painted>0 && peak.painted<count, 'exclude out-of-view markers');
      }
      if(ms===200 && !reduce)await wall.screenshot({path:dir+'focus-'+count+'.png'});
    }
    const returning=await sample(380);
    if(!reduce)assert.ok(returning.scale<base.scale*1.7 && returning.scale>base.scale);
    for (const ms of [450,600]) {
      const done=await sample(ms,{...cut,tick:42+Math.floor(ms/50)});
      assert.equal(done.scale,base.scale);
      assert.equal(done.painted,count);
    }
    await reset();
    assert.equal((await sample(700,cut)).scale,base.scale,'no replay on reconnect');
    // A banner alone does not confirm a strike. A different caster cannot supply it.
    const ordinary={...cut,tick:44,broadcast:{focus:{...event,title:'기사회생',seq:9,tick:44}},
      feedback:[{owner:2,target:1,kind:'S11',value:30,x:130,y:180,tick:44}]};
    await sample(800,ordinary);
    assert.equal((await sample(900)).scale,base.scale);
    if(count===17 && !reduce) {
      const hit=(kind,tick,value,target=2)=>({kind,owner:1,target,x:200,y:110,tick,value});
      const story=(seq,tick,...feedback)=>({...state,tick,feedback,
        broadcast:{focus:{...event,seq,tick,title:'명장면'}}});
      await sample(1000,story(10,46,hit('S11',46,30)));
      assert.ok((await sample(1100)).scale>base.scale*2,'confirmed counter');
      await sample(1101,story(11,48,hit('HU3',48,12,0)));
      assert.equal((await sample(1250)).scale,base.scale,'release when superseded');
      await sample(1500,story(12,50,hit('HU3',50,12,0)));
      assert.equal((await sample(1600)).scale,base.scale,'no confirmed target');
      await sample(2000,story(13,52,hit('poison',52,16)));
      assert.equal((await sample(2100)).scale,base.scale,'poison alone');
      await sample(2500,story(14,54,hit('poison',54,16),hit('T06',54,1,3)));
      assert.ok((await sample(2600)).scale>base.scale*2,'detonation with transfer');
      assert.equal((await sample(2950)).scale,base.scale);
      await sample(3000,story(15,56,hit('HU3',56,12)));
      assert.ok((await sample(3100)).scale>base.scale*2,'confirmed ultimate');
      assert.equal((await sample(3450)).scale,base.scale);
    }
    await wall.evaluate(()=>{delete performance.now;delete window.sample;delete window.clock;});
  };
  for (const n of [150,17,16,2]) await scene(n);
  await wall.emulateMedia({reducedMotion:'reduce'});
  await scene(17,true);
  await wall.emulateMedia({reducedMotion:'no-preference'});
  console.log('PASS spotlight owner, burst timing, culling, return, duplicates, reconnect and reduced motion');
  await reset();
  await show(wall,live(10));
  await duel();
  assert.ok(await wall.locator('#review').isVisible());
  assert.ok(await wall.evaluate(()=>$('outcome').inert && frame.tick===30 && studio.finaleDelay>1));
  await wall.click('#stopReplay');
  await show(wall,ending);
  assert.ok(await wall.locator('#review').isHidden());
  assert.ok(await wall.evaluate(()=>!$('outcome').inert && frame.result.winner===1 && !studio.finaleDelay));
  await reset();
  await show(wall,ending);
  assert.ok(await wall.locator('#review').isHidden());
  await reset();
  for (const sect of ['hwasan','tang','shaolin']) {
    await reset();
    ending.result.sect=sect;
    if (sect==='shaolin') {
      // A confirmed win without enough replay history still has a celebration.
      await show(wall,live(29));
      await show(wall,ending);
    } else {
      await duel();
      assert.ok(await wall.evaluate(()=>studio.finaleDelay>1 && !$('review').dataset.victory));
    }
    await wall.waitForSelector('#review[data-victory="'+sect+'"]',{timeout:5000});
    assert.ok(await wall.evaluate(()=>$('outcome').inert && !document.querySelector('.ending')));
    await wall.waitForTimeout(2300);
    await wall.screenshot({path:dir+'victory-'+sect+'.png'});
    if (sect==='tang') await wall.click('#stopReplay');
    if (sect==='shaolin') await reset();
    await wall.waitForSelector('#review',{state:'hidden',timeout:4500});
    if (sect!=='shaolin') {
      await show(wall,ending);
      assert.ok(await wall.evaluate(()=>!$('outcome').inert && $('review').hidden && document.querySelector('.ending')!==null));
    }
  }
  assert.ok(await phone.evaluate(()=>!performance.getEntriesByType('resource').some(r=>r.name.includes('Victory-'))));
  console.log('PASS wall school victories, replay handoff, missing replay, skip, reset and duplicate result');
  await reset();
  await wall.emulateMedia({reducedMotion:'reduce'});
  await duel();
  assert.ok(await wall.locator('#review').isHidden());
  await wall.click('#recapPlay');
  assert.ok(await wall.locator('#review').isVisible());
  await reset();
  assert.ok(await wall.locator('#review').isHidden());
  assert.deepEqual(errors,[]);
  console.log('PASS duel framing, cast and highlight tracking, skip, deduplication, automatic and reduced-motion replay');
} finally {
  await browser?.close();
  game.close();
}
