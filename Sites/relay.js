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

// The high bit of the length distinguishes text from binary.
// Messages are numbered. Every packet carries all messages the other side has not
// confirmed yet, so a newer packet can replace an older one without losing anything.
function channel(key,ticket,host) {
  const role = host ? 1 : 0;
  const limit = host ? 131072 : 16384;
  const unacked = [];
  let seq=0, received=0, confirmed=0, sent=0;
  let ws, http=false, failures=0, idle=0, heard=0, posted=0, progress=0;
  let timer, due=Infinity, opened=0, posting=false, again=false, inbox=Promise.resolve();
  const pipe = {
    readyState:'open',bufferedAmount:0,
    get transport() { return http ? 'https' : 'wss'; },
    send(data) {
      if (pipe.readyState!=='open') throw Error('Closed relay');
      const text = typeof data==='string';
      const body = text ? encode.encode(data) : new Uint8Array(data);
      if (body.length+32>limit || pipe.bufferedAmount+body.length>limit*2) throw Error('Relay full');
      if (!unacked.length) progress=Date.now();
      unacked.push({number:++seq,text,body});
      pipe.bufferedAmount += body.length+4;
      // Messages created together leave together.
      schedule(0);
    },
    close() {
      if (pipe.readyState!=='open') return;
      pipe.readyState = 'closing';
      // Confirm the last message before leaving.
      schedule(0);
    }
  };
  function stop(code) {
    if (pipe.readyState==='closed') return;
    clearTimeout(timer);
    clearInterval(pulse);
    pipe.readyState = 'closed';
    ws?.close();
    pipe.onclose?.({code});
  }
  function schedule(ms) {
    const at=Date.now()+ms;
    if (due<=at) return;
    due=at;
    clearTimeout(timer);
    const run=()=>{
      if (due!==at) return;
      due=Infinity;
      post();
    };
    // A host drawing a crowded wall runs timers late. Never wait behind a frame.
    if (ms) timer=setTimeout(run,ms);
    else queueMicrotask(run);
  }
  function params(iv,side,number) {
    return {name:'AES-GCM',iv,additionalData:encode.encode(side+':'+number)};
  }
  async function pack() {
    let length=0, count=0;
    for (const {body} of unacked) {
      if (length+body.length+32>limit) break;
      length+=body.length+4;
      count++;
    }
    // An HTTPS poll or an ACK has no new message to carry.
    const last=count ? unacked[count-1].number : 0;
    const packet=last>sent;
    const body=new Uint8Array(25+(packet ? length+28 : 0)), view=new DataView(body.buffer);
    view.setUint8(0,role | (http && !packet && confirmed===received ? 2 : 0));
    body.set(ticket,1);
    view.setUint32(21,received);
    if (!packet) return {body,ack:received};
    view.setUint32(17,last);
    const raw = new Uint8Array(length), parts = new DataView(raw.buffer);
    let offset=0;
    for (const {body,text} of unacked.slice(0,count)) {
      parts.setUint32(offset,body.length | (text ? 0x80000000 : 0));
      raw.set(body,offset+4);
      offset+=body.length+4;
    }
    const iv=crypto.getRandomValues(new Uint8Array(12));
    body.set(iv,25);
    body.set(new Uint8Array(await crypto.subtle.encrypt(params(iv,role,last),key,raw)),37);
    return {body,last,ack:view.getUint32(21)};
  }
  async function accept(reply) {
    if (pipe.readyState==='closed') return;
    const header=new DataView(reply);
    const number=header.getUint32(0), ack=header.getUint32(4);
    failures=0;
    if (unacked[0]?.number<=ack) {
      while (unacked[0]?.number<=ack) pipe.bufferedAmount-=unacked.shift().body.length+4;
      progress=Date.now();
      if (!pipe.bufferedAmount) pipe.onbufferedamountlow?.();
      // A packet that was full may have left messages behind.
      if (unacked.length && seq>sent) schedule(0);
    }
    if (number<=received) return;
    if (reply.byteLength<36) throw Error('Bad packet');
    const raw=await crypto.subtle.decrypt(params(reply.slice(8,20),1-role,number),key,reply.slice(20));
    const view=new DataView(raw), items=[];
    for (let i=0;i<raw.byteLength;) {
      const head=view.getUint32(i), end=i+4+(head & 0x7fffffff);
      if (end>raw.byteLength) throw Error('Bad packet');
      items.push([head>>>31,raw.slice(i+4,end)]);
      i=end;
    }
    const fresh=number-received;
    if (fresh>items.length) throw Error('Missing message');
    received=number;
    idle=0;
    // Confirm a few frames at once. The host repeats them until then.
    if (!http) schedule(200);
    for (const [text,body] of items.slice(-fresh)) {
      if (pipe.readyState!=='open') break;
      pipe.onmessage?.({data:text ? decode.decode(body) : body});
    }
  }
  // Replies can overlap while a socket is replaced. Decrypt them one at a time.
  function take(reply) {
    inbox=inbox.then(()=>accept(reply)).catch(lost);
    return inbox;
  }
  function lost() {
    if (pipe.readyState==='closed') return;
    if (++failures>=5) return stop();
    const socket=ws;
    ws=null;
    socket?.close();
    // The next packet repeats everything unconfirmed.
    sent=unacked.length ? unacked[0].number-1 : seq;
    if (http) schedule(350);
    else setTimeout(connect,failures>1 ? 350 : 0);
  }
  function toHttp() {
    if (http || pipe.readyState==='closed') return;
    http=true;
    ws=null;
    sent=unacked.length ? unacked[0].number-1 : seq;
    schedule(0);
  }

  // Hosting limits database calls per socket. Open the next one before leaving the old one.
  function connect() {
    if (pipe.readyState==='closed' || http) return;
    const old=ws;
    let socket, answered=false;
    const url=new URL('/api/relay',location.origin);
    url.protocol=location.protocol==='https:' ? 'wss:' : 'ws:';
    try { socket=new WebSocket(url); } catch { return toHttp(); }
    socket.binaryType='arraybuffer';
    // Browsers serialize some same-origin upgrades on a 150-seat host.
    const timeout=setTimeout(()=>socket.close(),9000);
    socket.onopen=()=>{
      if (pipe.readyState==='closed') return socket.close();
      ws=socket;
      opened=Date.now();
      sent=unacked.length ? unacked[0].number-1 : seq;
      schedule(0);
    };
    socket.onmessage=({data})=>{
      if (!answered) {
        answered=true;
        clearTimeout(timeout);
        old?.close();
      }
      heard=Date.now();
      take(data);
    };
    socket.onclose=({code})=>{
      clearTimeout(timeout);
      if (pipe.readyState==='closed') return;
      if (code===4410 || code===4503) return stop(code-4000);
      // A refused upgrade goes to the same-site HTTPS path. A working socket is replaced.
      if (ws && ws!==socket) return;
      if (!answered && (!heard || failures>1)) return toHttp();
      lost();
    };
  }
  async function post() {
    if (posting) { again=true; return; }
    if (pipe.readyState==='closed' || (!http && ws?.readyState!==1)) return;
    posting=true;
    let result;
    try {
      const {body,last,ack}=await pack();
      // The socket can be replaced while the packet is encrypted.
      if (pipe.readyState==='closed' || (!http && ws?.readyState!==1)) return;
      posted=Date.now();
      if (http) {
        const response=await fetch('/api/relay',{method:'POST',headers:{'content-type':'application/octet-stream'},
          body,redirect:'error',signal:AbortSignal.timeout(4000)});
        if (response.status===410 || response.status===503) return stop(response.status);
        if (!response.ok) throw Error('Relay offline');
        result=await response.arrayBuffer();
      } else ws.send(body);
      confirmed=ack;
      if (last) { sent=last; idle=0; }
      if (http) {
        await take(result);
        idle=Math.min(idle+1,6);
        schedule(seq>sent ? 0 : Math.max(0,180+Math.max(0,idle-2)*80-(Date.now()-posted)));
      }
    } catch { lost(); }
    finally {
      posting=false;
      if (again) { again=false; schedule(0); }
      if (pipe.readyState==='closing' && !unacked.length) stop();
    }
  }
  const pulse=setInterval(()=>{
    const now=Date.now();
    if (unacked.length && now-progress>12000) return stop();
    if (pipe.readyState==='closing' && !unacked.length) return stop();
    if (http || !ws) return;
    if (now-heard>8000 && now-opened>8000) return lost();
    if (now-opened>30000) { opened=now; connect(); }
    // Keep the room lease alive while nothing else is sent.
    if (now-posted>2000) schedule(0);
  },500);
  connect();
  return pipe;
}
