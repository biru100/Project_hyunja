import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {request} from 'node:http';
import {WebSocket} from 'ws';
import {serve} from '../src/server.js';
import {Match} from '../src/match.js';
import {createPortal,hostGrant,portalUrl} from '../src/portal.js';
import {peer,ticket} from '../tools/peer.js';

async function fixture(t, options={}) {
  const adminCode = options.adminCode || randomBytes(32).toString('hex');
  const game = await serve({port:0,screenPort:0,adminCode,standby:true,...options});
  t.after(game.close);
  const post = (command,headers={}) => fetch(game.local + '/host', {
    method:'POST', headers:{'Content-Type':'application/json',Authorization:'Bearer '+hostGrant(adminCode),...headers},
    body:typeof command === 'string' ? command : JSON.stringify(command)
  });
  async function admin(command={action:'status'}) {
    const res = await post(command);
    assert.equal(res.status,200);
    assert.equal(res.headers.get('cache-control'),'no-store');
    return res.json();
  }
  return {game,admin,post,adminCode};
}

test('only authenticated server requests can manage a hosted game',async t=>{
  const {game,post,admin,adminCode} = await fixture(t);
  const status = {action:'status'};
  assert.equal((await fetch(game.local+'/host')).status,405);
  assert.equal((await post(status,{Authorization:''})).status,401);
  assert.equal((await post(status,{Authorization:'Bearer '+randomBytes(10).toString('hex')})).status,401);
  assert.equal((await post(status,{Authorization:'Bearer '+adminCode})).status,401);
  assert.equal((await post(status,{Authorization:'Bearer '+hostGrant(adminCode,Date.now()-60000)})).status,401);
  assert.equal((await post(status,{Authorization:'Bearer '+hostGrant(adminCode,Date.now()-30000)})).status,200);
  assert.equal((await post(status,{Origin:'https://other.invalid'})).status,403);
  assert.equal((await post(status,{Origin:portalUrl})).status,200);
  assert.equal((await post(status,{'Content-Type':'text/plain'})).status,415);
  assert.equal((await post('x'.repeat(513))).status,413);
  assert.equal((await post('{')).status,400);
  assert.equal((await post({action:'shutdown'})).status,400);
  const {round,phase,required} = await admin();
  assert.equal(phase,'standby');
  assert.equal(required,150);
  for (const bad of [1,151,2.5,'5',null])
    assert.equal((await post({action:'open',round,required:bad})).status,400);
  assert.equal((await post({action:'status',extra:true})).status,400);
  assert.equal((await post({action:'open',round:[round]})).status,400);
  assert.equal((await post({action:'close',round,required:2})).status,400);
  assert.equal((await post({action:'close',round})).status,409);
  assert.equal((await post({action:'open'})).status,409);
  assert.equal((await post({action:'start',round})).status,409);
  assert.equal((await post({action:'next',round})).status,409);
  assert.equal((await fetch(game.url)).status,404);
  assert.equal(await (await fetch(game.local+'/host-ready')).text(),'ready');
  const ws = new WebSocket(game.url.replace('http:','ws:')+'/play',{
    origin:game.local,headers:{Cookie:'hyunja='+'a'.repeat(32)}
  });
  const [error] = await once(ws,'error');
  assert.match(error.message,/403/);
  const wall = peer(game.screen);
  const welcome = await wall.ready;
  assert.equal('key' in welcome,false);
  assert.equal(JSON.stringify(welcome).includes(adminCode),false);
  const waiting = await wall.until(s=>s.standby);
  assert.equal(waiting.phase,'waiting');
  assert.equal(waiting.canJoin,false);
  const host = request(game.local+'/host',{method:'POST',headers:{
    Host:'wrong.invalid',Authorization:'Bearer '+hostGrant(adminCode),'Content-Type':'application/json'
  }});
  host.end(JSON.stringify(status));
  const [res] = await once(host,'response');
  assert.equal(res.statusCode,404);
  res.resume();
});

test('open, join and start share one roster and one countdown across the wall and Site',async t=>{
  const {game,post,admin} = await fixture(t);
  const wall = peer(game.screen);
  const welcome = await wall.ready;
  const initial = await admin();
  const open = {action:'open',round:initial.round,required:3};
  const lobby = await admin(open);
  assert.notEqual(lobby.round,initial.round);
  assert.equal(lobby.phase,'waiting');
  assert.equal((await post(open)).status,409);
  const state = await wall.until(s=>s.canJoin);
  assert.equal(state.required,3);
  assert.equal(welcome.url,game.url);
  const start = {action:'start',round:lobby.round};
  for (const name of ['하나','둘','셋']) {
    assert.equal((await post(start)).status,409);
    const phone = peer(game.url,await ticket(game.url));
    await phone.ready;
    assert.equal(await phone.profile(name,'비공개'), 'saved');
    if (name==='둘') await phone.close();
  }
  const roster = await admin();
  assert.equal(roster.count,3);
  assert.equal(JSON.stringify(roster).includes('비공개'),false);
  assert.deepEqual(roster.roster.map(p=>p.nickname),['하나','둘','셋']);
  assert.equal(roster.roster[1].online,false);
  assert.deepEqual(Object.keys(roster.roster[0]).sort(),['id','nickname','online']);
  wall.ws.send(JSON.stringify({type:'start',key:game.url.split('/').pop()}));
  await wall.until(s=>s.type==='state');
  assert.equal((await admin()).phase,'waiting');
  const requests = await Promise.all([post(start),post(start)]);
  assert.deepEqual(requests.map(r=>r.status).sort(),[200,409]);
  await wall.until(s=>s.phase==='countdown');
  assert.equal((await admin()).phase,'countdown');
  assert.equal((await post({action:'next',round:lobby.round})).status,409);
  assert.equal((await post({action:'close',round:lobby.round})).status,409);
  await wall.until(s=>s.phase==='selection',7000);
  assert.equal((await post({action:'close',round:lobby.round})).status,409);
  const selection = await admin();
  assert.equal(selection.phase,'selection');
  assert.equal(selection.alive,3);
  assert.equal(selection.roster.length,3);
  const removed = await admin({action:'kick',round:lobby.round,playerId:1});
  assert.equal(removed.roster[0].kicked,true);
  assert.equal(removed.roster[0].online,false);
  assert.equal(removed.count,3);
  assert.equal((await post({action:'kick',round:lobby.round,playerId:1})).status,409);
  assert.deepEqual(Object.keys(selection.roster[0]).sort(),['id','nickname','online']);
});

test('only a finished round can rotate and stale controls never open another round',async t=>{
  const match = new Match();
  const {game,post,admin} = await fixture(t,{match,standby:false});
  const {round,phase} = await admin();
  assert.equal(phase,'waiting');
  assert.equal((await post({action:'open',round})).status,409);
  const next = {action:'next',round,required:150};
  assert.equal((await post(next)).status,409);
  const wall = peer(game.screen);
  await wall.ready;
  match.result={winner:1,nickname:'별',victoryLine:'비공개'};
  await wall.until(m=>m.result);
  const result = await admin();
  assert.equal(result.showingResult,true);
  assert.equal((await post(next)).status,409);
  next.round = result.round;
  assert.equal(result.winner,'별');
  assert.equal(JSON.stringify(result).includes('비공개'),false);
  const previous = game.url;
  wall.ws.send(JSON.stringify({type:'next',key:previous.split('/').pop()}));
  await wall.until(s=>s.type==='state');
  assert.equal(game.url,previous);
  assert.equal((await admin()).showingResult,true);
  const replies = await Promise.all([post(next),post(next)]);
  assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
  const lobby = await admin();
  assert.notEqual(lobby.round,round);
  assert.equal(lobby.required,150);
  assert.equal(lobby.count,0);
  assert.equal(lobby.phase,'waiting');
  assert.equal((await post(next)).status,409);
  assert.equal((await post({action:'start',round})).status,409);
  assert.equal((await peer(game.screen).ready).allowBots,false);
});

test('PC restart keeps the minimum count and local-only launches expose no management API',async t=>{
  const match = new Match();
  const {game,admin} = await fixture(t,{match});
  const {round} = await admin();
  await admin({action:'open',round,required:47});
  match.result={winner:0};
  assert.ok(await game.restart());
  assert.equal((await admin()).required,47);
  const local = await serve({port:0,screenPort:0});
  t.after(local.close);
  assert.equal((await fetch(local.local+'/host-ready')).status,404);
  assert.equal((await fetch(local.local+'/host',{method:'POST'})).status,404);
  await assert.rejects(serve({standby:true}),/서버 인증 키/);
  await assert.rejects(serve({adminCode:randomBytes(10).toString('hex')}),/서버 인증 키/);
});

test('signed standby announcement exposes capability but never the operator code',async t=>{
  const adminCode = randomBytes(32).toString('hex');
  const messages=[];
  const portal = await createPortal(async ()=>'stub',async (_,options)=>{
    messages.push(options.body);
    return {status:204};
  },adminCode);
  const {game} = await fixture(t,{adminCode,portal,publicOrigin:'https://test.invalid'});
  const wall = peer(game.screen);
  await wall.ready;
  await wall.until(s=>s.standby);
  assert.equal(messages.length,1);
  assert.equal(messages[0].includes(adminCode),false);
  assert.equal(JSON.parse(messages[0]).admin,true);
  assert.equal(JSON.parse(messages[0]).protected,false);
  const {grant,signedAt} = JSON.parse(messages[0]);
  assert.equal(grant,hostGrant(adminCode,signedAt));
  assert.equal(JSON.parse(messages[0]).mode,'standby');
});


test('failed host grants are throttled independently of legitimate requests',async t=>{
  const {post,admin} = await fixture(t);
  const bad = {Authorization:'Bearer '+randomBytes(32).toString('hex')};
  for (let i=0;i<20;i++) assert.equal((await post({action:'status'},bad)).status,401);
  const limited = await post({action:'status'},bad);
  assert.equal(limited.status,429);
  assert.ok(Number(limited.headers.get('retry-after'))>0);
  assert.equal((await admin()).phase,'standby');
});

test('closing a waiting or finished lobby revokes old links and preserves the configured minimum',async t=>{
  const {game,post,admin} = await fixture(t);
  const lobby = await admin({action:'open',round:(await admin()).round,required:3});
  const previous = game.url;
  const phone = peer(previous,await ticket(previous));
  const hello = await phone.ready;
  assert.equal('key' in hello,false);
  assert.equal(await phone.profile('참가자'),'saved');
  const closed = once(phone.ws,'close');
  const close = {action:'close',round:lobby.round};
  const standby = await admin(close);
  assert.equal((await closed)[0],4005);
  assert.equal(standby.phase,'standby');
  assert.equal(standby.count,0);
  assert.notEqual(standby.round,lobby.round);
  assert.notEqual(game.url,previous);
  assert.equal((await post(close)).status,409);
  assert.equal((await fetch(previous)).status,404);
  assert.equal((await fetch(game.url)).status,404);
  assert.equal(await (await fetch(game.local+'/host-ready')).text(),'ready');
  const fresh = await admin({action:'open',round:standby.round});
  assert.equal(fresh.phase,'waiting');
  assert.equal(fresh.required,3);
  assert.equal((await post(close)).status,409);
  assert.equal((await fetch(previous)).status,404);
  const next = peer(game.url,await ticket(game.url));
  assert.notEqual((await next.ready).lobbyId,hello.lobbyId);
  assert.equal(await next.profile('재참가자'),'saved');
  assert.equal((await post({action:'start',round:fresh.round})).status,409);
  const result = new Match();
  const finished = await fixture(t,{match:result,standby:false});
  result.result={winner:0};
  assert.equal((await finished.admin({action:'close',round:(await finished.admin()).round})).phase,'standby');
});

test('managed Quick Tunnel renewal preserves the fixed QR and active match',async t=>{
  const updates = [];
  const portal = {update:(...args)=>updates.push(args),close(){}};
  const {game,adminCode} = await fixture(t,{standby:false,portal,openTunnel:async ()=>'https://old.trycloudflare.com'});
  const wall = peer(game.screen);
  const hello = await wall.ready;
  const path = new URL(game.url).pathname;
  const localRequest = (route,method='GET',headers={},data='')=>new Promise((resolve,reject)=>{
    const r = request(game.local+route,{method,headers:{Host:'old.trycloudflare.com',...headers}},res=>{
      const body=[];
      res.on('data',chunk=>body.push(chunk));
      res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(body).toString()}));
    });
    r.on('error',reject);
    r.end(data);
  });
  const initial = await localRequest(path);
  const checkAssets = (response,files)=>{
    assert.ok(response.headers['content-security-policy'].includes(portalUrl+'/arena/'));
    for (const file of files) {
      assert.ok(response.body.includes('="'+portalUrl+'/arena/'+file+'" crossorigin="anonymous" integrity="sha384-'));
    }
  };
  checkAssets(initial,['app.js','style.css']);
  const cookie = initial.headers['set-cookie'][0].split(';')[0];
  checkAssets(await localRequest(path,'GET',{Cookie:cookie}),['style.css','phone-cinema.css','frame.js','phone-view.js','lighting.js','sfx.js','sfx-events.js','feedback.js','app.js']);
  const ws = new WebSocket(game.local.replace('http:','ws:')+path+'/play',{
    origin:'https://old.trycloudflare.com',headers:{Host:'old.trycloudflare.com',Cookie:cookie}
  });
  await once(ws,'open');
  for (const bad of ['http://new.trycloudflare.com','https://new.trycloudflare.com.invalid','https://new.trycloudflare.com/path'])
    assert.throws(()=>game.reconnectTunnel(bad),/Quick Tunnel/);
  assert.equal(game.url,hello.url);
  const closed = once(wall.ws,'close');
  game.reconnectTunnel('https://new.trycloudflare.com');
  assert.equal((await closed)[0],4004);
  assert.equal(game.url,'https://new.trycloudflare.com'+path);
  assert.equal(updates.at(-1)[0],game.url);
  assert.equal(updates.at(-1)[1].phase,'waiting');
  assert.equal(updates.at(-1)[2],true);
  const fresh = await peer(game.screen).ready;
  assert.equal(fresh.qr,hello.qr);
  assert.equal(fresh.url,game.url);
  assert.equal(ws.readyState,WebSocket.OPEN);
});

test('connection limits keep a registered player’s seat and bound display sockets',async t=>{
  const {game,admin} = await fixture(t,{standby:false});
  const cookie = await ticket(game.url);
  const registered = peer(game.url,cookie);
  await registered.ready;
  assert.equal(await registered.profile('현자'),'saved');
  await registered.close();
  assert.deepEqual((await admin()).seats,{used:1,reserved:1,limit:150});
  const spare = await ticket(game.url);
  const guests = [];
  // Limit concurrent handshakes to stay below the OS listen backlog.
  while (guests.length < 149) {
    const batch = await Promise.all(Array.from({length:Math.min(15,149-guests.length)},async()=>
      peer(game.url,await ticket(game.url))));
    await Promise.all(batch.map(p=>p.ready));
    guests.push(...batch);
  }
  assert.deepEqual((await admin()).seats,{used:150,reserved:1,limit:150});
  const full = await fetch(game.url);
  assert.equal(full.headers.get('set-cookie'),null);
  assert.match(await full.text(),/data-full/);
  assert.match(await (await fetch(game.url,{headers:{Cookie:spare}})).text(),/data-full/);
  assert.match(await (await fetch(game.url,{headers:{Cookie:cookie}})).text(),/id="nickname"/);
  const overflow = () => new WebSocket(game.url.replace('http:','ws:')+'/play',{
    origin:game.local,headers:{Cookie:spare}
  });
  assert.match((await once(overflow(),'error'))[0].message,/503/);
  const back = peer(game.url,cookie);
  assert.equal((await back.ready).nickname,'현자');
  assert.equal(back.id,registered.id);
  assert.deepEqual((await admin()).seats,{used:150,reserved:0,limit:150});
  assert.match((await once(overflow(),'error'))[0].message,/503/);
  const oldClosed=once(back.ws,'close');
  const same=peer(game.url,cookie);
  assert.equal((await same.ready).id,registered.id);
  assert.equal((await oldClosed)[0],4001);
  assert.deepEqual((await admin()).seats,{used:150,reserved:0,limit:150});
  const walls = Array.from({length:8},()=>peer(game.screen));
  await Promise.all(walls.map(w=>w.ready));
  assert.match((await once(new WebSocket(game.screen),'error'))[0].message,/503/);
  const closed = once(guests[0].ws,'close');
  guests[0].ws.send('x'.repeat(513));
  assert.equal((await closed)[0],1009);
  const fresh = peer(game.url,await ticket(game.url));
  await fresh.ready;
  assert.equal(await fresh.profile('신규'),'saved');
  assert.deepEqual((await admin()).seats,{used:150,reserved:0,limit:150});
  assert.match((await once(overflow(),'error'))[0].message,/503/);
});

test('100 fighters and 50 spectators share the cap and reserve only confirmed seats',async t=>{
  const {game,admin} = await fixture(t);
  const {round} = await admin({action:'open',round:(await admin()).round,required:100});
  const connect = async cookie=>{
    const phone=peer(game.url,cookie);
    await phone.ready;
    return phone;
  };
  const phones = [];
  for (let start=0;start<150;start+=10) {
    const batch = await Promise.all(Array.from({length:10},async(_,n)=>{
      const cookie=await ticket(game.url);
      const phone=await connect(cookie);
      if (start<100) assert.equal(await phone.profile('시험'+(start+n)),'saved');
      return {cookie,phone};
    }));
    phones.push(...batch);
  }
  const extra = phones.pop();
  await extra.phone.close();
  const spare = await ticket(game.url);
  const observer = await connect(extra.cookie);
  await admin({action:'start',round});
  await observer.until(m=>m.phase==='selection',9000);
  const full=await admin();
  assert.equal(full.count,100);
  assert.equal(full.spectators,50);
  assert.deepEqual(full.seats,{used:150,reserved:0,limit:150});
  assert.equal((await observer.send({type:'choose',seq:1,mode:'guard'})).status,'invalid');
  const player=phones[0];
  await player.phone.close();
  assert.deepEqual((await admin()).seats,{used:150,reserved:1,limit:150});
  assert.match(await (await fetch(game.url,{headers:{Cookie:spare}})).text(),/data-full/);
  const back=await connect(player.cookie);
  assert.equal(back.id,player.phone.id);
  assert.deepEqual((await admin()).seats,{used:150,reserved:0,limit:150});
  await observer.close();
  assert.deepEqual((await admin()).seats,{used:149,reserved:0,limit:150});
  const replacement=await connect(spare);
  assert.equal(replacement.id,0);
  assert.match(await (await fetch(game.url,{headers:{Cookie:extra.cookie}})).text(),/data-full/);
  const kicked=await admin({action:'kick',round,playerId:back.id});
  assert.deepEqual(kicked.seats,{used:149,reserved:0,limit:150});
  assert.equal(kicked.count,100);
  assert.equal(kicked.roster.find(p=>p.id===back.id).kicked,true);
  assert.match(await (await fetch(game.url,{headers:{Cookie:player.cookie}})).text(),/data-blocked/);
});

test('direct entry requires a server ticket and preserves kick, result and round boundaries',async t=>{
  const match = new Match();
  const {game,admin,post} = await fixture(t,{match});
  const initial = await admin();
  assert.equal(initial.entryCode,undefined);
  const lobby = await admin({action:'open',round:initial.round,required:2});
  assert.equal(lobby.entryCode,undefined);
  const wall = peer(game.screen);
  await wall.ready;
  assert.equal((await wall.until(s=>s.type==='state')).entryCode,undefined);
  const page=await fetch(game.url);
  const html=await page.text();
  assert.ok(!html.includes('id="entryCode"') && html.includes('id="nickname"'));
  const cookie=page.headers.get('set-cookie').split(';')[0];
  const deny = async cookie=>{
    const ws = new WebSocket(game.url.replace('http:','ws:')+'/play',{origin:game.local,headers:{Cookie:cookie}});
    assert.match((await once(ws,'error'))[0].message,/403/);
  };
  await deny('hyunja='+randomBytes(24).toString('base64url'));
  assert.equal((await fetch(game.url,{method:'POST'})).status,404);
  const a=cookie;
  const phone=peer(game.url,a);
  const welcome=await phone.ready;
  assert.equal(welcome.entryCode,undefined);
  assert.equal((await phone.until(m=>m.type==='state')).entryCode,undefined);
  assert.equal(await phone.profile('현자'), 'saved');
  const b=await ticket(game.url);
  const other=peer(game.url,b);
  await other.ready;
  assert.equal(await other.profile('현 자'),'taken');
  assert.equal(await other.profile('무사'),'saved');
  await other.close();
  const back=peer(game.url,b);
  assert.equal((await back.ready).id,other.id);
  assert.equal((await admin()).count,2);
  const closed=once(phone.ws,'close');
  assert.equal((await post({action:'kick',round:lobby.round,playerId:0})).status,400);
  const kicked=await admin({action:'kick',round:lobby.round,playerId:phone.id});
  assert.equal((await closed)[0],4006);
  assert.equal(kicked.count,1);
  await deny(a);
  assert.match(await (await fetch(game.url,{headers:{Cookie:a}})).text(),/data-blocked/);
  const old=game.url;
  const unused=await ticket(old);
  match.result={winner:0};
  await wall.until(m=>m.result);
  const held=await admin();
  assert.equal(held.entryCode,undefined);
  assert.ok(held.showingResult);
  await deny(unused);
  assert.equal((await fetch(old)).url,game.url);
  assert.match(await (await fetch(old,{headers:{Cookie:b}})).text(),/data-recap=/);
  const next=await admin({action:'next',round:held.round,required:2});
  assert.equal(next.entryCode,undefined);
  await deny(b);
  assert.equal((await post({action:'kick',round:lobby.round,playerId:phone.id})).status,409);
  assert.equal((await admin({action:'close',round:next.round})).entryCode,undefined);
});
