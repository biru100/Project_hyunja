import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mock} from 'node:test';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hostGrant} from '../Server/src/portal.js';
import {serve} from '../Server/src/server.js';
import {Match} from '../Server/src/match.js';
import {roomVerifier} from '../Server/src/room-access.js';
import {verifier,operators} from '../Server/src/operators.js';
const testPassword=randomBytes(24).toString('hex');
import worker from '../Logs/sites/dist/server/index.js';

const {chromium} = createRequire(new URL('../Server/package.json',import.meta.url))('playwright-core');

async function exercise(browser,site,game,match,setRole) {
  const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on('pageerror',err=>errors.push(err.stack));
  const snap = name=>page.screenshot({path:'Logs/host-'+name+'.png',fullPage:true});
  const see = (id,text) => page.waitForFunction(([id,text])=>document.getElementById(id).textContent.includes(text),[id,text]);
  const confirm = async () => {
    await page.click('#command');
    await page.click('#confirm');
    await page.waitForSelector('dialog',{state:'hidden'});
  };
  await page.goto(site);
  await page.click('.manage');
  await page.waitForSelector('#login:visible');
  await snap('login');
  assert.equal(await page.getAttribute('#signin','href'),'/signin-with-chatgpt?return_to=%2Fadmin');
  const login = async password=>{
    await page.fill('#password',password);
    await page.click('#unlock');
    assert.equal(await page.inputValue('#password'),'');
  };
  await login('wrong-test-value');
  await see('message','비밀번호를 확인해 주세요');
  assert.ok(await page.isHidden('#panel'));
  await login(testPassword);
  await see('phase','개설 대기');
  assert.ok(await page.isVisible('#lock'));
  assert.ok(await page.isHidden('#security'));
  await page.reload();
  await page.waitForSelector('#password:visible');
  assert.ok(await page.isHidden('#panel'));
  setRole('visitor');
  await page.reload();
  await see('message','권한이 없는');
  assert.ok(await page.isHidden('#signin'));
  await login(testPassword);
  await see('phase','개설 대기');
  await page.click('#lock');
  await page.waitForSelector('#password:visible');
  setRole('owner');
  await page.reload();
  await see('phase','개설 대기');
  assert.ok(await page.isVisible('#logout'));
  await page.click('#security summary');
  await snap('owner-change');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const change=async (current,next,confirm=next)=>{
    await page.fill('#currentPassword',current);
    await page.fill('#newPassword',next);
    await page.fill('#repeatPassword',confirm);
    await page.click('#savePassword');
  };
  const checkRoom = (password,status)=>page.evaluate(async password=>{
    const {derive}=await import('/password.js');
    const post=body=>fetch('/api/rtc',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
    const challenge=await (await post({action:'challenge'})).json();
    const result=await post({action:'create',...await derive(password,challenge)});
    if (result.ok) await post({action:'end',...await result.json()});
    return result.status;
  },password).then(actual=>assert.equal(actual,status));
  const next=randomBytes(24).toString('hex');
  await change(testPassword,next,'different');
  await see('changeResult','일치하지');
  await change('incorrect-test',next);
  await see('changeResult','현재 관리자 비밀번호');
  await change(testPassword,next);
  await see('changeResult','변경했습니다');
  assert.equal(await page.inputValue('#newPassword'),'');
  assert.equal(await page.inputValue('#currentPassword'),'');
  assert.equal(await page.inputValue('#repeatPassword'),'');
  assert.ok(await page.isVisible('#logout'));
  await checkRoom(testPassword,401);
  await checkRoom(next,200);
  console.log('owner-only rotation, confirmation and wrong current password OK');
  await page.click('#recover');
  await page.waitForSelector('#recoveryHint:visible');
  assert.ok(await page.isHidden('#currentPassword'));
  await snap('owner-recovery');
  await page.click('#recover');
  assert.ok(await page.isVisible('#currentPassword'));
  await page.click('#recover');
  await page.waitForSelector('#recoveryHint:visible');
  const recovered=randomBytes(24).toString('hex');
  await page.fill('#newPassword',recovered);
  await page.fill('#repeatPassword',next);
  await page.click('#savePassword');
  await see('changeResult','일치하지');
  await page.fill('#repeatPassword',recovered);
  await page.click('#savePassword');
  await see('changeResult','재설정했습니다');
  assert.ok(await page.isVisible('#currentPassword'));
  assert.equal(await page.inputValue('#newPassword'),'');
  assert.equal(await page.inputValue('#repeatPassword'),'');
  await checkRoom(next,401);
  await checkRoom(recovered,200);
  console.log('owner recovery without current password, cancellation and confirmation OK');
  setRole(null);
  await page.reload();
  await page.waitForSelector('#password:visible');
  await login(testPassword);
  await see('message','비밀번호를 확인해 주세요');
  await login(next);
  await see('message','비밀번호를 확인해 주세요');
  await login(recovered);
  await see('phase','개설 대기');
  assert.ok(await page.isHidden('#security'));
  assert.ok(await page.isHidden('#logout'));
  assert.equal(await page.inputValue('#required'),'150');
  await page.click('[data-n="2"]');
  await snap('standby');
  await page.click('#command');
  await page.waitForSelector('dialog',{state:'hidden'});
  await see('phase','참가 접수 중');
  assert.ok(await page.isDisabled('#command'));
  console.log('opening OK');
  assert.ok(await page.isHidden('#access'));
  const wall = await browser.newPage({viewport:{width:1366,height:768}});
  wall.on('pageerror',err=>errors.push(err.stack));
  await wall.goto(game.screen.replace('ws:','http:').replace('/screen','/'));
  await wall.waitForSelector('#qr:visible');
  assert.ok(await wall.isHidden('#roomCodePanel'));
  await wall.screenshot({path:'Logs/host-wall.png'});
  const phones=[];
  for (const n of [1,2,3]) {
    const phone=await browser.newPage({viewport:{width:360,height:760},isMobile:true,hasTouch:true});
    phone.on('pageerror',err=>errors.push(err.stack));
    phones.push(phone);
    await phone.goto(game.url);
    assert.equal(await phone.locator('#entryCode').count(),0);
    await phone.waitForSelector('#nickname:visible');
    await phone.fill('#nickname','참가점검'+n);
    await phone.waitForFunction(()=>document.getElementById('saveStatus').textContent.includes('저장 완료'));
  }
  await see('roster','참가점검3');
  await page.click('#roster button[data-kick="3"]');
  await page.click('#cancel');
  await page.click('#roster button[data-kick="3"]');
  await page.click('#confirm');
  await phones[2].waitForSelector('#exitReason:visible');
  await phones[2].reload();
  await phones[2].waitForSelector('body[data-blocked]');
  assert.ok(await phones[2].isHidden('#enter'));
  await phones[0].reload();
  await phones[0].waitForFunction(()=>document.getElementById('nickname')?.value==='참가점검1');
  await see('roster','참가점검2');
  await see('count','2');
  await see('seats','사용 중 2 / 150석');
  await see('seats','복귀 예약 0석');
  console.log('wall, direct entry, kick and reconnect OK');
  await snap('waiting');
  assert.equal(await page.locator('#roster li').count(),2);
  await confirm();
  await see('phase','시작 준비');
  console.log('roster, threshold and start OK');
  await see('phase','무공 선택');
  const first = game.url;
  match.result={winner:0,reason:'draw',finalists:[]};
  await see('phase','경기 종료');
  assert.ok(await page.isHidden('#access'));
  await wall.waitForSelector('#roomCodePanel',{state:'hidden'});
  await page.fill('#required','5');
  await phones[0].click('#returnLobby');
  await see('roster','참가점검1');
  await page.getByRole('button',{name:'로비로 돌아가기'}).click();
  assert.ok(await phones[1].isVisible('#returnLobby'));
  await see('phase','참가 접수 중');
  await see('number','5');
  assert.notEqual(game.url,first);
  await phones[0].waitForURL(game.url);
  await phones[0].waitForSelector('#nickname:visible');
  assert.equal(await phones[0].locator('#entryCode').count(),0);
  console.log('direct entry after round change OK');
  await page.click('#endRoom');
  await page.click('#cancel');
  assert.equal(await page.textContent('#phase'),'참가 접수 중');
  await page.click('#endRoom');
  await page.click('#confirm');
  await see('phase','개설 대기');
  assert.equal(await page.getAttribute('#logout','href'),'/signout-with-chatgpt?return_to=%2Fadmin');
  await page.click('#lock');
  await page.waitForSelector('#password:visible');
  assert.ok(await page.isHidden('#panel'));
  assert.deepEqual(errors,[]);
  console.log('room closed and session expiry OK');
}

async function concurrentHosts(browser,site,game) {
  const errors=[];
  const openPage=async options=>{
    const page=await browser.newPage(options);
    page.on('pageerror',e=>errors.push(e.message));
    return page;
  };
  let simulation;
  const snapshot=Match.prototype.snapshot;
  const capture=mock.method(Match.prototype,'snapshot',function(){
    if (this.required===3 && this.players.length===10) simulation=this;
    return snapshot.call(this);
  });
  const jsQR=createRequire(new URL('../Server/package.json',import.meta.url))('jsqr');
  const {PNG}=createRequire(new URL('../Server/package.json',import.meta.url))('pngjs');
  const pages=await Promise.all([390,1280].map(width=>openPage({viewport:{width,height:844}})));
  const rooms=await Promise.all(pages.map(async (page,i)=>{
    page.setDefaultTimeout(8000);
    await page.goto(site+'/admin');
    await page.fill('#password',testPassword);
    await page.click('#unlock');
    await page.fill('#required',String(i+2));
    await page.click('#command');
    await page.waitForSelector('#roomQR:visible');
    const png=PNG.sync.read(await page.locator('#roomQR').screenshot());
    const url=jsQR(new Uint8ClampedArray(png.data),png.width,png.height)?.data;
    assert.ok(url?.startsWith(game.local+'/room/'));
    const number=(await page.textContent('#inviteTitle')).slice(2);
    assert.match(number,/^\d{8}$/);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    assert.equal(await page.textContent('#roomNumber'),number);
    const wallUrl=await page.getAttribute('#wallLink','href');
    assert.equal(new URL(wallUrl).origin,game.local);
    assert.notEqual(wallUrl,url);
    assert.equal(await page.getAttribute('#localWall','href'),'http://127.0.0.1:8788/?room='+number);
    await page.evaluate(()=>{navigator.clipboard.writeText=async value=>{window.copied=value;};});
    await page.click('#copyWall');
    assert.equal(await page.evaluate(()=>window.copied),wallUrl);
    await page.click('#copyRoom');
    assert.equal(await page.evaluate(()=>window.copied),url);
    // Use a separate browser context with no operator session or player cookies.
    const wall=await openPage();
    await wall.goto(wallUrl);
    await wall.waitForSelector('#roomCode:visible');
    assert.equal(await wall.textContent('#roomCode'),number);
    assert.ok(await wall.isHidden('#start'));
    return {url,number,wall};
  }));
  for(const field of ['url','number']) assert.notEqual(rooms[0][field],rooms[1][field]);
  const phone=await openPage({viewport:{width:320,height:568}});
  await phone.goto(rooms[0].url);
  async function register(i) {
    await phone.waitForSelector('#nickname:visible');
    assert.equal(await phone.locator('#entryCode').count(),0);
    const name='바로입장'+i;
    await phone.fill('#nickname',name);
    await pages[i].waitForFunction(n=>document.getElementById('roster').textContent.includes(n),name);
  }
  await register(0);
  await phone.goto(site);
  await phone.fill('#roomNumber',rooms[1].number);
  assert.ok(await phone.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await phone.click('#join');
  await register(1);
  assert.ok(await pages[1].isVisible('#roster button[data-kick]'));
  await pages[0].click('#endRoom');
  await pages[0].click('#confirm');
  await pages[0].waitForSelector('#invite',{state:'hidden'});
  await rooms[0].wall.getByText(/방이 닫혔습니다/).waitFor();
  await rooms[0].wall.close();
  await pages[1].reload();
  await pages[1].fill('#password',testPassword);
  await pages[1].click('#unlock');
  await pages[1].waitForSelector('#roomQR:visible');
  assert.equal(await pages[1].textContent('#roomNumber'),rooms[1].number);
  const host = pages[1];
  await host.click('#startWithBots');
  await host.click('#cancel');
  assert.ok(await host.isDisabled('#command'));
  assert.ok(await host.isHidden('#liveWall'));
  await host.click('#startWithBots');
  assert.deepEqual(await host.locator('#botSeats option').allTextContents(),['2명','10명','50명','100명','150명']);
  await host.selectOption('#botSeats','10');
  await host.click('#confirm');
  await host.waitForSelector('#startWithBots',{state:'hidden'});
  const projected=host.frameLocator('#liveWall');
  await projected.locator('#roomCode').waitFor({state:'visible'});
  assert.equal(await projected.locator('#roomCode').textContent(),rooms[1].number);
  assert.ok(await host.isHidden('#roster'));
  // The host button sits over the wall iframe. Its header needs room at tablet width too.
  for (const [width,height] of [[768,1024],[1280,844]]) {
    await host.setViewportSize({width,height});
    const manage=await host.locator('#manage').boundingBox();
    const actions=await projected.locator('header .row').boundingBox();
    assert.ok(actions.x+actions.width<=manage.x, '공용 전장과 관리 버튼 겹침');
    assert.ok(await projected.locator('body').evaluate(el=>el.scrollWidth<=innerWidth));
  }
  await host.waitForFunction(()=>document.querySelector('#phase').textContent==='무공 선택');
  const wall=rooms[1].wall;
  await wall.waitForSelector('#lobby',{state:'hidden'});
  assert.match(await wall.textContent('#tick'),/^선택 완료 0\/1명 · \d+초$/);
  assert.equal(await wall.textContent('#roomCode'),rooms[1].number);
  await wall.reload();
  await wall.waitForSelector('#roomCode:visible');
  assert.equal(await wall.textContent('#roomCode'),rooms[1].number);
  assert.ok(await wall.isHidden('#lobby'));
  await host.click('#manage');
  assert.ok(await host.isVisible('#roster'));
  assert.equal(await host.textContent('#count'),'10');
  assert.equal(await host.locator('#roster li').count(),10);
  assert.equal(await host.locator('#roster button').count(),1);
  assert.equal(await host.getByText('랜덤 봇',{exact:true}).count(),9);
  await host.screenshot({path:'Logs/host-live-management.png'});
  await host.click('#manage');
  const watcher=await openPage({viewport:{width:390,height:800}});
  await watcher.goto(rooms[1].url);
  await watcher.waitForSelector('#connection.online');
  capture.mock.restore();
  // Simulate the ending only. Admission, frame delivery, reload and the second
  // countdown all go through the real multi-room server and Site relay.
  const winner=simulation.players[0];
  Object.assign(winner,{rank:1,ended:100,kills:2});
  simulation.result={winner:winner.id,nickname:winner.nickname,sect:'hwasan',reason:'survivor',finalists:[],
    topKills:{nickname:simulation.players[1].nickname,sect:'shaolin',value:3},
    topDamage:{nickname:simulation.players[2].nickname,sect:'tang',value:846}};
  await host.waitForSelector('#back:visible');
  await projected.locator('#outcome').waitFor();
  await wall.waitForSelector('#outcome:visible');
  assert.ok(await wall.isVisible('#qr'));
  assert.equal(await wall.locator('#manage').count(),0);
  await phone.waitForSelector('#returnLobby:visible');
  await watcher.waitForSelector('#returnLobby:visible');
  await phone.reload();
  await phone.waitForSelector('#returnLobby:visible');
  assert.equal(await phone.textContent('#rank'),'1위');
  assert.match(await phone.textContent('#personal'),/2킬/);
  for (const display of [wall,projected,phone,watcher]) {
    for (const [id,sect] of [['winnerArt','hwasan'],['killerArt','shaolin'],['dealerArt','tang']]) {
      const portrait=display.locator('#'+id);
      await portrait.waitFor({state:'visible'});
      await portrait.evaluate(img=>img.decode());
      assert.equal(await portrait.getAttribute('data-sect'),sect);
    }
  }
  await phone.screenshot({path:'Logs/phone-recap.png',fullPage:true});
  await host.screenshot({path:'Logs/host-recap.png'});
  // Expiring the operator login must lock the controls, not clear the wall.
  await host.evaluate(()=>forget(true));
  await projected.locator('#outcome').waitFor();
  await host.click('#back');
  await host.fill('#password',testPassword);
  await host.click('#unlock');
  await host.waitForFunction(()=>document.querySelector('#phase').textContent==='경기 종료');
  const newcomer=await openPage();
  await newcomer.goto(rooms[1].url);
  await newcomer.fill('#nickname','새참가');
  await host.waitForFunction(()=>document.querySelector('#roster').textContent.includes('새참가'));
  assert.equal(await host.textContent('#count'),'1');
  await phone.click('#returnLobby');
  await host.waitForFunction(()=>document.querySelector('#count').textContent==='2');
  assert.ok(await wall.isVisible('#outcome'));
  await host.click('#manage');
  await host.fill('#required','2');
  await host.click('#manage');
  await host.click('#back');
  await host.waitForSelector('#command:visible');
  assert.equal(await host.textContent('#command'),'게임 시작');
  assert.equal(await host.textContent('#count'),'2');
  assert.equal(await host.textContent('#roomNumber'),rooms[1].number);
  await wall.waitForSelector('#lobby:visible');
  await host.click('#command');
  await host.click('#confirm');
  await projected.locator('#roomCode').waitFor();
  // Falling below the minimum during the countdown must restore the host UI.
  await newcomer.fill('#nickname','');
  await host.waitForSelector('#command:visible',{timeout:11000});
  assert.ok(await host.isDisabled('#command'));
  assert.ok(await host.isHidden('#liveWall'));
  await newcomer.fill('#nickname','재등록');
  await host.waitForFunction(()=>!document.querySelector('#command').disabled);
  await host.click('#command');
  await host.click('#confirm');
  await projected.locator('#roomCode').waitFor();
  assert.ok(await watcher.isVisible('#returnLobby'));
  await watcher.click('#returnLobby');
  await watcher.waitForSelector('#lobby:visible');
  assert.ok(await watcher.isHidden('#nickname'));
  // Late guests wait through the players' card and zone selection before spectating.
  await watcher.waitForSelector('#previewArena:visible');
  await Promise.all([phone,newcomer].map(async player=>{
    for (let round=1;round<=6;round++) {
      await player.waitForFunction(n=>frame?.round===n && frame.options?.length,round);
      await player.locator('#choices button').first().click();
    }
  }));
  await watcher.waitForSelector('#watchOnly:visible',{timeout:20000});
  assert.ok(await watcher.evaluate(()=>frame.spectating && !frame.selfId));
  await wall.close();
  console.log('independent results, new admission, direct restart and late spectator OK');
  // The first host can start a bots-only fight while the second selects cards.
  const first=pages[0];
  await first.fill('#required','8');
  await first.click('#command');
  await first.waitForSelector('#wallLink:visible');
  const number=await first.textContent('#roomNumber');
  const local=await openPage();
  await local.goto(game.screen.replace('ws:','http:').replace('/screen','/?room='+number));
  const [remote]=await Promise.all([first.waitForEvent('popup'),first.click('#wallLink')]);
  await remote.setViewportSize({width:1440,height:900});
  await remote.waitForSelector('#roomCode:visible');
  await first.click('#startWithBots');
  await first.selectOption('#botSeats','2');
  await first.click('#confirm');
  for (const display of [remote,local]) {
    await display.waitForFunction(()=>/^진행 [1-9]/.test(document.querySelector('#tick').textContent));
    assert.equal(await display.textContent('#roomCode'),number);
    assert.match(await display.textContent('#count'),/\/ 2명/);
    assert.ok(await display.isVisible('#map'));
  }
  await remote.screenshot({path:'Logs/host-remote-battle.png'});
  await remote.close();
  await local.close();
  assert.deepEqual(errors,[]);
  console.log('parallel host logins, rendered QR, numbered entry, wall and reauthentication OK');
}

async function local(multi) {
  const adminCode=randomBytes(32).toString('hex');
  const match = new Match({fullRoster:true});
  const dir=mkdtempSync(join(tmpdir(),'arena-browser-'));
  const initial=await verifier(testPassword);
  const game=await serve({port:0,screenPort:0,standby:true,multi,adminCode,match,operators:operators(initial,Date.now,join(dir,'sample.json'))});
  let role;
  const records = new Map();
  const env = {ARENA_OWNER_EMAIL:'owner@example.test',ARENA_ROOM_ACCESS:JSON.stringify(await roomVerifier(initial)),BUCKET:{
    get:key=>key==='current-match.json' ? {json:async()=>({url:'https://admin.trycloudflare.com/join/'+'0'.repeat(24),
      start:10,expires:Date.now()+30000,mode:multi?'rooms':'standby',grant:hostGrant(adminCode)})} : records.get(key),
    put:(key,value)=>records.set(key,{etag:crypto.randomUUID(),json:()=>JSON.parse(value)}),
    delete:key=>records.delete(key),list:()=>({objects:[]})
  }};
  const realFetch=globalThis.fetch;
  const tunnel='https://admin.trycloudflare.com';
  globalThis.fetch=async (url,opts)=>{
    const response=await realFetch(url.replace(tunnel+'/',game.local+'/'),opts);
    if (!multi || response.status!==200 || !url.startsWith(tunnel+'/host')) return response;
    const data=await response.json();
    if (data.wallUrl) data.wallUrl=data.wallUrl.replace(game.local,tunnel);
    return Response.json(data);
  };
  const server=createServer(async(req,res)=>{
    const body=[];
    for await (const chunk of req) body.push(chunk);
    if (role) {
      req.headers['oai-authenticated-user-id'] = role;
      req.headers['oai-authenticated-user-email'] = role+'@example.test';
    }
    const request = new Request('http://'+req.headers.host+req.url,{method:req.method,headers:req.headers,body:body.length?Buffer.concat(body):undefined});
    const response=await worker.fetch(request,env);
    if (response.status===302 && response.headers.get('location').startsWith('https://admin.trycloudflare.com/room/'))
      return res.writeHead(302,{location:game.local+new URL(response.headers.get('location')).pathname}).end();
    // Map the signed tunnel to this test's loopback server on the browser side.
    if (multi && req.url==='/api/admin' && response.status===200) {
      const data=await response.json();
      if (data.wallUrl) data.wallUrl=data.wallUrl.replace(tunnel,game.local);
      return res.writeHead(200,Object.fromEntries(response.headers)).end(JSON.stringify(data));
    }
    if (multi && req.url==='/admin') response.headers.set('content-security-policy',
      response.headers.get('content-security-policy').replace('https://*.trycloudflare.com',game.local));
    res.writeHead(response.status,Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  let browser;
  try {
    browser = await chromium.launch({channel:'chrome'});
    if (multi) await concurrentHosts(browser,'http://127.0.0.1:'+server.address().port,game);
    else await exercise(browser,'http://127.0.0.1:'+server.address().port,game,match,value=>{role=value;});
  } finally {
    await browser?.close();
    server.close();
    await game.close();
    globalThis.fetch=realFetch;
    rmSync(dir,{recursive:true,force:true});
  }
}
if (process.argv[1]?.endsWith('admin-check.mjs')) {
  await local(true);
  await local(false);
}
