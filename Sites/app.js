const $ = selector => document.querySelector(selector);
const join = $('#join');
const statusText = $('#status');
const number = $('#roomNumber');
const closed = new URLSearchParams(location.search).has('closed');
const messages = {
  rooms:['내 방 입장하기',closed ? '닫혔거나 없는 방입니다. 방 번호를 다시 확인하세요.' : '방 번호 8자리를 입력하고 대기실에서 닉네임을 정하세요.'],
  join:['경기 참가하기','닉네임을 입력하면 참가가 확정됩니다.'],
  full:['기존 접속자 복귀','관전자 포함 150석이 모두 찼습니다. 참가를 확정한 브라우저에서 복귀하세요.'],
  watch:['경기 관전하기','복귀할 때는 같은 브라우저를 쓰세요.'],
  result:['경기 결과 보기','이 경기에 입장한 브라우저에서만 결과를 확인할 수 있어요.'],
  offline:['경기 다시 확인','방장이 보낸 QR로 입장하거나 직접 방을 여세요.'],
  error:['연결 다시 시도','경기 정보를 가져오지 못했습니다. 잠시 후 다시 시도하세요.']
};
let busy = false;
let refreshTimer;
async function refresh(clicked = false) {
  if (busy) {
    if (clicked) setTimeout(() => refresh(true),200);
    return;
  }
  busy = true;
  clearTimeout(refreshTimer);
  if (clicked) {
    join.disabled = true;
    join.textContent = '경기 확인 중';
  }
  let mode = 'error';
  try {
    const res = await fetch('/api/match',{cache:'no-store',signal:AbortSignal.timeout(5000)});
    if (res.ok) mode = (await res.json()).mode;
  } catch { /* Show retry, including on a suspended connection. */ }
  if (clicked && ['join','watch','full','result'].includes(mode)) {
    location.assign('/join');
    busy = false;
    return;
  }
  $('.entry').dataset.mode = mode;
  $('#roomField').hidden = mode !== 'rooms';
  const [label,hint] = messages[mode] || messages.error;
  if (join.textContent !== label) join.textContent = label;
  join.disabled = false;
  const description = clicked && mode === 'offline' ?
    '아직 대기실이 열리지 않았습니다. 이 화면에서 기다려 주세요.' : hint;
  if (statusText.textContent !== description) statusText.textContent = description;
  busy = false;
  refreshTimer = setTimeout(() => { if (!document.hidden) refresh(); },5000);
}
join.onclick = () => {
  if ($('#roomField').hidden) return refresh(true);
  if (number.reportValidity()) location.assign('/room/'+number.value);
};
number.onkeydown = e => { if (e.key === 'Enter') join.click(); };
window.addEventListener('pageshow',() => refresh());
document.addEventListener('visibilitychange',() => { if (!document.hidden) refresh(); });

let sect = 'hwasan';
let catalogue;
const skills = {
  hwasan:'적 주위를 돌며 연속으로 벱니다.',
  shaolin:'주먹으로 적을 밀치고 수비할 때 반격합니다.',
  tang:'독을 5겹 쌓아 터뜨리고 회피할 때 숨습니다.'
};
const rounds = ['공격 기술','공격 패시브','수비 기술','생존 패시브','회피 기술','필살기'];
function show(name) {
  const current = $('dialog[open]');
  if (current === $('#' + name)) return;
  current?.close();
  const next = $('#' + name);
  next.showModal();
  next.querySelector('.scroll').scrollTop = 0;
}
async function book(selected) {
  sect = selected;
  for (const item of document.querySelectorAll('#filter button'))
    item.setAttribute('aria-pressed',String(item.dataset.sect === sect));
  const picture = $('.master img');
  picture.src = '/arena/UI_Cinema'+sect[0].toUpperCase()+sect.slice(1)+'.webp';
  $('#school').textContent = $('#filter [aria-pressed=true]').textContent;
  $('#special').textContent = skills[sect];
  const list = $('#cards');
  list.textContent = '무공을 불러오는 중입니다.';
  show('book');
  $('#book .scroll').scrollTop = 0;
  try {
    catalogue ??= fetch('/cards.json').then(response => response.json());
    const cards = await catalogue;
    if (selected !== sect || !$('#book').open) return;
    list.replaceChildren();
    rounds.forEach((title,index) => {
      const group = document.createElement('h3');
      group.textContent = (index+1)+'차 · '+title;
      list.append(group);
      for (const card of cards.filter(c=>c.sect===sect && c.round===index+1)) {
        const detail = document.createElement('details');
        const name = document.createElement('summary');
        const effect = document.createElement('p');
        name.textContent = card.name;
        effect.textContent = card.opening
          ? '공격 전환 · '+card.opening+'\n지속 효과 · '+card.effect
          : (card.round === 6 ? '경기당 한 번 · ' : '')+card.effect;
        const body = document.createElement('div');
        body.className = 'technique';
        body.append(effect);
        detail.append(name,body);
        detail.addEventListener('toggle',()=>{
          body.querySelector('img')?.remove();
          if (!detail.open || !detail.isConnected || !$('#book').open) return;
          const img = new Image(184,140);
          img.alt = '';
          img.onerror = ()=>img.remove();
          img.src = '/arena/previews/'+card.id+'.webp';
          body.prepend(img);
        });
        list.append(detail);
      }
    });
  } catch {
    catalogue = null;
    list.textContent = '불러오지 못했습니다. 문파를 다시 선택해 주세요.';
  }
}
$('#book').addEventListener('close',()=>{
  if (!$('#book').open) $('#cards').replaceChildren();
});
for (const item of document.querySelectorAll('[data-dialog]')) {
  item.onclick = () => item.dataset.dialog === 'book' ? book(sect) : show(item.dataset.dialog);
}
for (const item of document.querySelectorAll('[data-sect]')) item.onclick = () => book(item.dataset.sect);
for (const item of document.querySelectorAll('.close')) item.onclick = () => item.closest('dialog').close();
for (const item of document.querySelectorAll('dialog')) {
  item.onclick = event => {
    if (event.target === item && !item.matches(':hover')) item.close();
  };
}
$('#copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.origin);
    $('#copy').textContent = '링크를 복사했습니다';
    setTimeout(()=>{ $('#copy').textContent = '참가 링크 복사'; },2200);
  } catch { window.prompt('참가 링크를 복사하세요.',location.origin); }
};

// The optional prologue has its own clock. It never starts or pauses a match.
const film = $('#film');
const pause = $('#pause');
function pauseFilm(paused) {
  film.classList.toggle('paused', paused);
  pause.textContent = paused ? '계속 보기' : '일시 정지';
}
$('#opening').onclick = () => {
  pauseFilm(false);
  film.showModal();
};
pause.onclick = () => pauseFilm(!film.classList.contains('paused'));
$('.timeline div').onanimationend = () => film.close();
document.addEventListener('visibilitychange', () => {
  if (document.hidden && film.open) pauseFilm(true);
});

// Keep the live text in the heading if the brush lettering can't be decoded.
const titleArt = $('.calligraphy img');
titleArt.decode().then(() => $('.title').classList.add('ready'), () => {});
