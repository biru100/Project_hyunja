// Two independent phone sessions against the loopback server, including real selection and zone timers.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { Match } from '../src/match.js';
import { serve } from '../src/server.js';
import { peer } from './peer.js';

const match = new Match({random:()=>.45}); // Auto-pick the second card of each round.
const game = await serve({port:0,screenPort:0,match});
const errors = [];
let browser;
try {
  await mkdir('../Logs/skill-title',{recursive:true});
  browser = await chromium.launch({channel:process.env.BROWSER || 'chrome'});
  const wall = peer(game.screen);
  await wall.ready;
  async function phone(nickname,sect,width,height) {
    const page = await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true});
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(game.url);
    await page.fill('#nickname',nickname);
    await page.waitForFunction(()=>frame?.registered);
    await page.locator('[data-choice="'+sect+'"]').tap();
    await page.waitForFunction(id=>frame.loadout?.augment===id,sect);
    return page;
  }
  const a = await phone('검객','hwasan',320,640);
  const b = await phone('권사','shaolin',568,320);
  const title = page => page.locator('#skillTitle');
  const expectTitle = (page,text) => page.waitForFunction(value=>{
    const el = document.getElementById('skillTitle');
    return !el.hidden && el.textContent===value;
  },text,{timeout:3000});
  await wall.start();
  await Promise.all([expectTitle(a,'매화속검'),expectTitle(b,'개산장')]);
  assert.ok(!('skillCasts' in wall.state));
  console.log('PASS: distinct opening activations on two phones');
  await a.locator('[data-mode="guard"]').tap();
  await expectTitle(a,'반전매화');
  const locked = a.locator('[data-mode]:disabled .mode-time');
  assert.deepEqual(await locked.allTextContents(),['','','']);
  assert.equal(await b.locator('[data-mode]:disabled').count(),0);
  await a.waitForFunction(()=>{
    const masks = [...document.querySelectorAll('[data-mode]:disabled .mode-time')];
    return masks.length===3 && masks.every(mask=>{
      const box = mask.getBoundingClientRect();
      const offset = box.left - mask.parentElement.getBoundingClientRect().left;
      return offset > box.width*.35 && offset < box.width*.75;
    });
  },null,{timeout:1500});
  await a.screenshot({path:'../Logs/skill-title/cooldown.png'});
  await a.waitForSelector('[data-mode=attack]:enabled',{timeout:1500});
  assert.equal(await a.locator('.mode-time:visible').count(),0);
  assert.notEqual(await title(b).textContent(),'반전매화');
  await a.locator('[data-mode="evade"]').tap();
  await expectTitle(a,'회풍검');
  await a.locator('[data-mode="guard"]').tap(); // Guard still cooling down.
  await a.locator('[data-mode="evade"]').tap();
  await a.waitForFunction(()=>frame.players.find(p=>p.id===frame.selfId)?.mode==='evade');
  assert.ok(await title(a).isHidden()); // The slash is still on its four-second cooldown.
  await a.screenshot({path:'../Logs/skill-title/chain.png'});
  await a.reload();
  await a.waitForFunction(()=>frame?.phase==='battle' && skillNames.length===3);
  assert.ok(await title(a).isHidden());
  await a.locator('[data-mode="guard"]').tap();
  await a.locator('[data-mode="evade"]').tap();
  await expectTitle(a,'회풍검');
  console.log('PASS: shared cooldown, repeated casts, fresh title after reconnect');

  // Place the opponent in HU2 range, then check the real button and the longest title.
  for (const [i,p] of match.players.entries()) Object.assign(p,{x:500+35*i,y:450,root:match.tick+60});
  await a.locator('#ultimate').tap();
  await expectTitle(a,'이십사수매화검법');
  for (const [width,height] of [[320,640],[568,320]]) {
    await a.setViewportSize({width,height});
    await a.waitForTimeout(120);
    const box = await title(a).evaluate(el=>{
      const rect=el.getBoundingClientRect(), arena=el.parentElement.getBoundingClientRect();
      return {text:el.textContent,top:rect.top-arena.top,bottom:rect.bottom-arena.top,
        height:arena.height,fits:el.scrollWidth<=el.clientWidth,style:getComputedStyle(el).color,
        duration:el.getAnimations()[0]?.effect.getTiming().duration};
    });
    assert.equal(box.text,'이십사수매화검법');
    assert.equal(box.style,'rgb(255, 220, 131)');
    assert.equal(box.duration,1100);
    assert.ok(box.top>55 && box.bottom<box.height/2 && box.fits,JSON.stringify(box));
    await a.screenshot({path:'../Logs/skill-title/ultimate-'+width+'.png'});
  }
  await title(a).waitFor({state:'hidden',timeout:1800});
  assert.equal(await title(a).textContent(),'');
  assert.deepEqual(errors,[]);
  console.log('PASS: one ultimate title, portrait and landscape fit, 1100ms expiry');
} finally {
  await browser?.close();
  game.close();
}
