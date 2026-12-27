import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import jsQR from 'jsqr';
import {PNG} from 'pngjs';
import {serve} from '../src/server.js';
import {Match} from '../src/match.js';
import {request} from 'node:http';
import {once} from 'node:events';
import {WebSocket} from 'ws';
import {createPortal,portalUrl,hostGrant} from '../src/portal.js';
import {peer,ticket} from '../tools/peer.js';

const secret = () => randomBytes(32).toString('hex');
function decode(qr) {
  const {data,width,height}=PNG.sync.read(Buffer.from(qr,'base64'));
  return jsQR(new Uint8ClampedArray(data),width,height)?.data;
}
async function fixture(t) {
  const adminCode=secret();
  const game=await serve({port:0,screenPort:0,adminCode,standby:true,multi:true});
  t.after(game.close);
  function manager(key=secret()) {
    return async (action='status',round,fields={},status=200)=>{
      const result=await fetch(game.local+'/host',{method:'POST',headers:{
        'Content-Type':'application/json',Authorization:'Bearer '+hostGrant(adminCode),
        'X-Arena-Room-Key':key},body:JSON.stringify({action,round,...fields})});
      assert.equal(result.status,status,action);
      if (result.ok) return result.json();
    };
  }
  return {manager,game};
}
async function join(url,nickname) {
  const cookie=await ticket(url);
  const phone=peer(url,cookie);
  await phone.ready;
  assert.equal(await phone.profile(nickname),'saved');
  return {phone,cookie};
}
const target=async url=>(await fetch(url,{redirect:'manual'})).headers.get('location');

test('host can fill to capacity after two registrations and stale targets are rejected',async t=>{
  const {manager,game}=await fixture(t);
  const host=manager();
  const room=await host('open',(await host()).round,{required:2});
  await join(game.url,'첫째');
  await join(game.url,'둘째');
  await host('startWithBots',room.round,{target:2},409);
  const state=await host('startWithBots',room.round,{target:150});
  assert.equal(state.phase,'countdown');
  assert.equal(state.bots,148);
  assert.equal(state.required,2);
  assert.deepEqual(state.roster.map(p=>p.nickname),['첫째','둘째']);
});

test('remote display links are read-only, separate from admission and expire with the room',async t=>{
  const {manager,game}=await fixture(t);
  const host=manager();
  const room=await host('open',(await host()).round,{required:2});
  const url=new URL(room.wallUrl);
  assert.equal(url.origin,game.local);
  assert.match(url.pathname,/^\/watch\/[a-f0-9]{48}$/);
  const page=await fetch(url);
  assert.equal(page.status,200);
  assert.equal(page.headers.get('set-cookie'),null);
  assert.equal(page.headers.get('cache-control'),'no-store');
  assert.match(await page.text(),/class="wall"/);
  const connect=(path,origin=game.local)=>new WebSocket(game.local.replace('http:','ws:')+path,{origin});
  for (const path of ['/wall','/screen/'+room.roomNumber,'/watch/'+room.roomNumber,
      '/watch/'+new URL(room.roomUrl).pathname.split('/').pop()]) {
    assert.equal((await fetch(game.local+path)).status,404);
    assert.match((await once(connect(path),'error'))[0].message,/403/);
  }
  assert.match((await once(connect(url.pathname,'https://other.invalid'),'error'))[0].message,/403/);
  const wall=connect(url.pathname);
  const hello=JSON.parse((await once(wall,'message'))[0]);
  assert.equal(hello.roomNumber,room.roomNumber);
  assert.equal(hello.key,undefined);
  assert.equal(hello.qr,room.qr);
  wall.send(JSON.stringify({type:'startWithBots',key:hello.url.split('/').pop()}));
  const state=JSON.parse((await once(wall,'message'))[0]);
  assert.equal(state.phase,'waiting');
  assert.equal(state.wallUrl,undefined);
  assert.equal((await host()).seats.used,0);
  const closed=once(wall,'close');
  await host('close',room.round);
  assert.equal((await closed)[0],4005);
  assert.equal((await fetch(url)).status,404);
  assert.match((await once(connect(url.pathname),'error'))[0].message,/403/);
});

test('independent hosts, QR, entry, wall, reconnect, commands and room shutdown',async t=>{
  const {manager,game}=await fixture(t);
  const a=manager(), b=manager();
  const [one,two]=await Promise.all([a(),b()]);
  await a('open',two.round,{required:2},409);
  const [x,y]=await Promise.all([a('open',one.round,{required:2}),b('open',two.round,{required:3})]);
  await a('open',one.round,{required:2},409);
  assert.notEqual(x.roomNumber,y.roomNumber);
  assert.ok(!('entryCode' in x) && !('entryCode' in y));
  assert.notEqual(x.roomUrl,y.roomUrl);
  assert.notEqual(x.wallUrl,y.wallUrl);
  const urls=[];
  for(const s of [x,y]) {
    assert.equal(decode(s.qr),s.roomUrl);
    const path=await target(s.roomUrl);
    assert.ok(path.startsWith('/join/'));
    assert.equal(await target(game.local+'/room/'+s.roomNumber),path);
    const wall=peer(game.screen+'/'+s.roomNumber);
    assert.equal((await wall.ready).qr,s.qr);
    assert.equal((await wall.until(m=>m.roomNumber)).roomNumber,s.roomNumber);
    urls.push(game.local+path);
  }
  const [first,second]=urls;
  const {phone,cookie}=await join(first,'하나');
  await join(first,'둘');
  await join(second,'하나');
  await phone.close();
  const restored=peer(first,cookie);
  assert.equal((await restored.ready).nickname,'하나');
  assert.equal((await a()).count,2);
  assert.equal((await b()).count,1);
  await b('kick',x.round,{playerId:1},409);
  await b('close',x.round,{},409);
  assert.equal((await a('start',x.round)).phase,'countdown');
  assert.equal((await b()).phase,'waiting');
  const reset=await b('close',y.round);
  assert.equal((await fetch(y.roomUrl)).status,404);
  assert.equal((await fetch(second)).status,404);
  assert.equal((await a()).phase,'countdown');
  const reopened=await b('open',reset.round,{required:2});
  assert.notEqual(reopened.roomUrl,y.roomUrl);
  assert.equal((await fetch(y.roomUrl)).status,404);
});

test('only one display can announce each hosted win, including after roster rotation',async t=>{
  const {manager,game}=await fixture(t);
  const host=manager();
  const original=Match.prototype.snapshot;
  let match;
  t.mock.method(Match.prototype,'snapshot',function(){
    if (this.required===7) match=this;
    return original.call(this);
  });
  const room=await host('open',(await host()).round,{required:7});
  const screens=[peer(game.screen+'/'+room.roomNumber),peer(game.screen+'/'+room.roomNumber)];
  await Promise.all(screens.map(s=>s.ready));
  const grants=[];
  for (const s of screens) s.ws.on('message',data=>{
    const msg=JSON.parse(data);
    if (msg.type==='playVoice') grants.push(msg.round);
  });
  const claim=(s,round)=>s.ws.send(JSON.stringify({type:'claimVoice',round}));
  const rounds=[];
  for (let i=0;i<2;i++) {
    const finals=screens.map(s=>s.until(m=>m.result));
    match.result={winner:1,nickname:'별빛',reason:'health',finalists:[]};
    const [one,two]=await Promise.all(finals);
    assert.ok(one.voiceRound && one.voiceRound===two.voiceRound);
    assert.ok(!rounds.includes(one.voiceRound));
    rounds.push(one.voiceRound);
    for (const s of screens) {
      claim(s,one.voiceRound-1);
      claim(s,one.voiceRound);
      claim(s,one.voiceRound);
    }
    // WebSocket pong arrives after the server has handled the preceding claims.
    await Promise.all(screens.map(s=>{
      const pong=once(s.ws,'pong');
      s.ws.ping();
      return pong;
    }));
    assert.deepEqual(grants,rounds);
    const waiting=screens.map(s=>s.until(m=>m.phase==='waiting'));
    await host('next',(await host()).round,{required:7});
    await Promise.all(waiting);
  }
});

test('results and admission coexist until each viewer returns, without losing the new roster',async t=>{
  const {manager,game}=await fixture(t);
  const a=manager(),b=manager();
  const original=Match.prototype.snapshot;
  let simulation;
  t.mock.method(Match.prototype,'snapshot',function(){
    if (this.required===7) simulation=this;
    return original.call(this);
  });
  const x=await a('open',(await a()).round,{required:7});
  const y=await b('open',(await b()).round,{required:2});
  const old=await target(x.roomUrl), other=await target(y.roomUrl);
  const display=peer(game.screen+'/'+x.roomNumber);
  await display.ready;
  const {phone,cookie}=await join(game.local+old,'첫경기');
  const result=phone.until(m=>m.result);
  const final=display.until(m=>m.result);
  simulation.result={winner:0,reason:'draw',finalists:[]};
  assert.equal((await result).canReturn,true);
  assert.equal((await final).acceptingNext,true);
  const held=await a();
  assert.equal(held.seats.used,0);
  assert.equal(held.showingResult,true);
  assert.notEqual(held.round,x.round);
  assert.notEqual(await target(x.roomUrl),old);
  const recap=await fetch(game.local+old,{headers:{cookie}});
  assert.match(await recap.text(),/data-recap=/);
  const current=game.local+await target(x.roomUrl);
  await join(current,'새참가');
  await a('kick',x.round,{playerId:1},409);
  await a('next',x.round,{required:3},409);
  await a('startWithBots',held.round,{},409);
  const late=peer(game.screen+'/'+x.roomNumber);
  await late.ready;
  assert.equal((await late.until(m=>m.result)).result.reason,'draw');
  const next=await a('next',held.round,{required:3});
  assert.equal(next.roster[0].nickname,'새참가');
  assert.equal(next.seats.used,1);
  assert.equal(next.required,3);
  await a('next',held.round,{required:3},409);
  await display.until(m=>m.phase==='waiting' && m.count===1 && !m.result);
  assert.equal(next.qr,x.qr);
  assert.equal(next.wallUrl,x.wallUrl);
  assert.equal(next.roomNumber,x.roomNumber);
  assert.equal(game.local+await target(x.roomUrl),current);
  assert.equal(await target(y.roomUrl),other);
  assert.equal((await b()).roomNumber,y.roomNumber);
});

test('both simulations reach selection independently and a kick stays in its room',async t=>{
  const {manager}=await fixture(t);
  const hosts=[manager(),manager()];
  const games=await Promise.all(hosts.map(async (admin,i)=>{
    const state=await admin('open',(await admin()).round,{required:2});
    const url=new URL(await target(state.roomUrl),state.roomUrl).href;
    const {phone}=await join(url,'현자'+i);
    await join(url,'검객'+i);
    return {state,phone,admin};
  }));
  await Promise.all(games.map(({admin,state})=>admin('start',state.round)));
  await Promise.all(games.map(({phone})=>phone.until(m=>m.phase==='selection',8500)));
  const removed=await hosts[0]('kick',games[0].state.round,{playerId:1});
  assert.ok(removed.roster[0].kicked);
  const other=await hosts[1]();
  assert.equal(other.roster[0].online,true);
  assert.equal(other.roster[0].nickname,'현자1');
});

test('returning viewers race newcomers for the last seat, then spectate after restart',async t=>{
  const {manager,game}=await fixture(t);
  const host=manager();
  const opened=await host('open',(await host()).round,{required:2});
  const old=game.url;
  const cookie=await ticket(old);
  const viewer=peer(old,cookie);
  await viewer.ready;
  // Skip the real-time wait between combat ticks, using the actual winner calculation.
  const step=Match.prototype.step;
  t.mock.method(Match.prototype,'step',function(){
    for (let n=0;n<500 && !this.result;n++) step.call(this);
  });
  await host('startWithBots',opened.round);
  const result=await viewer.until(m=>m.result,10000);
  assert.ok(result.canReturn);
  const held=await host();
  assert.equal(held.seats.used,0);
  const url=game.url;
  assert.notEqual(url,old);
  const guests=[];
  for (let n=0;n<149;n+=10) {
    const batch=await Promise.all(Array.from({length:Math.min(10,149-n)},async()=>{
      const guest=peer(url,await ticket(url));
      await guest.ready;
      return guest;
    }));
    guests.push(...batch);
  }
  assert.equal((await host()).seats.used,149);
  const tickets=await Promise.all([ticket(opened.roomUrl),ticket(url)]);
  const attempts=await Promise.allSettled(tickets.map(token=>once(new WebSocket(url.replace('http:','ws:')+'/play',
    {origin:game.local,headers:{Cookie:token}}),'open')));
  assert.equal(attempts.filter(r=>r.status==='fulfilled').length,1);
  assert.match(attempts.find(r=>r.status==='rejected').reason.message,/503/);
  assert.match(await (await fetch(opened.roomUrl)).text(),/data-full/);
  assert.match(await (await fetch(old,{headers:{cookie}})).text(),/data-recap=/);
  const lobby=await host('next',held.round,{required:2});
  assert.equal(lobby.seats.used,150);
  await guests[0].close();
  assert.equal(await guests[1].profile('가람'),'saved');
  assert.equal(await guests[2].profile('나래'),'saved');
  await host('start',lobby.round);
  const late=peer(url,await ticket(opened.roomUrl));
  assert.equal((await late.ready).id,0);
  assert.equal((await host()).seats.used,150);
});

test('one signed rooms announcement routes both QR codes after a tunnel change',async t=>{
  const adminCode=secret(), updates=[];
  const portal=await createPortal(async()=> 'a'.repeat(128),async (_,options)=>{
    updates.push(JSON.parse(options.body));
    return {status:204};
  },adminCode);
  let host='old.trycloudflare.com';
  const game=await serve({port:0,screenPort:0,standby:true,multi:true,portal,adminCode,
    openTunnel:async()=>'https://'+host});
  t.after(game.close);
  function call(route,key,command) {
    const headers={Host:host};
    if (command) Object.assign(headers,{'Content-Type':'application/json',
      Authorization:'Bearer '+hostGrant(adminCode),'X-Arena-Room-Key':key});
    return new Promise((resolve,reject)=>{
      const req=request(game.local+route,{method:command?'POST':'GET',headers},res=>{
        let text='';
        res.on('data',part=>text+=part);
        res.on('end',()=>resolve(command?JSON.parse(text):res.headers.location));
      });
      req.on('error',reject);
      req.end(JSON.stringify(command));
    });
  }
  const invites=await Promise.all([secret(),secret()].map(async key=>{
    const {round}=await call('/host',key,{action:'status'});
    const state=await call('/host',key,{action:'open',round,required:2});
    assert.equal(decode(state.qr),state.roomUrl);
    assert.equal(new URL(state.roomUrl).origin,portalUrl);
    assert.equal(new URL(state.wallUrl).origin,'https://'+host);
    const wall=new WebSocket(game.local.replace('http:','ws:')+new URL(state.wallUrl).pathname,
      {origin:'https://'+host,headers:{Host:host}});
    assert.equal(JSON.parse((await once(wall,'message'))[0]).roomNumber,state.roomNumber);
    wall.close();
    const route=new URL(state.roomUrl).pathname;
    return {route,path:await call(route),key,state};
  }));
  assert.notEqual(invites[0].path,invites[1].path);
  host='new.trycloudflare.com';
  game.reconnectTunnel('https://'+host);
  for (const {route,path,key,state} of invites) {
    assert.equal(await call(route),path);
    const fresh=await call('/host',key,{action:'status'});
    assert.equal(fresh.qr,state.qr);
    assert.equal(fresh.wallUrl,'https://'+host+new URL(state.wallUrl).pathname);
  }
  assert.deepEqual(updates.map(u=>u.mode),['rooms','rooms']);
  assert.equal(new URL(updates[1].url).host,host);
});

test('hosted spectator receives the last hit and result before 4007 and can recover the public record',async t=>{
  const {manager,game}=await fixture(t);
  const host=manager();
  const original=Match.prototype.snapshot;
  let match;
  t.mock.method(Match.prototype,'snapshot',function(){
    if (this.required===3) match=this;
    return original.call(this);
  });
  const room=await host('open',(await host()).round,{required:3});
  const link=game.local+await target(room.roomUrl);
  const cookie=await ticket(link);
  const viewer=peer(link,cookie,globalThis.battleFrame.protocol);
  await viewer.ready;
  const initial=viewer.until(s=>s.spectating);
  match.step=()=>{};
  const [a,b,c]=['매화','권사','현자'].map(nickname=>match.join({nickname}));
  c.hp=0;
  match.tick=1;
  assert.equal((await initial).players.length,2);
  const terminal=viewer.until(s=>s.canReturn && s.result);
  const closed=once(viewer.ws,'close');
  b.hp=0;
  match.tick=3;
  match.credits=[{id:a.id,target:b.id,from:50,to:60,total:1}];
  match.result={winner:a.id,nickname:a.nickname,reason:'survivor',finalists:[]};
  const result=await terminal;
  assert.deepEqual(result.players.map(p=>p.hp),[300,0]);
  assert.equal(result.broadcast.finish.victims[0].target,b.id);
  assert.equal((await closed)[0],4007);
  const html=await (await fetch(link,{headers:{cookie}})).text();
  const saved=JSON.parse(decodeURIComponent(html.match(/data-recap="([^"]+)"/)[1]));
  assert.equal(saved.nicknames[b.id],b.nickname);
  assert.deepEqual(saved.broadcast,result.broadcast);
  assert.equal((await host()).seats.used,0);
});
