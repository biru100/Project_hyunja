import {test,beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {handle,serveRelay} from './worker.mjs';
import {relayDatabase} from './relay-db.mjs';
import {roomProof,roomVerifier} from '../Server/src/room-access.js';

beforeEach(t => {
  t.mock.method(globalThis,'fetch',async()=>new Response('<input id="nickname">'));
});

const algorithm = {name:'ECDSA',namedCurve:'P-256'};
const keys = await crypto.subtle.generateKey(algorithm,true,['sign','verify']);
const publicKey = Buffer.from(await crypto.subtle.exportKey('raw',keys.publicKey)).toString('hex');
const matchUrl = 'https://match.trycloudflare.com/join/'+'ab'.repeat(12);
const now = Date.now();
const base = {url:matchUrl,mode:'join',start:now,seq:1,signedAt:now};

function setup() {
  let state,etag = 0;
  const env = {ARENA_OWNER_EMAIL:'owner@example.test',ARENA_PUBLIC_KEY:publicKey,BUCKET:{
    async get() {
      if (!state) return null;
      const data = state;
      return {etag:String(etag),json:async()=>JSON.parse(data)};
    },
    async put(key,body,{onlyIf}) {
      if (state ? onlyIf.etagMatches !== String(etag) : onlyIf.etagDoesNotMatch !== '*') return null;
      state = body;
      return {etag:String(++etag)};
    }
  }};
  const call = (path,options) => handle(new Request('https://site.test'+path,options),env,{});
  return {
    async put(fields={},tamper=false) {
      const body = JSON.stringify({...base,...fields});
      const signature = await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},keys.privateKey,Buffer.from(body));
      const res = await call('/api/match',{method:'PUT',headers:{
        'x-arena-signature':Buffer.from(signature).toString('hex'),'content-length':String(body.length)
      },body:tamper ? body.replace('join','fake') : body});
      return res.status;
    },
    async host(input, email='owner@example.test', origin='https://site.test', extras={}) {
      const body = JSON.stringify(input);
      return call('/api/admin',{method:'POST',body,headers:{origin,...extras,
        ...(email ? {'oai-authenticated-user-id':'local-test-user','oai-authenticated-user-email':email} : {}),
        'content-type':'application/json','content-length':String(body.length)}});
    },
    call,raw:()=>JSON.parse(state),
    publicInfo:()=>call('/api/match'),
    async mode() { return (await (await call('/api/match')).json()).mode; },
    async target() { return (await call('/join?url=https://bad.invalid')).headers.get('location'); },
    expire() { state = JSON.stringify({...JSON.parse(state),expires:Date.now()-1}); }
  };
}
test('only signed fresh game URLs can become redirect targets',async()=>{
  const site = setup();
  assert.equal(await site.mode(),'offline');
  assert.equal(await site.target(),'/?closed');
  assert.equal(await site.put({},true),403);
  for (const url of [matchUrl+'?x',matchUrl+'/..',matchUrl.replace('match','evil@match'),
    matchUrl.replace('https','http'),matchUrl.replace('.com','.com.evil.invalid')]) {
    assert.equal(await site.put({url}),400);
  }
  assert.equal(await site.put({start:now-100000,signedAt:now-40000}),400);
  assert.equal(await site.put(),204);
  assert.equal(await site.target(),matchUrl);
  assert.equal(await site.mode(),'join');
  site.expire();
  assert.equal(await site.mode(),'offline');
  assert.equal(await site.target(),'/?closed');
});
test('concurrent writes, round rotation, new servers and shutdown preserve the latest state',async()=>{
  const site = setup();
  await Promise.all([site.put(),site.put({seq:2,mode:'watch'})]);
  assert.equal(await site.mode(),'watch');
  assert.equal(await site.put({seq:2,mode:'offline'}),409);
  const next = matchUrl.replace('ab','cc');
  assert.equal(await site.put({url:next,seq:3}),204);
  assert.equal(await site.target(),next);
  assert.equal(await site.put({start:now-1,seq:42,mode:'offline'}),409);
  assert.equal(await site.put({seq:4,mode:'result'}),204);
  assert.equal(await site.mode(),'result');
  assert.equal(await site.put({seq:5,mode:'offline'}),204);
  assert.equal(await site.target(),'/?closed');
  assert.equal(await site.put({seq:4}),409);
});
test('new address stays hidden until the remote lobby responds',async()=>{
  const site = setup();
  fetch.mock.mockImplementationOnce(async()=>{throw Error('DNS unavailable');});
  assert.equal(await site.put(),503);
  fetch.mock.mockImplementationOnce(async()=>new Response('Starting'));
  assert.equal(await site.put({seq:2}),503);
  assert.equal(await site.mode(),'offline');
  assert.equal(await site.put({seq:3}),204);
  assert.equal(await site.target(),matchUrl);
});

test('only the signed-in owner can relay commands to the current PC',async()=>{
  const site=setup();
  const grant = 'ab'.repeat(32);
  const status = {action:'status'};
  assert.equal((await site.host(status)).status,503);
  assert.equal(await site.put({mode:'standby'}),400);
  assert.equal(await site.put({mode:'standby',admin:true}),400);
  let calls=0;
  fetch.mock.mockImplementation(async (url,opts)=>{
    if (url.endsWith('/host-ready')) return new Response('ready');
    if (url.includes('/join/')) return new Response('<input id="nickname">');
    calls++;
    if (url!=='https://match.trycloudflare.com/host' || opts.redirect!=='error') return new Response(null,{status:400});
    if (opts.headers.Authorization !== 'Bearer '+grant) return new Response(null,{status:401});
    const input=JSON.parse(opts.body);
    if (input.round==='stale') return new Response(null,{status:409});
    return Response.json({phase:'standby',round:'1',roster:[],input});
  });
  const standby={mode:'standby',admin:true,grant};
  assert.equal(await site.put(standby),204);
  assert.equal(await site.mode(),'offline');
  assert.equal(await site.target(),'/?closed');
  assert.equal((await site.host({...status,email:'owner@example.test'},null)).status,401);
  assert.equal((await site.host(status,'visitor@example.test')).status,403);
  assert.equal((await site.host(status,undefined,'https://other.test')).status,403);
  assert.equal((await site.host({action:'login'})).status,400);
  assert.equal(calls,0);
  const response=await site.host(status,'OWNER@example.test');
  assert.equal(response.status,200);
  assert.equal(response.headers.get('set-cookie'),null);
  assert.ok(!(await response.text()).includes(grant));
  const open={action:'open',round:'1',required:5};
  assert.equal((await site.host({...open,required:151})).status,400);
  assert.equal((await site.host({...open,round:'stale'})).status,409);
  assert.deepEqual((await (await site.host({...open,url:'https://untrusted.test'})).json()).input,open);
  assert.equal(await site.put({seq:2,admin:true,grant}),204);
  assert.equal(await site.target(),matchUrl);
  assert.equal((await site.host({action:'close',round:'1'})).status,200);
  site.expire();
  assert.equal((await site.host(status)).status,503);
  assert.equal(await site.put({seq:3,mode:'offline'}),204);
  assert.equal((await site.host(status)).status,503);
});

test('password login and session requests can only use the delegated PC endpoint',async()=>{
  const site=setup(),grant='ab'.repeat(32),token='cd'.repeat(32);
  const login={action:'login',password:'sample-test-only'};
  const session={'X-Arena-Session':token};
  const call=(action,headers=session,email=null)=>site.host({action},email,undefined,headers);
  fetch.mock.mockImplementationOnce(async()=>new Response('ready'));
  assert.equal(await site.put({mode:'standby',admin:true,grant}),204);
  const calls=[];
  fetch.mock.mockImplementation(async (url,opts)=>{
    calls.push({url,opts});
    const input=JSON.parse(opts.body);
    if(input.action==='login') return Response.json({token,extra:grant});
    if(opts.headers['X-Arena-Session']!==token) return new Response(null,{status:401});
    if(input.action==='logout') return new Response(null,{status:204});
    return Response.json({phase:'standby',round:'1',roster:[]});
  });
  assert.equal((await site.host(login,null,'https://other.test')).status,403);
  assert.equal((await call('status',{'X-Arena-Session':'invalid'})).status,401);
  assert.equal(calls.length,0);
  const response=await site.host({...login,url:'https://other.test'},null);
  assert.deepEqual(await response.json(),{token});
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(JSON.parse(calls[0].opts.body),login);
  assert.equal((await call('status')).status,200);
  assert.equal((await call('status',{'X-Arena-Session':'ff'.repeat(32)},'owner@example.test')).status,401);
  assert.equal((await call('logout')).status,204);
  assert.equal(calls.length,4);
  for (const {url,opts} of calls) {
    assert.equal(url,'https://match.trycloudflare.com/host-session');
    assert.equal(opts.redirect,'error');
    assert.equal(opts.headers.Authorization,'Bearer '+grant);
  }
  site.expire();
  assert.equal((await site.host(login,null)).status,503);
  assert.equal(calls.length,4);
});

test('password changes require a verified owner and cannot use operator sessions',async()=>{
  const site=setup(),grant='ab'.repeat(32);
  const fields={action:'changePassword',current:'current-test-value',next:'different-test-value'};
  const session={'X-Arena-Session':'ef'.repeat(32)};
  assert.equal(await site.put({admin:true,grant}),204);
  const calls=[];
  fetch.mock.mockImplementation(async(url,opts)=>{
    calls.push({url,opts});
    if(JSON.parse(opts.body).action==='status')return Response.json({round:'1',roster:[],canChangePassword:true});
    return new Response(null,{status:204});
  });
  assert.equal((await site.host(fields,null)).status,401);
  assert.equal((await site.host({...fields,email:'owner@example.test'},'guest@example.test')).status,403);
  assert.equal((await site.host(fields,undefined,'https://other.test')).status,403);
  for (const email of [null,'owner@example.test','visitor@example.test'])
    assert.equal((await site.host(fields,email,undefined,session)).status,403);
  assert.equal((await site.host({...fields,current:null})).status,400);
  assert.equal(calls.length,0);
  const result=await site.host({...fields,role:'ignored'});
  assert.equal(result.status,204);
  assert.equal(result.headers.get('cache-control'),'no-store');
  assert.equal(calls[0].url,'https://match.trycloudflare.com/host');
  assert.deepEqual(JSON.parse(calls[0].opts.body),fields);
  assert.equal(calls[0].opts.headers.Authorization,'Bearer '+grant);
  assert.equal((await (await site.host({action:'status'})).json()).canChangePassword,true);
  assert.equal((await (await site.host({action:'status'},null,undefined,session)).json()).canChangePassword,false);
  for(const code of [400,422,429,503]) {
    fetch.mock.mockImplementationOnce(async()=>new Response('discard',{status:code}));
    const res=await site.host(fields);
    assert.equal(res.status,code);
    assert.equal(await res.text(),'');
  }
});

test('both recovery steps use the verified owner and never accept a delegate or body identity',async()=>{
  const site=setup(),grant='ba'.repeat(32),ticket='aa'.repeat(32);
  assert.equal(await site.put({admin:true,grant}),204);
  const calls=[];
  fetch.mock.mockImplementation(async(url,opts)=>{
    const input=JSON.parse(opts.body);
    calls.push({url,input,auth:opts.headers.Authorization});
    return input.action==='beginReset' ? Response.json({ticket,grant}) : new Response(null,{status:204});
  });
  const begin={action:'beginReset',owner:'untrusted'};
  const reset={action:'resetPassword',ticket,next:'sample-test-only',owner:'untrusted'};
  for(const input of [begin,reset]) {
    assert.equal((await site.host(input,null)).status,401);
    assert.equal((await site.host(input,'guest@example.test')).status,403);
    assert.equal((await site.host(input,undefined,'https://other.test')).status,403);
    for(const user of [null,'owner@example.test'])
      assert.equal((await site.host(input,user,undefined,{'X-Arena-Session':ticket})).status,403);
  }
  assert.equal((await site.host({...reset,ticket:null})).status,400);
  assert.equal(calls.length,0);
  const response=await site.host(begin);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.deepEqual(await response.json(),{ticket});
  assert.equal((await site.host(reset)).status,204);
  const {owner}=calls[0].input;
  assert.match(owner,/^[0-9a-f]{64}$/);
  assert.deepEqual(calls[1].input,{...reset,owner});
  for(const call of calls){
    assert.equal(call.url,'https://match.trycloudflare.com/host');
    assert.equal(call.auth,'Bearer '+grant);
  }
  fetch.mock.mockImplementationOnce(async()=>new Response(null,{status:409}));
  assert.equal((await site.host(reset)).status,409);
});

test('protected announcements require the gate page and never publish the entry code',async()=>{
  const site=setup();
  const protectedMatch={protected:true,admin:true,grant:'ba'.repeat(32)};
  assert.equal(await site.put(),204);
  assert.equal(await site.put({...protectedMatch,seq:2,protected:'true'}),400);
  // A change from a legacy host must probe the gate even if the URL is unchanged.
  assert.equal(await site.put({...protectedMatch,seq:2}),503);
  fetch.mock.mockImplementationOnce(async()=>new Response('<input id="entryCode">'));
  assert.equal(await site.put({...protectedMatch,seq:3,entryCode:'083725'}),204);
  assert.equal(site.raw().protected,true);
  assert.equal(Object.hasOwn(site.raw(),'entryCode'),false);
  for(const [i,mode] of ['join','watch','full','result'].entries()){
    assert.equal(await site.put({...protectedMatch,seq:4+i,mode}),204);
    assert.equal(await site.target(),matchUrl);
    const info=await site.publicInfo();
    assert.equal(info.headers.get('cache-control'),'no-store');
    assert.deepEqual(await info.json(),{mode});
  }
});

test('entry code and participant removal require the owner and a valid PC command',async()=>{
  const site=setup();
  const grant='ca'.repeat(32);
  const status={action:'status'};
  const kick={action:'kick',round:'f'.repeat(24),playerId:5};
  const commands=[];
  fetch.mock.mockImplementation(async (url,opts)=>{
    if(url===matchUrl) return new Response('<input id="entryCode">');
    const input=JSON.parse(opts.body);
    commands.push(input);
    assert.equal(opts.headers.Authorization,'Bearer '+grant);
    if(input.round==='expired') return new Response(null,{status:409});
    return Response.json({phase:'waiting',round:kick.round,roster:[],entryCode:'017542'});
  });
  assert.equal(await site.put({admin:true,protected:true,grant}),204);
  assert.equal((await site.host(kick,null)).status,401);
  assert.equal((await site.host(kick,'guest@example.test')).status,403);
  assert.equal((await site.host(kick,undefined,'https://other.test')).status,403);
  for(const playerId of [undefined,null,'5',0,-1,2.4,Number.MAX_SAFE_INTEGER+1])
    assert.equal((await site.host({...kick,playerId})).status,400);
  assert.equal((await site.host({...kick,round:undefined})).status,400);
  assert.equal(commands.length,0);
  const info=await site.host(status);
  assert.equal(info.headers.get('cache-control'),'no-store');
  assert.equal((await info.json()).entryCode,'017542');
  assert.equal((await site.host({...kick,round:'expired'})).status,409);
  assert.equal((await site.host({...kick,entryCode:'012345',nickname:'guest'})).status,200);
  assert.deepEqual(commands.at(-1),kick);
  site.expire();
  assert.equal((await site.host(kick)).status,503);
});

test('only the public arena files allow anonymous cross-origin reads',async()=>{
  const source = 'const text = "경기";\n';
  const image = ['image/png','AP8B',true];
  const assets = {
    '/admin':['text/html','admin'], '/app.js':['text/javascript','home'],
    '/arena/app.js':['text/javascript; charset=utf-8',source],
    '/arena/characters.png':image, '/characters.png':image
  };
  const read=(path,method='GET')=>handle(new Request('https://site.test'+path,
    {method,headers:{origin:'https://match.trycloudflare.com'}}),{BUCKET:{get:async()=>null}},assets);
  const script=await read('/arena/app.js?v=2');
  assert.equal(await script.text(),source);
  assert.equal(script.headers.get('access-control-allow-origin'),'*');
  assert.equal(script.headers.get('access-control-allow-credentials'),null);
  assert.match(script.headers.get('cache-control'),/no-cache/);
  assert.match(script.headers.get('cache-control'),/no-transform/);
  const head=await read('/arena/characters.png','HEAD');
  assert.equal(head.headers.get('access-control-allow-origin'),'*');
  assert.equal(head.body,null);
  for(const path of ['/arena/characters.png','/characters.png','/arena/characters.png']){
    const response=await read(path);
    assert.deepEqual(new Uint8Array(await response.arrayBuffer()),Uint8Array.of(0,255,1));
    assert.equal(response.headers.get('access-control-allow-origin'),path.startsWith('/arena/') ? '*' : null);
  }
  for(const path of ['/api/admin','/api/match','/join','/app.js','/admin','/arena/../admin','/arena/index.html'])
    assert.equal((await read(path)).headers.get('access-control-allow-origin'),null);
  assert.equal((await read('/arena/index.html')).status,404);
  assert.equal((await read('/arena/app.js','POST')).status,405);
  const policy=(await read('/admin')).headers.get('content-security-policy');
  assert.match(policy,/frame-src https:\/\/\*\.trycloudflare\.com;/);
  assert.match(policy,/frame-ancestors 'none'/);
});

test('multi-room invitations resolve only on the signed PC and never expose host credentials', async t=>{
  const site=setup(), grant='a'.repeat(64), key='b'.repeat(64);
  const rooms={mode:'rooms',admin:true,protected:true,grant};
  let wallUrl='https://other.trycloudflare.com/watch/'+'a'.repeat(48);
  assert.equal(await site.put({mode:'rooms'}),400);
  t.mock.method(globalThis,'fetch',async (url,opts)=>{
    if(url.endsWith('/host-ready')) return new Response('ready');
    assert.equal(opts.headers['X-Arena-Room-Key'],key);
    return Response.json({round:'x',phase:'waiting',roster:[],wallUrl});
  });
  assert.equal(await site.put(rooms),204);
  assert.deepEqual(await (await site.publicInfo()).json(),{mode:'rooms'});
  for(const id of ['12345678','ab'.repeat(12)]) {
    const result=await site.call('/room/'+id+'?url=https://wrong.invalid');
    assert.equal(result.headers.get('location'),'https://match.trycloudflare.com/room/'+id);
    assert.equal(result.headers.get('cache-control'),'no-store');
  }
  assert.equal((await site.call('/room/123')).status,404);
  const status=async()=> (await site.host({action:'status'},undefined,undefined,{'x-arena-room-key':key})).json();
  assert.equal((await status()).wallUrl,undefined);
  wallUrl=wallUrl.replace('other.','match.');
  assert.equal((await status()).wallUrl,wallUrl);
  site.expire();
  assert.equal((await site.call('/room/12345678')).headers.get('location'),'/?closed');
});

test('host download is an attachment with identical bytes on repeated requests',async()=>{
  const assets={'/HyunjaHost.exe':['application/octet-stream','TVqQ',true]};
  const read=method=>handle(new Request('https://example.org/HyunjaHost.exe',{method}),{},assets);
  for(const method of ['HEAD','GET','GET']){
    const response=await read(method);
    assert.equal(response.headers.get('content-disposition'),'attachment; filename="HyunjaHost.exe"');
    assert.deepEqual([...new Uint8Array(await response.arrayBuffer())],method==='HEAD'?[]:[77,90,144]);
  }
  assert.equal((await read('POST')).status,405);
});

async function browserSite() {
  const store = new Map();
  const BUCKET = {
    get:key=>store.get(key),
    put(key,data,{onlyIf}={}) {
      if (onlyIf && (onlyIf.etagDoesNotMatch==='*' ? store.has(key) : store.get(key)?.etag!==onlyIf.etagMatches)) return null;
      const item = {json:()=>JSON.parse(data),etag:crypto.randomUUID()};
      store.set(key,item);
      return item;
    },
    delete:key=>store.delete(key),
    list:({prefix})=>({objects:[...store.keys()].filter(k=>k.startsWith(prefix)).map(key=>({key}))})
  };
  const record = await roomVerifier({version:1,salt:'01'.repeat(16),hash:'23'.repeat(32)});
  const env = {BUCKET,ARENA_ROOM_ACCESS:JSON.stringify(record),ARENA_OWNER_EMAIL:'owner@example.test'};
  const post = (payload,origin='https://site.test',path='/api/rtc',extra={})=>{
    const body = JSON.stringify(payload);
    return handle(new Request('https://site.test'+path,{method:'POST',body,headers:{
      origin,'content-length':String(body.length),'content-type':'application/json',...extra
    }}),env,{});
  };
  const challenge = async()=> (await post({action:'challenge'})).json();
  const create = async(key=record,path='/api/rtc')=>({action:'create',...await roomProof(key,path,(await challenge()).nonce)});
  return {post,create,challenge,record,store,BUCKET,env};
}

test('운영 PC 없이 웹과 Windows 방을 검증하고 만료·중복·다른 용도의 요청을 거절한다',async()=>{
  const {post,create,record,store,env,challenge} = await browserSite();
  assert.deepEqual(Object.keys(await challenge()).sort(),['nonce','salt']);
  assert.equal((await post({action:'create'},'https://other.test')).status,403);
  assert.equal((await post({action:'create',password:'old-client'})).status,400);
  const portable = await create(record,'/api/host-access');
  assert.equal((await post(portable)).status,401);
  assert.equal((await post(portable,undefined,'/api/host-access')).status,204);
  assert.equal((await post({...portable,nonce:(Date.now()-70000)+'-'+'ab'.repeat(16)})).status,409);
  const once = await create();
  assert.deepEqual((await Promise.all([post(once),post(once)])).map(r=>r.status).sort(),[200,409]);
  assert.equal([...store.keys()].filter(k=>k.startsWith('rtc/')).length,1);
  assert.equal(fetch.mock.callCount(),0);
  delete env.ARENA_ROOM_ACCESS;
  assert.equal((await post({action:'challenge'})).status,503);
  assert.equal((await post(once)).status,503);
});

test('방 만들기 오입력은 같은 출처 5회, 전체 15회로 제한한다',async()=>{
  const {post,create,record} = await browserSite();
  const wrong = {...record,key:'ab'.repeat(32)};
  for (const ip of ['a','b','c']) {
    const send = data=>post(data,undefined,undefined,{'cf-connecting-ip':ip});
    for(let i=0;i<5;i++) assert.equal((await send(await create(wrong))).status,401);
    assert.equal((await send(await create())).status,429);
  }
  assert.equal((await post(await create())).status,429);
});

test('소유자가 비밀번호를 바꾼 뒤 운영 PC가 꺼져도 새 비밀번호만 허용한다',async()=>{
  const {post,create,record,BUCKET,store,challenge} = await browserSite();
  const roomAccess = {...record,salt:'ef'.repeat(16),key:'ab'.repeat(32)};
  const owner = {'oai-authenticated-user-id':'owner','oai-authenticated-user-email':'owner@example.test'};
  const change = {action:'changePassword',current:'current',next:'next',roomAccess};
  const submit = ()=>post(change,undefined,'/api/admin',owner);
  BUCKET.put('current-match.json',JSON.stringify({grant:'ab'.repeat(32),url:matchUrl,expires:Date.now()+60000}));
  fetch.mock.mockImplementationOnce(async()=>new Response(null,{status:422}));
  assert.equal((await submit()).status,422);
  assert.equal((await challenge()).salt,record.salt);
  fetch.mock.mockImplementationOnce(async(_,opts)=>{
    assert.ok(!opts.body.includes(roomAccess.key));
    return new Response(null,{status:204});
  });
  assert.equal((await submit()).status,204);
  store.delete('current-match.json');
  assert.equal((await challenge()).salt,roomAccess.salt);
  assert.ok(!JSON.stringify(BUCKET.get('room-access/'+record.salt).json()).includes(roomAccess.key));
  assert.equal((await post(await create())).status,401);
  assert.equal((await post(await create(roomAccess))).status,200);
});

test('웹 방의 연결 요청은 같은 출처에서만 받고 방장 권한과 유효 시간을 확인한다',async()=>{
  const {post,create,BUCKET} = await browserSite();
  const host = await (await post(await create())).json();
  assert.deepEqual(Object.keys(host).sort(),['room','secret']);
  assert.deepEqual(Object.keys(BUCKET.get('rtc/'+host.room).json()).sort(),['secret','until']);
  const {room} = host;
  const sdp = 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel';
  const {id} = await (await post({action:'offer',room,sdp})).json();
  for (const action of ['poll','answer','end'])
    assert.equal((await post({room,action,id,sdp})).status,403);
  assert.deepEqual(await (await post({...host,action:'poll'})).json(),[{id,sdp}]);
  assert.equal((await post({...host,action:'answer',sdp,id})).status,200);
  assert.deepEqual(await (await post({room,id,action:'read'})).json(),{sdp});
  assert.deepEqual(await (await post({room,id,action:'read'})).json(),{});
  BUCKET.put('rtc/'+room,JSON.stringify({...host,until:0}));
  assert.equal((await post({action:'offer',room,sdp})).status,410);
});

test('HTTPS 중계는 방장 승인과 방향별 키를 요구하고 패킷 중복·만료·방 종료를 처리한다',async t=>{
  const base=Date.parse('2026-12-27T00:00:00Z');
  const clock=t.mock.method(Date,'now',()=>base);
  const {post,create,env}=await browserSite();
  env.DB=relayDatabase();
  t.after(()=>env.DB.close());
  const host=await (await post(await create())).json();
  const {room}=host;
  const exchange=(ticket,flags,seq=0,ack=0,packet=[],origin='https://site.test')=>{
    const body=new Uint8Array(25+packet.length);
    body[0]=flags;
    body.set(Buffer.from(ticket,'hex'),1);
    const header=new DataView(body.buffer);
    header.setUint32(17,seq);
    header.setUint32(21,ack);
    body.set(packet,25);
    return handle(new Request('https://site.test/api/relay',{method:'POST',body,headers:{
      origin,'content-length':String(body.length),'content-type':'application/octet-stream'
    }}),env,{});
  };
  const read=async(...args)=>{
    const response=await exchange(...args);
    assert.equal(response.status,200);
    const data=await response.arrayBuffer();
    const header=new DataView(data);
    return [header.getUint32(0),header.getUint32(4),...new Uint8Array(data,8)];
  };
  const relay='04'+'fe'.repeat(64);
  const {id}=await (await post({action:'offer',room,relay})).json();
  assert.equal((await post({action:'answer',room,id,relay})).status,403);
  assert.equal((await exchange(id,0)).status,410);
  const {ticket}=await (await post({...host,action:'answer',id,relay})).json();
  assert.deepEqual(await (await post({action:'read',id,room})).json(),{relay});
  assert.equal((await exchange(id,1)).status,410);
  assert.equal((await exchange(ticket,0)).status,410);
  assert.equal((await exchange(id,0,0,0,[],'https://else.test')).status,403);
  const data=Array(64).fill(37);
  assert.deepEqual(await read(id,0,1,0,data),[0,0]);
  assert.deepEqual(await read(id,0,1,0,Array(64).fill(32)),[0,0]);
  assert.deepEqual(await read(ticket,3),[1,0,...data]);
  assert.deepEqual(await read(ticket,1,1,1,data),[1,0]);
  assert.deepEqual(await read(id,2),[1,1,...data]);
  assert.deepEqual(await read(id,0,0,1),[1,1]);
  assert.deepEqual(await read(ticket,3,0,1),[1,1]);
  clock.mock.mockImplementation(()=>base+31000);
  assert.equal((await exchange(id,2)).status,410);
  assert.equal((await post({...host,action:'end'})).status,200);
  assert.equal(env.DB.count(),0);
});

test('무료 종료 시 새 중계와 열린 중계를 막아도 방장의 P2P 연결은 유지한다',async t=>{
  let now=Date.parse('2027-01-31T14:59:59Z');
  t.mock.method(Date,'now',()=>now);
  const {post,create,env}=await browserSite();
  env.DB=relayDatabase();
  t.after(()=>env.DB.close());
  const host=await (await post(await create())).json();
  const {room}=host;
  const relay='04'+'fe'.repeat(64);
  const {id}=await (await post({action:'offer',room,relay})).json();
  assert.equal((await post({...host,action:'answer',id,relay})).status,200);
  const upgrade=origin=>handle(new Request('https://site.test/api/relay',{
    headers:{origin,upgrade:'websocket'}
  }),env,{});
  assert.equal((await upgrade('https://other.test')).status,403);
  const socket=new EventTarget();
  socket.close=code=>{ socket.code=code; };
  serveRelay(socket,env);
  now+=1000;
  const body=new Uint8Array(25);
  body.set(Buffer.from(id,'hex'),1);
  socket.dispatchEvent(new MessageEvent('message',{data:body.buffer}));
  assert.equal(socket.code,4503);
  assert.equal((await upgrade('https://site.test')).status,503);
  const headers={origin:'https://site.test','content-type':'application/octet-stream','content-length':'25'};
  assert.equal((await handle(new Request('https://site.test/api/relay',{method:'POST',headers,body}),env,{})).status,503);
  assert.equal((await post({room,id,action:'read'})).status,503);
  assert.equal((await post({room,relay,action:'offer'})).status,503);
  const sdp='v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel';
  const direct=await (await post({action:'offer',room,sdp})).json();
  assert.deepEqual(await (await post({...host,action:'poll'})).json(),[{...direct,sdp}]);
  assert.equal((await post({...host,action:'answer',sdp,...direct})).status,200);
  assert.deepEqual(await (await post({room,action:'read',...direct})).json(),{sdp});
  assert.equal((await post({...host,action:'end'})).status,200);
  assert.equal(env.DB.count(),0);
});

test('중계는 요청을 기다리지 않고 새 묶음을 밀어 주며 끊긴 연결을 이어받는다',async t=>{
  const {post,create,env}=await browserSite();
  env.DB=relayDatabase();
  t.after(()=>env.DB.close());
  const host=await (await post(await create())).json();
  const relay='04'+'fe'.repeat(64);
  const {id}=await (await post({action:'offer',room:host.room,relay})).json();
  const {ticket}=await (await post({...host,action:'answer',id,relay})).json();
  const open=(ticket,role)=>{
    const socket=new EventTarget(), got=[];
    socket.close=code=>{ socket.code=code; };
    socket.send=data=>{ const view=new DataView(data.buffer); got.push([view.getUint32(0),view.getUint32(4),data.length-8]); };
    serveRelay(socket,env);
    t.after(()=>socket.dispatchEvent(new Event('close')));
    return {socket,got,send(seq,ack,size=28) {
      const body=new Uint8Array(25+(seq ? size : 0)), view=new DataView(body.buffer);
      body[0]=role;
      body.set(Buffer.from(ticket,'hex'),1);
      view.setUint32(17,seq);
      view.setUint32(21,ack);
      socket.dispatchEvent(new MessageEvent('message',{data:body.buffer}));
    }};
  };
  const until=async check=>{
    for (let i=0;i<100 && !check();i++) await new Promise(resolve=>setTimeout(resolve,10));
    assert.ok(check());
  };
  const wall=open(ticket,1), phone=open(id,0);
  wall.send(0,0);
  phone.send(0,0);
  await until(()=>phone.got.length);
  // The phone asks once and still receives every later packet.
  for (let seq=1;seq<=3;seq++) {
    wall.send(seq,0,28+seq);
    await until(()=>phone.got.some(([n,,size])=>n===seq && size===28+seq));
  }
  // A phone that stops confirming is not flooded.
  for (let seq=4;seq<=16;seq++) {
    wall.send(seq,0);
    await new Promise(resolve=>setTimeout(resolve,70));
  }
  assert.equal(phone.got.filter(([,,size])=>size).length,10);
  phone.send(1,10);
  await until(()=>phone.got.at(-1)[0]===16 && wall.got.some(([seq,ack])=>seq===1 && ack===10));
  // A confirmation must not replace a message still waiting for a busy database.
  wall.send(17,0);
  wall.send(18,0);
  wall.send(0,1);
  await until(()=>phone.got.at(-1)[0]===18);
  phone.socket.dispatchEvent(new Event('close'));
  wall.send(19,1);
  const next=open(id,0);
  next.send(1,18);
  await until(()=>next.got.some(([seq,,size])=>seq===19 && size));
  assert.equal(wall.socket.code,undefined);
  assert.equal((await post({...host,action:'end'})).status,200);
  await until(()=>next.socket.code===4410);
});
