import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import worker from '../Logs/sites/dist/server/index.js';
import {serve} from '../Server/src/server.js';
import {openRoom} from '../Server/src/portable.js';
import {hostGrant} from '../Server/src/portal.js';
import {operators,verifier} from '../Server/src/operators.js';

const require = createRequire(new URL('../Server/package.json',import.meta.url));
const {chromium} = require('playwright-core');
const {PNG} = require('pngjs');
const jsQR = require('jsqr');
const password = crypto.randomUUID();
const adminCode = crypto.randomUUID().replaceAll('-','').repeat(2);
const game = await serve({port:0,screenPort:0,standby:true,adminCode,operators:operators(await verifier(password))});
const tunnel = 'https://rtc-test.trycloudflare.com';
const realFetch = globalThis.fetch;
globalThis.fetch = (url,options)=>realFetch(url===tunnel+'/host-session' ? game.local+'/host-session' : url,options);
const records = new Map();
const BUCKET = {
  async get(key) {
    if (key==='current-match.json') return {json:async()=>({
      url:tunnel+'/join/'+'0'.repeat(24),grant:hostGrant(adminCode),expires:Date.now()+30000
    })};
    return records.get(key);
  },
  async put(key,value,options) {
    if (options && records.get(key)?.etag!==options.onlyIf.etagMatches) return null;
    records.set(key,{json:async()=>JSON.parse(value),etag:crypto.randomUUID()});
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
  const response = await worker.fetch(request,{BUCKET});
  res.writeHead(response.status,Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin = 'http://127.0.0.1:'+server.address().port;
const errors = [];
let browser;
try {
  const portal = (url,options)=>worker.fetch(new Request(url,{
    ...options,headers:{...options.headers,'content-length':String(Buffer.byteLength(options.body))}
  }),{BUCKET});
  const portable = await openRoom(async local=>local,password,portal);
  await portable.close();
  assert.equal(records.size,0);
  console.log('Windows host verification via Worker and operator PC OK');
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
  await host.locator('#roomAccess').screenshot({path:'Logs/room-access.png'});
  assert.equal(records.size,0);
  await host.keyboard.press('Escape');
  await host.waitForURL(origin+'/');
  await host.goto(origin+'/host');
  await host.fill('#hostPassword','wrong-test-value');
  await host.press('#hostPassword','Enter');
  await host.waitForFunction(()=>document.querySelector('#roomAccess p')?.textContent.includes('확인해 주세요'));
  assert.equal(await host.inputValue('#hostPassword'),'');
  assert.equal(records.size,0);
  assert.ok(await host.isHidden('#qr'));
  await host.fill('#hostPassword',password);
  await host.click('#roomAccess button');
  await host.waitForSelector('#qr:visible');
  assert.equal(records.size,1);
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
    assert.deepEqual(errors,[]);
    await host.goto(origin);
  } else {
    const phones = await Promise.all(['무림','강호'].map(async name=>{
      const page = await makePage(true);
      await page.goto(link);
      await page.locator('#nickname').fill(name);
      return page;
    }));
    await host.waitForSelector('#start:enabled');
    console.log('roster OK');
    await phones[0].reload();
    await phones[0].waitForFunction(()=>document.querySelector('#nickname').value==='무림');
    const bots = process.argv.includes('--bots');
    await host.click(bots ? '#startWithBots' : '#start');
    if (bots) await host.waitForFunction(()=>frame.count===150 && frame.bots===148);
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
    assert.equal(records.size,0);
    console.log('room closed OK');
  }
} finally {
  await browser?.close();
  server.close();
  globalThis.fetch = realFetch;
  await game.close();
}
