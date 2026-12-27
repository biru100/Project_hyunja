// Loaded only by /host and /play. The fragment keeps the invite out of HTTP logs.
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
const unavailable = '직접 연결에 실패했습니다. 다른 네트워크에서 새로고침해 주세요.';
const closed = '방이 닫혔습니다. 방장에게 새 QR 코드를 요청하세요.';
const randomId = () => crypto.randomUUID().replaceAll('-','');

async function signal(action,body={}) {
  const response = await fetch('/api/rtc',{method:'POST',headers:{'content-type':'application/json'},
    body:JSON.stringify({action,...body}),redirect:'error',keepalive:action==='end',signal:AbortSignal.timeout(8000)});
  if (!response.ok) {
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

// Non-trickle ICE keeps signaling bounded to one offer and answer per connection.
async function describe(pc) {
  await pc.setLocalDescription();
  if (pc.iceGatheringState !== 'complete') await Promise.race([
    new Promise(resolve=>pc.onicegatheringstatechange=()=>{
      if (pc.iceGatheringState==='complete') resolve();
    }), sleep(2400)
  ]);
  return pc.localDescription.sdp;
}

async function join(socket) {
  const room = location.hash.slice(1);
  if (!/^[a-f0-9]{32}$/.test(room)) return socket.fail(closed);
  const pc = connection();
  const channel = pc.createDataChannel(globalThis.battleFrame.protocol);
  channel.binaryType = 'arraybuffer';
  socket.dispose = ()=>pc.close();
  const key = 'hyunja.peer.'+room;
  let token = randomId();
  try {
    token = localStorage.getItem(key) || token;
    localStorage.setItem(key,token);
  } catch {}
  channel.onopen = ()=>{
    channel.send(token);
    socket.readyState = 1;
    socket.negotiating = false;
    socket.send = data=>{ if (channel.readyState==='open') channel.send(data); };
  };
  channel.onmessage = ({data})=>{
    if (typeof data === 'string' && data.startsWith('close:')) {
      const code = Number(data.slice(6));
      return code === 4005 ? socket.fail(closed) : socket.close(code);
    }
    socket.onmessage({data});
  };
  channel.onclose = ()=>socket.negotiating ? socket.fail(unavailable) : socket.close();
  pc.onconnectionstatechange = ()=>{ if (pc.connectionState==='failed') socket.negotiating ? socket.fail(unavailable) : socket.close(); };
  const {id} = await signal('offer',{room,sdp:await describe(pc)});
  while (socket.negotiating && socket.readyState!==3) {
    await sleep(850);
    const {sdp} = await signal('read',{room,id});
    if (sdp) {
      await pc.setRemoteDescription({type:'answer',sdp});
      return;
    }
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

  async function accept({id,sdp}) {
    // Leave headroom for replacement channels while their old connections close.
    if (peers.has(id) || peers.size>=165) return;
    const pc = connection();
    const timer = setTimeout(close,25000);
    let channel, registered = false, slow = false;
    function close(code) {
      if (peers.get(id)?.close!==close) return;
      peers.delete(id);
      clearTimeout(timer);
      worker.postMessage({id,close:true});
      if (code && channel?.readyState==='open') {
        channel.send('close:'+code);
        channel.close();
        setTimeout(()=>pc.close(),500);
      } else pc.close();
    }
    function send(data) {
      if (channel?.readyState!=='open') return close();
      try { channel.send(data); } catch { return close(); }
      if (!slow && channel.bufferedAmount>16384) {
        slow = true;
        worker.postMessage({id,bufferedAmount:channel.bufferedAmount});
      }
    }
    pending.add(id);
    peers.set(id,{close,send});
    pc.onconnectionstatechange = ()=>{ if (pc.connectionState==='failed') close(); };
    pc.ondatachannel = event=>{
      if (channel || event.channel.label!==globalThis.battleFrame.protocol) return close();
      channel = event.channel;
      channel.onclose = ()=>close();
      channel.onbufferedamountlow = ()=>{
        if (slow) worker.postMessage({id,bufferedAmount:0});
        slow = false;
      };
      channel.onmessage = ({data})=>{
        if (typeof data!=='string' || data.length>512) return close();
        if (!registered) {
          if (!/^[a-f0-9]{32}$/.test(data)) return close();
          registered = true;
          clearTimeout(timer);
          worker.postMessage({id,token:data});
        } else worker.postMessage({id,data});
      };
    };
    try {
      await pc.setRemoteDescription({type:'offer',sdp});
      await signal('answer',{...lease,id,sdp:await describe(pc)});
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
    if (!globalThis.RTCPeerConnection || !isSecureContext) return socket.fail('HTTPS와 WebRTC를 지원하는 브라우저에서 열어 주세요.');
    const lease = wall && await requestRoom(socket);
    if (socket.readyState===3) {
      if (lease) signal('end',lease).catch(()=>{});
      return;
    }
    timeout = setTimeout(()=>{ if (socket.negotiating) socket.fail(unavailable); },25000);
    return wall ? host(socket,lease) : join(socket);
  }).catch(error=>socket.fail(error.message===closed ? closed :
    wall ? '방 개설에 실패했습니다. 잠시 후 새로고침해 주세요.' : unavailable))
    .finally(()=>{ if (!socket.negotiating) clearTimeout(timeout); });
  return socket;
};
