import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { serve } from '../src/server.js';
import { peer } from './peer.js';
import { Match, nearby } from '../src/match.js';
import { cards } from '../src/cards.js';

const browser = await chromium.launch({channel:process.env.BROWSER || 'chrome'});
const match = new Match({fullRoster:true});
// Hold positions steady between measuring the rendered markers and Playwright's input.
match.step = () => {};
const game = await serve({port:0,screenPort:0,match});
try {
  const wall = peer(game.screen);
  const {key} = await wall.ready;
  const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:2});
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', e=>errors.push(e.message));
  await page.goto(game.url);
  wall.ws.send(JSON.stringify({type:'fill',key}));
  await wall.until(m=>m.bots===150);
  await wall.start();
  // Tick zero is frozen, but the first packet still uses the bounded roster.
  // Wait for the phone-sized view before recording any coordinates in its grid.
  await page.waitForFunction(()=>inspectPoints.length > 1 &&
    sentViewport?.width===canvas.clientWidth && sentViewport.height===canvas.clientHeight);
  const {watching,viewport} = await page.evaluate(()=>({watching:frame.watching,viewport:sentViewport}));
  const ids = nearby(match.snapshot(),{watching},false,true,viewport).players.map(p=>p.id);
  await page.waitForFunction(ids=>frame.players.length===ids.length &&
    frame.players.every((p,i)=>p.id===ids[i]),ids);
  const {id,focus,x,y} = await page.evaluate(()=>{
    const point = inspectPoints.find(p=>p.player.id!==frame.watching);
    const rect = canvas.getBoundingClientRect();
    return {id:point.player.id,focus:frame.watching,x:rect.x+point.x,y:rect.y+point.y};
  });
  await page.touchscreen.tap(x,y);
  await page.waitForSelector('#inspectCards button:nth-child(6)');
  assert.equal(await page.evaluate(()=>frame.watching),focus);
  assert.equal(await page.evaluate(()=>inspected),id);
  const expected = match.players.find(p=>p.id===id).cards.map(id=>cards.find(c=>c.id===id));
  assert.deepEqual(await page.locator('#inspectCards button').allTextContents(),expected.map(c=>c.name));
  await page.tap('#inspectCards button:first-child');
  assert.ok((await page.textContent('#inspectEffect')).includes(expected[0].effect));
  await page.click('#inspectCards button:last-child');
  assert.equal(await page.textContent('#inspectEffect'),expected[5].effect);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({path:'../Logs/inspection.png',scale:'css'});
  const old = await page.evaluate(()=>inspectionSeq);
  await page.locator('#map').click({position:await page.evaluate(()=>{
    const {x,y}=inspectPoints.find(p=>p.player.id===frame.watching);
    return {x,y};
  })});
  await page.waitForFunction(focus=>inspected===focus && $('inspectCards').children.length===6,focus);
  await page.evaluate(seq=>showInspection({seq,cards:[]}),old);
  assert.equal(await page.locator('#inspectCards button').count(),6);
  await page.tap('#inspectClose');
  await page.evaluate(()=>showInspection({seq:inspectionSeq,cards:[]}));
  assert.ok(await page.isHidden('#inspection'));
  // Pin the subject for the moving tap. An automatic handoff resets the
  // inspection even after a successful six-card reply. The taps above use auto.
  await page.tap('#automatic');
  await page.waitForFunction(id=>frame.manual && frame.watching===id,focus);
  delete match.step;
  await page.waitForFunction(()=>frame.tick>=5);
  await page.locator('#map').tap({position:await page.evaluate(()=>{
    const {x,y}=inspectPoints.find(p=>p.player.id===frame.watching);
    return {x,y};
  })});
  await page.waitForSelector('#inspectCards button:nth-child(6)');
  assert.deepEqual(await page.evaluate(()=>[inspected,frame.watching]),[focus,focus]);
  await page.locator('#map').tap({position:{x:5,y:5}});
  assert.ok(await page.isHidden('#inspection'));
  assert.deepEqual(errors,[]);
  console.log('Spectator inspection passed');
} finally {
  await browser.close();
  await game.close();
}
