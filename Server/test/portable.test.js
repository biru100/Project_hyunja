import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openRoom} from '../src/portable.js';
import {portalUrl} from '../src/portal.js';
import {peer,ticket} from '../tools/peer.js';

const challenge = ()=>Response.json({salt:'ab'.repeat(16),nonce:Date.now()+'-'+'cd'.repeat(16)});

test('Windows 방장은 검증이 실패하면 터널을 열지 않는다', async ()=>{
  let opened=false;
  for (const status of [200,400,401,429,503,0]) {
    let sent;
    const request=async (url,opts)=>{
      if (JSON.parse(opts.body).action==='challenge') return challenge();
      sent={url,opts};
      if (!status) throw Error('offline');
      return new Response(null,{status});
    };
    await assert.rejects(openRoom(async local=>{opened=true;return local;},'sample',request),/비밀번호|시도가 많습니다/);
    assert.equal(opened,false);
    assert.equal(sent.url,portalUrl+'/api/host-access');
    assert.equal(sent.opts.redirect,'error');
    assert.equal(sent.opts.method,'POST');
    assert.deepEqual(Object.keys(JSON.parse(sent.opts.body)).sort(),['nonce','proof']);
    assert.ok(!sent.opts.body.includes('sample'));
  }
});

test('verified portable rooms own separate screens, seats and invitations', async t => {
  const verified = async(_,opts)=>JSON.parse(opts.body).action==='challenge' ? challenge() : new Response(null,{status:204});
  const a = await openRoom(async local=>local,'sample',verified);
  t.after(a.close);
  const b = await openRoom(async local=>local,'sample',verified);
  t.after(b.close);
  assert.notEqual(a.local,b.local);
  assert.notEqual(a.screen,b.screen);
  const wall = peer(a.screen);
  const invite = await wall.ready;
  assert.equal(invite.url,a.url);
  assert.ok(invite.qr && invite.key);
  assert.equal((await fetch(b.local+new URL(a.url).pathname)).status,404);
  assert.equal((await fetch(a.local+'/host')).status,404);
  assert.equal((await fetch(a.local+'/screen')).status,404);
  const phone = peer(a.url,await ticket(a.url));
  await phone.ready;
  assert.equal(await phone.profile('하늘'),'saved');
  const second = peer(a.url,await ticket(a.url));
  await second.ready;
  assert.equal(await second.profile('구름'),'saved');
  await wall.until(s=>s.count===2);
  assert.equal((await phone.send({type:'start',key:invite.key})).status,'invalid');
  const other = peer(b.screen);
  await other.ready;
  assert.equal((await other.until(s=>s.type==='state')).count,0);
  wall.ws.send(JSON.stringify({type:'start',key:invite.key}));
  await wall.until(s=>s.phase==='countdown');
});
