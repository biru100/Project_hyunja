import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import worker from '../Logs/sites/dist/server/index.js';
import {serveRelay} from './worker.mjs';
import {roomVerifier} from '../Server/src/room-access.js';
import {openRoom} from '../Server/src/portable.js';
import {verifier} from '../Server/src/operators.js';
import {relayDatabase} from './relay-db.mjs';

const DB=relayDatabase();
const fallback=process.argv.includes('--relay');
const httpOnly=process.argv.includes('--https');
const mixed=process.argv.includes('--mixed');
const drop=process.argv.includes('--drop');
let upgrades=0,posts=0,dropped=false;
let lostReply=false;

const require = createRequire(new URL('../Server/package.json',import.meta.url));
const {chromium} = require('playwright-core');
const {WebSocketServer} = require('ws');
const {PNG} = require('pngjs');
const jsQR = require('jsqr');
const password = '현자-'+crypto.randomUUID();
const ARENA_ROOM_ACCESS = JSON.stringify(await roomVerifier(await verifier(password)));
const records = new Map();
const rooms = ()=>[...records.keys()].filter(key=>key.startsWith('rtc/')).length;
const BUCKET = {
  async get(key) {
    if (key==='current-match.json') throw Error('Room creation must not look up an operator PC');
    return records.get(key);
  },
  async put(key,value,{onlyIf}={}) {
    if (onlyIf && (onlyIf.etagDoesNotMatch==='*' ? records.has(key) : records.get(key)?.etag!==onlyIf.etagMatches)) return null;
    const item = {json:async()=>JSON.parse(value),etag:crypto.randomUUID()};
    records.set(key,item);
    return item;
  },
  async delete(keys) { for (const key of [keys].flat()) records.delete(key); },
  async list({prefix,limit}) {
    return {objects:[...records.keys()].filter(k=>k.startsWith(prefix)).slice(0,limit).map(key=>({key}))};
  }
};
const server = createServer(async (req,res)=>{
  const parts = [];
  for await (const chunk of req) parts.push(chunk);
  if (req.url==='/favicon.ico') return res.writeHead(204).end();
  const request = new Request(origin+req.url,{headers:req.headers,method:req.method,
    body:parts.length ? Buffer.concat(parts) : undefined});
  const response = req.url==='/api/match' ? Response.json({mode:'offline'}) :
    await worker.fetch(request,{BUCKET,ARENA_ROOM_ACCESS,DB});
  if (req.url==='/api/relay') posts++;
  // Simulate a lost response AFTER storing the first phone packet.
  if (httpOnly && !lostReply && req.url==='/api/relay' && parts[0]?.[0]===0 && response.ok) {
    lostReply=true;
    return res.writeHead(502).end();
  }
  res.writeHead(response.status,Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
});
const sockets=new WebSocketServer({noServer:true});
server.on('upgrade',(req,socket,head)=>{
  if (req.url!=='/api/relay' || req.headers.origin!==origin || httpOnly)
    return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
  sockets.handleUpgrade(req,socket,head,ws=>{
    upgrades++;
    ws.binaryType='arraybuffer';
    if (drop) {
      const send=ws.send.bind(ws);
      let sending=false;
      ws.on('message',b=>{ sending=b.byteLength>25 && new Uint8Array(b)[0]===0; });
      ws.send=data=>{
        if (!dropped && sending) { dropped=true; return ws.terminate(); }
        send(data);
      };
    }
    serveRelay(ws,{DB});
  });
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin = 'http://127.0.0.1:'+server.address().port;
const errors = [];
let browser;
try {
  const portal = (url,options)=>worker.fetch(new Request(url,{
    ...options,headers:{...options.headers,'content-length':String(Buffer.byteLength(options.body))}
  }),{BUCKET,ARENA_ROOM_ACCESS});
  const portable = await openRoom(async local=>local,password,portal);
  await portable.close();
  assert.equal(rooms(),0);
  console.log('Windows host verification without an operator PC OK');
  browser = await chromium.launch({channel:'chrome'});
  async function makePage(phone=false) {
    const page = await browser.newPage(phone ? {viewport:{width:390,height:844},isMobile:true,hasTouch:true} : {});
    page.setDefaultTimeout(18000);
    page.on('pageerror',error=>{errors.push(error.message);console.error(error.stack);});
    page.on('console',message=>{if(message.type()==='error') console.error(message.text().slice(0,160));});
    page.on('response',response=>{if (!response.ok()) console.log(response.status(),response.url());});
    return page;
  }
  const host = await makePage();
  await host.goto(origin);
  await host.click('.web-host');
  await host.waitForSelector('#hostPassword');
  if (!fallback) await host.locator('#roomAccess').screenshot({path:'Logs/room-access.png'});
  assert.equal(rooms(),0);
  await host.keyboard.press('Escape');
  await host.waitForURL(origin+'/');
  await host.goto(origin+'/host');
  await host.fill('#hostPassword','wrong-test-value');
  await host.press('#hostPassword','Enter');
  await host.waitForFunction(()=>document.querySelector('#roomAccess p')?.textContent.includes('확인해 주세요'));
  assert.equal(await host.inputValue('#hostPassword'),'');
  assert.equal(rooms(),0);
  assert.ok(await host.isHidden('#qr'));
  await host.fill('#hostPassword',password);
  await host.click('#roomAccess button');
  await host.waitForSelector('#qr:visible');
  assert.equal(rooms(),1);
  assert.ok(await host.isHidden('#roomAccess'));
  console.log('host password, cancellation and retry OK');
  const link = await host.getAttribute('#link','href');
  assert.match(link,/\/play#[a-f0-9]{32}$/);
  const qr = PNG.sync.read(Buffer.from((await host.getAttribute('#qr','src')).split(',')[1],'base64'));
  assert.equal(jsQR(qr.data,qr.width,qr.height).data,link);
  console.log('QR OK');
  const room = link.split('#')[1];
  const fake = await fetch(origin+'/api/rtc',{method:'POST',headers:{origin,'content-type':'application/json'},
    body:JSON.stringify({action:'poll',room})});
  assert.equal(fake.status,403);
  if (process.argv.includes('--load')) {
    // One local browser, 150 independent channels, no rendering on the synthetic phones.
    const client = await makePage();
    await client.goto(origin);
    await client.addScriptTag({url:'/web/frame.js'});
    await client.addScriptTag({url:'/rtc.js'});
    if (fallback) await client.evaluate(()=>{
      Object.defineProperty(window,'RTCPeerConnection',{value:undefined});
    });
    const result = await client.evaluate(async hash=>{
      location.hash = hash;
      const start = performance.now();
      const joined = new Set(), frames = new Set();
      window.battle = {entered:0,latencies:[]};
      for (let i=0;i<150;i++) {
        localStorage.removeItem('hyunja.peer.'+hash);
        const socket = openBrowserRoom(false);
        let sent, picked = 0;
        socket.onmessage = ({data})=>{
          if (typeof data!=='string') return frames.add(i);
          const message = JSON.parse(data);
          if (message.type==='info' && message.options?.length && message.round>picked) {
            picked = message.round;
            socket.send(JSON.stringify({type:'card',round:picked,choice:message.options[0].id}));
          }
          if (message.type==='info' && message.phase==='battle' && !sent) {
            battle.entered++;
            sent = performance.now();
            socket.send(JSON.stringify({type:'choose',seq:1,mode:'guard'}));
          }
          if (message.type==='ack' && message.seq===1 && message.mode==='guard')
            battle.latencies.push(performance.now()-sent);
          if (message.type==='welcome') socket.send(JSON.stringify({type:'profile',nickname:'참가'+i,victoryLine:'',revision:1}));
          if (message.type==='profileAck' && message.status==='saved') joined.add(i);
        };
        await new Promise(resolve=>setTimeout(resolve,5));
      }
      while ((joined.size<150 || frames.size<150) && performance.now()-start<35000)
        await new Promise(resolve=>setTimeout(resolve,200));
      return {joined:joined.size,frames:frames.size,ms:Math.round(performance.now()-start)};
    },room);
    console.log(result);
    assert.equal(result.joined,150);
    assert.equal(result.frames,150);
    await host.waitForFunction(()=>frame.count===150);
    await host.click('#start');
    await client.waitForFunction(()=>battle.latencies.length===150,null,{timeout:45000});
    const stats = await client.evaluate(()=>{
      const ms = battle.latencies.sort((a,b)=>a-b);
      return {entered:battle.entered,acks:ms.length,p95:Math.round(ms[142]),max:Math.round(ms.at(-1))};
    });
    console.log(stats);
    assert.equal(stats.entered,150);
    console.log({upgrades,posts});
    assert.equal(posts,0);
    // Browsers renew a relay socket every 30 seconds.
    if (fallback) assert.ok(upgrades>=300);
    else assert.equal(upgrades,0);
    assert.deepEqual(errors,[]);
    await host.goto(origin);
  } else {
    const phones = await Promise.all(['무림','강호'].map(async name=>{
      const page = await makePage(true);
      if (fallback && (!mixed || name==='무림')) await page.addInitScript(first=>{
        if (sessionStorage.getItem('network-restored')) return;
        const Native=RTCPeerConnection;
        window.RTCPeerConnection=class extends Native {
          constructor(config) { super(first ? {iceServers:[],iceTransportPolicy:'relay'} : config); }
          async setRemoteDescription(description) {
            // The second phone gets an answer but never establishes a viable pair.
            if (!first) return;
            return super.setRemoteDescription(description);
          }
        };
      },name==='무림');
      await page.goto(link);
      await page.locator('#nickname').fill(name);
      return page;
    }));
    await host.waitForSelector('#start:enabled');
    const routes=await Promise.all(phones.map(p=>p.evaluate(()=>ws.transport)));
    console.log('roster OK',routes,{upgrades,posts});
    const relayed=fallback ? mixed ? 1 : 2 : 0;
    assert.equal(DB.count(),relayed);
    assert.equal(upgrades,httpOnly ? 0 : relayed*2);
    if (drop) { assert.ok(dropped); assert.ok(routes.includes('https')); }
    else assert.deepEqual(routes,phones.map((_,i)=>i<relayed ? httpOnly ? 'https' : 'wss' : 'webrtc'));
    if (httpOnly) assert.ok(lostReply);
    if (!httpOnly && !drop) assert.equal(posts,0);
    if (mixed) await phones[0].evaluate(()=>sessionStorage.setItem('network-restored','1'));
    await phones[0].reload();
    await phones[0].waitForFunction(()=>document.querySelector('#nickname').value==='무림');
    if (mixed) assert.equal(await phones[0].evaluate(()=>ws.transport),'webrtc');
    const bots = process.argv.includes('--bots');
    await host.click(bots ? '#startWithBots' : '#start');
    if (bots) {
      assert.ok(await host.isDisabled('#botSeats option[value="2"]'));
      await host.selectOption('#botSeats','150');
      await host.click('#confirmBots');
      await host.waitForFunction(()=>frame.count===150 && frame.bots===148);
    }
    await Promise.all([host,...phones].map(page=>page.waitForFunction(()=>frame?.phase==='selection')));
    console.log('reconnect and selection OK');
    await Promise.all(phones.map(async page=>{
      for (let round=1;round<=6;round++) {
        await page.waitForFunction(n=>frame.round===n && frame.options?.length,round);
        await page.locator('#choices button').first().click();
      }
      await page.waitForFunction(()=>frame.phase==='battle' && frame.tick>0);
    }));
    await phones[0].locator('[data-mode="guard"]').first().click();
    await host.waitForFunction(()=>frame.players.some(p=>p.nickname==='무림' && p.mode==='guard'));
    console.log('battle and strategy OK');
    await phones[0].locator('[data-mode="attack"]').first().click();
    await host.waitForSelector('#next:visible',{timeout:120000});
    const [early,late] = phones;
    for (const page of [host,early,late]) {
      const button = page.getByRole('button',{name:'로비로 돌아가기'});
      await button.waitFor();
      assert.ok(await button.isEnabled());
    }
    await early.click('#returnLobby');
    await early.waitForSelector('#saveStatus.saved:visible');
    assert.equal(early.url(),link);
    assert.equal(await early.inputValue('#nickname'),'무림');
    assert.ok(await host.isVisible('#next'));
    await host.click('#next');
    await host.waitForFunction(()=>frame?.phase==='waiting' && frame.count===1);
    assert.equal(await host.getAttribute('#link','href'),link);
    assert.ok(await late.isVisible('#returnLobby'));
    await late.reload();
    await late.click('#returnLobby');
    await host.waitForFunction(()=>frame?.count===2 && frame.phase==='waiting');
    assert.equal(await late.inputValue('#nickname'),'강호');
    console.log('independent lobby return and recap reload OK');
    await host.click('#start');
    await Promise.all(phones.map(p=>p.waitForFunction(()=>frame?.phase==='countdown')));
    assert.deepEqual(errors,[]);
    await host.goto(origin);
    await phones[1].waitForFunction(()=>document.querySelector('#rtcWarning')?.textContent.includes('방이 닫혔습니다'));
    assert.equal(rooms(),0);
    assert.equal(DB.count(),0);
    console.log('room closed OK');
  }
} finally {
  await browser?.close();
  for (const ws of sockets.clients) ws.terminate();
  sockets.close();
  server.close();
  DB.close();
}
