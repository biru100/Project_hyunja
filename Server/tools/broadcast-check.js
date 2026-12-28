// Drive the public renderer with real server snapshots, without advancing any client timers.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {Match,RULES} from '../src/match.js';
import {Room} from '../src/room.js';
import {Broadcast} from '../src/broadcast.js';
import {serve} from '../src/server.js';

let seed=9;
const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
const match=new Match({fullRoster:true,random});
const room=new Room(match),desk=new Broadcast(RULES);
room.startWithBots(0);
room.step(5000);
for(const p of match.players) {
  p.nickname=['매화검존','지존무상','풍운객','무영','검은 달','소림방장','천하무적','칠성검'][p.id%8]+p.id;
  p.victoryLine='끝까지 검을 놓지 않았다.';
}
const dir='../Logs/broadcast/';
await mkdir(dir,{recursive:true});
const game=await serve({port:0,screenPort:0});
let browser;
try {
  browser=await chromium.launch({channel:process.env.BROWSER||'chrome'});
  const page=await browser.newPage({viewport:{width:1366,height:768}});
  const errors=[];
  page.on('pageerror',e=>{console.error(e);errors.push(e.message);});
  await page.goto(game.screen.replace('ws:', 'http:').replace('/screen','/'));
  await page.waitForFunction(()=>frame && background.naturalWidth && characters.naturalWidth);
  await page.evaluate(()=>{ws.onmessage=null;stopped=true;});
  async function show(state) {await page.evaluate(s=>update(s),state);}
  async function shot(name) {
    await page.waitForTimeout(450);
    await page.screenshot({path:dir+name+'.png'});
    const layout=await page.evaluate(()=>[document.documentElement.scrollWidth-innerWidth,document.documentElement.scrollHeight-innerHeight,
      ...['desk','feed'].map(id=>document.getElementById(id).scrollHeight-document.getElementById(id).clientHeight)]);
    console.log(name,layout);
    assert.ok(layout.every(n=>n<=1));
  }
  const seen=new Set();
  const waiting=await page.evaluate(()=>frame);
  const snapshot=()=>({...room.snapshot(5000),roomNumber:'12345678',broadcast:{...desk.view(match),previousName:'초대 고수'}});
  await show({...snapshot(),phase:'selection',remaining:10,picked:145,round:6});
  await shot('selection');
  while(!match.result && match.tick<6000) {
    match.step();desk.observe(match);
    const count=match.players.filter(p=>p.hp).length;
    const capture=[150,16,8,4,2].includes(count) && !seen.has(count);
    if(capture || (count<=2 && !(match.tick%2)) || match.result || match.tick===180) {
      const state=snapshot();
      await show(state);
      if(capture || match.tick===180) {
        await shot(match.tick===180?'action':String(count));
        if(match.tick===180 || count===8) {
          for (const [width,height] of [[1600,900],[1920,1080],[1280,720]]) {
            await page.setViewportSize({width,height});
            await shot(count+'-'+height);
          }
          await page.setViewportSize({width:1366,height:768});
        }
        if(count===8) {
          for(const [width,height] of [[800,600],[960,540],[1024,640],[1024,768],[1280,960],[1440,900],[1600,1200]]){
            await page.setViewportSize({width,height});
            await shot(height===640?'small':'final-eight-'+width+'x'+height);
            assert.ok(await page.locator('#stories').isVisible(),'battle feed '+width+'x'+height);
          }
          await page.setViewportSize({width:1366,height:768});
        }
        seen.add(count);
      }
      if(count===2)assert.equal(await page.locator('#duel').isVisible(),true);
    }
  }
  assert.ok(match.result);
  assert.ok(seen.has(2));
  await page.waitForSelector('#review',{state:'hidden',timeout:10000});
  await page.waitForTimeout(3100);
  await shot('winner');
  await page.click('#recapPlay');
  await shot('replay');
  await page.click('#stopReplay');
  await page.click('#historyOpen');
  assert.equal(await page.locator('#history li').count(),match.players.find(p=>p.id===match.result.winner).kills);
  await page.click('#history button');
  await show(waiting);
  assert.equal(await page.locator('#outcome').isHidden(),true);
  for(const reason of ['draw','health']){
    const result={winner:reason==='draw'?0:2,nickname:'현자',reason,finalists:[{id:2,hp:19},{id:1,hp:reason==='draw'?19:14}]};
    await show({...snapshot(),result,broadcast:{}});
    assert.equal(await page.textContent('#verdict'),'최종 판정');
    assert.equal(await page.textContent('#winner'),reason==='draw'?'무승부':'현자 우승');
    assert.equal(await page.locator('#outcome.draw').count(),reason==='draw'?1:0);
    assert.equal(await page.locator('#recapPlay').isHidden(),true);
    await show(waiting);
  }
  assert.deepEqual(errors,[]);
} finally {
  await browser?.close();
  game.close();
}
