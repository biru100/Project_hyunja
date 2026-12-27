// Controlled phone views over actual sockets. The real-time suite runs separately.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {serve} from '../src/server.js';
import {Match} from '../src/match.js';

const dir='../Logs/spectators/';
await mkdir(dir,{recursive:true});
const match=new Match({fullRoster:true});
match.fillWithBots(300);
match.assignSects();
match.players[0].nickname='열두글자의아주긴현자이름';
match.players[1].nickname='둘째현자';
match.step=()=>{}; // Hold positions and advance ticks explicitly.
match.tick=1;
const game=await serve({port:0,screenPort:0,match});
let browser;
try {
  browser=await chromium.launch({channel:process.env.BROWSER||'chrome'});
  const page=await browser.newPage({viewport:{width:360,height:640},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(5000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.stack));
  for (const [initial,stages] of [
    [3,[[3,'3명 생존'],[2,'최후의 결투']]],
    [4,[[4,'사강 결전'],[3,'사강 결전']]],
    [10,[[10,'10명 생존'],[9,'9명 생존'],[8,'최후의 8인']]]
  ]) {
    const small=new Match();
    small.required=initial;
    small.fillWithBots();
    small.assignSects();
    small.step=()=>{};
    small.tick=1;
    const arena=await serve({port:0,screenPort:0,match:small});
    try {
      const screen=await browser.newPage();
      await screen.goto(arena.screen.replace('ws:', 'http:').replace('/screen','/'));
      await page.goto(arena.url);
      await page.tap('#previewArena');
      for (const [n,title] of stages) {
        small.players.forEach((p,i)=>p.hp=i<n?250:0);
        small.tick+=2;
        for (const [view,id] of [[screen,'#stage'],[page,'#matchStage']]) {
          await view.waitForFunction(t=>frame?.tick===t,small.tick);
          assert.equal(await view.textContent(id),title);
        }
      }
      await screen.close();
    } finally {
      arena.close();
    }
  }
  await page.goto(game.url);
  const capture=async name=>{
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
      document.getElementById('reactions').getBoundingClientRect().bottom<=innerHeight));
    await page.screenshot({path:dir+name+'.png'});
  };
  const next=async (n,title)=>{
    match.players.forEach((p,i)=>p.hp=i<n?250:0);
    match.tick+=2;
    await page.waitForFunction(t=>frame?.tick===t,match.tick);
    assert.equal(await page.textContent('#matchStage'),title);
    assert.equal(await page.evaluate(()=>frame.alive),n);
    if(n<=16) assert.equal(await page.evaluate(()=>frame.players.length),n);
  };
  await page.waitForSelector('#previewArena');
  assert.equal(await page.textContent('#countdown'),'관전 대기');
  match.tick=4940;
  await page.waitForFunction(()=>$('editing').textContent==='진행시간 4:07');
  for (const [width,height] of [[1280,720],[360,800],[320,568],[568,320],[640,360],[844,390],[932,430],[740,360]]) {
    await page.setViewportSize({width,height});
    await page.evaluate(()=>document.fonts.ready);
    assert.ok(await page.evaluate(()=>{
      const button=$('previewArena'),r=button.getBoundingClientRect();
      return r.top >= $('lobby').getBoundingClientRect().bottom && r.bottom<=innerHeight &&
        document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===button;
    }),'spectator entry '+width+'x'+height);
    await page.screenshot({path:dir+'late-'+width+'.png'});
  }
  await page.tap('#previewArena');
  await page.waitForSelector('main.live');
  await page.waitForFunction(()=>frame?.spectating && frame.broadcast.leaders?.length===5);
  await page.setViewportSize({width:360,height:640});
  await next(51,'천하대전');
  await next(50,'강호의 고수');
  await next(17,'강호의 고수');
  await page.tap('#automatic');
  await page.waitForFunction(()=>frame.manual);
  await page.selectOption('#target','300');
  await page.waitForFunction(()=>frame.watching===300 && frame.manual);
  await page.reload();
  await page.waitForFunction(()=>frame?.manual && frame.watching===300);
  await page.tap('#automatic');
  await page.waitForFunction(()=>!frame.manual);
  await next(16,'천하십육강');
  await page.tap('#details summary');
  assert.equal(await page.locator('#standings li').count(),5);
  await capture('standings');
  await page.tap('#details summary');
  await next(9,'천하십육강');
  await next(8,'최후의 8인');
  assert.equal(await page.locator('#standings li').count(),8);
  await next(5,'최후의 8인');
  await next(4,'사강 결전');
  await next(3,'사강 결전');
  await page.selectOption('#target','302');
  await page.waitForFunction(()=>frame.manual);
  const [a,b]=match.players;
  Object.assign(a,{x:42,y:40});
  Object.assign(b,{x:1398,y:860});
  await next(2,'최후의 결투');
  await page.waitForFunction(()=>!frame.manual && inspectPoints.length===2);
  const sides=await page.locator('#duel>div b').allTextContents();
  assert.equal(sides[0],a.nickname);
  assert.equal(sides[1],b.nickname);
  await page.waitForTimeout(450);
  await capture('portrait');
  for(const [width,height] of [[640,360],[320,568],[390,844]]) {
    await page.setViewportSize({width,height});
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(()=>inspectPoints.length),2);
    await capture('duel-'+width);
    assert.ok(await page.evaluate(()=>$('target').getBoundingClientRect().width>=120));
  }
  a.x=1350;
  b.x=60;
  for(let i=0;i<10;i++) await next(2,'최후의 결투');
  assert.deepEqual(await page.locator('#duel>div b').allTextContents(),sides);
  // showRecap clears frame before MutationObserver runs. Read the actual
  // final frame synchronously when the recorder opens the automatic replay.
  const watching=await page.evaluate(()=>{
    const record=studio.record;
    studio.record=state=>{
      record(state);
      if ($('review').hidden) return;
      window.openingTarget=state.replayTarget;
      studio.record=record;
    };
    return frame.watching;
  });
  assert.ok(watching);
  b.hp=0;
  match.tick++;
  match.credits=[{id:a.id,target:b.id,total:1,from:80,to:100}];
  match.result={reason:'survivor',winner:a.id,nickname:a.nickname,sect:a.augment,victoryLine:'기다림 끝에',finalists:[],
    topKills:{nickname:a.nickname,value:1,sect:a.augment},topDamage:{nickname:b.nickname,value:1250,sect:b.augment}};
  await page.waitForSelector('#review');
  assert.equal(await page.evaluate(()=>window.openingTarget),watching);
  assert.ok(await page.evaluate(()=>$('replay').width*$('replay').height<=320*480));
  assert.ok(await page.evaluate(()=>$('review').clientHeight>=150));
  assert.equal(await page.locator('#verdict').textContent(),'최종 판정');
  await page.tap('#stopReplay');
  await page.waitForTimeout(3300);
  assert.equal(await page.textContent('#killer'),a.nickname);
  assert.equal(await page.textContent('#dealer'),b.nickname);
  assert.equal(await page.textContent('#damage'),'1,250');
  const checkPortraits = async () => {
    for (const [id,player] of [['winnerArt',a],['killerArt',a],['dealerArt',b]]) {
      const portrait = page.locator('#'+id);
      await portrait.waitFor({state:'visible'});
      await portrait.evaluate(img=>img.decode());
      const sect = player.augment;
      assert.equal(await portrait.getAttribute('data-sect'),sect);
      const file = 'UI_Cinema'+sect[0].toUpperCase()+sect.slice(1)+'.webp';
      assert.ok((await portrait.getAttribute('src')).endsWith('/'+file));
    }
  };
  await checkPortraits();
  await capture('result');
  await page.setViewportSize({width:640,height:360});
  await capture('result-wide');
  await page.tap('#historyOpen');
  assert.match(await page.textContent('#history ol'),/둘째현자/);
  await page.tap('#history button');
  await page.tap('#recapPlay');
  await page.waitForFunction(()=>!$('review').hidden);
  await page.tap('#stopReplay');
  await page.reload();
  await page.waitForSelector('#historyOpen');
  assert.ok(await page.isHidden('#recapPlay'));
  await checkPortraits();
  assert.deepEqual(errors,[]);
  console.log('PASS phone stages, selection, reconnect, distance, sides, result, history and replay');
} finally {
  await browser?.close();
  game.close();
}
