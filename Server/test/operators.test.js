import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {serve} from '../src/server.js';
import {hostGrant} from '../src/portal.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {operators,verifier} from '../src/operators.js';

const password=randomBytes(24).toString('hex');
const config=await verifier(password);
const minute=60_000;

test('operator verification rejects malformed configuration and limits retries',async()=>{
  assert.throws(()=>operators({version:1}));
  await assert.rejects(verifier('short'));
  let now=0;
  const auth=operators(config,()=>now);
  assert.deepEqual(await auth.login('x'.repeat(129),'a'),{status:400});
  assert.deepEqual(await auth.login(password,'a',false),{status:204});
  assert.deepEqual(await auth.login('wrong','a',false),{status:401});
  for(let n=0;n<4;n++) assert.deepEqual(await auth.login('wrong','a'),{status:401});
  assert.deepEqual(await auth.login(password,'a',false),{status:429});
  assert.deepEqual(await auth.login(password,'a'),{status:429});
  now+=minute;
  const login=auth.login(password,'a');
  assert.equal((await auth.login(password,'b')).status,429);
  assert.equal((await login).status,200);
});

test('polls cannot renew a login and logging out invalidates just that session',async()=>{
  let now=0;
  const auth=operators(config,()=>now);
  const {token}=await auth.login(password);
  const other=(await auth.login(password)).token;
  assert.match(token,/^[a-f0-9]{64}$/);
  assert.notEqual(token,other);
  assert.equal(auth.authorize(undefined,'open'),401);
  assert.equal(auth.authorize(other,'logout'),204);
  assert.equal(auth.authorize(other,'status'),401);
  now+=14*minute;
  assert.equal(auth.authorize(token,'status'),200);
  now+=minute;
  assert.equal(auth.authorize(token,'open'),401);
});

test('active operator must log in again after four hours',async()=>{
  let now=0;
  const auth=operators(config,()=>now);
  const {token}=await auth.login(password);
  for(now=10*minute;now<240*minute;now+=10*minute)
    assert.equal(auth.authorize(token,'open'),200);
  assert.equal(auth.authorize(token,'status'),401);
});

test('only the owner relay can rotate the password without touching an open match',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'arena-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'operator.json');
  writeFileSync(path,JSON.stringify(config));
  const auth=operators(config,Date.now,path);
  const session=(await auth.login(password)).token;
  const other=(await auth.login(password)).token;
  const adminCode=randomBytes(32).toString('hex');
  const game=await serve({port:0,screenPort:0,standby:true,adminCode,operators:auth});
  t.after(game.close);
  const post=(body,route='/host',headers={})=>fetch(game.local+route,{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+hostGrant(adminCode),...headers},
    body:JSON.stringify(body)
  });
  const status=async()=> (await post({action:'status'})).json();
  const lobby=await (await post({action:'open',required:2,round:(await status()).round})).json();
  const next=randomBytes(24).toString('hex');
  const verify = value=>post({action:'verifyHost',password:value},'/host-session');
  const checked=await verify(password);
  assert.equal(checked.status,204);
  assert.equal(await checked.text(),'');
  const action={action:'changePassword',current:password,next};
  const headers={'X-Arena-Session':session};
  assert.equal((await post(action,'/host-session',headers)).status,403);
  assert.equal((await post(action,'/host',headers)).status,403);
  assert.equal((await post(action,'/host',{Authorization:''})).status,401);
  for(const bad of [password,'short',' '.repeat(20),'가'.repeat(44)])
    assert.equal((await post({...action,next:bad})).status,400);
  assert.equal((await post({...action,current:'wrong'})).status,422);
  assert.equal(auth.authorize(session,'status'),200);
  assert.equal((await post(action)).status,204);
  assert.equal(auth.authorize(session,'status'),401);
  assert.equal(auth.authorize(other,'open'),401);
  assert.equal((await verify(password)).status,401);
  assert.equal((await verify(next)).status,204);
  assert.deepEqual(await status(),lobby);
  assert.equal((await auth.login(password)).status,401);
  assert.equal((await auth.login(next)).status,200);
  const saved=readFileSync(path,'utf8');
  assert.ok(!saved.includes(password)&&!saved.includes(next));
  assert.notEqual(JSON.parse(saved).salt,config.salt);
  const reboot=operators(JSON.parse(saved));
  assert.equal((await reboot.login(next)).status,200);
  assert.equal((await reboot.login(password)).status,401);
});

test('rotation rate limit, concurrent requests and failed saves preserve existing access',async()=>{
  let now=0;
  const path=join(tmpdir(),randomBytes(16).toString('hex'),'missing.json');
  const auth=operators(config,()=>now,path);
  const next=randomBytes(24).toString('hex');
  const {token}=await auth.login(password);
  for(let i=0;i<5;i++)assert.equal(await auth.changePassword('wrong',next),422);
  assert.equal(await auth.changePassword(password,next),429);
  now+=minute;
  const attempt=auth.changePassword(password,next);
  assert.equal((await auth.login(password)).status,429);
  assert.equal(await auth.changePassword(password,next),429);
  await assert.rejects(attempt,{code:'ENOENT'});
  assert.equal(auth.authorize(token,'status'),200);
  assert.equal((await auth.login(password)).status,200);
});

test('forgotten password recovery is owner-bound, time-limited, one-use and preserves the room',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'arena-recovery-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path=join(dir,'operator.json');
  let now=0;
  const auth=operators(config,()=>now,path);
  const owner=randomBytes(32).toString('hex'),other=randomBytes(32).toString('hex');
  const next=randomBytes(24).toString('hex');
  const {token}=await auth.login(password);
  const adminCode=randomBytes(32).toString('hex');
  const game=await serve({port:0,screenPort:0,standby:true,adminCode,operators:auth});
  t.after(game.close);
  const post=(body,route='/host',headers={})=>fetch(game.local+route,{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+hostGrant(adminCode),...headers},
    body:JSON.stringify(body)
  });
  const status=async()=> (await post({action:'status'})).json();
  const lobby=await (await post({action:'open',required:2,round:(await status()).round})).json();
  const begin={action:'beginReset',owner};
  const headers={'X-Arena-Session':token};
  assert.equal((await post(begin,'/host-session',headers)).status,403);
  assert.equal((await post(begin,'/host',{Authorization:''})).status,401);
  const old=auth.beginReset(owner).ticket;
  now=5*minute;
  assert.equal(await auth.resetPassword(owner,old,next),409);
  const stale=auth.beginReset(owner).ticket;
  const {ticket}=await (await post(begin)).json();
  assert.match(ticket,/^[0-9a-f]{64}$/);
  const finish={action:'resetPassword',owner,ticket,next};
  assert.equal((await post(finish,'/host-session',headers)).status,403);
  assert.equal((await post(finish,'/host',headers)).status,403);
  assert.equal((await post({...finish,owner:other})).status,409);
  assert.equal((await post({...finish,ticket:stale})).status,409);
  assert.equal(auth.authorize(token,'status'),200);
  assert.equal((await post(finish)).status,204);
  assert.equal((await post(finish)).status,409);
  assert.equal(auth.authorize(token,'status'),401);
  assert.deepEqual(await status(),lobby);
  assert.equal((await auth.login(password)).status,401);
  assert.equal((await auth.login(next)).status,200);
  const reboot=operators(JSON.parse(readFileSync(path,'utf8')));
  assert.equal((await reboot.login(next)).status,200);
  assert.equal(await auth.resetPassword(owner,auth.beginReset(owner).ticket,next),400);
  assert.equal(await auth.resetPassword(owner,auth.beginReset(owner).ticket,'short'),400);
  const beforeChange=auth.beginReset(owner).ticket;
  assert.equal(auth.beginReset(owner).status,429);
  assert.equal(await auth.changePassword(next,password),204);
  assert.equal(await auth.resetPassword(owner,beforeChange,next),409);
});
