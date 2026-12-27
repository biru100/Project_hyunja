import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';
import jsQR from 'jsqr';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { serve } from '../src/server.js';

const dir = '../Logs/browser/';
await mkdir(dir, {recursive:true});
const game = await serve({port:0,screenPort:0});
const browsers = [];
const errors = [];
async function client(viewport, mobile) {
  const browser = await chromium.launch({channel:process.env.BROWSER || 'chrome'});
  browsers.push(browser);
  const page = await browser.newPage({viewport, isMobile:mobile, hasTouch:mobile});
  page.setDefaultTimeout(8000);
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', msg => {
    if (msg.type() === 'error' && !msg.text().includes('404')) errors.push(msg.text());
  });
  return page;
}
const see = (page, id, text) => page.waitForFunction(([id, text]) =>
  document.getElementById(id).textContent.includes(text), [id, text]);
async function capture(page, file) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({path:dir + file + '.png',fullPage:true});
}

try {
  const [wall,a,b] = await Promise.all([
    client({width:1440,height:900},false), client({width:390,height:844},true),
    client({width:360,height:740},true)
  ]);
  console.log('Chrome', browsers[0].version(), '3 independent processes, loopback');
  await wall.goto(game.screen.replace('ws:', 'http:').replace('/screen','/'));
  await wall.locator('#qr').waitFor({state:'visible'});
  const png = PNG.sync.read(await wall.locator('#qr').screenshot());
  const url = jsQR(new Uint8ClampedArray(png.data),png.width,png.height)?.data;
  assert.equal(url, game.url);
  await a.goto(url);
  await a.fill('#nickname', '별빛');
  await a.fill('#victoryLine', '마지막 한 수!');
  await see(a,'saveStatus','저장 완료');
  await b.goto(url);
  await see(wall,'editing','입력 중 1명');
  assert.ok(await wall.locator('#start').isDisabled());
  await b.fill('#nickname', '바람');
  await see(wall,'roster','바람');
  await capture(wall,'lobby');
  await capture(a,'profile');
  assert.ok(await b.locator('#augment').isHidden());
  for (const phone of [a,b]) {
    await phone.locator('[data-choice=hwasan]').tap();
    await see(phone,'appearanceTitle','화산파');
  }
  await wall.click('#start');
  await see(b,'countdown','선택 마감');
  assert.ok(await b.locator('#augment').isHidden());
  await see(a,'countdown','선택 마감');
  await a.fill('#victoryLine', '끝까지 망설였다.');
  await see(a,'saveStatus','저장 완료');
  await a.reload();
  await see(a,'countdown','선택 마감');
  assert.equal(await a.inputValue('#victoryLine'),'끝까지 망설였다.');
  await capture(a,'countdown');
  await see(a,'name','별빛');
  await see(b,'name','바람');
  await see(wall,'count','2 / 2');
  await Promise.all([a,b].map(p=>p.locator('#picker').waitFor({state:'visible'})));
  await capture(a,'augment-picker');
  await a.locator('#later').tap();
  await a.locator('#augment').tap();
  for (const phone of [a,b]) {
    assert.equal(await phone.locator('#choices [data-choice]').count(),3);
    await phone.locator('#choices [data-choice=H02]').tap();
    await phone.waitForFunction(()=>frame.round===2);
    assert.ok(await phone.locator('[data-mode=guard]').isDisabled());
  }
  await a.reload();
  await a.waitForFunction(()=>frame?.round===2);
  assert.ok(await a.locator('#picker').isVisible());
  await see(wall,'tick','완료 0/2명');
  // Fix both loadouts so random parries, shields and bonus damage cannot change the guard check.
  await Promise.all([a,b].map(async (page,i)=>{
    for (const id of ['H05','H09','H11','H15','HU2']) {
      await page.locator('#choices [data-choice='+id+']').tap({timeout:15000});
    }
    await page.locator('[data-zone='+(i ? 'D' : 'A')+']').tap({timeout:15000});
  }));
  // Observe the first steps before the fighters meet and stop walking.
  await Promise.all([wall,a,b].map(page => page.waitForFunction(() =>
    dust.length > 0 && dustSheet.naturalHeight > 0 &&
    dustSheet.naturalWidth === 12 * dustSheet.naturalHeight, null, {timeout:70000})));
  await a.waitForSelector('[data-mode=guard]:enabled',{timeout:82000});
  await a.locator('[data-mode=guard]').tap();
  await see(a,'current','수비');
  await see(b,'current','공격');
  // Hit history spans three seconds and may include attacks before guard was confirmed.
  await wall.waitForFunction(()=>frame.players.find(p=>p.id===1).mode==='guard');
  const guardTick = await wall.evaluate(()=>frame.tick);
  for (const page of [wall,a,b]) {
    await page.waitForFunction(t=>frame.hits.some(h=>h.tick>t && h.from===2 && h.to===1 && [3,4].includes(h.damage)),guardTick);
  }
  await b.locator('[data-mode=guard]').tap();
  await see(b,'current','수비');
  await Promise.all([wall,a,b].map(async p=>{
    await p.waitForFunction(()=>frame.players.every(p=>p.mode==='guard'));
    const hits = await p.evaluate(t=>frame.hits.filter(h=>h.tick>t && h.from!==0),guardTick);
    assert.ok(hits.length && hits.every(h=>h.from===2 && h.to===1 && [3,4].includes(h.damage)), JSON.stringify(hits));
    await p.waitForFunction(()=>!slashes.length && frame.hits.length>0);
  }));
  const health = await a.locator('#hp').textContent();
  const lines = await Promise.all([wall,a,b].map(p => p.locator('#hit').textContent()));
  assert.ok(lines[0].includes(lines[1]) && lines[1] === lines[2],JSON.stringify(lines));
  assert.ok(lines[1].includes('체력 ' + health.split(' ')[0]));
  await b.locator('[data-mode=attack]').tap();
  await Promise.all([wall,a,b].map(p=>p.waitForFunction(()=>slashes.length>0 && attack.naturalWidth===12*attack.naturalHeight)));
  await Promise.all([capture(wall,'wall'),capture(a,'phone-a'),capture(b,'phone-b')]);
  console.log('QR, timed selection, shared hits and guard without counter passed');
  // Lose just the socket, then let the phone's own retry logic reconnect.
  await a.evaluate(() => ws.close());
  await see(a,'connection','다시 연결 중');
  await see(a,'connection','연결됨');
  await see(a,'current','수비');
  await see(a,'name','별빛');
  await a.reload();
  await see(a, 'name', '별빛');
  await see(a, 'current', '수비');
  await see(wall,'count','2 / 2');
  await a.goto('about:blank');
  const evade = b.locator('[data-mode=evade]');
  assert.equal(await evade.locator('small').textContent(),'거리 확보');
  await evade.tap();
  await see(b, 'current', '회피');
  await wall.waitForFunction(()=>frame.players.some(p=>p.id===2 && p.mode==='evade'));
  const evadeTick = await wall.evaluate(()=>frame.tick);
  await b.reload();
  await see(b, 'current', '회피');
  // Wait beyond the former three-second return, then switch away and back after the shared cooldown.
  await wall.waitForFunction(t=>(frame.tick-t)*rules.tickMs>3000,evadeTick);
  assert.equal(await wall.evaluate(()=>frame.players.find(p=>p.id===2).mode),'evade');
  assert.equal(await evade.getAttribute('aria-pressed'),'true');
  await b.locator('[data-mode=attack]').tap();
  await see(b, 'current', '공격');
  assert.ok(await evade.isDisabled());
  await evade.tap();
  await see(b, 'current', '회피');
  await wall.waitForFunction(()=>frame.players.some(p=>p.id===2 && p.mode==='evade'));
  const resumeTick = await wall.evaluate(()=>frame.tick);
  await b.locator('[data-mode=attack]').tap();
  await see(b, 'current', '공격');
  await wall.waitForFunction(([tick,hp])=>frame.hits.some(h=>
    h.tick>tick && h.from===2 && h.to===1 && h.hp<hp),[resumeTick,parseInt(health)],{timeout:15000});
  await a.goto(url);
  await see(a, 'name', '별빛');
  await see(a, 'current', '수비');
  assert.ok(parseInt(await a.locator('#hp').textContent()) < parseInt(health));
  console.log('Socket retry, refresh and return to same fighter with auto-combat damage OK');
  await b.reload();
  await see(b, 'current', '공격');
  await see(a,'ultimate','이십사수매화검법');
  assert.ok(await a.locator('#ultimate').isEnabled());
  assert.ok(await a.locator('#augment').isDisabled());
  await see(wall,'tick','문파 2명');
  await Promise.all([a.reload(),b.reload()]);
  await see(a,'augmentName','화산파');
  await see(b,'augmentName','화산파');
  console.log('Single locked sect retained on both phones after reload');
  const n = Number(process.argv[2] || 30);
  assert.ok(Number.isSafeInteger(n) && n > 0);
  const stats = await Promise.all([a,b].map(async (page, idx) => {
    const times = [];
    for (let i = 0; i < n; i++) {
      const mode = (i + idx) % 2 === 0 ? 'attack' : 'guard';
      await page.locator('[data-mode=' + mode + ']').tap();
      await see(page, 'latency', '최근 확정');
      times.push(Number((await page.locator('#latency').textContent()).match(/\d+/)[0]));
    }
    const rate = await page.locator('#rate').textContent();
    assert.ok(rate.includes('/' + n + ' · '));
    times.sort((a,b) => a-b);
    return {phone:idx+1,n,median:times[Math.floor(n/2)],p95:times[Math.ceil(n*.95)-1],max:times[n-1],rate};
  }));
  console.table(stats);
  await capture(a,'phone-last');
  await a.setViewportSize({width:1280,height:720});
  await capture(a,'pc-battle');
  assert.ok(await a.evaluate(()=>{
    const rect=selector=>document.querySelector(selector).getBoundingClientRect();
    return rect('.vitals').bottom<=rect('#strategyPanel').top && rect('#strategyPanel').bottom<=innerHeight;
  }));
  await a.setViewportSize({width:740,height:360});
  await capture(a,'phone-landscape');
  assert.deepEqual(errors, []);
  for (const sample of stats) assert.ok(sample.p95 <= 300);
} finally {
  await Promise.all(browsers.map(b => b.close()));
  game.close();
}
