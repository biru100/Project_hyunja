import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import { WebSocket } from 'ws';
import {cards} from '../src/cards.js';
import {Match} from '../src/match.js';
import { serve } from '../src/server.js';
import { peer, ticket } from '../tools/peer.js';

test('spectator can inspect only visible fighters without moving the camera', async t => {
  const match = new Match({fullRoster:true});
  match.step = () => {}; // Keep the visible set stable across requests.
  const game = await start(t,{match});
  const wall = peer(game.screen);
  const {key} = await wall.ready;
  const viewer = peer(game.url,await ticket(game.url));
  await viewer.ready;
  async function inspect(target,seq) {
    const reply = viewer.until(m => m.type === 'inspection' && m.seq === seq);
    viewer.ws.send(JSON.stringify({type:'inspect',target,seq}));
    return (await reply).cards;
  }
  assert.equal(await inspect(1,1),null);
  wall.ws.send(JSON.stringify({type:'fill',key}));
  await wall.until(m=>m.bots===150);
  await wall.start();
  const state = await viewer.until(m=>m.phase==='battle' && m.watching);
  const subject = match.players.find(p=>p.id===state.watching);
  const selected = await inspect(subject.id,2);
  assert.deepEqual(selected.map(c=>c.name),subject.cards.map(id=>cards.find(c=>c.id===id).name));
  assert.equal(selected.length,6);
  assert.equal(selected[0].effect,cards.find(c=>c.id===subject.cards[0]).effect);
  const unseen = match.players.find(p=>!state.players.some(q=>q.id===p.id));
  assert.equal(await inspect(unseen.id,3),null);
  assert.equal(viewer.state.watching,state.watching);
});

async function start(t, options) {
  const game = await serve({port:0,screenPort:0,...options});
  t.after(game.close);
  return game;
}

test('QR, independent ownership, matching damage and rejoin after packet loss', async t => {
  const game = await start(t,{match:new Match({random:()=>0.45})});
  const wall = peer(game.screen);
  const greeting = await wall.ready;
  assert.equal(greeting.url, game.url);
  assert.ok(greeting.qr.startsWith('iVBOR'));
  const cookie = await ticket(game.url);
  const a = peer(game.url,cookie);
  await a.ready;
  const b = peer(game.url,await ticket(game.url));
  await b.ready;
  assert.notEqual(a.id,b.id);
  assert.equal(await a.profile('강'), 'saved');
  assert.equal(await b.profile('산'), 'saved');
  await wall.start();
  const ack = await a.send({type:'choose',mode:'guard',seq:1});
  assert.equal(ack.status, 'applied');
  assert.equal((await a.send({type:'choose',mode:'evade',id:b.id,seq:2})).status, 'invalid');
  const withHit = m => m.type === 'state' && m.hits.some(h => h.to === a.id);
  const frames = await Promise.all([wall, a, b].map(p => p.until(withHit)));
  for (const frame of frames) {
    assert.deepEqual(frame.hits, frames[0].hits);
    assert.ok(frame.players[0].hp<300);
    assert.equal(frame.players[1].mode, 'attack');
    assert.equal(frame.players[0].mode, 'guard');
    assert.equal(JSON.stringify(frame).includes(cookie.slice(7)), false);
  }
  a.ws.terminate();
  await wall.until(m => m.type === 'state' && !m.players[0].online);
  // The next guarded hit depends on the selected cards.
  const offline=await wall.until(m => m.type === 'state' && !m.players[0].online && m.players[0].hp < frames[0].players[0].hp);
  assert.equal((await b.send({type:'choose',mode:'guard',seq:1})).status,'applied');
  const back = peer(game.url,cookie);
  await back.ready;
  assert.equal(back.id, a.id);
  const restored = await back.until(m=>m.type==='state');
  assert.equal(restored.count, 2);
  assert.equal(restored.players[0].hp,offline.players[0].hp);
  assert.equal(restored.players[0].mode,'guard');
  assert.equal((await back.send({type:'choose',mode:'attack',seq:3})).status,'applied');
  assert.equal((await back.send({type:'choose',mode:'evade',seq:2})).status,'stale');
  assert.equal((await back.send({type:'choose',mode:'evade',seq:3})).mode,'attack');
  const resumed = peer(game.url,cookie);
  await resumed.ready;
  const locked = await resumed.until(m=>m.type==='state');
  assert.ok(locked.modeLeft>0 && locked.modeLeft<=20);
  const rejected = await resumed.send({type:'choose',mode:'evade',seq:4});
  assert.deepEqual([rejected.status,rejected.rejectedSeq,rejected.seq,rejected.mode],['cooldown',4,3,'attack']);
  await resumed.until(m=>m.type==='state' && !m.modeLeft);
  assert.equal((await resumed.send({type:'choose',mode:'evade',seq:5})).status,'applied');
});

test('a new tab takes over one fighter, without disconnecting its new socket', async t => {
  const {url} = await start(t);
  const credential = await ticket(url);
  const first = peer(url,credential);
  await first.ready;
  assert.equal(await first.profile('구름'), 'saved');
  const ended = once(first.ws,'close');
  const next = peer(url,credential);
  await next.ready;
  assert.equal((await ended)[0],4001);
  assert.equal(first.id,next.id);
  const state = await next.until(m=>m.type==='state');
  assert.equal(state.count,1);
  assert.equal(state.registered,true);
  assert.equal((await next.ready).nickname,'구름');
});

test('only the current room and expected websocket origin are accepted', async t => {
  const game = await start(t);
  const old = await start(t);
  const url = game.url.replace(/^http/,'ws') + '/play';
  for (const route of ['/','/screen','/wall','/src/start.js',new URL(old.url).pathname]) {
    assert.equal((await fetch(game.local + route)).status,404);
  }
  const credential = await ticket(game.url);
  for (const [endpoint,origin,cookie] of [
    [url,'http://other.invalid',credential],[url,game.local,''],
    [game.screen,game.local,credential],[game.local.replace('http','ws')+'/screen',game.local,credential]
  ]) {
    const ws = new WebSocket(endpoint,{origin,headers:{Cookie:cookie}});
    assert.match((await once(ws,'error'))[0].message,/403/);
  }
});

test('HTTPS proxy contract uses Secure, HttpOnly and a room-scoped cookie', async t => {
  const game = await start(t, {publicOrigin:'https://demo.invalid'});
  const room = new URL(game.url);
  const response = await new Promise((resolve,reject) => {
    http.get(game.local + room.pathname,{headers:{host:room.host}},resolve).on('error',reject);
  });
  const cookie = response.headers['set-cookie'][0];
  response.resume();
  for (const attribute of ['Secure','HttpOnly','Path='+room.pathname,'SameSite=Lax'])
    assert.ok(cookie.includes(attribute));
  assert.ok(response.headers['content-security-policy'].includes('wss://demo.invalid'));
  const ws = new WebSocket(game.local.replace('http','ws') + room.pathname+'/play', {
    origin:room.origin,headers:{Host:room.host,Cookie:cookie.split(';')[0]}
  });
  const hello = JSON.parse((await once(ws,'message'))[0]);
  assert.equal(hello.id,1);
});

test('phones keep images and revalidate code, but never store entry pages or errors', async t => {
  const game = await start(t);
  const origin = new URL(game.url).origin;
  const get = async (url, headers = {}) => {
    const response = await fetch(url, {headers});
    return {status:response.status, cache:response.headers.get('cache-control'),
      etag:response.headers.get('etag'), size:(await response.arrayBuffer()).byteLength};
  };
  for (const [file, cache] of [['/ArenaGround.png','public, max-age=3600'],
    ['/ArenaFence.png','public, max-age=3600'], ['/BG.webp','public, max-age=3600'], ['/sage.png','public, max-age=3600'],
    ['/characters.png','public, max-age=3600'], ['/characters.png?v=23','public, max-age=3600'],
    ['/UI_CinemaMoon.webp','public, max-age=3600'], ['/UI_C01_Logo_Original_2x.webp','public, max-age=3600'],
    ['/phone-cinema.css','no-cache'], ['/wall-cinema.css','no-cache'],
    ['/app.js','no-cache'], ['/style.css','no-cache']]) {
    const first = await get(origin + file);
    assert.deepEqual([first.status, first.cache], [200, cache]);
    assert.ok(first.size > 0);
    for (const tag of [first.etag, 'W/' + first.etag]) {
      const again = await get(origin + file, {'If-None-Match':tag});
      assert.deepEqual([again.status, again.cache, again.size], [304, cache, 0]);
    }
    assert.equal((await get(origin + file, {'If-None-Match':'"old"'})).status, 200);
  }
  const page = await get(game.url);
  assert.deepEqual([page.status, page.cache, page.etag], [200, 'no-store', null]);
  const missing = await get(origin + '/missing.png');
  assert.deepEqual([missing.status, missing.cache], [404, 'no-store']);
});

test('one spectator burst reaches only opted-in walls and is not replayed on reconnect', async t => {
  const match = new Match();
  match.join({nickname:'하나'});
  match.join({nickname:'둘'});
  const game = await start(t,{match});
  const url = game.screen+'?reactions=1';
  const walls = [peer(url),peer(url)];
  const plain = peer(game.screen);
  const guest = peer(game.url,await ticket(game.url));
  await Promise.all([...walls,plain,guest].map(client=>client.ready));
  await guest.until(m=>m.watching);
  const unexpected = [];
  function monitor(client) {
    client.ws.on('message',(data,binary)=>{
      if (!binary && JSON.parse(data).type==='reactions') unexpected.push(data.toString());
    });
  }
  monitor(guest);
  monitor(plain);
  const counts = [3,0,1,0,0];
  const received = walls.map(client=>client.until(m=>m.type==='reactions'));
  guest.ws.send(JSON.stringify({type:'react',counts}));
  for (const msg of await Promise.all(received)) assert.deepEqual(msg.counts,counts);
  monitor(walls[0]);
  await walls[1].close();
  const back = peer(url);
  monitor(back);
  await back.ready;
  await back.until(m=>m.type==='state' && m.tick>=match.tick-1);
  const tick = match.tick;
  await back.until(m=>m.type==='state' && m.tick>=tick+6);
  assert.deepEqual(unexpected,[]);
});
