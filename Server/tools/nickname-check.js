import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { Match, RULES } from '../src/match.js';
import { serve } from '../src/server.js';
import { peer, ticket } from './peer.js';

// Exercise the real canvas and sockets with controlled positions and one elimination.
const match = new Match();
const game = await serve({port:0,screenPort:0,match});
let browser;
async function painted(page) {
  return page.evaluate(() => {
    const labels = [];
    const original = ctx.fillText;
    ctx.fillText = function(text,...args) {
      labels.push([text,this.fillStyle]);
      original.call(this,text,...args);
    };
    try { draw(); } finally { ctx.fillText = original; }
    return labels;
  });
}

// Count only character sprites. Text, HP bars and other fighters must stay legible.
async function checkEvade(page,hidden) {
  await page.waitForFunction(expected=>frame.players.some(p=>
    p.id===3 && p.mode==='evade' && p.hidden===expected),hidden);
  const alphas = await page.evaluate(()=>{
    const values = [];
    const original = ctx.drawImage;
    ctx.drawImage = function(image,...args) {
      if (lighting.frames.has(image)) values.push(this.globalAlpha);
      return original.call(this,image,...args);
    };
    try { draw(); } finally { ctx.drawImage = original; }
    return values;
  });
  assert.ok(alphas.length>=2);
  assert.deepEqual(alphas.filter(a=>a!==1),hidden ? [0.45] : []);
}

try {
  browser = await chromium.launch({channel:process.env.BROWSER || 'chrome'});
  const wall = await browser.newPage({viewport:{width:1440,height:900}});
  const phone = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await wall.goto(game.screen.replace('ws:', 'http:').replace('/screen','/'));
  await phone.goto(game.url);
  await phone.fill('#nickname','별빛');
  await wall.waitForFunction(()=>frame?.count===1);
  const [opponent,runner] = await Promise.all([1,2].map(()=>browser.newPage({
    viewport:{width:390,height:844},isMobile:true,hasTouch:true
  })));
  for (const [i,page] of [opponent,runner].entries()) {
    await page.goto(game.url);
    await page.fill('#nickname','현자'+(i+2));
    await wall.waitForFunction(id=>frame.count===id,i+2);
  }
  for (let id=4; id<=17; id++) {
    const client = peer(game.url,await ticket(game.url));
    await client.ready;
    assert.equal(await client.profile('현자'+id),'saved');
  }
  await wall.click('#start');
  const prepareSeconds = RULES.countdownSeconds + RULES.selectionSeconds + RULES.zoneSeconds;
  await wall.waitForFunction(()=>frame?.phase==='selection' && frame.remaining<=10 && frame.alive===17, null,
    {timeout:(prepareSeconds+10)*1000});
  const [self,near] = match.players;
  // Establish the overlap fixture before the first combat tick. Otherwise
  // randomly assigned attack cards can trigger a weapon warning over the labels.
  for (const p of match.players) Object.assign(p,{x:480,y:300,mode:'guard',augment:'hwasan',
    cards:['H02','H04','H09','H10','H15','HU1']});
  await wall.waitForFunction(()=>frame?.phase==='battle' && frame.alive===17);
  for (const p of match.players) Object.assign(p,{x:480,y:300});
  await phone.waitForFunction(()=>frame?.players.length===17 && frame.players.every(p=>{
    return p && Math.abs(position(p).x-480)<1 && Math.abs(position(p).y-300)<1;
  }));
  const crowded = await painted(wall);
  assert.ok(!crowded.some(([text])=>text.startsWith('#')));
  assert.ok(!crowded.some(([text])=>text.includes('별빛')));
  const personal = await painted(phone);
  assert.ok(!personal.some(([text])=>text.includes('별빛') || text.startsWith('#')));
  self.hp = 1;
  Object.assign(near,{mode:'attack',target:self,ready:0});
  await wall.waitForFunction(()=>frame.alive===16);
  await opponent.waitForFunction(()=>frame.kills===1 && document.getElementById('killBonus').textContent==='1킬 · 공격력 +1');
  assert.equal(await runner.textContent('#killBonus'),'');
  assert.ok((await painted(wall)).some(([text])=>text==='현자2'));
  await phone.waitForFunction(()=>frame.record);
  assert.ok(!(await painted(phone)).some(([,color])=>color==='#ffdf47'));
  for (const id of [2,3]) {
    await phone.selectOption('#target',String(id));
    await phone.waitForFunction(id=>frame.watching===id,id);
    assert.deepEqual((await painted(phone)).filter(([,color])=>color==='#75d6ff'),[['현자'+id,'#75d6ff']]);
    assert.equal((await painted(phone)).filter(([text])=>text.startsWith('#')).length,15);
    assert.ok((await phone.textContent('#name')).includes('관전 중 · 현자'+id));
  }
  // Keep the runner at the edge so both phone cameras see the entire stealth effect.
  // Discard the previous clan's active sword pose when forcing a mid-fight clan change.
  Object.assign(near,{cut:null,x:RULES.width-120,y:300,mode:'guard',augment:'shaolin',hair:2});
  // With cards equipped only Tang's evade enters stealth.
  Object.assign(match.players[2],{cut:null,x:RULES.width-60,y:300,mode:'guard',target:near,
    augment:'tang',cards:['T01','T04','T07','T10','T14','TU1']});
  const pages = [runner,opponent,phone,wall];
  await Promise.all(pages.map(p=>p.waitForFunction(x=>frame.players.some(p=>p.id===3 && p.x===x),RULES.width-60)));
  await runner.locator('[data-mode=evade]').tap();
  await Promise.all(pages.map(p=>checkEvade(p,true)));
  await Promise.all(pages.map(p=>checkEvade(p,false)));
  console.log('Names, elimination, spectator switching and evade opacity on all four views passed');
} finally {
  await browser?.close();
  game.close();
}
