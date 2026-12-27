import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { createPortal, portalUrl } from '../src/portal.js';
import { serve } from '../src/server.js';
import { Match } from '../src/match.js';
import { peer } from '../tools/peer.js';

function decode(qr) {
  const {data,width,height} = PNG.sync.read(Buffer.from(qr,'base64'));
  return jsQR(new Uint8ClampedArray(data), width, height)?.data;
}

const signature = 'ab'.repeat(64);
const sign = async () => signature;
const origin = 'https://test.invalid';

test('the public QR stays fixed and the signed request tracks each new direct link', async t => {
  const signed = [], sent = [];
  const portal = await createPortal(async body => {
    signed.push(body);
    return signature;
  }, async (endpoint, options) => {
    sent.push({endpoint,options});
    return {status:204};
  });
  const match = new Match();
  const game = await serve({port:0,screenPort:0,match,portal,publicOrigin:origin});
  t.after(game.close);
  const first = game.url;
  const wall = peer(game.screen);
  const welcome = await wall.ready;
  assert.equal(welcome.url, first);
  assert.equal(decode(welcome.qr), portalUrl);
  match.result = {winner:0};
  await wall.until(frame => frame.result);
  assert.equal(await game.restart(), true);
  const second = game.url;
  assert.notEqual(first, second);
  const next = await peer(game.screen).ready;
  assert.equal(next.qr, welcome.qr);
  assert.equal(next.url, second);
  await game.close();
  assert.deepEqual(sent.map(s => s.options.body), signed);
  const requests = signed.map(body => JSON.parse(body));
  assert.deepEqual(requests.map(r => [r.seq,r.mode,r.url]), [
    [1,'join',first], [2,'join',second], [3,'offline',second]
  ]);
  for (const {endpoint,options} of sent) {
    assert.equal(endpoint, portalUrl + '/api/match');
    assert.equal(options.method,'PUT');
    assert.equal(options.redirect,'error');
    assert.ok(options.signal instanceof AbortSignal);
    assert.deepEqual(options.headers,{'X-Arena-Signature':signature,'Content-Type':'application/json'});
    const body = JSON.parse(options.body);
    assert.deepEqual(Object.keys(body).sort(), ['mode','seq','signedAt','start','url']);
    assert.equal(body.start, requests[0].start);
    assert.ok(body.signedAt >= body.start);
  }
});

test('local games and public games without a signer keep their direct QR', async t => {
  let sent = 0;
  const portal = await createPortal(sign, async () => { sent++; });
  for (const options of [{portal},{publicOrigin:origin}]) {
    const game = await serve({port:0,screenPort:0,...options});
    t.after(game.close);
    const welcome = await peer(game.screen).ready;
    assert.equal(decode(welcome.qr), game.url);
  }
  assert.equal(sent,0);
});

test('the full mode leaves the link open for returning members',async()=>{
  const sent = [];
  const portal = await createPortal(async()=> 'proof',async (_,o)=>{
    sent.push(JSON.parse(o.body).mode);
    return {status:204};
  });
  try {
    const url='https://room.trycloudflare.com/join/'+'0'.repeat(24);
    await portal.update(url,{full:true,canJoin:true});
    await portal.update(url,{full:false,canJoin:false});
    await portal.update(url,{full:true,canJoin:false});
    await portal.update(url,{full:true,result:{winner:1}});
    assert.deepEqual(sent,['full','watch','full','result']);
  } finally { await portal.close(); }
});

test('heartbeat recovers, mode changes immediately, and a stale server stops publishing', async t => {
  t.mock.timers.enable({apis:['setInterval']});
  const modes = [];
  const portal = await createPortal(sign, async (_,options) => {
    modes.push(JSON.parse(options.body).mode);
    if (modes.length === 1) throw new Error('offline');
    return {status:modes.length === 4 ? 409 : 200};
  });
  await portal.update(origin, {canJoin:true});
  await portal.update(origin, {canJoin:true});
  t.mock.timers.tick(9999);
  await setImmediate();
  assert.deepEqual(modes,['join']);
  t.mock.timers.tick(1);
  await setImmediate();
  await portal.update(origin, {canJoin:false});
  await portal.update(origin, {canJoin:true});
  t.mock.timers.tick(10000);
  await setImmediate();
  await portal.close();
  assert.deepEqual(modes,['join','join','watch','join']);
});

test('a slow signature cannot overwrite shutdown', async () => {
  const pending = Promise.withResolvers();
  const sent = [];
  const portal = await createPortal(
    body => JSON.parse(body).seq === 1 ? pending.promise : signature,
    async (_,options) => { sent.push(JSON.parse(options.body).mode); return {status:204}; }
  );
  const initial = portal.update(origin,{canJoin:true});
  await portal.close();
  pending.resolve(signature);
  await initial;
  assert.deepEqual(sent,['offline']);
});

test('a lost tunnel revokes the previous address until the replacement is ready',async t=>{
  t.mock.timers.enable({apis:['setInterval']});
  const sent = [];
  const portal = await createPortal(sign,async (_,options)=>{
    sent.push(JSON.parse(options.body));
    return {status:204};
  },'11'.repeat(32));
  await portal.update(origin,{canJoin:true},true);
  await portal.pause();
  await portal.update(origin,{canJoin:false},true);
  t.mock.timers.tick(30000);
  await setImmediate();
  assert.deepEqual(sent.map(s=>s.mode),['join','offline']);
  assert.equal(sent[1].grant,undefined);
  portal.resume();
  await portal.update('https://new.trycloudflare.com',{canJoin:false},true);
  assert.equal(sent[2].mode,'watch');
  assert.equal(sent[2].url,'https://new.trycloudflare.com');
  await portal.close();
});
