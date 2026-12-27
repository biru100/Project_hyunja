const $ = id => document.getElementById(id);
// This random room capability survives reauthentication in this tab. It never
// replaces the operator login and is not part of a participant link.
function roomKey() {
  const key = 'hyunja.roomKey';
  const fresh = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),
    byte=>byte.toString(16).padStart(2,'0')).join('');
  try {
    let value = sessionStorage.getItem(key);
    if (!/^[a-f0-9]{64}$/.test(value || '')) {
      value = fresh();
      sessionStorage.setItem(key,value);
    }
    return value;
  } catch { return fresh(); }
}
const manager = roomKey();
const dialog = document.querySelector('dialog');
const phases = {
  standby:'개설 대기', waiting:'참가 접수 중', countdown:'시작 준비',
  selection:'무공 선택', zone:'구역 선택', battle:'전투 중', finished:'경기 종료'
};
const commands = {standby:'open',waiting:'start',finished:'next'};
const labels = {open:'방 개설',start:'게임 시작',startWithBots:'봇을 채워서 시작',next:'로비로 돌아가기',close:'방 닫기',kick:'강제 퇴장'};
const commandFor = s => s.showingResult ? 'next' : commands[s.phase];
let state, poll, busy, pending, target, queued;
let session, epoch=0, expiry;
function forget(keepWall=false) {
  const old=session;
  session=undefined;
  epoch++;
  clearTimeout(poll);
  clearTimeout(expiry);
  busy=queued=null;
  $('password').value='';
  $('unlock').disabled=false;
  reset(false,keepWall);
  if(old) return fetch('/api/admin',{method:'POST',keepalive:true,redirect:'error',cache:'no-store',
    headers:{'Content-Type':'application/json','X-Arena-Session':old},body:JSON.stringify({action:'logout'})})
    .then(r=>r.ok || r.status===401).catch(()=>false);
}
function armLock() {
  clearTimeout(expiry);
  expiry=setTimeout(()=>{
    forget(true);
    message('관리 시간이 만료되었습니다. 다시 로그인하세요.');
  },15*60*1000);
}
$('lock').onclick=async()=>{
  const result=forget(), current=epoch;
  message('이 탭에서 로그아웃했습니다.');
  if(!await result && epoch===current && !session)message('이 탭은 잠겼습니다. 서버 로그아웃 확인에 실패해 기존 권한은 만료 시 해제됩니다.',true);
};
$('passwordForm').onsubmit=e=>{
  e.preventDefault();
  if (busy || session) return;
  const password=$('password').value;
  $('password').value='';
  request({action:'login',password});
};
let recoveryTicket, recoveryTimer, securityVersion=0;
function feedback(text,failed=true) {
  $('changeResult').textContent=text;
  $('changeResult').classList.toggle('error',failed);
}
function securityMode(ticket) {
  securityVersion++;
  clearTimeout(recoveryTimer);
  recoveryTicket=ticket;
  $('changeForm').reset();
  $('currentField').hidden=!!ticket;
  $('currentPassword').disabled=!!ticket;
  $('recoveryHint').hidden=!ticket;
  $('recover').disabled=$('savePassword').disabled=false;
  $('recover').textContent=ticket?'재설정 취소':'현재 비밀번호를 잊으셨나요?';
  $('savePassword').textContent=ticket?'비밀번호 재설정 및 진행자 로그아웃':'비밀번호 변경 및 진행자 로그아웃';
  feedback('',false);
  if(ticket) recoveryTimer=setTimeout(()=>{
    securityMode();
    feedback('재설정 시간이 만료됐습니다. 다시 시작해 주세요.');
  },300000);
}
function clearSecurity() {
  $('security').open=false;
  $('security').hidden=true;
  securityMode();
}
$('security').ontoggle=()=>{
  if (!$('security').open) securityMode();
};
const securityRequest=body=>fetch('/api/admin',{
  method:'POST',headers:{'Content-Type':'application/json'},body,
  redirect:'error',cache:'no-store',signal:AbortSignal.timeout(9000)
});
function securityError(status) {
  return ({
    400:'현재와 다른 새 비밀번호를 사용하고 길이와 문자를 확인해 주세요.',
    401:'소유자 계정으로 다시 로그인하세요.',403:'소유자 계정으로 다시 로그인하세요.',
    409:'재설정 요청이 만료되었거나 다른 요청으로 대체됐습니다. 다시 시작해 주세요.',
    422:'현재 관리자 비밀번호를 확인해 주세요.',
    429:'요청이 많습니다. 1분 후 다시 시도하세요.',
    503:'운영 PC의 연결 상태를 확인해 주세요.'
  })[status];
}
$('recover').onclick=async()=>{
  if(session || !state?.canChangePassword || $('recover').disabled) return;
  if(recoveryTicket) return securityMode();
  const version=securityVersion;
  $('changeForm').reset();
  $('recover').disabled=$('savePassword').disabled=true;
  feedback('소유자 계정을 확인하고 있습니다.',false);
  try {
    const result=await securityRequest(JSON.stringify({action:'beginReset'}));
    if(version!==securityVersion) return;
    if(result.status!==200) return feedback(securityError(result.status)||'재설정을 시작하지 못했습니다.');
    const {ticket}=await result.json();
    if(version!==securityVersion) return;
    if(typeof ticket!=='string'||!/^[a-f0-9]{64}$/.test(ticket))throw Error();
    securityMode(ticket);
    $('newPassword').focus();
  } catch {
    if(version===securityVersion) feedback('재설정을 시작하지 못했습니다. 다시 시도해 주세요.');
  } finally {
    if(version===securityVersion) $('recover').disabled=$('savePassword').disabled=false;
  }
};
$('changeForm').onsubmit=async event=>{
  event.preventDefault();
  if (session || !state?.canChangePassword || $('savePassword').disabled) return;
  const current=$('currentPassword').value, next=$('newPassword').value;
  if (next!==$('repeatPassword').value) return feedback('새 비밀번호 두 개가 일치하지 않습니다.');
  if (next===current) return feedback('현재와 다른 비밀번호를 입력하세요.');
  if (!next.trim() || [...next].length<15 || new TextEncoder().encode(next).length>128)
    return feedback('새 비밀번호는 15자 이상, 128바이트 이하로 입력하세요.');
  const reset=!!recoveryTicket;
  const body=JSON.stringify(reset ? {action:'resetPassword',ticket:recoveryTicket,next} : {action:'changePassword',current,next});
  if(new TextEncoder().encode(body).length>512) return feedback('요청이 너무 깁니다. 새 비밀번호의 길이를 줄여 주세요.');
  const version=securityVersion;
  clearTimeout(recoveryTimer);
  $('changeForm').reset();
  $('recover').disabled=$('savePassword').disabled=true;
  feedback('저장 중입니다.',false);
  let status;
  try {
    const {derive}=await import('/password.js');
    const roomAccess=await derive(next);
    if(version!==securityVersion) return;
    status=(await securityRequest(JSON.stringify({...JSON.parse(body),roomAccess}))).status;
  } catch {}
  if(version!==securityVersion) return;
  securityMode();
  if (status===204) {
    feedback((reset?'비밀번호를 재설정했습니다.':'비밀번호를 변경했습니다.')+' 기존 진행자는 새 비밀번호로 다시 로그인하세요.',false);
  } else {
    const error=securityError(status);
    feedback(error ? error+(reset?' 재설정은 처음부터 진행하세요.':'') :
      '저장 결과를 확인할 수 없습니다. 새 비밀번호로 로그인이 되는지 확인해 주세요.');
  }
};
function message(text, error=false) {
  $('message').textContent = text;
  $('message').classList.toggle('error',error);
}
function management(open) {
  document.body.classList.toggle('managing',open);
  $('manage').setAttribute('aria-expanded',String(open));
  $('manage').textContent = open ? '닫기' : '관리';
}
$('manage').onclick = () => management(!document.body.classList.contains('managing'));
document.addEventListener('keydown',e=>{
  if (e.key==='Escape' && !dialog.open && document.body.classList.contains('managing')) management(false);
});
$('back').onclick = () => {
  if (!state) return management(true);
  if (!state?.showingResult) return;
  if (!$('required').checkValidity()) management(true);
  $('command').click();
};
function liveWall(s) {
  const frame = $('liveWall');
  const show = !!s && !$('wallTools').hidden && (s.showingResult ||
    ['countdown','selection','zone','battle'].includes(s.phase));
  if (!show || frame.hidden || s.showingResult !== state?.showingResult) management(false);
  document.body.classList.toggle('live',show);
  frame.hidden = $('manage').hidden = !show;
  $('back').hidden = !show || !s.showingResult;
  $('back').disabled = false;
  if (!show) frame.removeAttribute('src');
  else if (frame.src !== s.wallUrl) frame.src = s.wallUrl;
}
function reset(signedIn=false,keepWall=false) {
  // The public display has no operator privileges. An expired login must
  // lock the panel without dismissing the result projected in the venue.
  if (!keepWall) liveWall(null);
  else {
    management(false);
    $('back').disabled=false;
  }
  state = null;
  $('roomQR').removeAttribute('src');
  $('saveQR').removeAttribute('href');
  $('wallLink').removeAttribute('href');
  $('localWall').removeAttribute('href');
  clearSecurity();
  dialog.close();
  pending = target = queued = null;
  $('explain').textContent = $('roomNumber').textContent = $('hint').textContent = '';
  $('access').hidden = true;
  $('roster').replaceChildren();
  $('phase').textContent = '진행자 전용';
  $('panel').hidden = $('invite').hidden = true;
  $('lock').hidden = !session;
  $('passwordForm').hidden = !!session;
  $('logout').hidden = !signedIn || !!session;
  $('signin').hidden = signedIn || !!session;
  $('login').hidden = false;
}
function presets() {
  for (const button of document.querySelectorAll('[data-n]'))
    button.setAttribute('aria-pressed',String(button.dataset.n === $('required').value));
}
function canKick(s,p) {
  return ['waiting','selection','zone','battle'].includes(s.phase) &&
    Number.isSafeInteger(p.id) && p.id > 0 && !p.kicked && !p.bot;
}
const capacity = Number($('required').max);
function updateBotSeats(s) {
  for (const option of $('botSeats').options) option.disabled = Number(option.value) <= s.count;
}
function applicable(s,input,person) {
  if (!s || !input || s.round !== input.round) return false;
  if (input.action === 'close') return ['waiting','finished'].includes(s.phase);
  if (input.action === 'startWithBots') return commandFor(s)==='start' && input.target > s.count && input.target <= capacity;
  if (input.action === 'kick') {
    const p = s.roster.find(row=>row.id === input.playerId);
    return p && canKick(s,p) && p.nickname === person.nickname && p.online === person.online;
  }
  return input.action === commandFor(s) && (input.action !== 'start' || s.count >= s.required);
}
function showConfirmation() {
  $('botSize').hidden = pending.action !== 'startWithBots';
  dialog.showModal();
}
function kick(p) {
  if (!canKick(state,p) || (busy && busy !== 'status')) return;
  pending = {action:'kick',round:state.round,playerId:p.id};
  target = p;
  $('question').textContent = labels.kick;
  $('explain').textContent = '#'+p.id+' '+p.nickname+' 님을 퇴장시킬까요? 이 브라우저는 이번 경기에 다시 입장할 수 없습니다. '+
    (state.phase === 'waiting' ? '참가 자리가 비게 됩니다.' : '전장에 남은 현자는 자동으로 전투를 계속합니다.');
  $('confirm').textContent = labels.kick;
  showConfirmation();
}
async function copyLink(button,url,label) {
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    button.textContent = '복사했습니다';
    setTimeout(()=>{ button.textContent = label+' 복사'; },1800);
  } catch { window.prompt(label+'를 복사하세요.',url); }
}
$('copyRoom').onclick = () => copyLink($('copyRoom'),state?.roomUrl || location.origin,'참가 링크');
$('copyWall').onclick = () => copyLink($('copyWall'),$('wallLink').getAttribute('href'),'공용 화면 링크');
function invitation(s) {
  const numbered = /^\d{8}$/.test(s.roomNumber || '');
  $('invite').hidden = s.phase === 'standby';
  $('localWall').hidden = !numbered;
  $('wallTools').hidden = !numbered || !/^https?:\/\/[^/]+\/watch\/[a-f0-9]{48}$/.test(s.wallUrl);
  if ($('wallTools').hidden) $('wallLink').removeAttribute('href');
  else $('wallLink').href = s.wallUrl;
  if (s.phase === 'standby') {
    $('roomQR').removeAttribute('src');
    $('saveQR').removeAttribute('href');
    $('localWall').removeAttribute('href');
    return;
  }
  const image = numbered ? 'data:image/png;base64,'+s.qr : '/hyunja-qr.png';
  if ($('roomQR').getAttribute('src') !== image) $('roomQR').src = image;
  $('saveQR').href = image;
  $('saveQR').download = 'hyunja-'+(s.roomNumber || 'qr')+'.png';
  $('inviteTitle').textContent = numbered ? '방 '+s.roomNumber : '참가 QR';
  $('roomHint').textContent = numbered ?
    'QR을 스캔하거나 홈페이지에 방 번호 8자리를 입력하세요. 닉네임을 입력하면 참가가 확정됩니다.' :
    '로비로 돌아와도 같은 QR을 사용합니다.';
  if (numbered) $('localWall').href = 'http://127.0.0.1:8788/?room='+s.roomNumber;
}
function display(s) {
  if (!state || state.round !== s.round || state.phase !== s.phase) {
    $('required').value = s.required;
    presets();
  }
  if (dialog.open && !applicable(s,pending,target)) dialog.close();
  const rosterChanged = !state || state.round !== s.round || state.phase !== s.phase ||
    JSON.stringify(state.roster) !== JSON.stringify(s.roster);
  invitation(s);
  liveWall(s);
  state = s;
  if (!session && s.canChangePassword) $('security').hidden=false;
  else if (!$('security').hidden) clearSecurity();
  $('roomNumber').textContent = s.roomNumber || '';
  $('access').hidden = !s.roomNumber;
  $('login').hidden = true;
  $('lock').hidden = !session;
  $('logout').hidden = !!session;
  $('panel').hidden = false;
  $('phase').textContent = s.showingResult ? '경기 종료' : phases[s.phase];
  $('rosterTitle').textContent = s.showingResult ? '로비 참가자 명단' : '참가자 명단';
  $('settings').hidden = !s.showingResult && !['standby','finished'].includes(s.phase);
  $('stats').hidden = $('attendees').hidden = s.phase === 'standby';
  $('count').textContent = s.count;
  $('spectators').textContent = s.spectators;
  const seats = s.seats;
  $('seats').hidden = !seats || s.phase === 'standby';
  $('seats').textContent = seats ? '사용 중 '+seats.used+' / '+seats.limit+'석 · 복귀 예약 '+seats.reserved+'석 포함' : '';
  const alive = ['battle','finished'].includes(s.phase);
  $('second').textContent = alive ? '생존' : '최소 인원';
  $('number').textContent = alive ? s.alive : s.required;
  const action = commandFor(s);
  const missing = Math.max(0,s.required - s.count);
  const hints = {
    standby:'방을 열면 전용 QR과 방 번호가 발급됩니다. 방을 닫을 때까지 이 관리 탭을 유지하세요.',
    waiting:missing ? '참가자 '+missing+'명을 더 기다리거나 랜덤 봇으로 채울 수 있습니다.' : '시작하면 참가 접수가 마감되고 5초 카운트다운이 시작됩니다.',
    countdown:'시작까지 '+s.remaining+'초',
    selection:'이번 선택 마감까지 '+s.remaining+'초',
    zone:'전투 시작까지 '+s.remaining+'초',
    battle:seats?.used === 150 ? '정원이 찼습니다. 기존 참가자는 복귀할 수 있습니다.' : '지금 접속하는 사람은 전투를 관전합니다.',
    finished:s.winner ? '우승자 · '+s.winner : '경기가 종료되었습니다.'
  };
  $('hint').textContent = hints[s.phase] + (s.bots ? ' · 봇 '+s.bots+'명 포함' : '');
  $('endRoom').hidden = !['waiting','finished'].includes(s.phase);
  $('endRoom').disabled = false;
  $('startWithBots').hidden = action !== 'start' || s.count >= capacity;
  if (dialog.open && pending?.action === 'startWithBots') updateBotSeats(s);
  $('startWithBots').disabled = false;
  $('command').hidden = !action;
  $('command').disabled = action === 'start' && missing > 0;
  $('command').textContent = labels[action] || '';
  $('empty').hidden = s.roster.length > 0;
  if (!rosterChanged) return;
  const rows = s.roster.map(p=>{
    const li = document.createElement('li');
    const name = document.createElement('bdi');
    name.textContent = '#'+p.id+'　'+p.nickname;
    const status = document.createElement('span');
    status.textContent = p.bot ? '랜덤 봇' : p.kicked ? '퇴장 처리' : p.online ? '접속 중' : '연결 끊김';
    if (p.kicked || !p.online) status.className = 'away';
    li.append(name,status);
    if (canKick(s,p)) {
      const button = document.createElement('button');
      button.textContent = labels.kick;
      button.dataset.kick = p.id;
      button.setAttribute('aria-label','#'+p.id+' '+p.nickname+' '+labels.kick);
      button.onclick = ()=>kick(p);
      li.append(button);
    }
    return li;
  });
  $('roster').replaceChildren(...rows);
}
async function request(input,person) {
  const action = input.action;
  if (busy) {
    // A deliberate action wins over the next automatic refresh.
    if (busy === 'status' && action !== 'status' && !queued) queued = {input,person};
    return;
  }
  clearTimeout(poll);
  busy = action;
  const current=epoch;
  const login=action==='login';
  if (login) {
    $('unlock').disabled=true;
    message('비밀번호를 확인하고 있습니다.');
  }
  if (action !== 'status') {
    $('back').disabled = $('startWithBots').disabled = $('command').disabled = $('endRoom').disabled = true;
    $('roster').inert = true;
  }
  let retry = true;
  try {
    const result = await fetch('/api/admin',{
      method:'POST',headers:{'Content-Type':'application/json','X-Arena-Room-Key':manager,...(session?{'X-Arena-Session':session}:{})},body:JSON.stringify(input),
      signal:AbortSignal.timeout(7500),redirect:'error',cache:'no-store'
    });
    if(current!==epoch)return;
    if(login) {
      retry=false;
      if(!result.ok) {
        message(result.status===429 ? '로그인 시도가 많습니다. 1분 후 다시 시도하세요.' :
          result.status===401 ? '관리자 비밀번호를 확인해 주세요.' : '진행자 PC 연결을 확인한 뒤 다시 로그인하세요.',true);
        return;
      }
      const data=await result.json();
      if(current!==epoch)return;
      if(!/^[a-f0-9]{64}$/.test(data.token))throw Error();
      session=data.token;
      armLock();
      reset(true,true);
      message('로그인 완료 · 경기 상태를 확인합니다.');
      poll=setTimeout(()=>request({action:'status'}),0);
      return;
    }
    if (result.status === 401 || result.status === 403) {
      const expired=!!session;
      session=undefined;
      clearTimeout(expiry);
      const denied = result.status === 403;
      reset(denied,true);
      retry = false;
      message(expired ? '관리 시간이 만료되었습니다. 다시 로그인하세요.' :
        denied ? '소유자 관리 권한이 없는 계정입니다. 관리자 비밀번호로 로그인하세요.' :
        '진행자는 관리자 비밀번호로 로그인하세요.',denied);
      return;
    }
    if (result.status === 429) {
      message('동시 개설 또는 요청 한도에 도달했습니다. 잠시 뒤 다시 시도하세요.',true);
      return;
    }
    if (result.status === 409) {
      message(action === 'kick' ? '참가자 상태가 바뀌었습니다. 명단을 다시 확인해 주세요.' : '경기 상태가 변경되었습니다. 최신 정보를 확인해 주세요.',true);
      return;
    }
    if (result.status === 503) {
      reset(true,true);
      message('PC 서버 연결을 기다립니다. Windows에 로그인한 뒤 인터넷 연결이 준비되면 자동으로 갱신됩니다.');
      return;
    }
    if (!result.ok) throw Error();
    const data=await result.json();
    if(current!==epoch)return;
    if(session && action!=='status')armLock();
    display(data);
    message(action === 'kick' ? '#'+input.playerId+' 참가자를 퇴장시켰습니다.' : '');
  } catch {
    if(current!==epoch)return;
    if(login) {
      retry=false;
      message('로그인 요청에 실패했습니다. 연결을 확인한 뒤 다시 시도하세요.',true);
      return;
    }
    reset(!$('logout').hidden,true);
    message('서버 응답을 확인하지 못했습니다. 다음 갱신까지 기다려 주세요.', true);
  } finally {
    if(current!==epoch)return;
    $('unlock').disabled=false;
    busy = false;
    $('roster').inert = false;
    const next = queued;
    queued = null;
    if (next && applicable(state,next.input,next.person)) request(next.input,next.person);
    else if (!document.hidden && retry) {
      if (next) message('상태가 바뀌어 요청하지 않았습니다. 다시 확인해 주세요.',true);
      poll = setTimeout(()=>request({action:'status'}),state ? 2000 : 6000);
    }
  }
}
$('required').oninput = presets;
for (const button of document.querySelectorAll('[data-n]')) button.onclick = () => {
  $('required').value = button.dataset.n;
  presets();
};
$('botSeats').onchange = () => { pending.target = Number($('botSeats').value); };
$('startWithBots').onclick = () => {
  updateBotSeats(state);
  const preferred = state.count < state.required ? state.required : capacity;
  $('botSeats').value = [...$('botSeats').options].find(o=>Number(o.value)>=preferred).value;
  pending = {round:state.round,action:'startWithBots',target:Number($('botSeats').value)};
  $('question').textContent = labels.startWithBots;
  $('explain').textContent = '5초 뒤 확정된 참가자를 우선하고 빈자리를 랜덤 봇으로 채웁니다.';
  $('confirm').textContent = labels.startWithBots;
  showConfirmation();
};
$('command').onclick = () => {
  const action = commandFor(state);
  if (!action) return;
  pending = {round:state.round,action};
  if (action !== 'start') {
    if (!$('required').reportValidity()) return;
    pending.required = $('required').valueAsNumber;
  }
  if (action === 'open' || state.showingResult) {
    request(pending);
    return;
  }
  $('question').textContent = labels[action];
  $('explain').textContent = action === 'start' ?
    '지금 참가 접수를 마감하고 5초 뒤 무공 선택을 시작할까요?' :
    (action === 'next' ? '이전 경기 결과를 닫습니다. ' : '')+'최소 '+pending.required+'명으로 새 대기실을 열까요?';
  $('confirm').textContent = labels[action];
  showConfirmation();
};
$('cancel').onclick = () => dialog.close();
$('confirm').onclick = () => {
  dialog.close();
  if (applicable(state,pending,target)) request(pending,target);
};
$('endRoom').onclick = () => {
  pending = {round:state.round,action:'close'};
  $('question').textContent = '방 닫기';
  $('explain').textContent = '현재 경기의 참가 명단과 결과를 지우고 모든 연결을 종료할까요? PC 서버는 다음 방을 열 수 있도록 대기합니다.';
  $('confirm').textContent = '방 닫기';
  showConfirmation();
};
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) clearTimeout(poll);
  else request({action:'status'});
});
window.addEventListener('pagehide',()=>forget());
window.addEventListener('pageshow',()=>request({action:'status'}));
