import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';
import jsQR from 'jsqr';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { serve } from '../src/server.js';

// Real-time round. No test-only messages, health edits or clock jumps.
const dir = '../Logs/round/';
await mkdir(dir, {recursive:true});
const game = await serve({port:0,screenPort:0});
const browser = await chromium.launch({channel:process.env.BROWSER || 'chrome'});
const errors = [];
async function page(mobile = true) {
  const tab = await browser.newPage({viewport:mobile ? {width:390,height:844} : {width:1440,height:900},
    isMobile:mobile,hasTouch:mobile});
  tab.setDefaultTimeout(8000);
  tab.on('pageerror', error => errors.push(error.stack));
  return tab;
}
async function capture(tab,name) {
  assert.ok(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await tab.screenshot({path:dir + name + '.png',fullPage:true});
}
async function decode(tab) {
  const png = PNG.sync.read(await tab.locator('#qr').screenshot());
  return jsQR(new Uint8ClampedArray(png.data),png.width,png.height)?.data;
}
const see = (tab, selector, text, timeout=8000) => tab.waitForFunction(([s,t]) =>
  document.querySelector(s)?.textContent.includes(t), [selector,text], {timeout});

async function checkWatching(tab, lost = 0) {
  await tab.waitForFunction(lost => frame?.phase === 'battle' && frame.watching && frame.watching !== lost &&
    frame.players.some(p => p.id === frame.watching && p.hp) &&
    document.querySelector('#target').value === String(frame.watching) &&
    document.querySelector('#name').textContent === '관전 중 · 참가자' + frame.watching, lost);
  assert.ok(await tab.locator('#map').isVisible());
  assert.equal(await tab.textContent('#notice'), '');
  assert.ok(await tab.locator('.controls').isHidden());
}

try {
  const [wall,a,b,c,d] = await Promise.all([page(false),page(),page(),page(),page()]);
  const phones = [a,b,c,d];
  await wall.goto(game.screen.replace('ws:', 'http:').replace('/screen','/'));
  assert.equal(await wall.locator('#openCredits,#credits').count(),0);
  const url = await decode(wall);
  assert.equal(url,game.url);
  for (const [i, phone] of phones.entries()) {
    await phone.goto(url);
    assert.equal(await phone.locator('#plan, #planHint, #planDone').count(),0);
    assert.ok(await phone.locator('#strategyPanel').isHidden());
    await phone.fill('#nickname','참가자'+(i+1));
    await phone.fill('#victoryLine','오늘의 승자 '+(i+1));
    await see(wall,'#roster','참가자'+(i+1));
  }
  assert.ok(await a.locator('#credits').isHidden());
  await a.tap('#openCredits');
  for (const tab of [a]) {
    const credits = tab.getByRole('dialog',{name:'크레딧'});
    assert.deepEqual(await credits.locator('h3,p').allTextContents(),
      ['기획','김효장 이수성 진승현','프로그래밍','박민영','아트','오지현 백하은 박진우 신수현','배경음']);
    assert.ok(await credits.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
  }
  await a.tap('#credits button');
  assert.equal(await wall.locator('#credits').count(),0);
  assert.equal(await a.inputValue('#nickname'),'참가자1');
  assert.equal(await a.inputValue('#victoryLine'),'오늘의 승자 1');
  await a.tap('#openCredits');
  const empty = await page(), late = await page();
  await empty.goto(url);
  await see(wall,'#editing','입력 중 1명');
  await wall.click('#start');
  await see(wall,'#join','관전하기');
  await see(a,'#countdown','선택 마감');
  for (const tab of [a]) {
    assert.ok(await tab.locator('#credits').isHidden());
    assert.ok(await tab.locator('#openCredits').isHidden());
  }
  await Promise.all(phones.map(p=>p.locator('[data-choice=hwasan]').tap()));
  await late.goto(url);
  await see(late,'#stage','관전 대기실');
  await see(late,'#countdown','관전 대기');
  await see(late,'#editing','진행시간');
  assert.ok(await late.locator('#strategyPanel').isHidden());
  assert.ok(await late.locator('#nickname').isHidden());
  await capture(wall,'countdown');
  await a.waitForSelector('#picker[open]');
  await capture(wall,'selection');
  await a.waitForSelector('[data-mode=evade]:enabled',{timeout:92000});
  assert.equal(await a.getAttribute('[data-mode=attack]','aria-pressed'),'true');
  await Promise.all(phones.map((phone,i) =>
    phone.locator('[data-mode=' + ['guard','attack','attack','attack'][i] + ']').tap()));
  for (const viewer of [empty,late]) {
    await checkWatching(viewer);
    await see(viewer,'#target','참가자4');
    await viewer.selectOption('#target','4');
    await see(viewer,'#name','관전 중 · 참가자4');
    assert.ok(await viewer.locator('.controls').isHidden());
    assert.ok(await viewer.locator('#stats').isHidden());
  }
  assert.ok(await a.locator('#reactions').isHidden());
  await late.tap('#reactions button:first-child');
  await wall.waitForSelector('.reaction-layer span');
  assert.equal(await empty.locator('.reaction-layer span').count(),0);
  await late.tap('#cheer');
  await see(wall,'#support','참가자4');
  assert.ok(await late.locator('#cheer').isDisabled());
  assert.ok(await a.locator('#cheer').isHidden());
  await capture(late,'spectator');
  await late.tap('#automatic');
  await late.waitForFunction(()=>frame.spectating && !frame.manual);
  await see(wall,'#spectators','관전 2명');
  await see(wall,'#count','4 / 4');
  await capture(wall,'battle');
  await wall.waitForFunction(()=>frame.alive===3,undefined,{timeout:55000});
  const eliminated = await wall.evaluate(()=>frame.players.find(p=>!p.hp).id);
  const viewer = phones[eliminated-1];
  await see(viewer,'#rank','4위');
  await checkWatching(viewer,eliminated);
  await viewer.tap('#reactions button:last-child');
  await wall.waitForFunction(()=>document.querySelector('.reaction-layer').textContent.includes('😭'));
  await viewer.tap('#cheer');
  assert.ok(await viewer.locator('#cheer').isDisabled());
  await capture(viewer,'eliminated');
  // The lowest-HP survivor can win. Follow all three, then verify the actual elimination.
  const survivors = await wall.evaluate(()=>frame.players.filter(p=>p.hp).map(p=>p.id));
  const watchers = [viewer,empty,late];
  await Promise.all(watchers.map(async (tab,i)=>{
    const id=survivors[i];
    await tab.selectOption('#target',String(id));
    await see(tab,'#name','관전 중 · 참가자'+id);
  }));
  await viewer.reload();
  await see(viewer,'#name','관전 중 · 참가자'+survivors[0]);
  assert.ok(await viewer.locator('[data-mode=attack]').isDisabled());
  await capture(viewer,'watch');
  console.log('Personal result, spectator selection and reload passed');
  await wall.waitForFunction(()=>frame.alive===2,undefined,{timeout:55000});
  const watched = await wall.evaluate(first=>frame.players.find(p=>!p.hp && p.id!==first).id,eliminated);
  const switched = watchers[survivors.indexOf(watched)];
  await checkWatching(switched, watched);
  await switched.waitForFunction(()=>!frame.manual && studio.duel && inspectPoints.length===2);
  assert.equal(await switched.textContent('#matchStage'),'최후의 결투');
  await capture(switched,'automatic-switch');
  assert.equal(await switched.locator('#target option[value="'+watched+'"]').count(),0);
  await switched.setViewportSize({width:740,height:360});
  await capture(switched,'landscape');
  await switched.setViewportSize({width:390,height:844});
  await wall.locator('#next').waitFor({state:'visible', timeout:50000});
  const winner = await wall.locator('#winner').textContent();
  const quote = await wall.textContent('#quote');
  if (winner !== '무승부') assert.equal(quote, '“오늘의 승자 ' + winner.match(/^참가자(\d+) /)[1] + '”');
  else assert.equal(quote,'');
  for (const phone of [...phones, late, empty]) {
    await see(phone,'#winner',winner);
    await phone.waitForFunction(()=>document.querySelector('.arena').clientHeight >= 200);
    assert.ok(await phone.locator('#verdict').isVisible());
    assert.ok(await phone.locator('#returnLobby').isVisible());
    assert.equal(await phone.textContent('#quote'),quote);
    assert.ok(await phone.locator('#target').isHidden());
  }
  await wall.waitForFunction(()=>frame.broadcast && frame.broadcast.kills.length===4);
  await wall.waitForTimeout(3200);
  await late.waitForSelector('#recapPlay',{state:'visible'});
  await late.tap('#recapPlay');
  await late.waitForSelector('#review',{state:'visible'});
  await late.tap('#stopReplay');
  if (await late.locator('#historyOpen').isVisible()) {
    await late.tap('#historyOpen');
    await late.waitForSelector('#history li');
    await late.tap('#history button');
  }
  await capture(late,'spectator-result');
  await capture(wall,'result-wall');
  await capture(a,'result-phone');
  await a.tap('#returnLobby');
  await see(a,'#saveStatus','참가 확정');
  assert.ok(await wall.isVisible('#next'));
  await wall.locator('#next').click();
  await see(wall,'#joined','참가 확정 1명');
  for (const phone of phones.slice(1)) await phone.tap('#returnLobby');
  assert.ok(await late.isVisible('#returnLobby'));
  await wall.locator('#qr').waitFor({state:'visible'});
  const next = await decode(wall);
  assert.notEqual(next,url);
  assert.equal(next,game.url);
  assert.equal(a.url(),next);
  await see(a,'#stage','참가 대기실');
  await see(wall,'#joined','참가 확정 4명');
  for (const tab of [a]) {
    assert.ok(await tab.locator('#credits').isHidden());
    await tab.click('#openCredits');
    await tab.click('#credits button');
  }
  for (const [i,phone] of phones.entries()) {
    await see(phone,'#saveStatus','참가 확정');
    assert.equal(await phone.inputValue('#nickname'),'참가자'+(i+1));
  }
  assert.equal(await a.inputValue('#victoryLine'),'');
  assert.ok(await a.locator('.records').isHidden());
  assert.ok(await a.locator('#strategyPanel').isHidden());
  assert.ok(await a.locator('[data-mode=guard]').isDisabled());
  await a.fill('#nickname','');
  await see(wall,'#joined','참가 확정 3명');
  await a.reload();
  await see(a,'#stage','참가 대기실');
  assert.equal(await a.inputValue('#nickname'),'');
  await a.fill('#nickname','새 이름');
  await see(wall,'#roster','새 이름');
  assert.deepEqual(errors,[]);
  console.log('Automatic switch, seven matching outcomes and new QR passed:',winner);
} catch (error) {
  for (const [i,context] of browser.contexts().entries()) {
    const tab=context.pages()[0];
    if (tab) await capture(tab,'failure-'+i);
  }
  throw error;
} finally {
  await browser.close();
  game.close();
}
