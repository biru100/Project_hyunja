// Full real-time round. One child server, 148 independent WS sessions and two Chrome phones.
// No game state edits, bot fill, simulated clock or external listener.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { serve } from '../src/server.js';
import { peer, ticket } from './peer.js';

const dir = '../Logs/arena150/';
if (process.argv[2] === 'host') {
  const game = await serve({port:0,screenPort:Number(process.env.CHECK_SCREEN_PORT || 0),fullRoster:true});
  process.once('disconnect',game.close);
  process.send({url:game.url,screen:game.screen,origin:game.local});
} else {
  await mkdir(dir,{recursive:true});
  const host = fork(import.meta.filename,['host']);
  let browser;
  try {
    const [game] = await once(host,'message',{signal:AbortSignal.timeout(10000)});
    browser = await chromium.launch({channel:process.env.BROWSER || 'chrome'});
    await run(game,browser);
  } finally {
    if (host.connected) host.disconnect();
    await browser?.close();
  }
}

async function run(game,browser) {
  const start = performance.now();
  const elapsed = () => Math.round(performance.now()-start);
  const errors = [], delays = [];
  let ackCount = 0;
  const wall = peer(game.screen);
  const {rules} = await wall.ready;
  const rocks = new Set(), weapons = new Set();
  wall.ws.on('message',data=>{
    const state = JSON.parse(data);
    for (const h of state.hazards || []) (h.kind==='rock' ? rocks : weapons).add(h.id);
  });
  const page = async mobile => {
    const p = await browser.newPage({viewport:mobile ? {width:390,height:844} : {width:1440,height:900},
      isMobile:mobile,hasTouch:mobile});
    p.setDefaultTimeout(8000);
    p.on('pageerror',e=>errors.push(e.stack || e.message));
    return p;
  };
  const [display,a,b] = await Promise.all([page(false),page(true),page(true)]);
  const capture = (p,name) => p.screenshot({path:dir+name+'.png'});
  await display.goto(game.screen.replace('ws:', 'http:').replace('/screen','/'));
  await display.locator('#fill').waitFor({state:'visible'});
  const url = await display.locator('#link').getAttribute('href');
  assert.equal(url,game.url);
  for (const [i,p] of [a,b].entries()) {
    await p.goto(url);
    await p.fill('#nickname','현자'+(i+1));
    await p.fill('#victoryLine','승리 '+(i+1));
    await p.locator('[data-choice=shaolin]').waitFor({state:'visible'});
    assert.ok(await p.locator('#augment').isHidden());
  }

  const traffic = {frames:0, binary:0, json:0, gaps:0, finals:0, peakBytes:0, stages:{}};
  const finished = new Set();
  async function connect(user) {
    const client = peer(url,user.cookie,globalThis.battleFrame.protocol);
    let previousTick;
    client.ws.on('message', (raw, binary) => {
      if (binary) {
        const state=client.state;
        if (state.phase==='finished') {
          finished.add(client.id);
          traffic.finals=finished.size;
        }
        if (state.spectating) {
          assert.ok(state.players.some(p=>p.id===state.watching && p.hp));
          if (state.alive<=16 && (!state.manual || state.alive===2)) assert.equal(state.players.length,state.alive);
          if (state.tick-previousTick>2) traffic.gaps++;
          traffic.frames++;
          traffic.binary+=raw.length;
          traffic.peakBytes=Math.max(traffic.peakBytes,raw.length);
          const stage=[2,4,8,16,50,150].find(n=>state.alive<=n);
          const sample=traffic.stages[stage] ??= {frames:0,bytes:0};
          sample.frames++;
          sample.bytes+=raw.length;
          previousTick=state.tick;
        }
        return;
      }
      if (client.state?.spectating) traffic.json+=raw.length;
      const msg = JSON.parse(raw);
      if (msg.type==='ack' && msg.status==='applied') ackCount++;
    });
    await client.ready;
    client.ws.send(JSON.stringify({type:'viewport',width:350,height:495}));
    if (user.client) assert.equal(client.id,user.client.id);
    user.client = client;
  }
  const join = async () => {
    const user = {cookie:await ticket(url),seq:0};
    await connect(user);
    const id = user.client.id;
    assert.equal(await user.client.profile('현자'+id,'승리 '+id),'saved');
    return user;
  };
  const users = await Promise.all(Array.from({length:147},join));
  await wall.until(m=>m.phase==='waiting' && m.count===149 && m.tick===0);
  await display.waitForFunction(()=>document.querySelector('#count').textContent.includes('149 / 150'));
  await capture(display,'waiting');
  assert.ok(await display.locator('#start').isDisabled());
  users.push(await join());
  await wall.until(m=>m.phase==='waiting' && m.count===150 && m.tick===0);
  await Promise.all(users.map(async u=>{
    const ack=u.client.until(m=>m.type==='augmentAck');
    // Concentrate sustained area attacks on the outer ring for the input stress phase.
    u.choice = u.client.id>120 ? 'tang' : u.client.id%2 ? 'hwasan' : 'shaolin';
    u.client.ws.send(JSON.stringify({type:'augment',choice:u.choice}));
    assert.equal((await ack).status,'applied');
  }));
  await Promise.all([a,b].map(async p=>{
    await p.locator('[data-choice=shaolin]').tap();
    await p.waitForFunction(()=>document.querySelector('#appearanceTitle').textContent.includes('소림'));
  }));
  const startAt = elapsed();
  await display.locator('#start').click();
  const ready = await wall.until(m=>m.phase==='countdown');
  assert.equal(ready.bots,0);
  assert.equal(ready.count,150);
  assert.equal(new Set(users.map(u=>u.client.id)).size,148);
  assert.ok(users.every(u=>u.client.id>2));
  // The room now caps participants and spectators together at 150 phones.
  const full=await fetch(url);
  assert.match(await full.text(),/data-full/);
  assert.ok(await a.locator('#augment').isHidden());
  const first = await wall.until(m=>m.phase==='selection' && m.tick===0,8000);
  assert.ok(first.players.every(p=>p.online && p.augment));
  const selectionStart=elapsed();
  const countdownMs=selectionStart-startAt;
  assert.ok(countdownMs>=5000 && countdownMs<7000, 'unexpected countdown: '+countdownMs);
  assert.equal(first.spectators,0);
  assert.ok(!JSON.stringify(first).includes('승리 '));
  console.log('150 registered, full room confirmed, countdown',countdownMs,'ms');

  const setupMs = (rules.selectionSeconds + rules.zoneSeconds) * 1000;
  const started = await wall.until(m=>m.phase==='battle',setupMs+12000);
  const battleStart = elapsed();
  const selectionMs = battleStart-selectionStart;
  assert.ok(selectionMs>=setupMs-200 && selectionMs<setupMs+1500,
    'card selection: '+selectionMs+'ms, expected '+setupMs+'ms');
  assert.ok(started.players.every(p=>p.augment));
  async function touch(p) {
    const times=[];
    for (let i=0;i<100;i++) {
      const mode=i%2 ? 'attack' : 'guard';
      await p.locator('[data-mode='+mode+']').tap();
      await p.waitForFunction(n=>confirmed===n && document.querySelector('#latency').textContent.includes('최근 확정'),i+1);
      times.push(Number((await p.locator('#latency').textContent()).match(/\d+/)[0]));
    }
    const rate=await p.locator('#rate').textContent();
    assert.ok(rate.includes('/100 · '));
    assert.ok(times.filter(ms=>ms<=300).length>=95);
    return {rate,p95:times.sort((a,b)=>a-b)[94],max:times.at(-1)};
  }
  async function bursts() {
    for (let i=0; i<5; i++) {
      await Promise.all(users.map(async u=>{
        const mode = i===4 ? 'guard' : ['attack','guard','evade','attack','guard'][(u.client.id+i)%5];
        const t=performance.now();
        const ack=await u.client.send({type:'choose',mode,seq:++u.seq});
        delays.push(performance.now()-t);
        assert.deepEqual([ack.status,ack.mode,ack.seq],['applied',mode,u.seq]);
      }));
      if (i<4) await Promise.all(users.map(({client}) =>
        client.until(m=>m.type==='state' && m.modeLeft===0)));
    }
    await wall.until(m=>m.players?.filter(p=>p.id>2).every(p=>p.seq===5));
    const group=users.slice(-15);
    await Promise.all(group.map(u=>u.client.close()));
    await wall.until(m=>m.players?.filter(p=>!p.online).length===15);
    await Promise.all(group.map(async u=>{
      await connect(u);
      const view=await u.client.until(m=>m.type==='state');
      const self=view.players.find(p=>p.id===u.client.id);
      assert.deepEqual([self.seq,self.augment],[u.seq,u.choice]);
      const retry=await u.client.send({type:'choose',mode:'attack',seq:u.seq});
      assert.equal(retry.status,'stale');
    }));
    await wall.until(m=>m.players?.filter(p=>p.online).length===150);
    assert.equal(ackCount,users.length*5);
    assert.ok(delays.filter(v=>v<=300).length>=delays.length*.95);
  }
  // The spectator run lets the battle proceed with default strategies.
  // Do not count the separate input-stress suite as passed in this mode.
  const spectatorRun=process.argv.includes('--spectators');
  let phoneA,phoneB,eliminated=0;
  if (!spectatorRun) {
    [phoneA,phoneB]=await Promise.all([touch(a),touch(b),bursts(),capture(display,'battle'),capture(a,'phone')]);
    console.log('ACKs',ackCount,'rejoins 15, stale retries rejected',phoneA,phoneB);
    // Release guards after both 100-input samples so neither test phone dies mid-sample.
    // A guard can die from area damage during the two 100-tap samples.
    // Account for every reply and verify rejected inputs against the same round.
    const released = await Promise.all(users.map(u=>u.client.send({type:'choose',mode:'attack',seq:++u.seq})));
    const lastTick = Math.max(...released.map(ack=>ack.tick));
    const afterRelease = await wall.until(m=>m.type==='state' && m.tick>=lastTick);
    eliminated = 0;
    for (const [i,ack] of released.entries()) {
      const player = afterRelease.players.find(p=>p.id===users[i].client.id);
      if (ack.status==='out') {
        assert.deepEqual([player.hp,player.seq,ack.seq],[0,5,5]);
        eliminated++;
      } else {
        assert.deepEqual([ack.status,ack.mode,ack.seq,player.seq],['applied','attack',6,6]);
      }
    }
    assert.equal(ackCount+eliminated,users.length*6);
    console.log('Guard release:',released.length-eliminated,'applied,',eliminated,'already eliminated');
  } else {
    await Promise.all([capture(display,'battle'),capture(a,'phone')]);
  }
  const losses = await wall.until(m=>m.alive>1 && m.players?.some(p=>p.id>2 && !p.hp),85000);
  const spectator = users.find(u=>!losses.players.find(p=>p.id===u.client.id).hp);
  assert.ok(spectator);
  { // Validate a live spectator before awaiting the result.
    const watcher=spectator.client;
    const target=losses.players.find(p=>p.hp===Math.max(...losses.players.map(p=>p.hp)));
    const ack=watcher.until(m=>m.type==='watchAck');
    watcher.ws.send(JSON.stringify({type:'watch',target:target.id}));
    assert.ok((await ack).accepted);
    await watcher.until(m=>m.watching===target.id && m.players.some(p=>p.id===target.id));
    assert.equal((await watcher.send({type:'choose',mode:'attack',seq:7})).status,'out');
  }
  // After the crowd disperses, keep half the remaining clients guarding
  // long enough for close duels. The opening guard sample is mostly area combat.
  const late = await wall.until(m=>m.type==='state' && m.alive<=20,600000);
  const guards = users.filter(u=>late.players.some(p=>p.hp && p.id===u.client.id))
    .filter((_,i)=>i%2===0);
  for (const mode of ['guard','attack']) {
    if (mode==='attack') await wait(3000);
    await Promise.all(guards.map(async u=>{
      const ack=await u.client.send({type:'choose',mode,seq:++u.seq});
      assert.ok(['applied','out','finished'].includes(ack.status));
    }));
  }
  const end=await wall.until(m=>m.phase==='finished',600000);
  const battleMs=elapsed()-battleStart;
  const simulationMs=(end.tick-started.tick)*rules.tickMs;
  assert.ok(Math.abs(battleMs-simulationMs)<2000, 'game clock drift: '+(battleMs-simulationMs)+' ms');
  assert.equal(end.count,150);
  assert.ok(end.alive<=1);
  assert.ok(end.players.every(p=>p.online));
  if (end.result.winner) {
    assert.equal(end.result.nickname,'현자'+end.result.winner);
    assert.equal(end.result.victoryLine,'승리 '+end.result.winner);
  }
  const records=await Promise.all(users.map(async u=>{
    const view=u.client.state?.result ? u.client.state : await u.client.until(m=>m.phase==='finished');
    assert.deepEqual(view.result,end.result);
    assert.equal(view.tick,end.tick);
    assert.equal(view.watching,0);
    return view.record;
  }));
  for (const tab of [display,a,b]) {
    await tab.locator('#winner').waitFor({state:'visible'});
    const final=await tab.evaluate(()=>frame ? {result:frame.result,tick:frame.tick} : history.state);
    assert.deepEqual(final.result,end.result);
    if (tab===display) assert.equal(final.tick,end.tick);
    if (end.result.winner) assert.ok((await tab.locator('#quote').textContent()).includes(end.result.victoryLine));
    if(tab!==display) records.push(final.record);
  }
  assert.equal(records.length,150);
  assert.ok(records.every(r=>r.rank>=1 && r.rank<=150));
  assert.equal(records.filter(r=>r.rank===1).length,end.result.winner ? 1 :
    end.result.finalists.filter(p=>p.hp===end.result.finalists[0].hp).length);
  const environment = records.reduce((n,r)=>n+r.environment,0);
  assert.equal(records.reduce((n,r)=>n+r.dealt,0)+environment,records.reduce((n,r)=>n+r.received,0));
  const hazards = {rocks:rocks.size,weapons:weapons.size,environment};
  if (!spectatorRun) assert.ok(rocks.size && weapons.size && environment>0,JSON.stringify(hazards));
  await capture(display,'result');
  await capture(a,'record');
  await a.click('#returnLobby');
  await a.waitForSelector('#saveStatus.saved:visible');
  await display.locator('#next').click();
  await display.waitForFunction(()=>frame?.phase==='waiting' && frame.count===1);
  await b.click('#returnLobby');
  await display.waitForFunction(()=>frame?.phase==='waiting' && frame.count===2 && frame.required===150);
  const next = await display.locator('#link').getAttribute('href');
  assert.notEqual(next,url);
  assert.equal((await fetch(url)).url,next);
  const roundMs=elapsed();
  if (!spectatorRun) {
    // Separate smoke check on the fresh QR. No bots were involved in the measured round.
    await Promise.all([a.waitForURL(next),b.waitForURL(next)]);
    assert.equal(await a.inputValue('#nickname'),'현자1');
    assert.equal(await b.inputValue('#nickname'),'현자2');
    await display.locator('#fill').click();
    await display.waitForFunction(()=>frame?.phase==='waiting' && frame.bots===148);
    await display.locator('#start').click();
    await display.waitForFunction(()=>frame?.phase==='countdown' && frame.bots===148);
    await a.waitForFunction(()=>frame?.phase==='countdown' && frame.count===150);
    await capture(display,'local-demo');
    await display.waitForFunction(()=>frame?.phase==='battle' && frame.players.length===150,undefined,{timeout:99000});
    assert.equal(await display.evaluate(()=>frame.players.filter(p=>p.bot && p.augment).length),148);
  }
  assert.deepEqual(errors,[]);
  delays.sort((x,y)=>x-y);
  assert.ok(traffic.finals===148 && traffic.frames>0);
  const report={spectatorRun,traffic,hazards,sessions:records.length,bots:ready.bots,countdownMs,selectionMs,lateSpectators:first.spectators,phoneA,phoneB,ackCount,eliminated,
    ...(delays.length && {ackP95:Math.ceil(delays[Math.ceil(delays.length*.95)-1]),ackMax:Math.ceil(delays.at(-1))}),
    rejoined:spectatorRun?0:15,staleRejected:spectatorRun?0:15,spectatorChecked:!!spectator,battleMs,simulationMs,elapsedMs:roundMs,
    finalTick:end.tick,alive:end.alive,winner:end.result.winner,reason:end.result.reason};
  await writeFile(dir+'report.json',JSON.stringify(report,null,2)+'\n');
  console.log(report);
}
