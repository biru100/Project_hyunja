// One signed PC announcement. In rooms mode the PC resolves all room links. No participant data.
const key = 'current-match.json';
const ttl = 30_000;
const headers = {'cache-control':'no-store', 'referrer-policy':'no-referrer',
  'x-content-type-options':'nosniff'};
const empty = status => new Response(null, {status,headers});
const hexBytes = hex => Uint8Array.from(hex.match(/../g), byte => parseInt(byte,16));

function allowed(url, origin) {
  if (typeof url !== 'string' || url.length > 512) return false;
  try {
    const target = new URL(url);
    return target.protocol === 'https:' && url === target.origin + target.pathname &&
      /^\/join\/[a-f0-9]{24}$/.test(target.pathname) &&
      (/^[a-z0-9-]+\.trycloudflare\.com$/.test(target.host) || target.origin === origin);
  } catch { return false; }
}

async function update(request, env) {
  const signature = request.headers.get('x-arena-signature') || '';
  if (!/^[a-f0-9]{128}$/.test(signature) || !/^04[a-f0-9]{128}$/.test(env.ARENA_PUBLIC_KEY)) return empty(403);
  if (Number(request.headers.get('content-length') || Infinity) > 1024) return empty(413);
  const raw = await request.text();
  const publicKey = await crypto.subtle.importKey('raw',hexBytes(env.ARENA_PUBLIC_KEY),
    {name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  const verified = await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},publicKey,
    hexBytes(signature),new TextEncoder().encode(raw));
  if (!verified) return empty(403);
  let data;
  try { data = JSON.parse(raw); } catch { return empty(400); }
  const {start,seq,url,mode,signedAt} = data || {};
  const gated = data?.protected === true;
  const now = Date.now();
  if (![start,seq,signedAt].every(Number.isSafeInteger) || start <= 0 || start > signedAt ||
      seq < 1 || Math.abs(now-signedAt) > ttl ||
      !['join','watch','full','result','offline','standby','rooms'].includes(mode) ||
      (data.protected !== undefined && typeof data.protected !== 'boolean') ||
      (['standby','rooms'].includes(mode) && data.admin !== true) ||
      (data.admin && mode !== 'offline' && !/^[a-f0-9]{64}$/.test(data.grant || '')) || !allowed(url,env.ARENA_ORIGIN)) return empty(400);
  // A delayed heartbeat or shutdown must never replace a newer session.
  for (let attempt = 0; attempt < 3; attempt++) {
    const item = await env.BUCKET.get(key);
    const prev = item && await item.json();
    if (prev && (prev.start > start || (prev.start === start && prev.seq >= seq))) return empty(409);
    // Probe the signed public URL from the Site, independently of the host PC's DNS.
    if (mode !== 'offline' && (!prev || prev.url !== url || prev.expires <= now ||
        !!prev.protected !== gated ||
        (['rooms','standby'].includes(prev.mode) !== ['rooms','standby'].includes(mode)))) {
      try {
        const standby = mode === 'standby' || mode === 'rooms';
        const page = await fetch(standby ? new URL('/host-ready',url).href : url,{redirect:'error',signal:AbortSignal.timeout(3000)});
        const body = await page.text();
        const marker = gated ? 'id="entryCode"' : 'id="nickname"';
        if (!page.ok || (standby ? body !== 'ready' : !body.includes(marker))) return empty(503);
      } catch { return empty(503); }
    }
    const onlyIf = item ? {etagMatches:item.etag} : {etagDoesNotMatch:'*'};
    // The PC holds the actual entry code. The announcement stores only the gate flag.
    const state = {start,seq,protected:gated,url:mode === 'offline' ? null : url,mode,
      grant:data.admin === true && mode !== 'offline' ? data.grant : null,expires:now + ttl};
    if (await env.BUCKET.put(key,JSON.stringify(state),{onlyIf})) return empty(204);
  }
  return empty(409);
}

async function activeHost(env) {
  const item = await env.BUCKET.get(key);
  const match = item && await item.json();
  if (match?.grant && match.expires > Date.now() && allowed(match.url,env.ARENA_ORIGIN)) return match;
}

function relay(match,delegated,payload,extra) {
  return fetch(new URL(delegated?'/host-session':'/host',match.url).href,{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+match.grant,...extra},
    body:JSON.stringify(payload)
  });
}

// Web and portable hosts never consult the managed PC announcement. The Site
// secret contains only a salt and a room-specific key, not the operator tag.
const encode = text=>new TextEncoder().encode(text);
const hex = data=>Array.from(new Uint8Array(data),byte=>byte.toString(16).padStart(2,'0')).join('');
const accessRecord = value=>typeof value?.salt==='string' && /^[a-f0-9]{32}$/.test(value.salt) &&
  typeof value.key==='string' && /^[a-f0-9]{64}$/.test(value.key);

// Keep owner rotations private even in storage. Reinstalling a new Site secret
// with a fresh salt starts a new generation, independent of old rotations.
async function wrappingKey(initial) {
  const raw = await crypto.subtle.digest('SHA-256',encode('hyunja:wrap:v1:'+initial.key));
  return crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
}

async function roomAccess(env,action) {
  const initial = JSON.parse(env.ARENA_ROOM_ACCESS || 'null');
  if (!accessRecord(initial)) return empty(503);
  const path = 'room-access/'+initial.salt;
  for (let i=0;i<4;i++) {
    const item = await env.BUCKET.get(path);
    const state = item ? await item.json() : {};
    const result = await action(state,initial);
    if (result.readOnly) return result.response;
    const onlyIf = item ? {etagMatches:item.etag} : {etagDoesNotMatch:'*'};
    if (await env.BUCKET.put(path,JSON.stringify(state),{onlyIf})) return result.response;
  }
  return empty(429);
}

async function rotateAccess(env,{salt,key}) {
  return roomAccess(env,async (state,initial)=>{
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const box = await crypto.subtle.encrypt({name:'AES-GCM',iv},await wrappingKey(initial),encode(JSON.stringify({salt,key})));
    state.rotation = {iv:hex(iv),box:hex(box)};
    state.failures = [];
    state.used = [];
    return {response:empty(204)};
  });
}

async function verifyHost(request,env,body,path) {
  const {action,nonce,proof} = body;
  const challenge = action==='challenge';
  if (!challenge && (typeof nonce!=='string' || !/^\d{13}-[a-f0-9]{32}$/.test(nonce) ||
      typeof proof!=='string' || !/^[a-f0-9]{64}$/.test(proof))) return empty(400);
  try {
    return await roomAccess(env,async (state,initial)=>{
      let record = initial;
      if (state.rotation) {
        const {iv,box} = state.rotation;
        const raw = await crypto.subtle.decrypt({name:'AES-GCM',iv:hexBytes(iv)},await wrappingKey(initial),hexBytes(box));
        record = JSON.parse(new TextDecoder().decode(raw));
        if (!accessRecord(record)) throw Error();
      }
      const now = Date.now();
      if (challenge) return {readOnly:true,response:Response.json({salt:record.salt,nonce:now+'-'+newId()},{headers})};
      const issued = Number(nonce.slice(0,13));
      const used = (state.used || []).filter(id=>Number(id.slice(0,13))+60000>now);
      if (issued>now+5000 || issued+60000<=now || used.includes(nonce)) return {readOnly:true,response:empty(409)};
      const source = hex(await crypto.subtle.digest('SHA-256',encode(request.headers.get('cf-connecting-ip') || 'unknown')));
      if (!(state.until>now)) { state.until=now+60000; state.failures=[]; }
      const failures = state.failures;
      if (failures.length>=15 || failures.filter(id=>id===source).length>=5 || used.length>=256)
        return {readOnly:true,response:empty(429)};
      const key = await crypto.subtle.importKey('raw',hexBytes(record.key),{name:'HMAC',hash:'SHA-256'},false,['verify']);
      const ok = await crypto.subtle.verify('HMAC',key,hexBytes(proof),encode(path+':'+nonce));
      // A conditional write consumes each valid proof once across Worker instances.
      if (ok) used.push(nonce);
      else failures.push(source);
      state.used = used;
      return {response:empty(ok ? 204 : 401)};
    });
  } catch { return empty(502); }
}

// Only the signed PC endpoint can receive host requests. Never persist the roster in R2.
async function manage(request,env) {
  if (request.method !== 'POST') return empty(405);
  if (request.headers.get('origin') !== new URL(request.url).origin ||
      request.headers.get('content-type') !== 'application/json') return empty(403);
  // Sites Dispatch authenticates visitors. Never trust an email or role from the JSON payload.
  const uid = request.headers.get('oai-authenticated-user-id');
  const email = request.headers.get('oai-authenticated-user-email');
  const owner=!!(uid && email && env.ARENA_OWNER_EMAIL && email.toLowerCase()===env.ARENA_OWNER_EMAIL);
  const token=request.headers.get('x-arena-session');
  if (token!==null && !/^[0-9a-f]{64}$/.test(token)) return empty(401);
  const size = Number(request.headers.get('content-length') || Infinity);
  if (size>768) return empty(413);
  let input;
  try { input = await request.json(); } catch { return empty(400); }
  const {action,round,required,playerId} = input || {};
  const login=action==='login', logout=action==='logout';
  const delegated=login || token!==null;
  const begin=action==='beginReset', reset=action==='resetPassword';
  const change=action==='changePassword'||begin||reset;
  const rotate=change && !begin && !!env.ARENA_ROOM_ACCESS;
  if (!rotate && size>512) return empty(413);
  if (!owner && !delegated) return empty(uid && email ? 403 : 401);
  if (logout && !token) return empty(401);
  const payload = {action};
  if (change) {
    if (!owner || delegated) return empty(403);
    if (rotate && !accessRecord(input.roomAccess)) return empty(400);
    if (begin || reset) {
      // Bind both steps to the Site-verified identity. Ignore any owner in the body.
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(uid));
      payload.owner=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
      if (reset) {
        if (typeof input.ticket!=='string'||!/^[0-9a-f]{64}$/.test(input.ticket)) return empty(400);
        payload.ticket=input.ticket;
      }
    }
    for (const name of begin ? [] : reset ? ['next'] : ['current','next']) {
      const value=input[name];
      if (typeof value!=='string' || !value || new TextEncoder().encode(value).length>128) return empty(400);
      payload[name]=value;
    }
  } else if (login) {
    if (token || typeof input.password!=='string' || !input.password || new TextEncoder().encode(input.password).length>128) return empty(400);
    payload.password=input.password;
  } else if (!['status','open','start','startWithBots','next','close','kick','logout'].includes(action)) return empty(400);
  if (!change && !login && !logout && action !== 'status') {
    if (typeof round !== 'string' || !round || round.length>100) return empty(400);
    payload.round = round;
    if (action === 'open' || action === 'next') {
      if (!Number.isInteger(required) || required < 2 || required > 150) return empty(400);
      payload.required = required;
    } else if (action === 'startWithBots' && input.target !== undefined) {
      if (!Number.isInteger(input.target) || input.target < 2 || input.target > 150) return empty(400);
      payload.target = input.target;
    } else if (action === 'kick') {
      if (!Number.isSafeInteger(playerId) || playerId <= 0) return empty(400);
      payload.playerId = playerId;
    }
  }
  const match = await activeHost(env);
  if (!match) return empty(503);
  try {
    // Delegate traffic always goes to a separate authenticated endpoint. Never
    // forward browser-supplied destinations, identity or relay credentials.
    const extra={};
    const roomKey = request.headers.get('x-arena-room-key');
    if (roomKey !== null && !/^[a-f0-9]{64}$/.test(roomKey)) return empty(400);
    if (roomKey && !login && !logout && !change) extra['X-Arena-Room-Key']=roomKey;
    if (token) extra['X-Arena-Session']=token;
    if (login) extra['X-Arena-Source']=request.headers.get('cf-connecting-ip') || 'unknown';
    const upstream = await relay(match,delegated,payload,extra);
    if (begin && upstream.status===200) {
      const {ticket}=await upstream.json();
      return typeof ticket==='string' && /^[a-f0-9]{64}$/.test(ticket) ? Response.json({ticket},{headers}) : empty(502);
    }
    if (rotate && upstream.status===204) return await rotateAccess(env,input.roomAccess);
    if (change) return empty([204,400,409,422,429,503].includes(upstream.status) ? upstream.status : 502);
    if (logout && upstream.status===204) return empty(204);
    if (delegated && [401,429,503].includes(upstream.status)) return empty(upstream.status);
    if (upstream.status !== 200) return empty([400,409,429].includes(upstream.status) ? upstream.status : 502);
    const state = await upstream.json();
    if (login) return /^[a-f0-9]{64}$/.test(state?.token) ? Response.json({token:state.token},{headers}) : empty(502);
    if (typeof state.round !== 'string' || !Array.isArray(state.roster)) return empty(502);
    if (state.wallUrl && !state.wallUrl.startsWith(new URL(match.url).origin+'/watch/')) delete state.wallUrl;
    if (state.phase === 'standby' || state.phase === 'finished') delete state.entryCode;
    state.canChangePassword=owner && !delegated;
    return Response.json(state,{headers});
  } catch { return empty(502); }
}

export async function handle(request,env,assets) {
  const path = new URL(request.url).pathname;
  if (path === '/api/relay') return exchange(request,env);
  if (path === '/api/rtc' || path === '/api/host-access') return signal(request,env,path);
  if (path === '/api/admin') return manage(request,env);
  if (path === '/api/match' && request.method === 'PUT') return update(request,env);
  if (request.method !== 'GET' && request.method !== 'HEAD') return empty(405);
  const room = /^\/room\/(?:[1-9]\d{7}|[a-f0-9]{24})$/.test(path);
  if (room || path === '/api/match' || path === '/join') {
    const item = await env.BUCKET.get(key);
    const match = item && await item.json();
    const live = match && match.mode !== 'standby' && match.expires > Date.now() && allowed(match.url,env.ARENA_ORIGIN);
    if (room || (path === '/join' && live && match.mode === 'rooms')) {
      const location = room && live && match.mode === 'rooms' ? new URL(path,match.url).href : '/?closed';
      return new Response(null,{status:302,headers:{...headers,location}});
    }
    if (path === '/join') {
      return new Response(null,{status:302,headers:{...headers,location:live ? match.url : '/?closed'}});
    }
    return Response.json({mode:live ? match.mode : 'offline'},{headers});
  }
  if (!Object.hasOwn(assets,path)) return empty(404);
  const asset = assets[path];
  const [type,body,binary] = asset;
  if (path === '/HyunjaHost.exe') {
    return new Response(request.method === 'HEAD' ? null : imageBytes(asset), {
      headers:{...headers,'content-type':'application/octet-stream',
        'content-disposition':'attachment; filename="HyunjaHost.exe"'}
    });
  }
  if (path.startsWith('/arena/')) {
    // Public, credential-free subresources. Revalidate on deployment and preserve SRI bytes.
    return new Response(request.method === 'HEAD' ? null : binary ? imageBytes(asset) : body, {
      headers:{...headers,'content-type':type,'access-control-allow-origin':'*',
        'cache-control':'public, no-cache, no-transform'}
    });
  }
  const frameHosts = ['https://*.trycloudflare.com'];
  if (/^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/i.test(env.ARENA_ORIGIN))
    frameHosts.push(env.ARENA_ORIGIN);
  return new Response(request.method === 'HEAD' ? null : binary ? imageBytes(asset) : body, {
    headers:{...headers,...(path === '/admin' ? {'content-security-policy':"default-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; frame-src "+frameHosts.join(' ')+"; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"} : {}),
      ...(path === '/host' ? {'content-security-policy':"frame-ancestors 'none'; base-uri 'none'; form-action 'none'"} : {}),
      'content-type':type,'cache-control':path === '/admin' || path === '/host' ? 'no-store' : binary ? 'public,max-age=3600' : 'no-cache'}
  });
}

// Decode each image only once per Worker instance, even during a simultaneous join.
function imageBytes(asset) {
  if (typeof asset[1] === 'string') {
    const raw = atob(asset[1]);
    const bytes = new Uint8Array(raw.length);
    for (let i=0;i<raw.length;i++) bytes[i] = raw.charCodeAt(i);
    asset[1] = bytes;
  }
  return asset[1];
}

// Sites hosting is waived through Jan 31, 2027. Stop at midnight in Korea
// unless the published no-cost period is explicitly extended and reviewed.
// https://learn.chatgpt.com/docs/sites/usage-and-cost
const relayUntil = Date.parse('2027-02-01T00:00:00+09:00');
const canRelay = env => !!env.DB && Date.now() < relayUntil;

// Only an authenticated room host can accept a fallback connection. Store
// opaque, independent capabilities as digests, never the browser's player token.
const relayDigest = async value=>hex(await crypto.subtle.digest('SHA-256',encode(value)));
async function openRelay(db,room,id,now) {
  const ticket = newId();
  const [phone,host,group] = await Promise.all([id,ticket,room].map(relayDigest));
  await db.batch([
    db.prepare('DELETE FROM rtc_relay WHERE expires<=?').bind(now),
    db.prepare('INSERT INTO rtc_relay(phone,host,room,expires) VALUES(?,?,?,?)').bind(phone,host,group,now+30000)
  ]);
  return ticket;
}

// HTTPS is the fallback when a socket cannot open. A lost reply can safely
// repeat the same packet. A phone cannot extend a dead host's lease.
async function exchange(request,env) {
  if (request.headers.get('origin')!==new URL(request.url).origin) return empty(403);
  if (!canRelay(env)) return empty(503);
  if (request.method==='GET' && request.headers.get('upgrade')?.toLowerCase()==='websocket') {
    if (typeof WebSocketPair==='undefined') return empty(426);
    const [client,server]=Object.values(new WebSocketPair());
    server.binaryType='arraybuffer';
    server.accept();
    serveRelay(server,env);
    return new Response(null,{status:101,webSocket:client});
  }
  if (request.method!=='POST' || request.headers.get('content-type')!=='application/octet-stream') return empty(403);
  const size = Number(request.headers.get('content-length') || Infinity);
  if (size>131072+25) return empty(413);
  const buffer = await request.arrayBuffer();
  if (size!==buffer.byteLength) return empty(400);
  const result=await relayPacket(env,buffer);
  if (typeof result==='number') return empty(result);
  return new Response(result,{headers:{...headers,'content-type':'application/octet-stream'}});
}

// A Worker instance cannot own both ends of a room, so both sockets share a mailbox.
// Push new packets as soon as they appear instead of waiting for the reader to ask.
// Each side repeats unconfirmed messages, so only the newest packet matters.
export function serveRelay(server,env) {
  let ended=false, session, latest, writing=false, heard=Date.now(), written=0, queries=0;
  let sentSeq=0, sentAck=-1, sentAt=0, fresh=Date.now(), open=[];
  const close=code=>{
    if (ended) return;
    ended=true;
    clearTimeout(timeout);
    server.close(code);
  };
  const timeout=setTimeout(()=>close(4000),5000);
  server.addEventListener('close',()=>close(1000));
  server.addEventListener('error',()=>close(4000));
  server.addEventListener('message',({data})=>{
    if (ended) return;
    if (!canRelay(env)) return close(4503);
    const input=data instanceof ArrayBuffer && relayInput(data);
    if (!input || input.readOnly) return close(4400);
    if (session && (session.id!==input.id || session.role!==input.role)) return close(4403);
    heard=Date.now();
    // A bare confirmation must not replace a message still waiting to be stored.
    latest=input.seq || !latest ? input : {...latest,ack:input.ack};
    // Packets the browser has taken no longer count against the push window.
    open=open.filter(seq=>seq>input.ack);
    if (!session) {
      clearTimeout(timeout);
      session=input;
      sentSeq=input.ack;
      watch().catch(()=>close(4000));
    }
    if (!writing) write().catch(()=>close(4000));
  });
  function push(row) {
    if (ended) return;
    if (!canRelay(env)) return close(4503);
    if (!row) return close(4410);
    const now=Date.now();
    // A phone on a slow link skips to the newest packet once it catches up.
    const next=row.seq>sentSeq && open.length<10;
    if (row.seq>sentSeq) fresh=now;
    if (!next && row.ack<=sentAck && now-sentAt<1000) return;
    if (next) { sentSeq=row.seq; open.push(row.seq); }
    sentAck=Math.max(sentAck,row.ack);
    sentAt=now;
    server.send(relayReply({...row,seq:sentSeq,ack:sentAck,packet:next ? row.packet : null}));
  }
  async function write() {
    writing=true;
    while (latest && !ended) {
      const input=latest;
      latest=null;
      queries++;
      const row=await relayWrite(env,input,sentSeq);
      written=Date.now();
      push(row);
    }
    writing=false;
  }
  async function watch() {
    while (!ended) {
      // Frames come every 100 ms. Rest after one, then look closely for the next.
      const quiet=Date.now()-fresh;
      await new Promise(resolve=>setTimeout(resolve,quiet<30 ? 50 : quiet<1000 ? 20 : 120));
      if (ended) return;
      // Browsers renew their socket before this. Hosting may cap one at 1,000 calls.
      if (Date.now()-heard>10000 || queries>950) return close(4000);
      // A busy host already reads the phone's packet with every frame it writes.
      if (session.role && (writing || Date.now()-written<130)) continue;
      queries++;
      push(await relayRead(env,session,sentSeq));
    }
  }
}

function relayInput(buffer) {
  const size=buffer.byteLength;
  if (size<25 || size>131072+25) return;
  const input = new DataView(buffer);
  const flags = input.getUint8(0), role = flags & 1, readOnly = flags & 2;
  const seq = input.getUint32(17), ack = input.getUint32(21);
  if (flags>3 || (readOnly && seq) || (!role && size>16384+25) || (seq ? size<25+28 : size!==25)) return;
  return {id:hex(buffer.slice(1,17)),role,readOnly,seq,ack,box:seq ? buffer.slice(25) : null};
}
const relayFields = (other,read) => `${other}_seq AS seq, ${other}_ack AS ack, CASE WHEN ${other}_seq>${read} THEN ${other}_box END AS packet`;
async function relayRead(env,{id,role},have) {
  const own = role ? 'host' : 'phone', other = role ? 'phone' : 'host';
  return env.DB.prepare(`SELECT ${relayFields(other,'?')} FROM rtc_relay WHERE ${own}=? AND expires>?`)
    .bind(have,await relayDigest(id),Date.now()).first();
}
async function relayWrite(env,{id,role,seq,ack,box},have) {
  const own = role ? 'host' : 'phone', other = role ? 'phone' : 'host';
  const now = Date.now();
  return env.DB.prepare(`UPDATE rtc_relay SET
    ${own}_box=CASE WHEN ${own}_seq<? THEN ? ELSE ${own}_box END,
    ${own}_seq=max(${own}_seq,?), ${own}_ack=max(${own}_ack,?)
    ${role ? ',expires=?' : ''}
    WHERE ${own}=? AND expires>? AND ?<=${other}_seq
    RETURNING ${relayFields(other,'?')}`).bind(seq,box,seq,ack,
      ...(role ? [now+30000] : []),await relayDigest(id),now,ack,have).first();
}
function relayReply(row) {
  const packet = new Uint8Array(row.packet || 0);
  const out = new Uint8Array(8+packet.length);
  const header = new DataView(out.buffer);
  header.setUint32(0,row.seq);
  header.setUint32(4,row.ack);
  out.set(packet,8);
  return out;
}
async function relayPacket(env,buffer) {
  const input=relayInput(buffer);
  if (!input) return 400;
  const row=await (input.readOnly ? relayRead(env,input,input.ack) : relayWrite(env,input,input.ack));
  if (!canRelay(env)) return 503;
  return row ? relayReply(row) : 410;
}

// Direct descriptions and public relay keys expire independently of the room.
const rtcId = /^[a-f0-9]{32}$/;
const newId = () => crypto.randomUUID().replaceAll('-','');
const liveFor = 60000;

async function signal(request,env,path) {
  const bucket = env.BUCKET;
  if (request.method !== 'POST' || request.headers.get('origin') !== new URL(request.url).origin ||
      request.headers.get('content-type') !== 'application/json') return empty(403);
  const size = Number(request.headers.get('content-length') || Infinity);
  if (size > 16384) return empty(413);
  const body = await request.json().catch(()=>null);
  if (!body || typeof body !== 'object') return empty(400);
  const {action,room,secret,id,sdp,relay,replaces} = body;
  const reply = value => Response.json(value,{headers});
  if (path === '/api/host-access' || action === 'create' || action === 'challenge') {
    if (size > 512) return empty(413);
    const verified = await verifyHost(request,env,body,path);
    if (path === '/api/host-access' || verified.status!==204) return verified;
    const room = newId(), secret = newId();
    await bucket.put('rtc/'+room,JSON.stringify({secret,until:Date.now()+liveFor}));
    return reply({room,secret});
  }
  const now = Date.now();
  if (typeof room !== 'string' || !rtcId.test(room)) return empty(400);
  const base = 'rtc/'+room;
  const record = await bucket.get(base);
  const lease = record && await record.json();
  if (!lease || lease.until < now) return empty(410);
  const offer = base+'/offer/', answer = base+'/answer/';
  const valid = typeof sdp === 'string' && sdp.startsWith('v=0') && sdp.includes('m=application ') &&
    !/^m=(?!application )/m.test(sdp);
  const indirect = typeof relay==='string' && /^04[a-f0-9]{128}$/.test(relay);
  if (indirect && !canRelay(env)) return empty(503);
  const description = indirect ? {relay} : {sdp};
  if (action === 'offer' && (valid || indirect)) {
    if (indirect && typeof replaces==='string' && rtcId.test(replaces)) description.replaces = replaces;
    const id = newId();
    await bucket.put(offer+id,JSON.stringify({...description,until:now+30000}));
    return reply({id});
  }
  if (action === 'read' && typeof id==='string' && rtcId.test(id)) {
    const item = await bucket.get(answer+id);
    if (!item) return reply({});
    await bucket.delete(answer+id);
    const result = await item.json();
    if (result.relay && !canRelay(env)) return empty(503);
    return result.until > now ? reply(result.relay ? {relay:result.relay} : {sdp:result.sdp}) : empty(410);
  }
  if (secret !== lease.secret) return empty(403);
  if (action === 'poll') {
    if (lease.until-now < liveFor/2)
      await bucket.put(base,JSON.stringify({secret,until:now+liveFor}),{onlyIf:{etagMatches:record.etag}});
    // Skip offers already negotiating so one slow ICE exchange cannot block the queue.
    const pending = new Set(Array.isArray(body.pending) ? body.pending : []);
    const {objects} = await bucket.list({prefix:offer,limit:200});
    const batch = objects.filter(o=>!pending.has(o.key.slice(offer.length))).slice(0,24);
    const offers = await Promise.all(batch.map(async ({key})=>{
      const item = await bucket.get(key);
      if (!item) return;
      const data = await item.json();
      if (data.until > now) return {id:key.slice(offer.length),...(data.relay ?
        {relay:data.relay,replaces:data.replaces} : {sdp:data.sdp})};
      await bucket.delete(key);
    }));
    return reply(offers.filter(Boolean));
  }
  if (action === 'answer' && typeof id==='string' && rtcId.test(id) && (valid || indirect)) {
    const item = await bucket.get(offer+id);
    if (!item) return empty(410);
    const offered = await item.json();
    if (offered.until<=now || !!offered.relay!==indirect) return empty(410);
    const ticket = indirect && await openRelay(env.DB,room,id,now);
    await bucket.put(answer+id,JSON.stringify({...description,until:now+30000}));
    await bucket.delete(offer+id);
    return reply(ticket ? {ticket} : {});
  }
  if (action === 'end') {
    await bucket.delete(base);
    if (env.DB) await env.DB.prepare('DELETE FROM rtc_relay WHERE room=? OR expires<=?').bind(await relayDigest(room),now).run();
    const {objects} = await bucket.list({prefix:base+'/'});
    if (objects.length) await bucket.delete(objects.map(o=>o.key));
    return reply({});
  }
  return empty(400);
}
