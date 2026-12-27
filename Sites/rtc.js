// Loaded only by /host and /play. The fragment keeps the invite out of HTTP logs.
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
const unavailable = '중계 연결을 열지 못했습니다. 잠시 후 새로고침해 주세요.';
const relayOff = '직접 연결에 실패했고 무료 중계가 중단된 상태입니다. 다른 네트워크에서 다시 시도해 주세요.';
const unanswered = '방장 응답이 없습니다. 방장에게 새 방의 QR 코드를 요청해 주세요.';
const closed = '방이 닫혔습니다. 방장에게 새 QR 코드를 요청하세요.';
const randomId = () => crypto.randomUUID().replaceAll('-','');

async function signal(action,body={}) {
  const response = await fetch('/api/rtc',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({action,...body}),redirect:'error',keepalive:action==='end',signal:AbortSignal.timeout(8000)});
  if (!response.ok) {
    if (body.relay && response.status===503) throw Error(relayOff);
    if (action==='create' || action==='challenge') {
      if (response.status===401 || response.status===400) throw Error('비밀번호를 확인해 주세요.');
      if (response.status===429) throw Error('시도가 많습니다. 잠시 후 다시 시도해 주세요.');
      if (response.status===409) throw Error('확인 시간이 지났습니다. 비밀번호를 다시 입력해 주세요.');
      if (response.status===503) throw Error('방 만들기 비밀번호 설정을 확인해 주세요.');
      throw Error('방 만들기 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.');
    }
    throw Error(response.status===410 ? closed : '연결 서비스 오류');
  }
  return response.json();
}

function qrCode(url) {
  const {modules} = qrEncoder.create(url);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = (modules.size+8)*8;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle = 'black';
  for (let y=0;y<modules.size;y++) for (let x=0;x<modules.size;x++)
    if (modules.get(y,x)) ctx.fillRect((x+4)*8,(y+4)*8,8,8);
  return canvas.toDataURL().split(',')[1];
}

function connection() {
  return new RTCPeerConnection({iceServers:[{urls:'stun:stun.cloudflare.com:3478'}]});
}

async function describe(pc) {
  await pc.setLocalDescription(pc.remoteDescription ? await pc.createAnswer() : await pc.createOffer());
  if (pc.iceGatheringState !== 'complete') await Promise.race([
    new Promise(resolve=>pc.onicegatheringstatechange=()=>{
      if (pc.iceGatheringState==='complete') resolve();
    }), sleep(3500)
  ]);
  const sdp = pc.localDescription.sdp;
  if (!pc.remoteDescription && !/^a=candidate:/m.test(sdp)) throw Error('No ICE candidate');
  return sdp;
}

async function join(socket) {
  const room = location.hash.slice(1);
  if (!/^[a-f0-9]{32}$/.test(room)) return socket.fail(closed);
  const key = 'hyunja.peer.'+room;
  let token = randomId();
  try {
    token = localStorage.getItem(key) || token;
    localStorage.setItem(key,token);
  } catch {}
  let pc, channel, timer, directId, switching=false;
  const waiting = ()=>socket.readyState===0;
  socket.dispose = ()=>{
    clearTimeout(timer);
    pc?.close();
    channel?.close();
  };
  function connected(pipe,indirect) {
    if (!waiting() || switching!==indirect) return pipe.close();
    clearTimeout(timer);
    channel=pipe;
    socket.readyState=1;
    Object.defineProperty(socket,'transport',{get:()=>indirect ? pipe.transport : 'webrtc'});
    socket.send=data=>{ if (pipe.readyState==='open') pipe.send(data); };
    pipe.onclose=event=>event.code===410 ? socket.fail(closed) : event.code===503 ? socket.fail(relayOff) : socket.close();
    pipe.onmessage=({data})=>{
      if (socket.readyState!==1) return;
      const welcome=socket.negotiating;
      if (welcome) socket.negotiating=false;
      if (typeof data === 'string' && data.startsWith('close:')) {
        const code=Number(data.slice(6));
        return code===4005 ? socket.fail(closed) : socket.close(code);
      }
      socket.onmessage({data});
      if (welcome && indirect) {
        const status=document.getElementById('connection');
        if (status) status.textContent='무료 중계 연결됨';
      }
    };
    pipe.send(token);
  }
  async function answer(id,indirect) {
    while (waiting() && switching===indirect) {
      await sleep(750);
      if (!waiting() || switching!==indirect) return;
      const result=await signal('read',{room,id});
      if (result.sdp || result.relay) return result;
    }
  }
  async function fallback() {
    if (!waiting() || switching) return;
    switching=true;
    clearTimeout(timer);
    pc?.close();
    const status=document.getElementById('connection');
    if (status) status.textContent='무료 중계 연결 중';
    try {
      const {prepareRelay}=await import('/relay.js');
      const local=await prepareRelay();
      if (!waiting()) return;
      const {id}=await signal('offer',{room,relay:local.publicKey,replaces:directId});
      const response=await answer(id,true);
      if (waiting()) connected(await local.connect(response.relay,id,false),true);
    } catch (error) {
      if (waiting()) socket.fail([closed,relayOff].includes(error.message) ? error.message : unavailable);
    }
  }
  // Recheck the current network even if the previous join needed a relay.
  if (!globalThis.RTCPeerConnection) return fallback();
  try {
    pc=connection();
    const pipe=pc.createDataChannel(globalThis.battleFrame.protocol);
    pipe.binaryType='arraybuffer';
    pipe.onopen=()=>connected(pipe,false);
    pipe.onclose=fallback;
    const failed=()=>{
      if (switching || (pc.iceConnectionState!=='failed' && pc.connectionState!=='failed')) return;
      if (waiting()) fallback();
      else socket.close();
    };
    pc.onconnectionstatechange=pc.oniceconnectionstatechange=failed;
    const sdp=await describe(pc);
    if (!waiting() || switching) return;
    directId=(await signal('offer',{room,sdp})).id;
    if (!waiting() || switching) return;
    timer=setTimeout(fallback,8500);
    const response=await answer(directId,false);
    if (!waiting() || switching) return;
    if (!response.sdp || !/^a=candidate:/m.test(response.sdp)) return fallback();
    await pc.setRemoteDescription({type:'answer',sdp:response.sdp});
  } catch (error) {
    if (!waiting() || switching) return;
    if (error.message===closed) return socket.fail(closed);
    return fallback();
  }
}

async function createRoom(password) {
  const [{derive},challenge] = await Promise.all([import('/password.js'),signal('challenge')]);
  return signal('create',await derive(password,challenge));
}

function requestRoom(socket) {
  const dialog = document.createElement('dialog');
  dialog.id = 'roomAccess';
  dialog.setAttribute('aria-labelledby','accessTitle');
  dialog.innerHTML = `<form method="dialog" autocomplete="off">
    <h2 id="accessTitle">방 만들기</h2>
    <label for="hostPassword">방 만들기 비밀번호</label>
    <input id="hostPassword" type="password" autocomplete="off" maxlength="128" required autofocus>
    <p role="status">이 탭이 서버가 됩니다. 경기가 끝날 때까지 열어 두세요.</p>
    <div class="row"><a href="/">홈으로</a><button type="submit">방 만들기</button></div>
  </form>`;
  const input = dialog.querySelector('input');
  const button = dialog.querySelector('button');
  const message = dialog.querySelector('p');
  document.body.append(dialog);
  dialog.oncancel = event=>{
    event.preventDefault();
    location.replace('/');
  };
  socket.dispose = ()=>dialog.remove();
  dialog.showModal();
  return new Promise(resolve=>{
    dialog.onsubmit = async event=>{
      event.preventDefault();
      if (button.disabled) return;
      button.disabled = input.disabled = true;
      message.textContent = '비밀번호를 확인하고 있습니다.';
      const pending = createRoom(input.value);
      input.value = '';
      try {
        const lease = await pending;
        dialog.remove();
        resolve(lease);
      } catch (error) {
        button.disabled = input.disabled = false;
        message.textContent = error.name==='Error' ? error.message : '연결을 확인하고 다시 시도해 주세요.';
        input.focus();
      }
    };
  });
}

async function host(socket,lease) {
  const url = location.origin+'/play#'+lease.room;
  const qr = qrCode(url);
  const worker = new Worker('/src/rtc-worker.js',{type:'module'});
  const peers = new Map();
  const pending = new Set();
  socket.dispose = ()=>{
    for (const peer of peers.values()) peer.close(4005);
    worker.terminate();
    signal('end',lease).catch(()=>{});
  };
  if (socket.readyState===3) return socket.dispose();
  socket.send = data=>worker.postMessage({data});
  worker.onerror = ()=>socket.fail('방장 화면을 시작하지 못했습니다. 새로고침해 주세요.');
  worker.onmessage = ({data:{id,data,close,welcome}})=>{
    if (id) {
      const peer = peers.get(id);
      if (close) peer?.close(close);
      else peer?.send(data);
      return;
    }
    if (welcome) {
      socket.negotiating = false;
      socket.readyState = 1;
      data = JSON.stringify({...JSON.parse(data),url,qr});
    }
    if (socket.readyState===1) socket.onmessage({data});
  };
  socket.send('{"type":"open"}');

  async function accept({id,sdp,relay,replaces}) {
    // Release an abandoned ICE attempt before reserving the fallback seat.
    if (relay && replaces) peers.get(replaces)?.abandon();
    if (peers.has(id) || peers.size>=165) return;
    const timer = setTimeout(close,25000);
    let pc, channel, registered = false, slow = false;
    function close(code) {
      if (peers.get(id)?.close!==close) return;
      peers.delete(id);
      clearTimeout(timer);
      worker.postMessage({id,close:true});
      if (code && channel?.readyState==='open') {
        try { channel.send('close:'+code); } catch {}
        channel.close();
        if (pc) setTimeout(()=>pc.close(),500);
      } else {
        channel?.close();
        pc?.close();
      }
    }
    function send(data) {
      if (channel?.readyState!=='open') return close();
      try { channel.send(data); } catch { return close(); }
      if (!slow && channel.bufferedAmount>16384) {
        slow = true;
        worker.postMessage({id,bufferedAmount:channel.bufferedAmount});
      }
    }
    function bind(pipe) {
      if (peers.get(id)?.close!==close) return pipe.close();
      if (channel || (!relay && pipe.label!==globalThis.battleFrame.protocol)) return close();
      channel=pipe;
      channel.onclose=()=>close();
      channel.onbufferedamountlow=()=>{
        if (slow) worker.postMessage({id,bufferedAmount:0});
        slow=false;
      };
      channel.onmessage=({data})=>{
        if (peers.get(id)?.close!==close) return;
        if (typeof data!=='string' || data.length>512) return close();
        if (!registered) {
          if (!/^[a-f0-9]{32}$/.test(data)) return close();
          registered=true;
          clearTimeout(timer);
          worker.postMessage({id,token:data});
        } else worker.postMessage({id,data});
      };
    }
    pending.add(id);
    peers.set(id,{close,send,abandon(){ if (!registered && !relay) close(); }});
    try {
      if (relay) {
        const {prepareRelay}=await import('/relay.js');
        const local=await prepareRelay();
        const {ticket}=await signal('answer',{...lease,id,relay:local.publicKey});
        bind(await local.connect(relay,ticket,true));
      } else {
        pc=connection();
        pc.onconnectionstatechange=()=>{ if (pc.connectionState==='failed') close(); };
        pc.ondatachannel=event=>bind(event.channel);
        await pc.setRemoteDescription({type:'offer',sdp});
        await signal('answer',{...lease,id,sdp:await describe(pc)});
      }
    } catch { close(); }
    finally { pending.delete(id); }
  }
  while (socket.readyState!==3) {
    try {
      const offers = await signal('poll',{...lease,pending:[...pending]});
      if (socket.readyState===3) return;
      for (const offer of offers) accept(offer).catch(()=>showWarning('브라우저가 새 연결을 열지 못했습니다.'));
      document.getElementById('rtcWarning')?.remove();
      if (offers.length===24 && peers.size<165) continue;
    } catch (error) {
      if (socket.readyState===3) return;
      showWarning(error.message===closed ? '새 참가 연결이 만료됐습니다. 다음 경기는 새 방에서 열어 주세요.' : '새 참가 연결을 복구하고 있습니다.');
      if (error.message===closed) return;
    }
    await sleep(2000);
  }
}

function showWarning(message) {
  const box = document.getElementById('rtcWarning') || document.createElement('div');
  box.id = 'rtcWarning';
  box.setAttribute('role','alert');
  box.style.cssText = 'position:fixed;bottom:4%;left:5%;right:5%;z-index:9999;padding:15px;color:white;background:#632727;text-align:center';
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  box.textContent = message;
  document.body.append(box);
}

globalThis.openBrowserRoom = wall=>{
  const socket = {
    readyState:0, negotiating:true, protocol:globalThis.battleFrame.protocol, bufferedAmount:0,
    close(code=1006,roomError) {
      if (this.readyState===3) return;
      clearTimeout(timeout);
      this.readyState = 3;
      this.dispose?.();
      this.onclose?.({code,roomError});
    },
    fail(message) {
      if (this.readyState===3) return;
      this.close(4005,message);
      showWarning(message);
    }
  };
  let timeout;
  Promise.resolve().then(async ()=>{
    if (!isSecureContext) return socket.fail('HTTPS 주소에서 열어 주세요.');
    const lease = wall && await requestRoom(socket);
    if (socket.readyState===3) {
      if (lease) signal('end',lease).catch(()=>{});
      return;
    }
    timeout = setTimeout(()=>{ if (socket.negotiating) socket.fail(wall ? '방장 화면 시작 시간이 초과됐습니다.' : unanswered); },32000);
    return wall ? host(socket,lease) : join(socket);
  }).catch(error=>socket.fail(error.message===closed ? closed :
    wall ? '방 개설에 실패했습니다. 잠시 후 새로고침해 주세요.' : unavailable))
    .finally(()=>{ if (!socket.negotiating) clearTimeout(timeout); });
  return socket;
};
