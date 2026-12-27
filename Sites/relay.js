// The invitation server only exchanges public keys. Each tab keeps its private
// key for this connection. The reconnect token travels inside the first packet.
const encode = new TextEncoder(), decode = new TextDecoder();
const bytes = hex=>Uint8Array.from(hex.match(/../g),s=>parseInt(s,16));
const hex = raw=>Array.from(new Uint8Array(raw),n=>n.toString(16).padStart(2,'0')).join('');
const curve = {name:'ECDH',namedCurve:'P-256'};

export async function prepareRelay() {
  const pair = await crypto.subtle.generateKey(curve,false,['deriveKey']);
  return {
    publicKey:hex(await crypto.subtle.exportKey('raw',pair.publicKey)),
    async connect(remote,ticket,host) {
      if (!/^04[a-f0-9]{128}$/.test(remote) || !/^[a-f0-9]{32}$/.test(ticket)) throw Error('Invalid relay');
      const peer = await crypto.subtle.importKey('raw',bytes(remote),curve,false,[]);
      const key = await crypto.subtle.deriveKey({name:'ECDH',public:peer},pair.privateKey,
        {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
      return channel(key,bytes(ticket),host);
    }
  };
}

// Use only this site's existing free relay. An upgrade can be unavailable
// on managed hosting or blocked by a network. Retry the identical encrypted
// packet over HTTPS so an interrupted send cannot duplicate a game action.
function relayTransport() {
  let ws, pending, waiting=false, http=false;
  function complete(result) {
    waiting=false;
    const resolve=pending;
    pending=null;
    resolve?.(result);
  }
  function disconnect() {
    const socket=ws;
    ws=null;
    complete(null);
    socket?.close();
  }
  function request(body) {
    return new Promise(resolve=>{
      // Browsers serialize some same-origin upgrades on a 150-seat host.
      // An explicit refusal still goes straight to the same-site HTTP path.
      const timeout=setTimeout(disconnect,ws ? 4200 : 9000);
      pending=result=>{ clearTimeout(timeout); resolve(result); };
      function send() {
        if (!ws) return;
        waiting=!!(body[0]&2);
        try { ws.send(body); } catch { disconnect(); }
      }
      if (ws) return send();
      const url=new URL('/api/relay',location.origin);
      url.protocol=location.protocol==='https:' ? 'wss:' : 'ws:';
      try {
        const socket=ws=new WebSocket(url);
        socket.binaryType='arraybuffer';
        socket.onopen=send;
        socket.onmessage=({data})=>{
          if (socket!==ws) return;
          if (data instanceof ArrayBuffer && data.byteLength>=8) complete(data);
          else disconnect();
        };
        socket.onclose=({code})=>{
          if (socket!==ws) return;
          ws=null;
          if (code===4410 || code===4503) complete(code-4000);
          else { http=true; complete(null); }
        };
      } catch { disconnect(); }
    });
  }
  let closed=false;
  return {
    get type() { return http ? 'https' : 'wss'; },
    wake() {
      if (!waiting || !ws) return;
      waiting=false;
      try { ws.send(new Uint8Array(0)); } catch { disconnect(); }
    },
    close() { closed=true; disconnect(); },
    async exchange(body) {
      if (!http) {
        const result=await request(body);
        if (result!==null) return result;
        http=true;
      }
      if (closed) return 410;
      const response=await fetch('/api/relay',{method:'POST',headers:{'content-type':'application/octet-stream'},
        body,redirect:'error',signal:AbortSignal.timeout(4000)});
      if (response.status===410 || response.status===503) return response.status;
      if (!response.ok) throw Error('Relay offline');
      return response.arrayBuffer();
    }
  };
}

// The high bit of the length distinguishes text from binary.
function channel(key,ticket,host) {
  const role = host ? 1 : 0;
  const limit = host ? 131072 : 16384;
  const queue = [];
  const transport=relayTransport();
  let idle=0;
  let seq = 0, received = 0, confirmed = 0, pending, timer, failures = 0;
  const pipe = {
    readyState:'open',bufferedAmount:0,
    get transport() { return transport.type; },
    send(data) {
      if (pipe.readyState!=='open') throw Error('Closed relay');
      const text = typeof data==='string';
      const body = text ? encode.encode(data) : new Uint8Array(data);
      if (body.length+32>limit || pipe.bufferedAmount+body.length>limit*2) throw Error('Relay full');
      queue.push({text,body});
      pipe.bufferedAmount += body.length+4;
      if (!pending && queue.length===1) {
        transport.wake();
        if (timer && !failures) {
          clearTimeout(timer);
          timer=setTimeout(exchange,0);
        }
      }
    },
    close() {
      if (pipe.readyState!=='open') return;
      pipe.readyState = 'closing';
      if (!queue.length && !pending) stop();
    }
  };
  function stop(code) {
    if (pipe.readyState==='closed') return;
    clearTimeout(timer);
    pipe.readyState = 'closed';
    transport.close();
    pipe.onclose?.({code});
  }
  function params(iv,side,number) {
    return {name:'AES-GCM',iv,additionalData:encode.encode(side+':'+number)};
  }
  async function pack() {
    let length=0, count=0;
    for (const {body} of queue) {
      if (length+body.length+32>limit) break;
      length+=body.length+4;
      count++;
    }
    const raw = new Uint8Array(length), view = new DataView(raw.buffer);
    let offset=0;
    for (const {body,text} of queue.splice(0,count)) {
      view.setUint32(offset,body.length | (text ? 0x80000000 : 0));
      raw.set(body,offset+4);
      offset+=body.length+4;
    }
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const cipher=await crypto.subtle.encrypt(params(iv,role,++seq),key,raw);
    const packet=new Uint8Array(12+cipher.byteLength);
    packet.set(iv);
    packet.set(new Uint8Array(cipher),12);
    return {packet,length,started:Date.now(),stored:false};
  }
  async function deliver(packet,number) {
    if (number!==received+1 || packet.byteLength<28) throw Error('Out of order');
    const raw = await crypto.subtle.decrypt(params(packet.slice(0,12),1-role,number),key,packet.slice(12));
    const view = new DataView(raw);
    received=number;
    for (let i=0;i<raw.byteLength && pipe.readyState==='open';) {
      const header=view.getUint32(i);
      const end=i+4+(header & 0x7fffffff);
      if (end>raw.byteLength) throw Error('Bad packet');
      const body=raw.slice(i+4,end);
      pipe.onmessage?.({data:header>>>31 ? decode.decode(body) : body});
      i=end;
    }
  }
  async function exchange() {
    timer=null;
    const start=Date.now();
    try {
      if (pending && start-pending.started>12000) return stop();
      if (!pending && queue.length) pending=await pack();
      const packet=pending && !pending.stored ? pending.packet : null;
      const body=new Uint8Array(25+(packet?.length || 0)), view=new DataView(body.buffer);
      // Idle polls only read. Write when sending or acknowledging a new packet.
      view.setUint8(0,role | (!packet && confirmed===received ? 2 : 0));
      body.set(ticket,1);
      view.setUint32(17,packet ? seq : 0);
      view.setUint32(21,received);
      if (packet) body.set(packet,25);
      const reply=await transport.exchange(body);
      if (pipe.readyState==='closed') return;
      if (typeof reply==='number') return stop(reply);
      const header=new DataView(reply);
      const other=header.getUint32(0), ack=header.getUint32(4);
      confirmed=received;
      if (pending) {
        pending.stored=true;
        if (ack===seq) {
          pipe.bufferedAmount-=pending.length;
          pending=null;
          if (!pipe.bufferedAmount) pipe.onbufferedamountlow?.();
        }
      }
      idle=other>received || pending || packet ? 0 : Math.min(idle+1,6);
      if (other>received) await deliver(reply.slice(8),other);
      failures=0;
    } catch {
      if (++failures>=3) return stop();
    }
    if (pipe.readyState==='closed') return;
    if (pipe.readyState==='closing' && !pending && !queue.length) return stop();
    const sendNow=!pending && queue.length;
    const delay=sendNow ? 0 : transport.type==='wss' ? 12 :
      Math.max(0,180+Math.max(0,idle-2)*80-(Date.now()-start));
    timer=setTimeout(exchange,failures ? 350 : delay);
  }
  timer=setTimeout(exchange,0);
  return pipe;
}
