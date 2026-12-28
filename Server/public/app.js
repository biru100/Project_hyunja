'use strict';
const $ = id => document.getElementById(id);
const wall = Boolean($('invite'));
if (wall && window !== window.top) document.querySelector('.wall').classList.add('embedded');
const actions = document.querySelector('.actions');
const buttons = [...document.querySelectorAll('button[data-mode]')];
const names = {attack:'공격', guard:'수비', evade:'회피'};
const colors = {attack:'#ff9776', guard:'#59e3ba', evade:'#95c7ff'};
const canvas = $('map');
const ctx = canvas.getContext('2d');
const feedback = createBattleFeedback(ctx,wall);
const healthBars = createHealthBars();
const track = document.querySelector('.track');
// The hosted phone bundle lives with its images. The local wall uses the root.
const assetBase = new URL('.',document.currentScript?.src || location.origin + '/');
function loadImage(file, onload = draw) {
  const image = new Image();
  image.onload = onload;
  if (assetBase.origin !== location.origin) {
    // The lighting renderer reads character pixels from the canvas.
    image.crossOrigin = 'anonymous';
    image.onerror = () => {
      image.onerror = null;
      image.src = '/' + file;
      const css = file === 'characters.png?v=23' ? '--characters' : file === 'ArenaGround.png' ? '--arena-bg' : file === 'ArenaFence.png' ? '--arena-fence' : null;
      if (css) document.documentElement.style.setProperty(css,'url("/' + file + '")');
    };
  }
  image.src = new URL(file,assetBase).href;
  return image;
}

const background = loadImage('ArenaGround.png');
const arenaFence = loadImage('ArenaFence.png');
// Atlas rows from the top. Row 0 is the base sage.
const appearances = {
  shaolin: {0:1, 1:11, 2:2},
  hwasan: {0:3, 1:4, 2:5, 3:6},
  tang: {0:7, 1:8, 2:9, 3:10}
};
const attackRows = {hwasan:12, tang:16, shaolin:20}, lastAppearanceRow = 22;
const characters = loadImage('characters.png?v=23',() => {
  for (let row = 0; row <= lastAppearanceRow; row++) lighting.warm(row);
  draw();
});
const lighting = new ArenaLighting(characters);

if (!wall) {
  for (const option of document.querySelectorAll('[data-hair]')) {
    option.onclick = () => {
      if (frame?.registered && frame.loadout.augment === $('hairOptions').dataset.sect && ws.readyState === WebSocket.OPEN)
        ws.send(JSON.stringify({type:'custom', augment:frame.loadout.augment, hair:Number(option.dataset.hair)}));
    };
  }
}
const attack = loadImage('attack.webp');
const attackStrong = loadImage('attack-strong.webp');
const dustSheet = loadImage('foot-dust.png');
const dustMs = 300;
const dust = [];
const thrust = loadImage('thrust.png');
const slashMs = 300;
const slashes = [];
const forceMarks = new Map(), forceCombos = new Map();
const specialPunches = new Map();
const forceFrames = 33; // 30 fps, independent of the 300 ms swing history.
let animation = 0;
const pending = new Map();
const augments = new Map();
let cheerReady = 0;

const emojis = ['😂','❤️','🔥','😮','😭'];
const bubbles = document.createElement('div');
bubbles.className = 'reaction-layer';
bubbles.setAttribute('aria-hidden','true');
document.querySelector('.arena').append(bubbles);
let reactionTimer;
const taps = emojis.map(() => 0);

function clearReactions() {
  clearTimeout(reactionTimer);
  reactionTimer = null;
  taps.fill(0);
  bubbles.replaceChildren();
  if (!wall) $('reactions').hidden = true;
}

function floatReaction(i, x) {
  const icon = document.createElement('span');
  icon.textContent = emojis[i];
  icon.style.left = x+'%';
  bubbles.append(icon);
  const drift = Math.random()*36-18;
  const rise = wall ? 20+Math.random()*27 : 13;
  const animation = icon.animate([
    {transform:'translate(-50%, 50%) scale(.6)', opacity:0},
    {opacity:1, offset:.12},
    {opacity:.9, offset:.55},
    {transform:'translate(calc(-50% + '+drift+'px), -'+rise+'vh) scale(1.15)', opacity:0}
  ], {duration:wall ? 1400+Math.random()*800 : 700, easing:'ease-out'});
  animation.onfinish = () => icon.remove();
}

// Draw a bounded sample in proportion to the crowd's taps. Never queue overflow.
function showReactions(counts) {
  let total = counts.reduce((a,b) => a+b,0);
  while (total && bubbles.childElementCount < 40) {
    let pick = Math.random()*total;
    const i = counts.findIndex(n => (pick -= n) < 0);
    counts[i]--;
    total--;
    floatReaction(i, 5+Math.random()*90);
  }
}

if (!wall) emojis.forEach((emoji,i) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = emoji;
  button.setAttribute('aria-label',['웃음','하트','불꽃','놀람','눈물'][i]);
  button.onclick = () => {
    if ($('reactions').hidden || ws?.readyState !== WebSocket.OPEN) return;
    if (bubbles.childElementCount >= 40) bubbles.firstChild.remove();
    floatReaction(i, 10+i*20);
    taps[i] = Math.min(40,taps[i]+1);
    reactionTimer ??= setTimeout(() => {
      if (ws.readyState === WebSocket.OPEN && !ws.bufferedAmount)
        ws.send(JSON.stringify({type:'react', counts:taps}));
      taps.fill(0);
      reactionTimer = null;
    },200);
  };
  $('reactions').append(button);
});
let awaitingEntrance = false;
let choosing = false, canAugment = false, allowBots = false;
// Where each fighter was drawn when the newest state arrived, to glide from there.
let glide = new Map(), arrived = 0, tickArrived = 0;
let ws, rules, me, roomKey, info, nicknames = {}, frame, seq = 0, confirmed = 0, active = false;
let reconnect, attempt = 0, lastUpdate, stopped = false;
let sent = 0, fast = 0, lastInput = 0;

function updateBotSeats(state) {
  for (const option of $('botSeats').options) option.disabled = Number(option.value) <= state.count;
}

function label(id, value) {
  if ($(id).textContent !== String(value)) $(id).textContent = value;
}

// Keep optional audio isolated from the input and render paths.
function setupSound() {
  const toggle = $('soundToggle');
  let audio, events;
  try {
    audio = globalThis.createSfx?.({wall,report:text=>label('nowPlaying',text)});
    if (!audio || !toggle) return;
    events = globalThis.createSfxEvents?.(play);
  } catch { return; }

  const personal = audio;
  let commentary, spectating=false, personalEnabled=false;
  let voice = wall ? globalThis.createVictoryVoice?.() : null;
  let enabled = wall, waitingForGesture = wall, generation = 0;
  let disconnected = false, pendingVoice, voiceLevel=.85;
  if (wall) {
    const panel = $('mixPanel'), file = $('finalTrack');
    $('mixOpen').onclick = () => panel.showModal();
    const effect = $('effectLevel'), music = $('musicLevel'), speech = $('voiceLevel');
    for (const input of [effect,music,speech]) {
      const key = 'arena.'+input.id;
      try { input.value = localStorage.getItem(key) ?? input.value; } catch {}
      input.oninput = () => {
        input.nextElementSibling.textContent = input.value+'%';
        audio.levelsChanged(effect.value/100,music.value/100);
        voiceLevel=speech.value/100;
        if (!voiceLevel) voice?.cancel();
        try { localStorage.setItem(key,input.value); } catch {}
      };
      input.oninput();
    }
    file.onchange = () => {
      if (enabled) audio.choose(file.files[0]);
      else label('nowPlaying','소리를 켜면 선택한 결승곡을 준비합니다');
    };
    $('defaultTrack').onclick = () => { file.value=''; audio.choose(null); };
  }
  function showSetting(on) {
    enabled = on;
    toggle.setAttribute('aria-pressed', String(on));
    toggle.title = on ? '소리 끄기' : '소리 켜기';
    toggle.setAttribute('aria-label',spectating ? '중계 소리' : wall ? '전체 소리' : '효과음');
    label('soundToggle', (spectating ? '중계음' : wall ? '소리' : '효과음') + (on ? ' 켬' : ' 끔'));
  }
  function mute() {
    pendingVoice = undefined;
    generation++;
    showSetting(false);
    voice?.cancel();
    try { audio.mute(); } catch { /* The audio device may be unavailable. */ }
  }
  function play(key, victoryFrame) {
    if (!enabled || waitingForGesture || (!wall && document.hidden)) return;
    const onComplete = voice && key === 'victory' ? () => {
      if (spectating) {
        if (enabled && !document.hidden) voice.speak({...victoryFrame,result:{...victoryFrame.result,bot:victoryFrame.broadcast.bot}},voiceLevel);
        return;
      }
      const round = victoryFrame.voiceRound;
      if (!round || !enabled || !voiceLevel || !voice.available() || ws.readyState !== WebSocket.OPEN) return;
      pendingVoice = victoryFrame;
      ws.send(JSON.stringify({type:'claimVoice', round}));
    } : undefined;
    try { audio.play(key, onComplete, studio?.finaleDelay); } catch { mute(); }
  }
  async function unlock(feedback) {
    const request = ++generation;
    showSetting(true);
    let ready = false;
    try { ready = await audio.enable(); } catch { /* Allow a manual retry. */ }
    if (request !== generation) return;
    if (!ready) mute();
    else {
      if (wall && $('finalTrack').files.length) audio.choose($('finalTrack').files[0]);
      if ((wall || spectating) && frame) audio.mix(frame.alive,null,frame.tick,arena.dataset.peril,!!spotlight,frame.phase);
      if (feedback) play('confirm');
    }
  }
  function playVoice(round) {
    if (!enabled || !pendingVoice || pendingVoice.voiceRound !== round) return;
    const winner = pendingVoice;
    pendingVoice = undefined;
    if (voiceLevel) voice.speak(winner,voiceLevel);
  }
  function reset() {
    pendingVoice = undefined;
    voice?.cancel();
    try { audio.reset(); events?.reset(); } catch { mute(); }
  }
  function update(state) {
    try {
      if (!wall && spectating !== Boolean(state.broadcast)) {
        // Opt into the broadcast mix separately. A player's effects setting
        // alone must not start the music on elimination.
        generation++;
        reset();
        spectating=!!state.broadcast;
        if (spectating) {
          personalEnabled=enabled;
          if (enabled && state.spectating && state.record) personal.play('defeat');
          commentary ??= globalThis.createSfx({wall:true,report:()=>{}});
          voice ??= globalThis.createVictoryVoice?.();
          audio=commentary;
          showSetting(false);
        } else {
          audio.mute();
          audio=personal;
          showSetting(personalEnabled);
        }
      }
      if (!wall && document.hidden) return;
      audio.mix?.(state.alive, state.phase==='battle' ? state.broadcast?.focus : null,
        state.tick, arena.dataset.peril, !!spotlight, state.phase);
      audio.syncFlurries(state.cues,state.selfId??me);
      events?.update(state,wall || spectating,me,rules?.maxHp);
    } catch { mute(); }
  }

  showSetting(enabled);
  toggle.hidden = false;
  toggle.onclick = () => {
    waitingForGesture = false;
    if (enabled) mute();
    else unlock(true);
  };
  // A host can choose silence as the very first action. Phones always opt in.
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button === toggle) return;
    if (waitingForGesture) {
      waitingForGesture = false;
      unlock(false);
    }
    if (!button || button.disabled) return;
    if (button.matches('[aria-haspopup="dialog"]')) play('open');
    else if (button.matches('#later, form[method="dialog"] button:not([type=reset])')) play('close');
    else play('tap');
  }, true);
  document.addEventListener('cancel', event => {
    if (event.target instanceof HTMLDialogElement) play('close');
  }, true);
  // A host may project Unity over the browser while the browser owns the speakers.
  if (!wall) document.addEventListener('visibilitychange', reset);
  function disconnect() {
    reset();
    if (!disconnected) play('error');
    disconnected = true;
  }
  function welcome() {
    reset();
    if (disconnected) play('confirm');
    disconnected = false;
  }
  return {play, playVoice, reset, update, disconnect, welcome};
}

const sound = setupSound();
let studio = wall ? globalThis.createBroadcast?.(canvas,false,{loadImage,background,arenaFence,characters,appearances}) : null;

function status(text, online = false) {
  label('connection', text);
  $('connection').classList.toggle('online', online);
}

function enable(value, allowAugment = false) {
  active = value;
  if (!value) actions?.classList.remove('cooling');
  canAugment = allowAugment;
  for (const button of buttons) button.disabled = !value;
  if (!wall && !canAugment) {
    $('target').disabled = true;
    $('augment').disabled = true;
    $('picker').close();
    choosing = false;
  }
}

function setupAugments() {
  augments.clear();
  for (const option of rules.augments || []) augments.set(option.id, option);
  if (wall) return;
  choosing = false;
  $('sects').replaceChildren(...[...augments.values()].map(option => {
    const button = document.createElement('button');
    button.dataset.choice = option.id;
    const effect = document.createElement('small');
    effect.textContent = option.effect;
    button.append(option.name, effect);
    button.addEventListener('click', () => {
      if (!frame?.registered || ws.readyState !== WebSocket.OPEN) return;
      ws.send(JSON.stringify({type:'augment', choice:option.id}));
    });
    return button;
  }));
}

const cardCategories = [
  {category:'공격 기술', condition:'공격으로 바꾸면 발동'},
  {category:'공격 패시브', condition:'자동 발동'},
  {category:'수비 기술', condition:'수비로 바꾸면 발동'},
  {category:'생존 패시브', condition:'자동 발동'},
  {category:'회피 기술', condition:'회피로 바꾸면 발동'},
  {category:'필살기', condition:'경기당 한 번 직접 사용'}
];

// A short seal identifies each move even while its animated example loads.
const cardMarks = {
  H01:'돌진', H02:'속검', H03:'분광', H04:'강검', H05:'유운', H06:'장검',
  H07:'검막', H08:'반전', H09:'차력', H10:'잔향', H11:'청심', H12:'호신',
  H13:'낙영', H14:'회풍', H15:'잔영', HU1:'일섬', HU2:'연참', HU3:'무영',
  S01:'속발', S02:'개산', S03:'백보', S04:'파산', S05:'연권', S06:'정심',
  S07:'금강', S08:'반탄', S09:'천근', S10:'역근', S11:'파벽', S12:'강기',
  S13:'포효', S14:'도강', S15:'강보', SU1:'나한', SU2:'회생', SU3:'복마',
  T01:'쌍독', T02:'확산', T03:'추혼', T04:'오독', T05:'잔독', T06:'전이',
  T07:'독무', T08:'반혼', T09:'독막', T10:'지독', T11:'경신', T12:'해독',
  T13:'연막', T14:'잠영', T15:'봉독', TU1:'귀원', TU2:'천리', TU3:'화우'
};

function cardPicker(state,previous) {
  const round=state.round;
  const done=state.cards.length===round;
  const {category,condition}=cardCategories[round-1];
  const title=round===6?'필살기':round+'회차 증강';
  if(previous?.round!==round){
    choosing=false;
    $('picker').close();
    $('picker').classList.toggle('final-choice', round === 6);
    $('picker').dataset.sect=state.players.find(p=>p.id===state.selfId)?.augment || document.body.dataset.sect || '';
    const school=document.createElement('span');
    school.className='picker-school';
    school.textContent=augments.get($('picker').dataset.sect)?.name || '';
    $('pickerTitle').replaceChildren(school, ' '+title);
    if(category!==title){
      const type=document.createElement('small');
      type.textContent=category;
      $('pickerTitle').append(type);
    }
    label('pickerCondition',condition);
    $('picker').querySelector('.eyebrow').textContent=round+' / '+cardCategories.length;
    $('choices').replaceChildren(...(done ? [] : state.options).map((c,index)=>{
      const button=document.createElement('button');
      button.dataset.choice=c.id;
      const preview=document.createElement('span');
      preview.className='preview';
      preview.dataset.mark=cardMarks[c.id] || c.name[0];
      preview.setAttribute('aria-hidden','true');
      const img=new Image();
      img.alt='';
      img.decoding='async';
      img.onerror=()=>{preview.textContent='미리보기 없음';};
      // Offset each phone within a 120ms window to avoid a simultaneous connection burst.
      // The choices remain tappable throughout, even if a file fails.
      setTimeout(()=>{
        if(img.isConnected)img.src=new URL('previews/'+c.id+'.webp',assetBase);
      },index*120 + (state.selfId%30)*4);
      preview.append(img);
      const copy=document.createElement('span');
      copy.textContent=c.name;
      function line(text){
        const row=document.createElement('small');
        row.textContent=text;
        copy.append(row);
      }
      if(c.opening)line('전환 · '+c.opening);
      line((c.opening?'지속 · ':'')+c.effect);
      if(c.synergy?.length)line('추천 조합 · '+c.synergy.join(', '));
      button.append(preview,copy);
      button.onclick=()=>{
        if(choosing || !canAugment || frame.round!==round || ws.readyState!==1)return;
        choosing=true;
        ws.send(JSON.stringify({type:'card',round,choice:c.id}));
      };
      return button;
    }));
    if(!done) $('picker').showModal();
  }
  if(done && $('choices').childElementCount) {
    $('picker').close();
    $('choices').replaceChildren();
  }
  label('current',done?'선택 완료':category+' 선택 중');
  label('pickerTime',state.remaining+'초');
  $('pickProgress').max=rules.selectionSeconds;
  $('pickProgress').value=state.remaining;
  $('augment').disabled=done;
  label('augmentName',done?'선택 완료':title);
  label('augmentEffect',done?'다른 참가자 대기 중':'선택 열기');
}

function showAugment(id) {
  const selected = augments.get(id);
  if (selected && $('picker').open) $('picker').close();
  $('augment').disabled = !canAugment || choosing || !!selected || !augments.size;
  $('augment').classList.toggle('chosen', !!selected);
  label('augmentName', selected ? selected.name : choosing ? '선택 확인 중' : '문파 선택');
  label('augmentEffect', selected ? ({hwasan:'선회 연타',shaolin:'직선 넉백',tang:'범위 중독'})[id] : '첫 증강');
}

function report() {
  if (!sent) return;
  label('rate', '300 ms 이내  ' + fast + '/' + sent + ' · ' + Math.floor(fast * 100 / sent) + '%');
}

// A request counts once, including when it is lost. Wait for a paint opportunity
// after confirmed state, not the immediate button press animation.
function setMode(player) {
  if (player.seq < confirmed) return;
  confirmed = player.seq;
  seq = Math.max(seq, confirmed);
  const stunned = player.stunUntil>frame.tick;
  label('current', stunned ? '기절 중' : names[player.mode] + ' 중');
  for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.mode === player.mode));
  label('killBonus', frame.kills ? frame.kills + '킬 · 공격력 +' + frame.kills * rules.attackPerKill : '');
  const remaining = frame.modeLeft || 0;
  actions.classList.toggle('cooling', active && remaining > 0);
  if (remaining) {
    // The server locks all modes for one second. Follow its ticks even after reconnect.
    const progress = Math.max(0, 1 - remaining * rules.tickMs / 1000);
    actions.style.setProperty('--mode-progress', progress * 100 + '%');
  }
  for(const button of buttons){
    button.disabled = !active || remaining > 0 || (button.dataset.mode==='evade' && stunned);
    if(button.dataset.mode==='evade'){
      if(frame.cards?.[4]==='H14'){
        const left=Math.ceil((frame.whirlLeft||0)*rules.tickMs/1000);
        button.querySelector('small').textContent=left>0?'회풍검 '+left+'초':'회풍검 준비';
        continue;
      }
      const seconds=Math.ceil(frame.stealthLeft*rules.tickMs/1000);
      button.querySelector('small').textContent=player.augment==='tang' && frame.cards?.length
        ? (seconds>0?'은신 '+seconds+'초':'은신 준비') : '거리 확보';
      continue;
    }
    const left=Math.ceil(((frame[button.dataset.mode+'Ready']||0)-frame.tick)*rules.tickMs/1000);
    button.querySelector('small').textContent=left>0?'기술 '+left+'초':'기술 준비';
  }
  const needsAttack=frame.cards?.[5]==='SU1'&&player.mode!=='attack';
  $('ultimate').disabled=!active||stunned||!frame.ultimate||frame.used||needsAttack;
  $('ultimate').querySelector('small').textContent=frame.used?'사용 완료':needsAttack?'공격 중 사용':frame.ultimate||'선택 대기';
  const start = pending.get(confirmed);
  if (start === undefined) return;
  const id = confirmed;
  pending.delete(id);
  sound?.play('strategy');
  requestAnimationFrame(() => {
    if (!active || confirmed !== id || document.hidden) return;
    requestAnimationFrame(() => {
      const elapsed = performance.now() - start;
      if (elapsed <= 300) fast++;
      label('latency', '최근 확정 ' + Math.ceil(elapsed) + ' ms');
      report();
    });
  });
}

function requestMode(mode, start) {
  if (!active || ws.readyState !== WebSocket.OPEN) return;
  seq++;
  pending.set(seq, start);
  sent++;
  label('latency', '전략 전송 중');
  report();
  ws.send(JSON.stringify({type:'choose',mode,seq}));
}

for (const button of buttons) {
  button.addEventListener('pointerdown', () => { lastInput = performance.now(); });
  button.addEventListener('pointercancel', () => { lastInput = 0; });
  button.addEventListener('click', event => {
    if (!active || ws.readyState !== WebSocket.OPEN) return;
    const start = event.detail && lastInput ? lastInput : performance.now();
    lastInput = 0;
    requestMode(button.dataset.mode,start);
  });
}

if (!wall) {
  const credits = $('credits');
  credits.innerHTML = `
  <h2 lang="en">CREDIT</h2>
  <h3>기획</h3>
  <p>김효장 이수성 진승현</p>
  <h3>프로그래밍</h3>
  <p>박민영</p>
  <h3>아트</h3>
  <p><span>오지현 백하은</span> <span>박진우 신수현</span></p>
  <h3>배경음</h3>
  <small>BiteMe Games · Lotus Pond (CC0)<br>Rafael Krux · Epic Boss Battle (CC0)</small>
  <form method="dialog"><button>닫기</button></form>`;
$('openCredits').addEventListener('click', () => {
  credits.showModal();
});
}

function setupBotForm(catalogue) {
  const groups = $('botGroups');
  groups.replaceChildren();
  label('botSetup', '봇 설정 · 랜덤');
  const limit = rules.capacity / rules.augments.length;
  for (const sect of rules.augments) {
    const group = document.createElement('fieldset');
    group.dataset.sect = sect.id;
    const legend = document.createElement('legend');
    legend.textContent = sect.name;
    group.append(legend);
    function addSelect(title) {
      const field = document.createElement('label');
      const select = document.createElement('select');
      field.append(title, select);
      group.append(field);
      return select;
    }
    const count = addSelect('인원');
    count.add(new Option('전체 ' + limit + '명', limit));
    for (let i = 1; i < limit; i++) count.add(new Option(i + '명', i));
    for (let i = 1; i <= rules.selectionRounds; i++) {
      const select = addSelect(i === rules.selectionRounds ? '필살기' : i + '회');
      select.add(new Option('랜덤', ''));
      for (const card of catalogue) {
        if (card.sect === sect.id && card.round === i) select.add(new Option(card.name, card.id));
      }
    }
    groups.append(group);
  }
}

function readBotPlan() {
  const plan = {};
  for (const group of $('botGroups').children) {
    const [count, ...fields] = group.querySelectorAll('select');
    const cards = fields.map(field => field.value || null);
    if (cards.some(Boolean)) plan[group.dataset.sect] = {count:Number(count.value), cards};
  }
  return plan;
}

if (wall) {
  $('botSetup').onclick = () => $('botDialog').showModal();
  $('botDialog').onclose = () => {
    const total = Object.values(readBotPlan()).reduce((sum, preset) => sum + preset.count, 0);
    label('botSetup', total ? '봇 설정 · ' + total + '명 지정' : '봇 설정 · 랜덤');
  };
  $('fill').addEventListener('click', () => {
    if (frame?.canJoin && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({type:'fill', key:roomKey}));
    }
  });
  $('startWithBots').addEventListener('click', () => {
    if (frame?.phase !== 'waiting') return;
    updateBotSeats(frame);
    const preferred = frame.count < frame.required ? frame.required : rules.capacity;
    $('botSeats').value = [...$('botSeats').options].find(o=>Number(o.value)>=preferred).value;
    $('botStart').showModal();
  });
  $('confirmBots').addEventListener('click', () => {
    const target = Number($('botSeats').value);
    if (frame?.phase === 'waiting' && target > frame.count && ws.readyState === WebSocket.OPEN)
      ws.send(JSON.stringify({type:'startWithBots', key:roomKey, target}));
  });
  $('start').addEventListener('click', () => {
    if (frame?.phase === 'waiting' && ws.readyState === WebSocket.OPEN) {
      const botPlan = $('botSetup').hidden ? undefined : readBotPlan();
      ws.send(JSON.stringify({type:'start', key:roomKey, botPlan}));
    }
  });
  $('next').addEventListener('click', () => {
    if (frame?.result && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({type:'next', key:roomKey}));
    }
  });
} else {
  $('ultimate').onclick=()=>{
    if(active&&ws.readyState===1)ws.send(JSON.stringify({type:'ultimate'}));
  };
  $('augment').addEventListener('click', () => $('picker').showModal());
  $('previewArena').onclick=()=>{
    if (!awaitingEntrance) return $('arenaPreview').showModal();
    awaitingEntrance=false;
    try { sessionStorage.setItem('hyunja.watched',location.pathname); } catch {}
    update(frame);
  };
  $('later').addEventListener('click', () => $('picker').close());
  for (const input of [$('nickname'), $('victoryLine')]) {
    input.addEventListener('input', event => {
      if (!event.isComposing) saveProfile();
    });
    input.addEventListener('compositionend', saveProfile);
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || event.isComposing) return;
      if (input === $('nickname')) $('victoryLine').focus();
      else input.blur();
    });
  }
  $('cheer').onclick = () => {
    if (!frame?.watching || ws.readyState!==WebSocket.OPEN) return;
    ws.send(JSON.stringify({type:'cheer',target:frame.watching}));
    cheerReady=frame.tick+5000/rules.tickMs;
    $('cheer').disabled=true;
  };
  $('automatic').onclick = () => {
    if (frame?.spectating && ws.readyState===WebSocket.OPEN)
      ws.send(JSON.stringify({type:'watch',target:frame.manual ? 0 : frame.watching}));
  };
  $('target').addEventListener('change', () => {
    const target = Number($('target').value);
    if (target && frame?.targets.includes(target) && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({type:'watch', target}));
    }
  });
}

// Keep inspection independent of the camera's watch request.
let inspected = 0, inspectionSeq = 0;
const inspectPoints = [];

function closeInspection() {
  if (!inspected) return;
  inspected = 0;
  $('inspection').hidden = true;
}

function showInspection(message) {
  if (!inspected || message.seq !== inspectionSeq) return;
  const {cards} = message;
  if (!cards?.length) {
    label('inspectEffect', cards ? '선택한 증강이 없습니다.' : '이 현자를 더 이상 조회할 수 없습니다.');
    return;
  }
  label('inspectEffect','증강을 누르면 효과가 표시됩니다.');
  const list = $('inspectCards');
  for (const card of cards) {
    const button = document.createElement('button');
    button.textContent = card.name;
    button.setAttribute('aria-pressed','false');
    button.onclick = () => {
      for (const item of list.children) item.setAttribute('aria-pressed',String(item === button));
      label('inspectEffect',card.opening ? '전환 · '+card.opening+'\n지속 · '+card.effect : card.effect);
    };
    list.append(button);
  }
}

if (!wall) {
  $('inspectClose').onclick = closeInspection;
  // Resolve the fighter at first contact, before movement during a tap.
  canvas.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    if (!canvas.classList.contains('inspectable') || ws.readyState !== WebSocket.OPEN) return;
    let nearest, distance = 24;
    for (const point of inspectPoints) {
      const d = Math.hypot(event.offsetX-point.x,event.offsetY-point.y);
      if (d <= distance) {
        distance = d;
        nearest = point.player;
      }
    }
    if (!nearest) return closeInspection();
    inspected = nearest.id;
    $('inspectName').dataset.sect=nearest.augment||'';
    label('inspectName',nearest.nickname+' · 증강');
    $('inspectCards').replaceChildren();
    label('inspectEffect','증강 불러오는 중…');
    $('inspection').hidden = false;
    $('inspection').scrollTop = 0;
    ws.send(JSON.stringify({type:'inspect',target:inspected,seq:++inspectionSeq}));
  });
}

// Gameplay stays on the server. Only the sprite pose and the local camera pause here.
const flashMs = 32, reboundMs = 120, impactMs = 220, shakeMs = 100;
const arena = canvas.parentElement;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const impacts = new Map();
let shake = null;

function shakeStrength(damage) {
  if (damage <= 2) return 0.5;
  if (damage <= 5) return 0.5 + (damage - 2) / 6;
  if (damage <= 10) return 1 + (damage - 5) / 10;
  return Math.min(2, 1.5 + (damage - 10) / 20);
}

// All offsets are local to the fighter sprite. Keep camera, shadows and hit tests fixed.
// Sprite frames run independently of the short lunge and hit recoil.
const attackPoses = new Map();
const attacks = new Map(), facingRight = new Map();
const bladeMotion = {forward:4, tilt:8, push:40, recoil:50, recover:90};
const fistMotion = {forward:6, tilt:10, push:50, recoil:80, recover:150};
const smooth = t => t*t*(3-2*t);
const bladeProgress = t => t*(1.5-.5*t);

function startMotion(id,kind,angle,start,windup=0) {
  const radians = angle*Math.PI/180, dx = Math.cos(radians);
  if (kind !== 'spray' && Math.abs(dx) >= .15) facingRight.set(id,dx>0);
  attacks.set(id,{kind,dx,dy:Math.sin(radians),start,windup});
}

function attackPose(motion,now) {
  const age = now-motion.start;
  const {kind,dx,dy} = motion;
  if (kind==='spray') {
    if (age>=250) return null;
    const size = age<50 ? 1-.08*smooth(age/50) :
      age<130 ? .92+.18*smooth((age-50)/80) : 1.1-.1*smooth((age-130)/120);
    return {x:0,y:0,tilt:0,sx:size,sy:size};
  }
  if (kind==='aim') {
    const t = smooth(Math.min(1,age/300));
    return {x:-3*dx*t,y:-3*dy*t,tilt:0,sx:1,sy:1-.1*t};
  }
  const {forward,tilt,push,recoil,recover} = kind==='thrust' ? fistMotion : bladeMotion;
  if (age>=push+recoil+recover) return null;
  const impulse = age<push ? smooth(age/push) :
    age<push+recoil ? 1-1.5*smooth((age-push)/recoil) :
    -.5*(1-smooth((age-push-recoil)/recover));
  const windup = motion.windup * (age<push ? 1-impulse : 0);
  const distance = forward*impulse - 3*windup;
  return {x:dx*distance,y:dy*distance,tilt:tilt*dx*impulse*Math.PI/180,sx:1,sy:1-.1*windup};
}

// Same-tick contacts can come from multiple sides. Only push when the hit log
// supplies an unambiguous attacker who is still present on this screen.
function recoil(p,tick,hits,players) {
  let source;
  for (const h of hits) {
    if (h.tick!==tick || h.to!==p.id || !h.damage) continue;
    if (!h.from || (source && h.from!==source)) return null;
    source=h.from;
  }
  const other = players.get(source);
  if (!p.hp || !other?.hp) return null;
  const x = p.x-other.x, y = p.y-other.y, length = Math.hypot(x,y);
  return length ? {x:x/length,y:y/length} : null;
}

const shieldHit = {stop:50, squash:.08};
const damageHits = [
  {stop:40, squash:.12}, {stop:55, squash:.18},
  {stop:70, squash:.23}, {stop:85, squash:.28}
];

// The warning expires at frame 8. Keep its fixed origin for the cut and petals.
const inkSlashes = new Map(), fanTails = new Map(), rockTails = new Map();
const plumBlinks = new Map();
const inkFrames = 73;
const skillTitle = $('skillTitle');
const skillTitleMs = 1100;
let skillNames = [], skillRun = null, skillAnimation = null;

function clearSkillTitle() {
  if (!skillRun) return;
  skillAnimation.cancel();
  skillAnimation = skillRun = null;
  skillTitle.hidden = true;
  skillTitle.textContent = '';
}

function updateSkillTitle(state, now) {
  if (wall) return;
  if (state.phase !== 'battle' || !state.selfId || state.watching || state.record || state.result) {
    clearSkillTitle();
    return;
  }
  // Each server tick produces at most one new batch. Repeated frames cannot add casts.
  if (!state.skillCasts?.length || (frame && frame.tick >= state.tick)) return;
  for (const slot of state.skillCasts) {
    const name = slot === 3 ? state.ultimate : skillNames[slot];
    if (!name) continue;
    const repeat = skillRun?.slot === slot && now - skillRun.start < skillTitleMs;
    skillRun = {slot, name, start:now, count:repeat ? skillRun.count + 1 : 1};
  }
  if (!skillRun || skillRun.start !== now) return;
  const {name, count, slot} = skillRun;
  const title = count > 1 ? name + ' ×' + count : name;
  skillTitle.textContent = title;
  skillTitle.style.setProperty('--letters',title.length);
  skillTitle.classList.toggle('ultimate',slot === 3);
  skillTitle.hidden = false;
  skillAnimation?.cancel();
  skillAnimation = skillTitle.animate(reducedMotion.matches ? [{opacity:1},{opacity:1}] : [
    {opacity:0.6, transform:'scale(.88)'},
    {opacity:1, transform:'scale(1)', offset:.09},
    {opacity:1, offset:.74},
    {opacity:0}
  ], skillTitleMs);
  skillAnimation.onfinish = event => {
    if (event.target === skillAnimation) clearSkillTitle();
  };
}

// Keep presentation local to this view. A cue is eligible only on its first
// broadcast. Phone skillCasts also cover the monk's wall, which has no phone cue.
const ultimateNames = {
  HU1:'일섬', HU2:'이십사수매화검법', HU3:'매화무영검',
  SU1:'백팔나한권', SU2:'역근회생공', SU3:'금강복마진',
  TU1:'만독귀원', TU2:'독무천리', TU3:'만천화우'
};
const sectLight = {H:'#ff927f', S:'#ffce68', T:'#57eab2'};
let spotlight = null, nextSpot = 0;

function clearSpotlight() {
  spotlight = null;
  if ($('castName')) $('castName').hidden = true;
}

function updateSpotlight(state,now) {
  if (state.phase!=='battle' || state.result || (!state.spectating && (state.watching || state.record))) {
    clearSpotlight();
    return;
  }
  // The desk's chosen story owns both the caption and the pool of light.
  // Ignore concurrent casts even when the short camera move has already ended.
  if (wall && state.broadcast?.focus?.id) {
    clearSpotlight();
    return;
  }
  if (spotlight && !state.players.some(p=>p.id===spotlight.id && p.hp)) clearSpotlight();
  if (frame?.phase!=='battle' || state.tick<=frame.tick || now<nextSpot) return;
  const cue = state.cues?.find(c=>ultimateNames[c.kind] && c.start>frame.tick &&
    state.tick-c.start>=0 && state.tick-c.start<2 && (wall || state.spectating || c.owner===state.selfId));
  const slot = !wall && state.skillCasts?.includes(3) && state.cards?.[5];
  const kind = cue?.kind || slot;
  if (!ultimateNames[kind]) return;
  const caster = state.players.find(p=>p.id===(cue?.owner || state.selfId) && p.hp);
  if (!caster) return;
  const color = sectLight[kind[0]];
  spotlight = {id:caster.id, kind, color, start:now, duration:kind[0]==='S' ? 1080 : 900};
  nextSpot = now + ((wall || state.spectating) && state.alive>16 ? 4000 : spotlight.duration);
  if (wall || state.spectating) {
    const title = $('castName');
    title.style.setProperty('--sect',color);
    title.textContent = caster.nickname+'　·　'+ultimateNames[kind];
    title.hidden = false;
  } else skillTitle.style.setProperty('--sect',color);
}

// Paint below the attack ranges, hazard warnings, sprites and HUD.
const arenaTint = '#0b152733';
let fenceLayer, fenceHasEffects = false;

function drawArenaLight(ctx,points,now,w,h,r) {
  if (studio && !spotlight) studio.backdrop(ctx,points,w,h,now);
  if (!spotlight) return;
  const {id,kind,color,start,duration} = spotlight;
  const age = now-start;
  const at = points.get(id);
  if (!at || reducedMotion.matches) return;
  const rise = kind[0]==='T' ? 330 : 110;
  const power = Math.max(0,Math.min(1,age/rise,(duration-age)/340));
  const radius = Math.max(3*r,Math.min(w,h)*.17);
  const light = ctx.createRadialGradient(at.x,at.y,0,at.x,at.y,radius*1.85);
  light.addColorStop(0,color+'9c');
  light.addColorStop(.24,color+'45');
  light.addColorStop(.55,'#090d2055');
  light.addColorStop(1,'#070a1abb');
  ctx.save();
  // Keep hazard contrast and leave headroom for the confirmed contact.
  ctx.globalAlpha = power*(wall ? .48 : arena.dataset.peril ? .24 : .55);
  ctx.fillStyle = light;
  ctx.fillRect(0,0,w,h);
  ctx.restore();
}

// Shade only the fence pixels. The ground shadow and the fighters stay behind them.
function drawArenaFence(rect,points,now,w,h,r) {
  if (!rect || !arenaFence.naturalWidth) return;
  const {naturalWidth:width,naturalHeight:height} = arenaFence;
  const dynamic = !!(studio || spotlight);
  if (!fenceLayer || dynamic || fenceHasEffects) {
    fenceLayer ??= surface(width,height).getContext('2d');
    fenceLayer.save();
    fenceLayer.globalCompositeOperation = 'copy';
    fenceLayer.drawImage(arenaFence,0,0);
    fenceLayer.globalCompositeOperation = 'source-atop';
    fenceLayer.fillStyle = arenaTint;
    fenceLayer.fillRect(0,0,width,height);
    if (dynamic) {
      // Invert the camera so the screen-space gradient lands on the same world pixels.
      fenceLayer.scale(width/rect[2],height/rect[3]);
      fenceLayer.translate(-rect[0],-rect[1]);
      drawArenaLight(fenceLayer,points,now,w,h,r);
    }
    fenceLayer.restore();
    fenceHasEffects = dynamic;
  }
  ctx.save();
  ctx.imageSmoothingEnabled = rect[2] < width;
  ctx.drawImage(fenceLayer.canvas,...rect);
  ctx.restore();
}

function resetEffects() {
  closeInspection();
  delete arena.dataset.peril;
  clearSpotlight();
  nextSpot = 0;
  inspectPoints.length = 0;
  canvas.classList.remove('inspectable');
  clearSkillTitle();
  feedback.reset();
  healthBars.reset();
  inkSlashes.clear();
  fanTails.clear();
  rockTails.clear();
  plumBlinks.clear();
  lighting.reset();
  slashes.length = 0;
  forceMarks.clear();
  forceCombos.clear();
  specialPunches.clear();
  afterimages.length = 0;
  impacts.clear();
  attacks.clear();
  attackPoses.clear();
  facingRight.clear();
  shake = null;
}

function updateEffects(state, now) {
  // Welcome, rematch and spectator cuts establish a baseline, never replay history.
  const playing = state.phase === 'battle' || state.phase === 'finished';
  const cut = !frame || (state.replayTarget || state.watching) !== frame.watching || state.selfId !== frame.selfId ||
    state.tick < frame.tick || !playing;
  if (cut) resetEffects();
  updateSkillTitle(state,now);
  if (!cut || (state.spectating && frame?.spectating && !state.manual)) updateSpotlight(state,now);
  if (!wall) {
    const own = state.phase==='battle' && !state.watching && !state.record && !state.result &&
      state.players.find(p=>p.id===state.selfId);
    const hp = own?.hp / rules.maxHp;
    const peril = hp>0 && hp<=.3 ? hp<=.05 ? 'last' : hp<=.15 ? 'critical' : 'low' : '';
    if (peril !== (arena.dataset.peril||'')) {
      if (peril) arena.dataset.peril=peril;
      else delete arena.dataset.peril;
    }
  }
  if (playing) {
    const continuing = !cut && (frame.phase === 'battle' || frame.phase === 'finished');
    rememberAfterimages(state,continuing ? frame.tick : -1);
    // Keep the last 100 ms of the return after the swing leaves the snapshot.
    for (const s of state.swings) {
      if (!s.thrust || s.tick > state.tick || (continuing && s.tick <= frame.tick)) continue;
      if (s.pull || s.quick) specialPunches.set(s.from,{s,start:now-(state.tick-s.tick)*rules.tickMs});
      else specialPunches.delete(s.from);
    }
  }
  if (cut || frame.phase !== 'battle' && frame.phase !== 'finished') return;
  const before = new Map(frame.players.map(p=>[p.id,p]));
  // A newly visible fighter establishes a baseline, even if the server still
  // carries a burst from before the camera cut.
  for (const p of state.players) {
    const prior = before.get(p.id);
    if (!prior) continue;
    p.mountainBursts = prior.mountainBursts;
    for (let age = 0; age < 8 && state.tick-age > frame.tick; age++) {
      if (p.mountainBreaks & (1 << age))
        (p.mountainBursts ??= []).push(now-age*rules.tickMs);
    }
  }
  if (state.tick === frame.tick || frame.phase !== 'battle') return;
  feedback.collect(state,frame,now,rules.tickMs,augments.get('tang')?.reach,rules.maxHp);
  // Do not let a simultaneous heal erase impact strength. Two broadcast
  // ticks may contain very different hits on the same fighter.
  const losses = new Map();
  for(const h of state.hits){
    if(h.tick<=frame.tick||h.tick<state.tick-1||!h.damage)continue;
    const key=h.to*2+(h.tick===state.tick?1:0);
    losses.set(key,(losses.get(key)||0)+h.damage);
  }
  healthBars.collect(state,frame,before,losses,now,rules.maxHp,rules.tickMs);
  const players = new Map(state.players.map(p=>[p.id,p]));
  for (const p of frame.players) {
    if (!players.has(p.id)) {
      forceMarks.delete(p.id);
      attacks.delete(p.id);
      attackPoses.delete(p.id);
      facingRight.delete(p.id);
    }
  }
  // Keep the existing blossoms still when another stack arrives. On a camera cut
  // a missing start time means the blossom is already fully drawn.
  for (const p of state.players) {
    if (!p.force) { forceMarks.delete(p.id); continue; }
    const previous = before.get(p.id);
    const starts = forceMarks.get(p.id) || [];
    starts.length = p.force;
    for (let i = previous?.force || 0; previous && i < p.force; i++) starts[i] = now;
    forceMarks.set(p.id,starts);
  }
  for (const s of state.swings) {
    if (s.tick <= frame.tick || s.tick > state.tick) continue;
    const age = (state.tick - s.tick) * rules.tickMs;
    if (s.force)
      forceCombos.set(s.from,{s,start:now-age});
    else if (!s.thrust && age < slashMs)
      slashes.push({strong:s.strong,reach:s.reach,x:s.x,y:s.y,angle:s.angle*Math.PI/180,start:now-age});
    if (s.followUp || !players.has(s.from) || !before.has(s.from) || age >= (s.thrust ? 280 : 180)) continue;
    const prev = attacks.get(s.from);
    const windup = s.thrust && prev?.kind==='aim' ? smooth(Math.min(1,(now-prev.start)/300)) : 0;
    if (s.thrust)
      attackPoses.set(s.from,{start:now,duration:280});
    startMotion(s.from,s.thrust?'thrust':'blade',s.angle,now,windup);
  }

  for (const cue of state.cues || []) {
    if (cue.kind==='TU3Burst' && cue.start>frame.tick && cue.start<=state.tick &&
        players.has(cue.owner) && before.has(cue.owner))
      attackPoses.set(cue.owner,{start:now,duration:250});
  }
  for (const p of state.players) {
    const prev = before.get(p.id);
    if (!prev) {
      impacts.delete(p.id);
      continue;
    }
    const cut = p.cut;
    if (state.phase !== 'battle' || !p.hp || (p.hidden && p.augment!=='tang') || p.stunUntil > state.tick ||
        state.cues?.some(c=>c.kind==='HU3' && c.owner===p.id)) {
      attackPoses.delete(p.id);
    } else if (p.actionMask & (state.tick-frame.tick>1 ? 3 : 1)) {
      // Adjacent sprays can arrive together in a two-tick phone snapshot.
      const repeat = p.actionMask===3 && state.tick-frame.tick>1;
      attackPoses.set(p.id,{start:now,duration:repeat ? 300 : p.augment==='tang' ? 250 : 280,repeat});
    } else if (cut && cut.tick > frame.tick && cut.tick <= state.tick) {
      // Start at frame zero even when this release was in the older half of a phone packet.
      attackPoses.set(p.id,{start:now,duration:cut.ticks*rules.tickMs});
      facingRight.set(p.id,cut.right);
    } else if (p.augment==='hwasan' && p.mode==='evade' && prev.mode!=='evade') attackPoses.delete(p.id);
    const aiming = attacks.get(p.id)?.kind==='aim';
    const hit = impacts.get(p.id);
    if (state.phase!=='battle' || !p.hp || p.hidden || p.mode==='evade' ||
        p.stunUntil>state.tick || (hit && now-hit.last<impactMs)) attacks.delete(p.id);
    else if (p.aim>=0 && prev.aim<0) startMotion(p.id,'aim',p.aim,now);
    else if (p.spraying && !prev.spraying) startMotion(p.id,'spray',0,now);
    else if (p.aim<0 && aiming) attacks.delete(p.id);
    // A packet may contain two strikes. Ignore the older pair if already shown.
    const older = state.tick - frame.tick > 1 ? p.impact >> 2 : 0;
    const current = p.impact & 3;
    const first = older || current || (prev.hp > p.hp ? 2 : 0);
    if (!first) continue;
    attacks.delete(p.id);
    const second = older && current;
    // The last-three phone log can undercount a simultaneous volley.
    const a=losses.get(p.id*2+(older?0:1))||0;
    const b=second===2?(losses.get(p.id*2+1)||0):0;
    const damage=first===2?Math.max(a,prev.hp-p.hp-b):0;
    const nextDamage=second===2?Math.max(b,prev.hp-p.hp-damage):0;
    const tier=damageTier(damage), nextTier=damageTier(nextDamage);
    const origin = glide.get(p.id);
    if (origin && !origin.pushed) origin.hold = first===1 ? shieldHit.stop : tier.stop;
    const own = !wall && !state.watching && state.selfId === p.id;
    const last = now + (second ? rules.tickMs : 0);
    const dir = !origin?.pushed && first===2 && recoil(p,state.tick-(older?1:0),state.hits,players);
    const nextDir = !origin?.pushed && second===2 && recoil(p,state.tick,state.hits,players);
    impacts.set(p.id,{start:now,last,first,second,own,tier,nextTier,dir,nextDir,pose:prev.walkFrame});
    if (!reducedMotion.matches && own && (first === 2 || second === 2)) {
      shake = {start:first === 2 ? now : last, strength:shakeStrength(Math.max(damage,nextDamage,prev.hp-p.hp))};
    }
  }
}

function damageTier(damage) {
  return damageHits[damage<=6 ? 0 : damage<=15 ? 1 : damage<=29 ? 2 : 3];
}

// Scale around the feet. Repeated hits always use the original dimensions.
function impactPose(hit,now) {
  const follow = hit.second && now >= hit.last;
  const age = now - (follow ? hit.last : hit.start);
  const kind = follow ? hit.second : hit.first;
  const {stop,squash} = kind===1 ? shieldHit : follow ? hit.nextTier : hit.tier;
  const power = squash*(hit.own ? 1 : .5);
  const rising = age < reboundMs;
  // Hold only the struck sprite at maximum compression. It rejoins the
  // original animation by 120 ms, even on consecutive hits.
  const hold = reducedMotion.matches || kind!==2 || stop<70 ? 0 : stop-32;
  const t = rising ? Math.max(0,age-hold)/(reboundMs-hold) : (age-reboundMs)/(impactMs-reboundMs);
  const ease = smooth(t);
  const dir = follow ? hit.nextDir : hit.dir;
  const kick = dir && rising ? (hit.own ? 4 : 2)*(1-ease) : 0;
  return {
    accent:hold && age<reboundMs ? (1-t)**2 : 0,
    flash:age < flashMs ? kind : 0,
    pose:age < stop ? hit.pose : null,
    x:kick ? dir.x*kick : 0, y:kick ? dir.y*kick : 0,
    sx:1 + power*(rising ? 1-1.5*ease : -.5*(1-ease)),
    sy:1 + power*(rising ? -1+1.75*ease : .75*(1-ease))
  };
}

function updateDust(state, previous) {
  if (state.phase !== 'battle' || previous?.phase !== 'battle' ||
      state.watching !== previous.watching || state.tick < previous.tick) {
    dust.length = 0;
    return;
  }
  // Frames 1 and 4 touch the ground. Frame 0 also represents standing still.
  if (state.tick===previous.tick) return;
  for (const p of state.players) {
    if (!p.hp || (p.walkFrame !== 1 && p.walkFrame !== 4)) continue;
    const from = glide.get(p.id);
    if (from && !from.pushed && from.walkFrame !== p.walkFrame)
      dust.push({id:p.id,x:from.x, y:from.y, start:arrived});
  }
}

function drawDust(ox, oy, scale, r) {
  const now = performance.now();
  const cell = dustSheet.naturalHeight;
  for (let i = dust.length - 1; i >= 0; i--) {
    const puff = dust[i];
    const progress = (now - puff.start) / dustMs;
    if (progress >= 1) {
      dust.splice(i, 1);
      continue;
    }
    if (!cell) continue;
    const index = Math.floor(progress * dustSheet.naturalWidth / cell);
    const subject=wall ? frame.broadcast?.focus?.id : frame.watching || frame.selfId;
    const swift=puff.id===subject && !wall && (frame.gauge?.flags&8) && frame.cards?.includes('H05');
    ctx.save();
    ctx.imageSmoothingEnabled=false;
    ctx.globalAlpha=(subject===puff.id ? 1 : frame.alive>16 ? .38 : .8)*
      (swift ? 1 : 1-progress*.75);
    ctx.drawImage(dustSheet, index*cell, 0, cell, cell,
      Math.round(ox + puff.x*scale - r/2), Math.round(oy + puff.y*scale + r*0.4), r, r);
    ctx.restore();
  }
}

// Each sheet is a lossless WebP. tools/shrink-sheets.py limits the largest ones to 256 colours;
// the rest keep the exact pixels of the Unity Resources PNG. Time comes from the server tick, never from the first snapshot that happened to arrive.
function skillSheet(name, width, height, columns, version = '') {
  const image = loadImage('Skill' + name + '.webp' + version);
  return {image, width, height, columns};
}
const skills = {
  roar:skillSheet('LionRoar',240,240,7),
  wallImpact:skillSheet('WallImpact',128,128,13),
  fallingRock:skillSheet('FallingRock',160,200,9),
  arrowPath:skillSheet('ArrowPath',288,40,4),
  arrow:skillSheet('ArrowShot',144,16,1),
  palm:skillSheet('WallBreakPalm',128,128,9),
  weight:skillSheet('ThousandWeight',144,144,12),
  // One row per frame, so the version keeps an hour-old cached copy of the previous layout out.
  guarding:skillSheet('GuardingQi',44,44,72,'?v=2'),
  step:skillSheet('DiamondStep',100,100,32),
  ink:skillSheet('InkSlash',192,96,8),
  plum:skillSheet('PlumSeal',128,128,6),
  blink:skillSheet('PlumBlink',176,176,20),
  diamond:skillSheet('DiamondBody',66,66,36),
  rebound:skillSheet('Rebound',244,244,5),
  afterimage:skillSheet('PlumAfterimage',64,64,50),
  qiGuard:skillSheet('QiGuard',100,100,27),
  qiGuardHit:skillSheet('QiGuardHit',108,108,8),
  whirlBack:skillSheet('WhirlBack',128,128,6),
  whirlFront:skillSheet('WhirlFront',128,128,6),
  veilBack:skillSheet('VeilBack',96,96,16),
  veilFront:skillSheet('VeilFront',96,96,16),
  forceStack:skillSheet('ForceStack',110,110,10),
  forceCombo:skillSheet('ForceCombo',180,180,11),
  parry:skillSheet('Parry',96,96,6),
  fist:skillSheet('Fist',160,100,12),
  quickFist:skillSheet('QuickFist',168,144,5),
  strongWind:skillSheet('PoisonWindStrong',192,192,5),
  strongScent:skillSheet('SoulScentStrong',192,192,9),
  scent:skillSheet('SoulScent',192,192,9),
  poisonStrong:skillSheet('PoisonStackStrong',128,128,16),
  poison:skillSheet('PoisonStack',64,64,16),
  mountainMark:skillSheet('MountainBreakFistMark',112,112,12),
  hundredStep:skillSheet('HundredStepFist',200,112,5),
  gold:skillSheet('Gold',64,60,12),
  mint:skillSheet('Mint',64,60,12),
  wall:skillSheet('Wall',160,134,10),
  wind:skillSheet('PoisonWind',192,192,5),
  fan:skillSheet('Fan',160,160,8),
  rain:skillSheet('Rain',160,160,8)
};

// The sheets decode to 350 MB, so browsers drop and decode them again whenever a
// crowded battle switches between them. Repack every sheet once without its empty
// margins and repeated frames. No pixel changes, and all of them stay ready to draw.
async function packSheet(sheet) {
  const {image,width,height,columns} = sheet;
  const bitmap = await createImageBitmap(image);
  const strip = document.createElement('canvas');
  strip.width = columns*width;
  strip.height = height;
  const read = strip.getContext('2d',{willReadFrequently:true});
  const cells = [], unique = new Map();
  for (let top=0;top+height<=bitmap.height;top+=height) {
    // Leave time for input and drawing between rows.
    await new Promise(resolve=>setTimeout(resolve,0));
    read.clearRect(0,0,strip.width,height);
    read.drawImage(bitmap,0,-top);
    const pixels = new Uint32Array(read.getImageData(0,0,strip.width,height).data.buffer);
    for (let column=0;column<columns;column++) {
      let left = width, right = -1, first = height, last = -1, a = 0, b = 0;
      for (let py=0;py<height;py++) {
        const start = py*strip.width+column*width;
        for (let px=0;px<width;px++) {
          const color = pixels[start+px];
          // Alpha is the high byte.
          if (color<0x1000000) continue;
          if (px<left) left = px;
          if (px>right) right = px;
          if (first===height) first = py;
          last = py;
          const mark = color ^ Math.imul(py*width+px+1,0x9e3779b1);
          a = Math.imul(a^mark,0x85ebca77);
          b = Math.imul(b+mark,0xc2b2ae3d) ^ (b>>>15);
        }
      }
      if (right<0) { cells.push(null); continue; }
      const key = [left,right,first,last,a,b].join();
      let cell = unique.get(key);
      if (!cell) {
        // One clear pixel keeps scaled edges the same and neighbours apart.
        left = Math.max(0,left-1);
        first = Math.max(0,first-1);
        const w = Math.min(width,right+2)-left, h = Math.min(height,last+2)-first;
        cell = {x:left,y:first,w,h,fromX:column*width+left,fromY:top+first};
        unique.set(key,cell);
      }
      cells.push(cell);
    }
  }
  // Rows of similar height waste the least space.
  const order = [...unique.values()].sort((a,b)=>b.h-a.h);
  let x = 0, y = 0, row = 0, right = 0;
  for (const cell of order) {
    if (x+cell.w>2048) { x = 0; y += row; row = 0; }
    cell.sx = x;
    cell.sy = y;
    x += cell.w+1;
    row = Math.max(row,cell.h+1);
    right = Math.max(right,x);
  }
  const surface = document.createElement('canvas');
  surface.width = right;
  surface.height = y+row;
  const paint = surface.getContext('2d');
  if (paint) {
    for (const {fromX,fromY,w,h,sx,sy} of order) paint.drawImage(bitmap,fromX,fromY,w,h,sx,sy,w,h);
    surface.addEventListener('contextlost',()=>{ sheet.surface = null; });
    sheet.cells = cells;
    sheet.surface = surface;
  }
  bitmap.close();
}
// One at a time, so only one full-size sheet is open. Until then the original is drawn.
let packing = Promise.resolve();
for (const sheet of Object.values(skills)) {
  sheet.image.addEventListener('load',()=>{
    packing = packing.then(()=>packSheet(sheet)).catch(()=>{});
  },{once:true});
}

// H15 is sent for 16 ticks. Finish the remaining 17 ticks of petals locally.
const afterimages = [];
function rememberAfterimages(state,last) {
  // Images are ordered by cast tick. Remove a whole expired batch at once.
  let expired = 0;
  while (expired < afterimages.length && afterimages[expired].until + 17 <= state.tick) expired++;
  if (expired) afterimages.splice(0,expired);
  // Active images are already culled on phones. Replace that batch so a
  // cast entering the view mid-animation appears once, at its current age.
  if (!wall) {
    while (afterimages.length && afterimages.at(-1).until>state.tick) afterimages.pop();
  }
  for (const image of state.images || []) {
    if (!wall || image.until - 16 > last) afterimages.push(image);
  }
}

function drawAfterimages(tick,ox,oy,scale,r,w,h) {
  // The graph draws a padded 34px sprite 11.5 units high in an 18-unit square.
  const size = r * 34/16 * 18/11.5;
  let active = false;
  for (const image of afterimages) {
    const age = tick - (image.until - 16);
    if (age < 0 || age >= 33) continue;
    active = true;
    const x = ox + image.x*scale, y = oy + image.y*scale;
    if (x < -size || y < -size || x > w+size || y > h+size) continue;
    const index = (image.hair*6 + image.walkFrame)*50 + Math.floor(age*rules.tickMs*.03);
    // Decoys stay readable until release. Only the petals outlive the server image.
    const opacity = (afterimages.length>8 ? .48 : .81)*skillTail((age-16)*rules.tickMs,.28);
    skillFrame(skills.afterimage,index,x,y,size,.5,.5,0,opacity,image.right);
  }
  return active;
}

const flurries = new Map();
const anchors=new Map(), eyes=new Map(), guarding=new Map();
const flankRings = new Set();
const diamonds = new Map(), veils = new Map(), qiGuards = new Map(), guardHits = new Map(), whirls = new Map();
const skillRanges = {TU1:144,TU2:172.8,TU3:144,HU3:108};

// Keep the atlas clock and the contact clock separate. Never restart an accent
// just because a second snapshot or a second layer drew the same frame.
const skillContactMs = 70;
function skillTail(ageMs, floor=.24) {
  return 1-(1-floor)*Math.min(1,Math.max(0,(ageMs-skillContactMs)/210));
}

function skillLevel(owner,crowded) {
  const focus = wall ? frame.broadcast?.focus?.id || spotlight?.id :
    frame.watching || frame.replayTarget || frame.selfId;
  if (owner && owner===focus) return 1;
  return crowded ? .46 : wall && focus ? .72 : .94;
}

// A single edged glint on an actual collision, shield break or detonation. Contact
// alone does not imply damage. The hit log owns loss, block and miss labels.
function skillContact(x,y,r,color,ageMs,opacity) {
  if (!(ageMs>=0 && ageMs<skillContactMs) || reducedMotion.matches) return;
  const d = Math.max(1,Math.round(r/10));
  ctx.save();
  ctx.translate(Math.round(x),Math.round(y));
  ctx.globalAlpha = opacity;
  ctx.fillStyle = '#09182d';
  ctx.fillRect(-3*d,-2*d,6*d,4*d);
  ctx.fillRect(-2*d,-3*d,4*d,6*d);
  ctx.fillStyle = color;
  ctx.fillRect(-3*d,-d,6*d,2*d);
  ctx.fillRect(-d,-3*d,2*d,6*d);
  ctx.fillStyle = '#fff6db';
  ctx.fillRect(-d,-d,2*d,2*d);
  ctx.restore();
}

// The body layers are shared with the character pass. Preserve every atlas
// cell, especially the stack count and the remaining shield strength.
function skillLayerOpacity(sheet,index) {
  switch(sheet) {
    case skills.veilFront:
    case skills.veilBack:
      return index<64 ? .28 : 1; // No blossoms remain after expiry, cancel or last parry.
    case skills.qiGuard: return skillTail((index%86-60)/.03,.32);
    case skills.forceStack: return index<20 ? .8 : index<40 ? .9 : 1;
    case skills.whirlBack:
    case skills.whirlFront: return skillTail((index-9)/.03,.35);
    case skills.diamond: {
      const pose = index%72;
      return pose<41 ? .8*skillTail((pose-30)/.03,.42) : skillTail((pose-41)/.03,.54);
    }
    case skills.mountainMark: return index<90 ? .78 : skillTail((index-90)/.03,.45);
    case skills.wind:
    case skills.strongWind: return skillTail((index-4)/.03,.36);
    default: return 1;
  }
}

function skillFrame(sheet, index, x, y, size, pivotX, pivotY, angle, opacity, mirror=false) {
  const {image,width,height,columns} = sheet;
  if (!image.naturalWidth || index < 0 || index >= columns * image.naturalHeight / height) return;
  ctx.save();
  // Keep body overlays on their device-pixel-aligned sprite pivots and
  // hazards on their exact path. Snap decorative art only at the last step.
  if (sheet===skills.guarding || sheet===skills.diamond || sheet===skills.arrow ||
      sheet===skills.arrowPath || sheet===skills.fallingRock) ctx.translate(x,y);
  else ctx.translate(Math.round(x),Math.round(y));
  if (angle) ctx.rotate(angle*Math.PI/180);
  if (mirror) ctx.scale(-1,1);
  ctx.globalAlpha = opacity*skillLayerOpacity(sheet,index);
  ctx.imageSmoothingEnabled = false;
  const scale = size/width;
  if (sheet.surface) {
    const cell = sheet.cells[index];
    if (cell) ctx.drawImage(sheet.surface,cell.sx,cell.sy,cell.w,cell.h,
      (cell.x-width*pivotX)*scale,(cell.y-height*pivotY)*scale,cell.w*scale,cell.h*scale);
  } else ctx.drawImage(image,index%columns*width,Math.floor(index/columns)*height,width,height,
    -size*pivotX,-height*pivotY*scale,size,height*scale);
  ctx.restore();
}

// Both graphs share a body pivot, with source sizes 22 and 36. Mirror the
// left-facing cut for rightward attacks so the flowers stay above the head.
function drawForceCombos(markers,ox,oy,scale,r,now,crowded) {
  for (const [id,{s,start}] of forceCombos) {
    const i = Math.floor((now-start)*.03);
    if (i >= forceFrames) { forceCombos.delete(id); continue; }
    const at = markers?.get(id);
    const right = Math.abs(s.angle) <= 90;
    skillFrame(skills.forceCombo,(s.force-1)*forceFrames+i,at?.x ?? ox+s.x*scale,at?.y ?? oy+s.y*scale,
      7.2*r,.5,.5,right ? s.angle : s.angle+180,skillLevel(id,crowded)*skillTail(now-start-130,.36),right);
  }
}

// The supplied graph projects the floor at 0.595. Pick the nearest baked
// elevation, then rotate the remaining angle so the coil lands on the target.
function drawScent(players, points, r, front) {
  for (const p of players) {
    if (!p.scentTarget || (front ? p.scentAge>=18 : !p.scentMoving)) continue;
    const a=points.get(p.id), b=points.get(p.scentTarget);
    if (!a || !b) continue;
    const dx=b.x-a.x, dy=b.y-a.y, length=Math.hypot(dx,dy);
    if (length<1) continue;
    const angle=Math.atan2(dy,dx)*180/Math.PI;
    const level=skillLevel(p.id,players.length>8);
    if (!front) {
      skillFrame(p.fivePoisons ? skills.strongScent : skills.scent,90+4+frame.tick%10,a.x,a.y+r*.8,r*6,.5,.5,angle,level*.61);
      continue;
    }
    const elevation=Math.round(Math.atan2(-dy,.595*Math.abs(dx))*4/Math.PI);
    const rad=elevation*Math.PI/4;
    const vx=Math.cos(rad)*(dx<0?-1:1), vy=-Math.sin(rad)*.595;
    const width=length*48/(14*Math.hypot(vx,vy));
    skillFrame(p.fivePoisons ? skills.strongScent : skills.scent,(2+elevation)*18+p.scentAge,a.x,a.y+r*.8,width,.5,.5,
      angle-Math.atan2(vy,vx)*180/Math.PI,level*skillTail((p.scentAge-12)*rules.tickMs,.35),dx<0);
  }
}

function drawGuardHits(id,x,y,r,tick) {
  const blocks = guardHits.get(id);
  if (!blocks) return;
  const level = skillLevel(id,frame.players.length>8);
  // Two overlapping earlier parries must not outshine the final direction.
  const spent = blocks.some(c=>c.kind==='H07Parry' && c.guards===0);
  for (const c of blocks) {
    const age = (tick-c.start)*rules.tickMs;
    const i = Math.floor(age*.03);
    if (i<0 || i>=24) continue;
    // Both hits face left. The guard uses a body pivot, the parry meets the veil's edge.
    const broken = c.guards===0;
    const emphasis = broken ? 1 : spent && c.kind==='H07Parry' ? .38 : .79;
    const alpha = level*emphasis*skillTail(age);
    if (c.kind==='H12Hit')
      skillFrame(skills.qiGuardHit,broken ? 24+i : i,x,y,5.4*r,.5,.5,c.angle+180,alpha);
    else skillFrame(skills.parry,i,x,y,2.4*r,1.05,.5,c.angle+180,alpha);
    if (c.kind==='H12Hit' && broken && age<skillContactMs) {
      const a = c.angle*Math.PI/180;
      skillContact(x+1.4*r*Math.cos(a),y+1.4*r*Math.sin(a),r,
        '#8de5ff',age,level);
    }
  }
}

function effectGap(p) {
  return bodyEffectGap(p) + (p.poisonStrong ? 48 : p.poisonStage ? 28 : 0);
}

function bodyEffectGap(p) {
  if (wall && specialPunches.get(p.id)?.s.quick) return 38;
  if (p.mountainMark || p.mountainBursts?.length) return 24;
  return p.force || forceCombos.has(p.id) || qiGuards.has(p.id) || eyes.has(p.id) ? 16 : 0;
}

// 30 fps atlas: four 64-frame cuts, then 72 frames each of floor ink and foreground petals.
function drawPlumBlinks(tick,ox,oy,scale,crowded,front,markers) {
  const paint = (point,index,opacity) => skillFrame(skills.blink,index,
    ox+point.x*scale,oy+point.y*scale,176*scale,.5,.5,0,opacity);
  for (const cast of plumBlinks.values()) {
    const age = tick-cast.start;
    if (age<0 || age>=60) continue;
    const opacity = skillLevel(cast.owner,crowded)*Math.min(1,(60-age)/6);
    if (front) for (const cut of cast.cuts) {
      const elapsed = (age-1-3*cut.id)*rules.tickMs;
      const i = Math.floor(elapsed*.03);
      if (i<0 || i>=64) continue;
      // Freeze the first displayed position in arena units, even when the layout changes.
      const mark = markers?.get(cut.target);
      const anchor = cast.anchors[cut.id] ??= mark ?
        {x:(mark.x-ox)/scale,y:(mark.y-oy)/scale} : cut;
      paint(anchor,64*cut.id+i,opacity*skillTail(elapsed,.19));
    }
    const i = Math.floor(((age-12)*rules.tickMs-30)*.03);
    if (cast.kind==='HU3Bloom' && i>=0 && i<72)
      paint(cast,(front?328:256)+i,opacity*(front ? .58 : .71)*skillTail((i-8)/.03,.52));
  }
}

// The first six frames of Plum Blink carry a white stroke from (15,100) to (160,75).
// Aim the bundle at the same endpoint, even on phones without the target row.
function drawSwordRays(c,index,x,y,scale,alpha) {
  if (index<0 || index>=6) return;
  const count = c.guards || 1;
  const length = Math.max(24,c.radius)*scale;
  const direction = c.angle*Math.PI/180;
  const tx = x + c.radius*scale*Math.cos(direction), ty = y + c.radius*scale*Math.sin(direction);
  for (let i=0;i<count;i++) {
    const offset = i-(count-1)/2;
    const angle = c.angle + offset*8;
    const radians = angle*Math.PI/180;
    skillFrame(skills.blink,index,tx-length/2*Math.cos(radians),ty-length/2*Math.sin(radians),
      length*176/146,.5,.5,angle+10,alpha*skillTail(index/.03,.15)/(1+Math.abs(offset)*.3));
  }
}

// Only the initial impact of Ground Wall. Stone slabs start rising at frame 3.
function drawShock(age,x,y,radius,alpha) {
  if (age>=0 && age<6)
    skillFrame(skills.wall,Math.floor(age/2),x,y,radius/.29,.5,1-32/84,0,alpha*skillTail(age*rules.tickMs));
}

function drawRing(x,y,radius,color='#ffd380',width=3) {
  ctx.beginPath();
  ctx.arc(x,y,radius,0,2*Math.PI);
  ctx.strokeStyle=color;
  ctx.lineWidth=width;
  ctx.stroke();
}

// Recovery and seal accents need a confirmed result. Index only the matching
// events once per draw, even with many concurrent four-second auras.
const healingAuras = new Map(), sealHits = new Map();
function drawSkills(positions,ox,oy,scale,r,crowded,now) {
  flurries.clear();
  veils.clear();
  anchors.clear(); eyes.clear(); guarding.clear();
  diamonds.clear();
  flankRings.clear();
  whirls.clear();
  qiGuards.clear();
  guardHits.clear();
  const tick = frame.tick + (now-tickArrived)/rules.tickMs;
  healingAuras.clear();
  sealHits.clear();
  for (const e of frame.feedback || []) {
    if (e.kind!=='SU2' && e.kind!=='HU2') continue;
    if (!(e.value>0) || e.tick>tick || (tick-e.tick)*rules.tickMs>=skillContactMs) continue;
    if (e.kind==='SU2' && e.owner===e.target) healingAuras.set(e.owner,e.tick);
    if (e.kind==='HU2') sealHits.set(e.owner,e.target);
  }
  for (const c of fanTails.values()) {
    const t = (tick-c.start)*rules.tickMs/1000;
    // The inward pull is over. Clear room for the outward spray at this origin.
    if (t>=1.2 && t<2) skillFrame(skills.fan,Math.floor(t*24),ox+c.x*scale,oy+c.y*scale,
      360*scale,.5,.68,0,skillLevel(c.owner,crowded)*.61*skillTail((t-1.2)*1000,.25));
  }
  for (const c of inkSlashes.values()) {
    const age = tick-c.start, index = Math.floor(age);
    if (index<0 || index>=inkFrames) continue;
    // The warning outline remains full length. Only the painted ink recedes.
    const opacity = age<8 ? .54+.36*age/8 : skillTail((age-8)*rules.tickMs,.31);
    skillFrame(skills.ink,index,ox+c.x*scale,oy+c.y*scale,162*scale/.82,.1,.5,c.angle,
      skillLevel(c.owner,crowded)*opacity);
  }
  for (const w of frame.walls || []) {
    // Preserve the first and last nine ticks while stretching the hold to four seconds.
    const age = tick - (w.until-80);
    const index = Math.floor(age<9 ? age : age<71 ? 9+(age-9)*42/62 : age-20);
    if (age>=0 && age<80) {
      // A wall stays solid through its closing animation, even during another close-up.
      const level = Math.max(.65,skillLevel(w.owner,crowded));
      skillFrame(skills.wall,index,ox+w.x*scale,oy+w.y*scale,72*scale/.29,.5,1-32/84,0,
        level*skillTail((age-9)*rules.tickMs,.86));
    }
  }
  for (const c of frame.cues || []) {
    const t = (tick-c.start)*rules.tickMs/1000;
    const i = Math.floor(t*30);
    // Pose-dependent layers are drawn at the final crowd marker, not the raw position.
    switch(c.kind){
      case 'H08': if(t>=0 && t<.8)flankRings.add(c.owner); continue;
      case 'S09': if(i<60)anchors.set(c.owner,i); continue;
      case 'S09Eye': if(i<60)eyes.set(c.owner,60+Math.floor(i*36/60)); continue;
      case 'S12': if(i<90)guarding.set(c.owner,i*72+c.guards-1); continue;
    }
    // Draw around the final sprite position, including displaced crowd markers.
    if (c.kind==='S07' || c.kind==='S07Hit') {
      // Each hair/pose has 41 guard frames followed by 31 impact frames.
      const hit = c.kind==='S07Hit', i = Math.floor(t*30);
      if (i>=0 && i<(hit ? 31 : 41)) diamonds.set(c.owner,hit ? 41+i : i);
      continue;
    }
    if (c.kind==='H14') {
      if (t>=0 && t<1) whirls.set(c.owner,Math.floor(t*30));
      continue;
    }
    if (c.kind==='H07') {
      const i = Math.floor(t*30);
      // First 64 frames have no blossoms, then 40 frames per remaining guard count.
      if (i>=0 && i<64) veils.set(c.owner,i + (c.guards && i<40 ? 64+40*(c.guards-1) : 0));
      continue;
    }
    if (c.kind==='H12') {
      // Each blossom count has the same 86-frame timeline, including the petal fade.
      const i = Math.floor(t*30);
      if (i>=0 && i<86) qiGuards.set(c.owner,(c.guards-1)*86+i);
      continue;
    }
    if (c.kind==='H07Parry' || c.kind==='H12Hit') {
      if (c.kind==='H12Hit' && !c.guards && t<.8) qiGuards.set(c.owner,null);
      if (!guardHits.has(c.owner)) guardHits.set(c.owner,[]);
      guardHits.get(c.owner).push(c);
      continue;
    }
    const x = ox+c.x*scale, y = oy+c.y*scale;
    const owner = positions.get(c.owner);
    const cx = owner?.x ?? x, cy = owner?.y ?? y;
    const alpha = skillLevel(c.owner,crowded);
    const ageMs = (tick-c.start)*rules.tickMs;
    switch (c.kind) {
      case 'H03':
      case 'H06':
        drawSwordRays(c,i,x,y,scale,alpha);
        break;
      case 'S13':
        skillFrame(skills.roar,i,x,y,86.4*scale*60/18.5,.5,.5,0,
          alpha*(t<.3 ? .64+t : skillTail(ageMs-300,.37)));
        drawShock(tick-c.start-6,x,y,86.4*scale,alpha);
        break;
      case 'wallImpact':
        if(i<13)skillFrame(skills.wallImpact,(c.angle+1)*13+i,x,y,108*scale,.5,.5,0,alpha*.75*skillTail(ageMs));
        break;
      case 'S11':
        drawShock(tick-c.start,x,y,36*scale,alpha);
        // Compact phone cues have no owner or damage. Stamp the fixed collision
        // point even on a block, never the displaced character marker.
        if(i<27)skillFrame(skills.palm,(c.angle+1)*27+i,x,y,128*scale,.5,.5,0,alpha*skillTail(ageMs,.4));
        skillContact(x,y,r,'#ffda80',ageMs,alpha);
        break;
      case 'S15':
        if(i<26)skillFrame(skills.step,c.pose*53+i,x,y,7.5*r,.5,.5,0,alpha*.81*skillTail(ageMs-130),c.right);
        break;
      case 'rebound': {
        // Follow the interpolated body until the server supplies the impact point.
        const follow = frame.tick-c.start < 5;
        if (!follow) drawShock(tick-c.start-5,x,y,86.4*scale,alpha);
        skillFrame(skills.rebound,i,follow?cx:x,follow?cy:y,86.4*scale*44/19,.5,.5,0,
          alpha*(follow ? .62+Math.min(.3,t*1.2) : skillTail(ageMs-250,.38)));
        break;
      }
      case 'HU2': {
        const target = positions.get(c.target);
        const hit = sealHits.get(c.owner)===c.target && !reducedMotion.matches;
        if (target) skillFrame(skills.plum,i,target.x,target.y,128*scale,.5,.5,0,
          alpha*(hit ? 1 : .72)*skillTail(ageMs-1000,.48));
        break;
      }
      case 'SU1':
        flurries.set(c.owner,c);
        if (t >= 2.5 && t < 3 && !specialPunches.has(c.owner))
          skillFrame(skills.fist,Math.min(89,i),cx,cy,240*scale,.25,.5,c.angle,alpha*(.58+.76*(t-2.5)));
        break;
      case 'SU1Finish':
        flurries.set(c.owner,c);
        if (t < .7) skillFrame(skills.fist,90+i,x,y,160*scale,.25,.5,c.angle,alpha*.54*skillTail(ageMs,.32));
        break;
      case 'SU2':
      case 'TU2': {
        const gold = c.kind==='SU2';
        const pulse = gold && healingAuras.get(c.owner)>=c.start && !reducedMotion.matches;
        if (owner && t < (gold ? 4 : 3))
          skillFrame(gold?skills.gold:skills.mint,Math.floor(t*16),cx,cy+r,4*r,.5,53/60,0,
            alpha*(pulse ? 1 : .64));
        break;
      }
      case 'TU1':
        if (t < 1.2) skillFrame(skills.fan,Math.floor(t*24),cx,cy,360*scale,.5,.68,0,alpha*(.62+.28*t));
        break;
      case 'TU3':
        if (t < .6) skillFrame(skills.rain,Math.floor(t*25),cx,cy,360*scale,.5,.68,0,alpha*(.56+.6*t));
        break;
      case 'TU3Burst':
        if (t < 1.95) skillFrame(skills.rain,15+Math.floor(t*24),x,y,360*scale,.5,.68,0,alpha*skillTail(ageMs,.3));
        skillContact(x,y,r,'#67f3c0',ageMs,alpha);
        break;
    }
  }
}

function drawThrust(s, ox, oy, scale, now, crowded) {
  const fist={...augments.get('shaolin'),...s};
  const age = frame.tick - s.tick + (now - tickArrived) / rules.tickMs;
  if (!fist || age >= fist.travel + fist.fade || age < 0) return false;
  const flurry = flurries.get(s.from);
  // A swing can remain in the snapshot for eight ticks after release. Do not
  // bring its ordinary thrust back when the three-second flurry switches to impact.
  if (flurry?.kind==='SU1Finish' && s.tick<flurry.start) return false;
  if (flurry?.kind==='SU1' && s.tick>=flurry.start && skills.fist.image.naturalWidth) {
    const seconds=(s.tick-flurry.start+age)*rules.tickMs/1000;
    if (seconds<2.5) skillFrame(skills.fist,Math.floor(seconds*30),ox+s.x*scale,oy+s.y*scale,
      (s.reach||108)*scale/.44,.25,.5,s.angle,crowded ? .65 : 1);
    return true;
  }
  // Card punches resolve the whole strip immediately. Only legacy thrusts travel.
  if (!thrust.naturalWidth || (!age && !s.reach)) return true;
  const length = fist.reach * scale * (s.reach ? 1 : Math.min(1,age/fist.travel));
  const height = fist.width * scale * 128 / 90;
  const index = Math.max(0, Math.floor((age - fist.travel) * 16 / fist.fade));
  if (frame.phase === 'battle') {
    const angle = s.angle*Math.PI/180;
    const power = (crowded ? .52 : .86)*Math.min(1,(fist.travel+fist.fade-age)/fist.fade);
    const radius = fist.width/2 + 22;
    const distance = length/scale;
    const samples = Math.max(1,Math.ceil(distance/radius));
    for (let i=1; i<=samples; i++) {
      const d = distance*i/samples;
      lighting.add(gold,s.x+Math.cos(angle)*d,s.y+Math.sin(angle)*d,radius,power);
    }
  }
  ctx.save();
  ctx.translate(ox + s.x * scale, oy + s.y * scale);
  ctx.rotate((s.angle + 180) * Math.PI / 180);
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = (crowded ? .65 : 1)*Math.min(1,(fist.travel+fist.fade-age)/Math.max(1,fist.fade*.7));
  ctx.drawImage(thrust, index%4*224 + 3, Math.floor(index/4)*128, 219, 128, -length, -height/2, length, height);
  ctx.restore();
  return true;
}

// Both attack sheets have a blade radius of 46 pixels in a 160 px cell.
function drawBlade(sheet,x,y,angle,reach,sweep,crowded) {
  const cell = sheet.naturalHeight;
  if (!cell) return;
  const index = Math.floor(sweep * (sheet.naturalWidth / cell));
  const size = reach * 160 / 46;
  ctx.save();
  ctx.translate(x,y);
  ctx.rotate(angle);
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha = (crowded ? .52 : 1)*Math.min(1,(1-sweep)*2.4);
  ctx.drawImage(sheet, index*cell, 0, cell, cell, -size/2, -size/2, size, size);
  ctx.restore();
}

function drawSwings(ox, oy, scale, now, crowded, markers, focusId, span, positions) {
  const radius = rules.reach * scale;
  const half = rules.halfArc * Math.PI / 180;
  let warning = false;
  for (const [id,{s,start}] of specialPunches) {
    const index = Math.floor((now-start)*.03);
    const cue = flurries.get(id);
    if (index >= (s.quick ? 13 : 15) || (cue?.kind==='SU1Finish' && s.tick < cue.start)) { specialPunches.delete(id); continue; }
    const at = markers?.get(id);
    if (s.quick) {
      const actor = at ?? positions.get(id);
      const right = Math.abs(s.angle) < 90;
      skillFrame(skills.quickFist,index,actor?.x ?? ox+s.x*scale,actor?.y ?? oy+s.y*scale,
        168*scale,100/168,96/144,right ? s.angle : s.angle+180,crowded ? .75 : 1,right);
      warning = true;
      continue;
    }
    // Left-facing palm, shoulder at x=184, contact 144 pixels from the shoulder.
    // A nearer opponent can zoom the farthest palm out of the phone viewport.
    const reach = !wall && id===focusId ? Math.min(s.pull*scale,span/2) : s.pull*scale;
    skillFrame(skills.hundredStep,index,at?.x ?? ox+s.x*scale,at?.y ?? oy+s.y*scale,
      reach*200/144,184/200,.5,s.angle+180,crowded ? .75 : 1);
    warning = true;
  }
  for (const s of frame.swings) {
    if (s.quick && skills.quickFist.image.naturalWidth) continue;
    if (s.pull && skills.hundredStep.image.naturalWidth) continue;
    if (s.thrust) {
      if (drawThrust(s, ox, oy, scale, now, crowded)) warning = true;
      continue;
    }
    if (s.tick <= frame.tick || now - arrived >= (s.tick - frame.tick) * rules.tickMs) continue;
    warning = true;
    const x = ox + s.x * scale, y = oy + s.y * scale;
    const angle = s.angle * Math.PI / 180;
    ctx.beginPath();
    ctx.moveTo(x,y);
    ctx.arc(x,y,radius,angle-half,angle+half);
    ctx.closePath();
    ctx.fillStyle = crowded ? 'rgba(255,126,73,.045)' : 'rgba(255,126,73,.15)';
    ctx.strokeStyle = crowded ? 'rgba(255,194,105,.42)' : '#ffc169';
    ctx.lineWidth = crowded ? 1 : 1.5;
    ctx.fill();
    ctx.stroke();
  }
  for (let i = slashes.length - 1; i >= 0; i--) {
    const slash = slashes[i];
    const sheet = slash.strong ? attackStrong : attack;
    const progress = (now - slash.start) / slashMs;
    if (progress >= 1) {
      slashes.splice(i,1);
      continue;
    }
    const sweep = bladeProgress(progress);
    const reach = slash.reach || rules.reach;
    if (frame.phase === 'battle') {
      // The first frames sweep from the lower right towards the top of the arc.
      const angle = slash.angle + 0.93 - Math.min(1,sweep*4)*1.42;
      lighting.add(fire,slash.x+Math.cos(angle)*reach*0.68,slash.y+Math.sin(angle)*reach*0.68,
        reach*1.07,(slash.strong ? 1 : crowded ? .36 : .72)*Math.min(1,(1-sweep)*1.6));
    }
    drawBlade(sheet,ox + slash.x * scale,oy + slash.y * scale,slash.angle,reach*scale,sweep,crowded);
  }
  return warning;
}

// Both displays use the same 100 ms broadcast interval. Damage holds the
// sprite pose independently of the brief pause before a real displacement.
const travelMs = 100, pushStopMs = 17;
function position(p, now=performance.now()) {
  const from = glide.get(p.id);
  if (!from) return {x:p.x,y:p.y};
  let left = Math.min(1,Math.max(0,(travelMs-(now-from.start))/(travelMs-(from.hold ?? 0))));
  if (from.pushed) left *= left;
  return {x:p.x+(from.x-p.x)*left, y:p.y+(from.y-p.y)*left};
}

// Tilt around the feet. Carry the previous stride into braking, then
// relax to neutral if the next packet never arrives. Never move the camera.
function weightAt(g,now) {
  const t = Math.min(2,Math.max(0,(now-g.start)/travelMs));
  if (t>=1) {
    const fade=1-smooth(Math.min(1,(t-1)/.8));
    return {x:g.vx*fade,y:g.vy*fade};
  }
  const blend = smooth(t);
  const carry = 1-blend + g.brake*16*t*t*(1-t)*(1-t);
  return {x:g.leanX*carry+g.vx*blend,y:g.leanY*carry+g.vy*blend};
}

function runningPose(id,now) {
  const g=glide.get(id);
  if (!g || reducedMotion.matches || now-g.start>=2*travelMs) return null;
  const {x,y}=weightAt(g,now);
  if (!x && !y) return null;
  return {tilt:x*4*Math.PI/180,sx:1+.015*Math.abs(y),sy:1-.026*Math.abs(y)-.009*Math.abs(x)};
}

function beginTravel(state,previous,now) {
  if (previous?.phase!=='battle' || (state.phase!=='battle' && state.phase!=='finished') ||
      previous.watching!==(state.replayTarget || state.watching) || previous.selfId!==state.selfId || state.tick<previous.tick) {
    glide.clear();
    return;
  }
  const ticks=state.tick-previous.tick;
  if (!ticks) return; // Duplicate broadcasts must not restart the same push.
  const next=new Map(), before=new Map(previous.players.map(p=>[p.id,p]));
  for (const p of state.players) {
    const old=before.get(p.id);
    if (!old) continue;
    const dx=p.x-old.x, dy=p.y-old.y;
    const pushed=!!(p.knockback & (ticks>1 ? 3 : 1));
    if (p.augment==='shaolin' && state.walls?.some(w=>w.owner===p.id && w.until-80>previous.tick)) {
      wallOffsets.delete(p.id);
      continue;
    }
    const from=position(old,now), last=glide.get(p.id);
    const weight=last && ticks<=2 ? weightAt(last,now) : {x:0,y:0};
    const speed=Math.max(1,rules.speed*Math.min(ticks,2),Math.hypot(dx,dy));
    const stride=!pushed && p.hp && ticks<=2 && state.phase==='battle';
    const vx=stride ? dx/speed : 0, vy=stride ? dy/speed : 0;
    const cap=Math.max(1,Math.hypot(weight.x,weight.y));
    // Measure lost forward speed relative to the last stride. Ignore small
    // changes from coordinate rounding and steady, slower walking.
    const ix=weight.x/cap, iy=weight.y/cap;
    const prior=ix*ix+iy*iy;
    const retained=prior ? (ix*vx+iy*vy)/prior : 1;
    const brake=Math.min(1,Math.max(0,(.75-retained)*2));
    const length=Math.hypot(dx,dy) || 1;
    next.set(p.id,{...from,start:now,walkFrame:old.walkFrame,pushed,vx,vy,
      leanX:pushed ? 1.8*dx/length : ix, leanY:pushed ? 1.8*dy/length : iy,
      brake:pushed ? 0 : brake,hold:pushed ? pushStopMs : 0});
  }
  glide=next;
}

// Lay out the focus first, then paint it last so nearby names cannot cover it.
function phoneLabels(players, positions, focusId, r, w, h, top, focusColor) {
  const labels = [];
  const occupied = [{cx:w/2,cy:h/2,half:r+8,height:r+13}];
  // In a melee, another name must not cover the flash, damage or sect below a fighter.
  const alive = players.filter(p=>p.hp);
  if (alive.length <= 6) {
    for (const p of alive) {
      const {x,y} = positions.get(p.id);
      occupied.push({cx:x,cy:y,half:r+3,height:r+6});
      occupied.push({cx:x,cy:y+r+25,half:36,height:17});
    }
  }
  for (const p of players) {
    if (!p.hp) continue;
    const {x,y} = positions.get(p.id);
    if (x < -r || x > w+r || y < top-r || y > h-46+r) continue;
    const primary = p.id === focusId;
    const color = primary ? focusColor : '#f1f7ff';
    const font = primary ? 'bold 15px HyeanGungseo, Gungsuh, 궁서, serif' : 'bold 12px HyeanGungseo, Gungsuh, 궁서, serif';
    ctx.font = font;
    const seal = clanIcons[p.augment];
    const number = '#' + p.id;
    let text = p.nickname || number;
    let cy = Math.max(top+10, y-r-effectGap(p)-(primary ? 32 : 22));
    const bounds = () => {
      const half = Math.min(w/2-4, ctx.measureText(text).width/2+(seal ? 14 : 5));
      const cx = Math.max(half+3, Math.min(w-half-3, x));
      return {half,cx};
    };
    let {half,cx} = bounds();
    const overlaps = (center = cx) => occupied.some(b =>
      Math.abs(b.cy-cy) < b.height+12 && Math.abs(b.cx-center) < b.half+half+2);
    if (!primary && overlaps()) {
      text = number;
      ({half,cx} = bounds());
      if (overlaps()) {
        const side = x < w/2 ? -1 : 1;
        // Try nearby rows as well when several fighters share one position.
        const origin = cy;
        let slot, best = Infinity;
        for (const row of [0,-1,1,-2,2,3]) {
          cy = origin + row*22;
          if (cy < top+10 || cy > h-56) continue;
          const center = [0,1,-1,2,-2,3,-3,4,-4].map(i => cx + side*i*(2*half+3))
            .find(c => c >= half && c <= w-half && !overlaps(c));
          if (center === undefined) continue;
          const distance = (center-x)**2 + (cy-y)**2;
          if (distance < best) {
            slot = {cx:center,cy};
            best = distance;
          }
          if (alive.length > 6) break;
        }
        if (!slot) continue;
        ({cx,cy} = slot);
      }
    }
    occupied.push({cx,cy,half,height:10});
    labels.push({text,font,color,half,cx,cy,primary,x,y,seal});
  }
  return labels;
}

function drawSeal(seal,x,y) {
  if (!seal?.naturalWidth) return;
  ctx.save();
  ctx.fillStyle='#ffefcb';
  ctx.beginPath(); ctx.arc(x,y,7,0,Math.PI*2); ctx.fill();
  ctx.drawImage(seal,x-6,y-6,12,12);
  ctx.restore();
}

function battleText(text,x,y) {
  ctx.strokeText(text,x,y);
  ctx.fillText(text,x,y);
}

const clanIcons = {
  hwasan:loadImage('UI_S03_Emblem_Hwasan_2x.webp'),
  shaolin:loadImage('UI_S03_Emblem_Shaolin_2x.webp'),
  tang:loadImage('UI_S03_Emblem_Tang_2x.webp')
};

// Charge from twelve o'clock. The server owns both endpoints of the warning.
function chargeIcon(hazard, x, y, sect, now) {
  const tick = frame.tick + Math.min(2, (now-tickArrived)/rules.tickMs);
  const amount = Math.max(0, Math.min(1, (tick-hazard.start)/Math.max(1,hazard.due-hazard.start)));
  const icon = clanIcons[sect];
  const environmental = hazard.kind==='rock' || hazard.kind==='arrow';
  function hazardMark(cx,cy,size) {
    if (hazard.kind==='arrow') {
      // The 144×16 projectile has a pale one-pixel shaft. Keep it readable at badge size.
      ctx.save();
      ctx.translate(cx,cy);
      ctx.rotate(-Math.PI/4);
      ctx.scale(1,3);
      ctx.imageSmoothingEnabled=true;
      if (skills.arrow.image.naturalWidth) ctx.drawImage(skills.arrow.image,-size/2,-size/18,size,size/9);
      ctx.restore();
    } else skillFrame(skills.fallingRock,28,cx,cy,size*1.8,.5,.6,0,ctx.globalAlpha);
  }
  const angle = -Math.PI/2;
  ctx.save();
  ctx.translate(x,y);
  ctx.beginPath();
  ctx.arc(0,0,19,0,2*Math.PI);
  ctx.fillStyle='#24180f';
  ctx.fill();
  ctx.strokeStyle='#f7d794';
  ctx.lineWidth=1;
  ctx.stroke();
  function stamp() {
    if (icon?.naturalWidth) {
      ctx.drawImage(icon,-13,-13,26,26);
    } else if (environmental) {
      hazardMark(0,0,29);
    } else {
      ctx.fillStyle='#442312';
      ctx.font='bold 20px HyeanGungseo, Gungsuh, 궁서, serif';
      ctx.textAlign='center';
      ctx.textBaseline='middle';
      ctx.fillText(hazard.kind==='stun'?'★':'◆',0,1);
    }
  }
  ctx.fillStyle='#5c5140';
  ctx.beginPath(); ctx.arc(0,0,16,0,2*Math.PI); ctx.fill();
  ctx.save();
  ctx.globalAlpha=.32;
  stamp();
  ctx.restore();
  ctx.save();
  ctx.beginPath(); ctx.moveTo(0,0);
  ctx.arc(0,0,17,angle,angle+amount*2*Math.PI);
  ctx.clip();
  ctx.fillStyle=!icon && hazard.kind==='arrow'?'#173f48':'#ffedbf'; ctx.fillRect(-17,-17,34,34);
  stamp();
  ctx.restore();
  ctx.strokeStyle=hazard.kind==='rock'?'#ff604b':'#ffce50';
  ctx.lineWidth=3;
  ctx.beginPath(); ctx.arc(0,0,18,angle,angle+amount*2*Math.PI); ctx.stroke();
  if (icon && environmental) {
    ctx.fillStyle=hazard.kind==='arrow'?'#173f48':'#ffe9af';
    ctx.strokeStyle='#efbc70';
    ctx.lineWidth=1.5;
    ctx.beginPath(); ctx.arc(15,13,10,0,Math.PI*2); ctx.fill(); ctx.stroke();
    hazardMark(15,13,17);
  }
  ctx.restore();
}

const hazardName = {rock:'바위',arrow:'화살'};

// Frame 30 is contact. The source radius is 28 pixels at (80,120).
function drawRock(h,tick,ox,oy,scale) {
  const index=30+Math.floor(tick-h.due);
  if (index>=0 && index<52)
    skillFrame(skills.fallingRock,index,ox+h.x*scale,oy+h.y*scale,h.radius*scale*160/28,.5,.6,0,1);
}

function drawHazards(ox,oy,scale,focus) {
  // Extrapolate at most one broadcast interval. Hits and despawns come from the server.
  const tick = frame.tick + Math.min(2,(performance.now()-tickArrived)/rules.tickMs);
  const warnings = new Map();
  for (const h of rockTails.values()) drawRock(h,tick,ox,oy,scale);
  for (const h of frame.hazards) {
    const progress = Math.min(1,(tick-h.start)/(h.due-h.start));
    let danger;
    if (h.kind==='rock') {
      danger = focus && Math.hypot(focus.x-h.x,focus.y-h.y)<=h.radius;
      if (!rockTails.has(h.id)) drawRock(h,tick,ox,oy,scale);
    } else {
      const dx=h.endX-h.x, dy=h.endY-h.y;
      const len=Math.hypot(dx,dy);
      const along = focus && ((focus.x-h.x)*dx+(focus.y-h.y)*dy)/len;
      danger = focus && along>=0 && along<=len &&
        Math.abs((focus.x-h.x)*dy-(focus.y-h.y)*dx)<=len*h.radius;
      const length=len*scale;
      const flight=Math.max(0,Math.min(1,(tick-h.due)/h.travel));
      ctx.save();
      ctx.translate(ox+h.x*scale,oy+h.y*scale);
      ctx.rotate(Math.atan2(dy,dx));
      // Stretch only the warning along clipped paths. Anchor the arrowhead at server travel.
      if (length>0 && flight<1) {
        ctx.save();
        // The brush ends at the advancing tip, leaving the shaft and fletching visible.
        const tip=flight*length;
        const height=h.radius*scale*40/17;
        ctx.beginPath();
        ctx.rect(tip,-height/2,length-tip,height);
        ctx.clip();
        ctx.scale(1,height*288/(length*40));
        skillFrame(skills.arrowPath,Math.min(19,Math.floor(progress*20)),0,0,length,0,.5,0,1-flight);
        ctx.restore();
        if (tick>=h.due) skillFrame(skills.arrow,0,tip,0,Math.max(144,168*scale),1,.5,0,1);
      }
      ctx.restore();
    }
    if ((wall || danger) && tick<h.due && (warnings.get(h.kind)?.due ?? Infinity)>h.due) warnings.set(h.kind,h);
  }
  return [...warnings.values()];
}

// Keep every living fighter in view. Fit the same camera to the floor,
// hit areas and actors. Phone cameras stay locked to their own fighter.
function crowdCamera(living, world, w, h, top) {
  let left=Infinity, right=-Infinity, low=Infinity, high=-Infinity;
  for (const p of living) {
    const {x,y}=world.get(p.id);
    left=Math.min(left,x); right=Math.max(right,x);
    low=Math.min(low,y); high=Math.max(high,y);
  }
  const scale = Math.min(2.65*960/rules.width, (w-48)/Math.max(1,right-left),
    (h-top-112)/Math.max(1,high-low));
  return {scale, ox:w/2-(left+right)*scale/2, oy:(top+h-46)/2-(low+high)*scale/2};
}

// The phone receives only nearby players. Use the match total on both views.
const detailLimit = 16;
const spriteSize = 32;
// Grid assignments can jump by several cells as neighbours pass. Ease only
// the displacement from the projected world point, so camera and gait stay live.
const wallOffsets = new Map();
let layoutTime = 0, layoutMoving = false;
function followWallLayout(players, positions, markers, now, w, h, top, r) {
  const dt = Math.min(50, Math.max(0, now-layoutTime));
  layoutTime = now;
  layoutMoving = false;
  for (const p of players) {
    const anchor = positions.get(p.id);
    const target = markers ? markers.get(p.id) : anchor;
    if (!p.hp || !target) { wallOffsets.delete(p.id); continue; }
    const dx = target.x-anchor.x, dy = target.y-anchor.y;
    const prev = wallOffsets.get(p.id);
    if (prev) {
      const distance = Math.hypot(dx-prev.x,dy-prev.y);
      if (distance > .5) {
        // Ease near the destination and cap long corrections at 6 px per 60 Hz frame.
        const blend = Math.min(1-Math.exp(-dt/85), .36*dt/distance);
        const margin = Math.ceil(r*34/32);
        const startX = Math.max(margin,Math.min(w-margin,anchor.x+prev.x));
        const startY = Math.max(top+margin,Math.min(h-46-margin,anchor.y+prev.y));
        const x = startX+(target.x-startX)*blend;
        const y = startY+(target.y-startY)*blend;
        prev.x = x-anchor.x;
        prev.y = y-anchor.y;
        target.x = x;
        target.y = y;
        layoutMoving = true;
        continue;
      }
    }
    if (prev) { prev.x = dx; prev.y = dy; }
    else wallOffsets.set(p.id,{x:dx,y:dy});
  }
}

function crowdMarkers(players, positions, focusId, w, h, top, focusColor, hideDetails, r, now) {
  // Reserve the painted sprite including its one-pixel source border.
  const cell = Math.ceil(r*34/32)*2;
  const extra = Math.max(0,cell/2-17);
  const bottom = h-46;
  const cellHeight = hideDetails ? cell : wall ? 58+2*extra : 48;
  const offset = hideDetails ? 0 : wall ? 11 : 6;
  const tolerance = wall ? 0 : globalThis.phoneView.epsilon;
  const visible = players.filter(p=>{
    const {x,y} = positions.get(p.id);
    return p.hp && (wall || (x>=-tolerance && x<=w+tolerance && y>=top-tolerance && y<=bottom+tolerance));
  });
  const primary = !wall && visible.find(p=>p.id===focusId);
  const taken = [];
  const rows = Math.max(1,Math.floor((bottom-top)/cellHeight));
  const cellWidth = hideDetails ? cell : wall ?
    Math.min(96,Math.floor(w/Math.ceil(visible.length/rows))) : 34;
  const cols = Math.max(1,Math.floor(w/Math.max(1,cellWidth)));
  const width = w/cols, height = (bottom-top)/rows;
  const slots = new Uint8Array(cols*rows);
  const xs = new Int32Array(cols), ys = new Int32Array(rows);
  for (let i=0;i<cols;i++) xs[i]=Math.floor((i+.5)*width);
  for (let j=0;j<rows;j++) ys[j]=Math.floor(top+(j+.5)*height)+offset;
  const markers = new Map();
  if (primary) {
    const {x,y} = positions.get(primary.id);
    const name = hideDetails ? '' : primary.nickname || '#'+primary.id;
    ctx.font = 'bold 14px HyeanGungseo, Gungsuh, 궁서, serif';
    const half = Math.min(w/2-4,ctx.measureText(name).width/2+6+(name && primary.augment ? 8 : 0));
    markers.set(primary.id,{x,y,name,half,color:focusColor});
    // Reserve space for the arrow even when all labels are hidden.
    taken.push(hideDetails ? {x,y:y-5,half:17,radius:22} :
      {x,y:y-12,half:Math.max(spriteSize/2+1,half),radius:34});
  }
  const overlaps = (x,y,ignore) => taken.some(b => b!==ignore &&
    Math.abs(b.x-x)<b.half+cellWidth/2 && Math.abs(b.y-(y-offset))<b.radius+cellHeight/2);
  const inside = (x,y) => x>=cellWidth/2 && x<=w-cellWidth/2 &&
    y>=top+cellHeight/2+offset && y<=bottom-cellHeight/2+offset;
  let available=slots.length, remaining=visible.length-(primary?1:0);
  if (primary) for (let n=0;n<slots.length;n++) {
    if (overlaps(xs[n%cols],ys[Math.floor(n/cols)])) { slots[n]=1; available--; }
  }
  const pack=wall && slots.length<visible.length*4;
  // Keep allocation priority stable. Sorting by distance to the camera centre
  // can reshuffle the entire grid when two fighters exchange ranks.
  if (pack) visible.sort((p,q)=>p.id-q.id);
  // If the native grid overflows, keep the focus at full size and fit
  // smaller neighbours into the largest even cells that hold everyone.
  // Reuse each centre while searching and remove the chosen slot in O(1).
  if (!wall && available<remaining) {
    const free=[];
    let size=cellWidth;
    do {
      size-=2;
      free.length=0;
      const across=Math.max(1,Math.floor(w/size));
      const down=Math.max(1,Math.floor((bottom-top)/(hideDetails ? size : cellHeight)));
      if (across*down<remaining && size>2) continue;
      const focus=taken[0];
      for (let j=0;j<down;j++) {
        const y=Math.floor(top+(j+.5)*(bottom-top)/down)+offset;
        for (let i=0;i<across;i++) {
          const x=Math.floor((i+.5)*w/across);
          if (focus && Math.abs(focus.x-x)<focus.half+size/2 &&
              Math.abs(focus.y-(y-offset))<focus.radius+(hideDetails ? size : cellHeight)/2) continue;
          free.push({x,y});
        }
      }
    } while (free.length<remaining && size>2);
    const radius=Math.max(1,size/2-1);
    for (const p of visible) {
      if (p===primary) continue;
      const anchor=positions.get(p.id);
      let best=0, distance=Infinity;
      for (let i=0;i<free.length;i++) {
        const d=(free[i].x-anchor.x)**2+(free[i].y-anchor.y)**2;
        if (d<distance) { best=i; distance=d; }
      }
      const {x,y}=free[best] || anchor;
      if (free.length) {
        free[best]=free[free.length-1];
        free.pop();
      }
      markers.set(p.id,{x,y,anchor,radius});
    }
  } else for (const p of visible) {
    if (p===primary) continue;
    const anchor=positions.get(p.id);
    let x=Math.round(anchor.x), y=Math.round(anchor.y);
    // An exact placement can straddle four cells. Reserve at least one
    // free cell for each remaining player, even on a small display.
    if (pack || available-remaining<3 || !inside(x,y) || overlaps(x,y)) {
      // Bound the search by the closest free cell so far. Keep the original
      // row-major tie break even when multiple fighters share one position.
      let distance=Infinity;
      for (let j=0;j<rows;j++) {
        const dy2=(ys[j]-anchor.y)**2;
        if (dy2>=distance) continue;
        for (let i=0;i<cols;i++) {
          if (slots[j*cols+i]) continue;
          const d=(xs[i]-anchor.x)**2+dy2;
          if (d<distance) { x=xs[i]; y=ys[j]; distance=d; }
          if (xs[i]>=anchor.x) break;
        }
      }
      if (distance===Infinity) continue;
    }
    const col=Math.floor(x/width), row=Math.floor((y-top-offset)/height);
    for (let j=Math.max(0,row-1);j<=Math.min(rows-1,row+1);j++) {
      for (let i=Math.max(0,col-1);i<=Math.min(cols-1,col+1);i++) {
        const n=j*cols+i;
        if (!slots[n] && Math.abs(xs[i]-x)<cellWidth && Math.abs(ys[j]-y)<cellHeight) {
          slots[n]=1;
          available--;
        }
      }
    }
    remaining--;
    const box = {x,y:y-offset,half:cellWidth/2,radius:cellHeight/2};
    taken.push(box);
    markers.set(p.id,{x,y,anchor,box,extra});
  }
  if (pack) for (const mark of markers.values()) {
    if (!mark.anchor) continue;
    const {x,y}=mark.anchor;
    if (inside(Math.round(x),Math.round(y)) && !overlaps(Math.round(x),Math.round(y),mark.box)) {
      mark.x=mark.box.x=Math.round(x);
      mark.y=Math.round(y);
      mark.box.y=mark.y-offset;
    }
  }
  if (wall) followWallLayout(players,positions,markers,now,w,h,top,r);
  ctx.save();
  ctx.lineWidth=1;
  ctx.strokeStyle='#33476166';
  ctx.fillStyle='#33476199';
  for (const mark of markers.values()) {
    if (!mark.anchor) continue;
    const {x,y}=mark.anchor;
    if (Math.hypot(mark.x-x,mark.y-y)>16) {
      ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(mark.x,mark.y); ctx.stroke();
      ctx.beginPath(); ctx.arc(x,y,2,0,Math.PI*2); ctx.fill();
    }
  }
  ctx.restore();
  return markers;
}

// Same 30 fps sheet as Unity: the 3 s hold is followed by 17 Break frames.
function drawMountainMark(p,x,y,r,now) {
  // Repeated bonus hits leave the orange mark in place for its full duration.
  if (p.mountainMark) drawRing(x,y,r*1.22,'#ff953a',2);
  const bursts = p.mountainBursts;
  if (bursts) {
    for (let i=bursts.length-1;i>=0;i--) {
      const age = Math.floor((now-bursts[i])*.03);
      if (age>=17) bursts.splice(i,1);
      else skillFrame(skills.mountainMark,90+age,x,y,4.4*r,.5,.5,0,1);
    }
    if (bursts.length) return true;
  }
  if (!p.mountainMark) return false;
  const elapsed = (60-p.mountainMark)*rules.tickMs + now-tickArrived;
  skillFrame(skills.mountainMark,Math.min(89,Math.floor(elapsed*.03)),x,y,4.4*r,.5,.5,0,1);
  return true;
}

function drawMarker(p, mark, color, r, now) {
  const {x,name,half}=mark;
  const y=mark.y-effectGap(p);
  if (wall) {
    const lift = mark.extra;
    const width = mark.box.half*2-4;
    const title = p.nickname && width>=60 ? p.nickname : '#'+p.id;
    ctx.fillStyle='#081324ed';
    ctx.beginPath();
    ctx.roundRect(x-width/2,y-39-lift,width,22,4);
    ctx.fill();
    ctx.font='bold 13px HyeanGungseo, Gungsuh, 궁서, serif';
    ctx.fillStyle='#f1f7ff';
    const seal = width>=60 && p.nickname && clanIcons[p.augment];
    ctx.fillText(title,x-(seal?8:0),y-30-lift,width-(seal?22:6));
    if (seal) drawSeal(seal,x+width/2-10,y-30-lift);
    healthBars.marker(ctx,p,x-width/2+2,y-22-lift,width-4,3,color,rules.maxHp,now);
    return;
  }
  const primary=!!name;
  if (p.augment) {
    ctx.fillStyle = p.augment==='hwasan' ? '#ff9776' : p.augment==='shaolin' ? '#ffd380' : '#59e3ba';
    ctx.fillRect(x+8,mark.y-13,4,4);
  }
  const bar=primary ? 32 : 22;
  const barY=primary ? mark.y+r+1+(qiGuards.has(p.id) ? 14 : 0) : y-20;
  ctx.fillStyle='#081324ee';
  const labelY=primary ? y-r-17 : y-25;
  const radius=half || 12;
  ctx.beginPath();
  ctx.roundRect(x-radius,labelY-(primary?10:6),radius*2,primary?20:12,3);
  ctx.fill();
  if (p.hp) {
    ctx.fillStyle='#081324';
    ctx.fillRect(x-bar/2-1,barY,bar+2,3);
    healthBars.marker(ctx,p,x-bar/2,barY+1,bar,2,color,rules.maxHp,now);
  }
  ctx.font=primary ? 'bold 14px HyeanGungseo, Gungsuh, 궁서, serif' : 'bold 10px HyeanGungseo, Gungsuh, 궁서, serif';
  ctx.fillStyle=mark.color || '#f1f7ff';
  const seal = primary && clanIcons[p.augment];
  ctx.fillText(name || '#'+p.id,x-(seal?8:0),labelY,radius*2-(seal?18:2));
  if (seal) drawSeal(seal,x+radius-9,labelY);
}

function focusArrow(x,y,color) {
  ctx.fillStyle=color;
  ctx.beginPath();
  ctx.moveTo(x-5,y-7); ctx.lineTo(x+5,y-7); ctx.lineTo(x,y-1); ctx.fill();
}

let healthAnimating=false;
function drawHealth(id,now) {
  const bar=healthBars.get(id);
  if (!bar && !healthAnimating) return;
  healthAnimating=!!bar;
  const fill=$('health').style;
  const age=bar ? now-bar.start : 0;
  const flash=bar?.hit ? healthBars.flash(bar,now) : 0;
  const tail=bar && bar.from>bar.hp ? healthBars.trail(bar,now) : 0;
  $('healthTrail').style.width=100*tail/rules.maxHp+'%';
  track.style.transform=bar?.heavy && flash ? 'translateX('+Math.sin(age*.16)*4*flash+'px)' : '';
  fill.setProperty('--strength',flash);
  fill.setProperty('--flash',bar?.heavy ? '#ff334d' : '#fff');
  if (bar?.healed) {
    const edge=Math.min(130,age/340*150);
    fill.backgroundImage='linear-gradient(105deg,transparent '+(edge-30)+'%,#d4ff98 '+edge+'%,transparent '+(edge+20)+'%)';
  } else fill.backgroundImage='';
}

// Zoom is fixed for one snapshot. Sprite and focus movement still interpolate
// between broadcasts without changing which world rectangle the server sent.
let phoneLens;
function personalScale(w,h,focusId,living,hideDetails) {
  if (phoneLens?.frame===frame && phoneLens.w===w && phoneLens.h===h && phoneLens.id===focusId)
    return phoneLens.scale;
  const center=frame.players.find(p=>p.id===focusId);
  let nearest=rules.sight**2;
  for (const p of living) {
    if (p===center) continue;
    nearest=Math.min(nearest,(p.x-center.x)**2+(p.y-center.y)**2);
  }
  const camera=globalThis.phoneView;
  let scale=camera.scale(w,h,Math.sqrt(nearest));
  if (frame.phase==='battle') scale=camera.fit(w,h,scale,living,center,hideDetails);
  phoneLens={frame,w,h,id:focusId,scale};
  return scale;
}

function draw() {
  if (!frame || frame.phase === 'waiting' || frame.phase === 'countdown' || frame.phase === 'zone') return;
  const now = performance.now();
  if (shake && now - shake.start >= shakeMs) shake = null;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  // Hidden and transitioning panels can briefly report a zero-sized canvas.
  if (!w || h<=100) return;
  const focusId = frame.watching || frame.replayTarget || me;
  const animatingBars=healthBars.advance(now);
  if (!wall) drawHealth(focusId,now);
  const world = new Map();
  for (const p of frame.players) world.set(p.id,position(p,now));
  const focus = wall ? null : world.get(focusId);
  if (!wall && !focus) {
    ctx.clearRect(0,0,w,h);
    return;
  }
  const inDuel=studio?.duel || (frame.result && studio?.lastLens?.duel);
  const top = inDuel ? (wall ? 96 : 76) : wall && w > 600 ? 40 : 58;
  const living = frame.players.filter(p=>p.hp);
  const hideDetails = frame.alive > detailLimit;
  const dense = frame.phase==='battle' && (hideDetails || (!wall && living.length>6));
  let scale = wall ? Math.min((w - 70) / rules.width, (h - 100) / rules.height) :
    personalScale(w,h,focusId,living,hideDetails);
  let ox = w / 2 - (focus?.x ?? rules.width / 2) * scale;
  let oy = h / 2 - (focus?.y ?? rules.height / 2) * scale + (wall ? 10 : 0);
  if (wall && dense && w>100 && h>top+100)
    ({scale,ox,oy}=crowdCamera(living,world,w,h,top));
  const overview=frame.spectating && frame.alive<=detailLimit && (!frame.manual || frame.alive===2);
  if ((wall || overview) && studio && !hideDetails && frame.phase==='battle' && living.length &&
      w>(wall ? 300 : 100) && h>top+(wall ? 180 : 110))
    ({scale,ox,oy}=studio.camera(living,world,frame.hazards,w,h,top,now));
  const view=wall && studio && frame.phase==='battle' &&
    studio.compose({scale,ox,oy},world,w,h,top,now,rules,
      background.naturalWidth ? rules.width*background.naturalHeight/background.naturalWidth : rules.height);
  if (view) ({scale,ox,oy}=view);
  if (frame.result && studio?.lastLens) {
    const lens=studio.lastLens;
    scale=lens.scale*Math.min(w/lens.w, (h-top-46)/(lens.h-lens.top-46));
    ox=w/2-lens.x*scale;
    oy=(h+top-46)/2-lens.y*scale;
    const winner=world.get(frame.result.winner);
    if (winner) canvas.style.transformOrigin=(ox+winner.x*scale)+'px '+(oy+winner.y*scale)+'px';
  }
  ctx.clearRect(0,0,w,h);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, top, w, Math.max(0, h - top - 46));
  ctx.clip();
  if (shake && now >= shake.start) {
    const t = (now - shake.start) / shakeMs;
    const amplitude = 3 * shake.strength * (1 - t) ** 2;
    ctx.translate(amplitude * Math.cos(t * 4 * Math.PI), amplitude * Math.sin(t * 3 * Math.PI));
  }
  let arenaRect;
  if (background.naturalWidth) {
    // Fit to the world, then follow the same camera as the fighters, even on a phone.
    const width = rules.width * scale;
    const height = width * background.naturalHeight / background.naturalWidth;
    const y = oy + (rules.height * scale - height)/2;
    ctx.imageSmoothingEnabled = width < background.naturalWidth;
    arenaRect = [ox, y, width, height];
    ctx.drawImage(background, ...arenaRect);
    ctx.fillStyle = arenaTint;
    ctx.fillRect(ox, y, width, height);
  }
  inspectPoints.length = 0;
  const transform = canvas.classList.contains('inspectable') ? ctx.getTransform() : null;
  const positions = new Map();
  for (const [id,p] of world) positions.set(id,{x:ox+p.x*scale,y:oy+p.y*scale});
  // In a close fight the two extra lines below each fighter cover other zones.
  const crowded = (wall ? hideDetails : living.length>6) || (frame.hazards.length>0 &&
    living.some((p,i)=>living.some((q,j)=>i<j && Math.abs(p.x-q.x)*scale<86 && Math.abs(p.y-q.y)*scale<58)));
  // The normal name, HP, mode and sect span more than two sprite heights.
  const compactFinal = wall && frame.phase==='battle' && !hideDetails &&
    living.some((p,i)=>living.some((q,j)=>i<j &&
      Math.abs(p.x-q.x)*scale<130 && Math.abs(p.y-q.y)*scale<128));
  // Compact labels can still be needed at close range with only a few survivors.
  // Keep the crowd grid at native size and bound zoom for readability on small screens.
  let r = spriteSize/2;
  if (!dense && (frame.phase==='battle' || frame.result)) {
    r = Math.max(12, Math.min(wall ? 40 : 24, scale * (wall ? 16 : 18)));
  } else if (!dense && !crowded) {
    r = wall ? Math.min(20,Math.max(16,scale*23)) : Math.min(18,Math.max(16,scale*18));
  }
  // Cull before packing. Otherwise the crowd grid moves off-camera actors
  // back onto the board and the camera appears to drag them along.
  const close=view?.amount || 0;
  const visible = p => {
    if (plumBlinks.get(p.id)?.kind==='HU3') return false;
    if (!close) return true;
    const at=positions.get(p.id);
    return at.x>=0 && at.x<=w && at.y>=top && at.y<=h-46;
  };
  const players = wall && !close && !plumBlinks.size ? frame.players : frame.players.filter(visible);
  if (wall && dense) {
    // A small landscape canvas can have fewer native cells than survivors.
    // Fit the largest even sprite size, including its 1 px atlas border.
    const count=close ? players.reduce((n,p)=>n+(p.hp>0),0) : living.length;
    r+=Math.round(11*close);
    while (r>1) {
      const cell=Math.ceil(r*34/32)*2;
      if (Math.floor(w/cell)*Math.floor((h-top-46)/cell)>=count) break;
      r--;
    }
  }
  if (!wall) players.sort((a,b) =>
    Number(b.id === focusId) - Number(a.id === focusId));
  const focusColor = frame.watching ? '#75d6ff' : '#ffdf47';
  // A small fight can also hide a fighter behind another body.
  const stacked = !wall && !dense && !studio?.duel && frame.phase==='battle' &&
    living.some((p,i)=>living.some((q,j)=>i<j &&
      Math.abs(positions.get(p.id).x-positions.get(q.id).x)<r &&
      Math.abs(positions.get(p.id).y-positions.get(q.id).y)<r));
  if (stacked) r=spriteSize/2;
  const markers = dense || stacked || (compactFinal && !studio?.duel) ? crowdMarkers(players,positions,focusId,w,h,top,focusColor,hideDetails,r,now) : null;
  if (wall && !markers) followWallLayout(players,positions,null,now,w,h,top,r);
  const tick = frame.tick + (now-tickArrived)/rules.tickMs;
  // Resolve expiry once so both layers use the same light for the entire frame.
  if (spotlight && now-spotlight.start >= spotlight.duration) clearSpotlight();
  drawArenaLight(ctx,markers || positions,now,w,h,r);
  lighting.ground(ctx,players.filter(p=>p.hp && (!markers || markers.has(p.id))),markers || positions,r);
  drawScent(players,markers || positions,r,false);
  drawPlumBlinks(tick,ox,oy,scale,crowded,false);
  lighting.prepare(frame,world,tick);
  drawSkills(positions,ox,oy,scale,r,crowded,now);
  // Keep the exact boundaries readable when many ultimates overlap.
  const denseSkills = crowded && (frame.cues?.length || 0) + (frame.walls?.length || 0) > 8;
  const plumActive = drawAfterimages(tick,ox,oy,scale,r,w,h);
  for(const v of frame.walls||[])
    drawRing(ox+v.x*scale,oy+v.y*scale,72*scale,denseSkills ? '#ffd38059' : '#ffd380');
  for(const cue of frame.cues||[]){
    ctx.save();
    const center=positions.get(cue.owner)||{x:ox+cue.x*scale,y:oy+cue.y*scale};
    const x=ox+cue.x*scale,y=oy+cue.y*scale;
    ctx.strokeStyle='#ffb341';ctx.lineWidth=2;
    if(cue.kind==='HU1'){
      ctx.translate(x,y);ctx.rotate(cue.angle*Math.PI/180);
      ctx.strokeRect(0,-21.6*scale,162*scale,43.2*scale);
    }else if(skillRanges[cue.kind]){
      const radius=skillRanges[cue.kind];
      if(denseSkills && cue.owner!==(view?.id || focusId) && cue.kind!=='HU3')ctx.globalAlpha=.2;
      ctx.beginPath();ctx.arc(center.x,center.y,radius*scale,0,Math.PI*2);ctx.stroke();
    }
    ctx.restore();
  }
  const windOpacity=crowded ? Math.max(.12,Math.min(.55,12/Math.max(1,feedback.winds.length))) : 1;
  for (let i=feedback.winds.length-1;i>=0;i--) {
    const wind=feedback.winds[i];
    const age=now-wind.start;
    if (age>=500) { feedback.winds.splice(i,1); continue; }
    skillFrame(wind.strong ? skills.strongWind : skills.wind,Math.floor(age*.03),ox+wind.x*scale,oy+wind.y*scale,
      wind.reach*scale*(44/14),.5,.5,0,feedback.windAlpha(wind,windOpacity));
  }
  for (const p of frame.players) {
    if (!p.hp || p.aim < 0) continue;
    const option = p.reach?p:augments.get(p.augment);
    if (!option) continue;
    const {x,y}=positions.get(p.id);
    ctx.save();
    ctx.translate(x,y);
    ctx.rotate(p.aim*Math.PI/180);
    ctx.fillStyle = crowded ? '#d9510d33' : '#d9510d5c';
    ctx.fillRect(0,-option.width*scale/2,option.reach*scale,option.width*scale);
    ctx.fillStyle = '#a43e0e';
    ctx.fillRect(0,-1,option.reach*scale,2);
    ctx.restore();
  }
  const self = focus && frame.players.find(p => p.id === focusId);
  const reach = self?.reach||augments.get(self?.augment)?.reach;
  if (self?.hp && reach && self.aim < 0) {
    ctx.beginPath();
    ctx.arc(w/2, h/2, reach * scale, 0, 2*Math.PI);
    ctx.setLineDash([4,5]);
    ctx.strokeStyle = self.augment==='hwasan'&&reach>72 ? '#aa496e' : '#476783'; ctx.stroke();
    ctx.setLineDash([]);
  }
  drawDust(ox, oy, scale, r);
  const span = Math.min(w-52,h-148);
  const swingWarning = drawSwings(ox, oy, scale, now, crowded, markers, focusId, span, positions);
  drawForceCombos(markers,ox,oy,scale,r,now,crowded);
  // Telegraph boundaries stay over the decorative trails and under the fighters.
  const threats = drawHazards(ox,oy,scale,self);
  for (const [id,impact] of impacts) if (now - impact.last >= impactMs) impacts.delete(id);
  for (const [id,cut] of attackPoses) if (now-cut.start >= cut.duration) attackPoses.delete(id);
  let posing = attackPoses.size > 0;
  for (const [id,motion] of attacks) {
    const age = now-motion.start;
    if (motion.kind==='aim') posing ||= age<300;
    else if (age >= (motion.kind==='thrust' ? 280 : motion.kind==='blade' ? 180 : 250)) attacks.delete(id);
    else posing = true;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = '#081324ed';
  ctx.lineWidth = 3;
  ctx.lineJoin = 'round';
  const labels = wall || studio?.duel || markers || hideDetails ? [] : phoneLabels(players, positions, focusId, r, w, h, top, focusColor);
  const overlays = [];
  const baseRadius = r;
  for (const p of wall ? players : players.reverse()) {
    const hit = impacts.get(p.id);
    const impact = hit && impactPose(hit,now);
    const mark = markers?.get(p.id);
    const r = mark?.radius ?? baseRadius;
    if (!p.hp && ((p.id !== focusId && !impact) || (markers && !mark))) {
      // A lethal overflow can break the ring after the fighter's marker disappears.
      const at = mark || positions.get(p.id);
      if (drawMountainMark(p,at.x,at.y,r,now)) posing = true;
      drawGuardHits(p.id,at.x,at.y,r,tick);
      continue;
    }
    if (markers && !mark) continue;
    const {x,y} = mark || positions.get(p.id);
    if (!wall && (x < -r || x > w+r || y < top-r || y > h-46+r)) continue;
    if (transform && p.hp && x >= 0 && x <= w && y >= top && y <= h-46) {
      inspectPoints.push({player:p,x:x+transform.e/transform.a,y:y+transform.f/transform.d});
      if (inspected === p.id) {
        ctx.save();
        ctx.strokeStyle = '#ffd380';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(x,y,r+5,0,Math.PI*2);
        ctx.stroke();
        ctx.restore();
      }
    }
    if (impact?.accent && (!crowded || hit.own)) {
      ctx.save();
      ctx.globalAlpha = impact.accent*.8;
      ctx.strokeStyle = '#ffe5ad';
      ctx.lineWidth = 1+2*impact.accent;
      ctx.beginPath();
      ctx.ellipse(x,y+r*.2,r*(2.3-impact.accent),r*(1.45-impact.accent*.55),-.18,0,2*Math.PI);
      ctx.stroke();
      ctx.restore();
    }
    const color = p.hp ? colors[p.mode] : '#8898ad';
    if(anchors.has(p.id)) {
      drawRing(x,y,90*scale,denseSkills ? '#ffd38059' : '#ffd380');
      skillFrame(skills.weight,anchors.get(p.id),x,y,6.75*r,.5,.5,0,1);
    }
    if(flankRings.has(p.id)) drawRing(x,y,r*1.22,'#ffadc5',2);
    if(p.augment==='shaolin' && p.shield>0) drawRing(x,y,r*1.1);
    const diamond = diamonds.get(p.id);
    const flash = diamond>=41 && diamond<44 ? 3 : impact?.flash;
    const whirl = whirls.get(p.id);
    const flip = facingRight.get(p.id);
    if (whirl!=null) {
      skillFrame(skills.whirlBack,whirl,x,y,6*r,.5,.5,0,1,flip);
      if (whirl<9) {
        const sweep = bladeProgress(whirl/9), reach = (p.reach || 72)*scale;
        drawBlade(attack,x,y,0,reach,sweep,crowded);
        drawBlade(attack,x,y,Math.PI,reach,sweep,crowded);
      }
    }
    const veil = veils.get(p.id);
    if (veil!=null) skillFrame(skills.veilBack,veil,x,y,4.4*r,.5,.5,0,.95);
    ctx.save();
    const motion = attacks.get(p.id);
    const run = !impact && !motion && !attackPoses.has(p.id) && p.hp && runningPose(p.id,now);
    if (run) posing = true;
    const pose = impact || (motion && attackPose(motion,now)) || run;
    if (pose || flip) {
      const foot = y + r*.875;
      ctx.translate(x + (pose?.x ?? 0),foot + (pose?.y ?? 0));
      if (pose?.tilt) ctx.rotate(pose.tilt);
      ctx.scale((flip ? -1 : 1)*(pose?.sx ?? 1),pose?.sy ?? 1);
      ctx.translate(-x,-foot);
    }
    if (!flash && (p.hidden??(p.mode === 'evade'))) ctx.globalAlpha = 0.45;
    const styles = appearances[p.augment];
    if (characters.naturalWidth) {
      const cut = attackPoses.get(p.id);
      const row = cut ? attackRows[p.augment] + (p.hair ?? 0) : styles?.[p.hair] ?? styles?.[0] ?? 0;
      const index = cut ? Math.floor(4*(now-cut.start)/(cut.repeat ? 150 : cut.duration))%4 : impact?.pose ?? p.walkFrame ?? 0;
      ctx.imageSmoothingEnabled = false;
      // Keep packed bodies on their layout grid and align mobile art to device pixels.
      const ratio = wall || markers ? 1 : canvas.width / w;
      const size = Math.round(r*2*ratio)/ratio;
      const left = Math.round((x-r)*ratio)/ratio, top = Math.round((y-r)*ratio)/ratio;
      lighting.sprite(ctx, row, index, world.get(p.id),left,top,size,flash,flip);
      const cell=(p.hair ?? 0)*6+(impact?.pose ?? p.walkFrame ?? 0);
      if(guarding.has(p.id))
        skillFrame(skills.guarding,cell*4+guarding.get(p.id),left+size/2,top+size/2,size*2.25,.5,.5,0,1);
      if (diamond!=null) {
        const diamondIndex = cell*72+diamond;
        skillFrame(skills.diamond,diamondIndex,left+size/2,top+size/2,size*66/32,.5,.5,0,ctx.globalAlpha);
      }
    } else {
      ctx.beginPath(); ctx.arc(x,y,r,0,2*Math.PI); ctx.fillStyle = flash===3 ? '#ffdc53' : flash===1 ? '#8de5ff' : flash ? '#fff' : color; ctx.fill();
    }
    ctx.restore();
    if(eyes.has(p.id))skillFrame(skills.weight,eyes.get(p.id),x,y,6.75*r,.5,.5,0,1);
    const ring = qiGuards.get(p.id);
    if (ring!=null) skillFrame(skills.qiGuard,ring,x,y,5*r,.5,.5,0,1);
    if (whirl!=null) skillFrame(skills.whirlFront,whirl,x,y,6*r,.5,.5,0,1,flip);
    if (veil!=null) skillFrame(skills.veilFront,veil,x,y,4.4*r,.5,.5,0,.95);
    if (p.force) {
      const starts = forceMarks.get(p.id);
      for (let i=0;i<p.force;i++) {
        const age = starts?.[i] == null ? 19 : Math.floor((now-starts[i])*.03);
        posing ||= age < 19;
        skillFrame(skills.forceStack,20*i+Math.min(19,age),x,y,4.4*r,.5,.5,0,1,flip);
      }
    }
    if (drawMountainMark(p,x,y,r,now)) posing = true;
    drawGuardHits(p.id,x,y,r,tick);
    if (p.hp && p.poisonStage && p.poisonStrong) {
      const burst = p.poisonStage === 5;
      const age = burst ? p.poisonAge : 0;
      const index = burst ? 64+age : (p.poisonStage-1)*16 + Math.floor(frame.tick/2)%16;
      // The shader's floor is 9.6 units below the head in a 50-unit square.
      const head = y-r-bodyEffectGap(p), floor = y+r-100*9.6/50;
      const drop = age < 2 ? 0 : age === 2 ? .36 : 1;
      const center=head+(floor-head)*drop;
      skillFrame(skills.poisonStrong,index,x,center,100,.5,.5,0,1);
      if (burst) skillContact(x,center,Math.min(16,r),'#b687ff',(age-3)*rules.tickMs+now-tickArrived,1);
    } else if (p.hp && p.poisonStage) {
      const index = (p.poisonStage-1)*16 + Math.floor(frame.tick/2)%16;
      skillFrame(skills.poison,index,x,y-r-bodyEffectGap(p)-14,28,.5,.5,0,1);
    }
    if (p.stunUntil>frame.tick) {
      // Every tag drawn after this ring still needs the dark outline.
      ctx.save();
      ctx.strokeStyle = '#ffda60';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x,y,r+3,-Math.PI/2,2*Math.PI*(p.stunUntil-frame.tick)*rules.tickMs/1000-Math.PI/2);
      ctx.stroke();
      ctx.restore();
    }
    overlays.push({p,mark,x,y,r,color});
  }
  // The fence shares the ground camera, while tags stay above every body.
  drawArenaFence(arenaRect,markers || positions,now,w,h,r);
  for (const {p,mark,x,y,r,color} of overlays) {
    if (p.hp) studio?.mark(ctx,p,x,y,r);
    if (hideDetails && !studio?.duel && (wall || p.id!==focusId)) continue;
    const head = y-r-effectGap(p);
    if (studio?.duel) {
      studio.identify(ctx,p,x,head,clanIcons[p.augment]);
      continue;
    }
    if (hideDetails) {
      if (!wall && p.id===focusId) focusArrow(x,head,focusColor);
      continue;
    }
    if (mark) {
      drawMarker(p,mark,color,r,now);
      if (mark.name) focusArrow(x,head,focusColor);
      continue;
    }
    const tag = p.nickname || '#' + p.id;
    const bw = crowded ? 19 : wall ? 50 : r * 2 + 8;
    if (p.hp) {
      ctx.fillStyle = '#070f20'; ctx.fillRect(x-bw/2-1,head-12,bw+2,6);
      healthBars.marker(ctx,p,x-bw/2,head-11,bw,4,color,rules.maxHp,now);
    }
    if (crowded && p.augment) {
      ctx.fillStyle = p.augment==='hwasan' ? '#ff9776' : p.augment==='shaolin' ? '#ffd380' : '#59e3ba';
      ctx.fillRect(x+r-3, y-r, 4, 4);
    }
    if (crowded && wall) {
      ctx.fillStyle = '#f1f7ff';
      ctx.font = 'bold 9px HyeanGungseo, Gungsuh, 궁서, serif';
      battleText(tag, x, head-18);
    } else if (!crowded) {
      ctx.font = 'bold ' + (wall ? 14 : 12) + 'px HyeanGungseo, Gungsuh, 궁서, serif';
      ctx.fillStyle = '#f1f7ff';
      if (wall) {
        const title = tag;
        const half = ctx.measureText(title).width/2 + 3;
        const tagX = Math.max(half,Math.min(w-half-16,x-8));
        const labelY = Math.max(top+8,head-38);
        battleText(title,tagX,labelY);
        drawSeal(clanIcons[p.augment],tagX+half+6,labelY);
        ctx.fillStyle = color;
        battleText(String(p.hp), x, labelY+16);
      }
      ctx.fillStyle = color;
      const status = !p.hp ? '탈락' : p.stunUntil>frame.tick ? '기절' : names[p.mode] + (p.online ? '' : ' · 자동');
      const caption = !wall && p.hp && p.id !== focusId ? status + ' · ' + p.hp : status;
      const margin = ctx.measureText(caption).width / 2 + 4;
      const feet = y+r+(qiGuards.has(p.id) ? 14 : 0);
      battleText(caption,Math.max(margin,Math.min(w-margin,x)),feet+16);
      const selected = augments.get(p.augment);
      if (p.hp && selected) {
        ctx.fillStyle = {hwasan:'#ff917f',shaolin:'#ffd380',tang:'#72e6be'}[p.augment] || '#ffd380';
        battleText(selected.name,x-7,feet+34);
        drawSeal(clanIcons[p.augment],x+ctx.measureText(selected.name).width/2+3,feet+34);
      }
    }
  }
  drawScent(players,markers || positions,r,true);
  drawPlumBlinks(tick,ox,oy,scale,crowded,true,markers);
  feedback.world(now,positions,markers,ox,oy,scale,r,self,dense,labels);
  for (const {text,font,color,half,cx,cy,primary,x,y,seal} of labels.reverse()) {
    if (!crowded && Math.abs(cx-x) > r) {
      const a = Math.atan2(cy-y,cx-x);
      ctx.beginPath();
      ctx.moveTo(cx,cy);
      ctx.lineTo(x + r*Math.cos(a),y + r*Math.sin(a));
      ctx.strokeStyle = '#91adcc';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = '#081324ed';
    ctx.beginPath();
    ctx.roundRect(cx-half,cy-10,half*2,20,5);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.font = font;
    ctx.fillText(text,cx-(seal?8:0),cy,half*2-(seal?24:8));
    drawSeal(seal,cx+half-11,cy);
    if (primary) {
      ctx.beginPath();
      ctx.moveTo(x-6,cy+11);
      ctx.lineTo(x+6,cy+11);
      ctx.lineTo(x,cy+18);
      ctx.fill();
    }
  }
  ctx.restore();
  // Show windups, never the recovery portion of an already resolved effect.
  const swing = frame.swings.find(s=>s.tick>frame.tick && (wall || s.from===focusId));
  const charges=[];
  if (swing) {
    const source = wall ? frame.players.find(p=>p.id===swing.from) : self;
    charges.push([{kind:'sword',start:swing.tick-rules.windup,due:swing.tick},source?.augment]);
  }
  const aiming = wall ? frame.players.find(p=>p.hp && p.aim>=0) : self;
  if (aiming?.hp && aiming.aim>=0) {
    const pose = attacks.get(aiming.id);
    const start = pose?.kind==='aim' ? frame.tick - (tickArrived-pose.start)/rules.tickMs : frame.tick;
    charges.push([{start,due:start+200/rules.tickMs},aiming.augment]);
  }
  for (const cue of frame.cues || []) {
    if (!wall && cue.owner!==focusId) continue;
    const windup = cue.kind==='HU1' ? 8 : cue.kind==='TU3' ? 12 : 0;
    if (!windup || frame.tick>=cue.start+windup || charges.some(([h])=>h.kind===cue.kind)) continue;
    charges.push([{kind:cue.kind,start:cue.start,due:cue.start+windup},cue.kind==='HU1'?'hwasan':'tang']);
  }
  for (const threat of threats) charges.push([threat,self?.augment]);
  if (self?.stunUntil>frame.tick) {
    const due = self.stunUntil;
    charges.push([{kind:'stun',start:due-1000/rules.tickMs,due},null]);
  }
  if (charges.length && frame.phase==='battle') {
    const stride=Math.min(48,(w-12)/charges.length);
    const y=wall || inDuel || frame.spectating ? top+22 : 26;
    charges.forEach(([h,sect],i)=>chargeIcon(h,w/2+stride*(i-(charges.length-1)/2),y,sect,now));
  } else feedback.status(frame,self,now,w,positions,markers,r);
  const moving = frame.players.some(p => world.get(p.id).x !== p.x || world.get(p.id).y !== p.y);
  const effects = (rockTails.size || fanTails.size || inkSlashes.size || plumBlinks.size || frame.hazards.length || frame.cues?.length || frame.walls?.length) &&
    now-tickArrived < (frame.phase==='finished' ? 2000 : 150);
  if ((animatingBars || spotlight || studio?.tracking || layoutMoving || moving || posing || feedback.active || dust.length || swingWarning || effects || plumActive || forceCombos.size || slashes.length || impacts.size || shake || lighting.lights.length) && !animation) {
    animation = requestAnimationFrame(() => {
      animation = 0;
      draw();
    });
  }
}

// Report the rendered canvas, not the whole device or its backing pixels.
// Coalesce browser chrome/rotation changes. Never spend the input budget per draw.
let viewportTimer, sentViewport;
function reportViewport() {
  if (wall || ws?.readyState!==WebSocket.OPEN || !globalThis.battleFrame.hasViewport(ws.protocol)) return;
  const width=canvas.clientWidth, height=canvas.clientHeight;
  if (!width || height<=104) return;
  if (sentViewport?.width===width && sentViewport.height===height) return;
  sentViewport={width,height};
  ws.send(JSON.stringify({type:'viewport',width,height}));
}

function sizeMap() {
  // Let a 3x phone render at native resolution without allocating a huge wall canvas.
  const limit = Math.sqrt(4096000 / Math.max(1,canvas.clientWidth * canvas.clientHeight));
  const dpr = Math.min(limit, window.devicePixelRatio || 1);
  wallOffsets.clear();
  canvas.width = Math.round(canvas.clientWidth * dpr);
  canvas.height = Math.round(canvas.clientHeight * dpr);
  ctx.setTransform(canvas.width/(canvas.clientWidth||1),0,0,canvas.height/(canvas.clientHeight||1),0,0);
}
new ResizeObserver(() => {
  sizeMap();
  if (!wall) {
    clearTimeout(viewportTimer);
    if (sentViewport) viewportTimer=setTimeout(reportViewport,100);
    else reportViewport();
  }
  draw();
}).observe(canvas);

// These are also used on /result, where neither the live roster nor the rules need be loaded.
const resultPortraits = new Map([
  ['hwasan', ['UI_CinemaHwasan.webp', '화산파']],
  ['shaolin', ['UI_CinemaShaolin.webp', '소림']],
  ['tang', ['UI_CinemaTang.webp', '사천당가']]
]);
function showPortrait(id, sect) {
  const image = $(id);
  const portrait = resultPortraits.get(sect);
  if (!portrait) {
    image.hidden = true;
    image.removeAttribute('src');
    delete image.dataset.sect;
    image.alt = '';
    return;
  }
  // The wall may receive the same result repeatedly while the next lobby opens.
  if (image.dataset.sect === sect) return;
  const [file, school] = portrait;
  image.dataset.sect = sect;
  image.alt = school;
  image.onerror = () => {
    if (image.dataset.sect !== sect) return;
    if (new URL(image.src).origin !== location.origin) image.src = '/' + file;
    else image.hidden = true;
  };
  image.src = new URL(file, assetBase).href;
  image.hidden = false;
}

function showOutcome(result) {
  const outcome = $('outcome');
  if (!result && outcome.hidden) return;
  outcome.hidden = !result;
  if (!result) {
    // A failed image should be tried again if the same school wins the next round.
    for (const image of outcome.querySelectorAll('.result-art')) showPortrait(image.id, null);
    delete outcome.dataset.sect;
    return;
  }
  outcome.classList.toggle('draw', !result.winner);
  const {topKills, topDamage} = result;
  const sect = result.winner && resultPortraits.has(result.sect) ? result.sect : '';
  if (sect) outcome.dataset.sect = sect;
  else delete outcome.dataset.sect;
  showPortrait('winnerArt', sect);
  showPortrait('killerArt', topKills?.sect);
  showPortrait('dealerArt', topDamage?.sect);
  $('leaders').hidden = !topKills && !topDamage;
  $('topKills').hidden = !topKills;
  $('topDamage').hidden = !topDamage;
  if (topKills) {
    label('killer', topKills.nickname);
    label('kills', topKills.value + '킬');
  }
  if (topDamage) {
    label('dealer', topDamage.nickname);
    label('damage', topDamage.value.toLocaleString('ko-KR'));
  }
  label('winner', result.winner ? result.nickname + ' 우승' : '무승부');
  $('quote').hidden = !result.victoryLine;
  label('quote', result.victoryLine ? '“' + result.victoryLine + '”' : '');
  $('reason').hidden = true;
}

let revision = 0, lastProfile = '', lobbyId, registered = false;
const nameKey = () => 'hyunja.lastNickname.' + lobbyId;

function rememberName(nickname) {
  try {
    if (nickname) localStorage.setItem(nameKey(), JSON.stringify({lobbyId,nickname}));
    else localStorage.removeItem(nameKey());
  } catch { /* Storage may be disabled. Manual entry still works. */ }
}

function restoreName() {
  let profile;
  try { profile = JSON.parse(localStorage.getItem(nameKey())); } catch { return; }
  if (!lobbyId || profile?.lobbyId !== lobbyId || typeof profile.nickname !== 'string') return;
  $('nickname').value = profile.nickname;
  saveProfile();
}
function saved(text, ok = false) {
  label('saveStatus', text);
  $('saveStatus').classList.toggle('saved', ok);
}

function showLengths() {
  label('nameLength', $('nickname').value.length + ' / ' + rules.nameLimit);
  label('lineLength', $('victoryLine').value.length + ' / ' + rules.lineLimit);
}

function saveProfile() {
  if (!frame?.editable || ws.readyState !== WebSocket.OPEN) return;
  const profile = {nickname:$('nickname').value, victoryLine:$('victoryLine').value};
  const serialized = JSON.stringify(profile);
  // Some mobile keyboards emit both compositionend and input for the same edit.
  if (serialized === lastProfile) return;
  lastProfile = serialized;
  showLengths();
  saved('저장 중…');
  ws.send(JSON.stringify({type:'profile', ...profile, revision:++revision}));
}

function showLoadout(state) {
  const focus = state.loadout;
  $('appearance').hidden = !focus;
  if (!focus) return;
  const editable = appearances[focus.augment];
  for (const button of $('sects').children)
    button.setAttribute('aria-pressed', String(button.dataset.choice === focus.augment));
  $('appearance').dataset.sect = focus.augment;
  document.body.dataset.sect = focus.augment;
  label('appearanceTitle', focus.augment ? augments.get(focus.augment).name : '문파를 선택하세요');
  label('appearanceTime', state.remaining ? '마감 ' + state.remaining + '초' : '');
  label('appearanceHint', !focus.augment ? '선택하지 않으면 인원이 가장 적은 문파로 배정됩니다.' :
    focus.hair == null ? '머리를 고르지 않으면 무작위로 배정됩니다.' : '이 문파의 외형을 저장했습니다.');
  $('hairOptions').hidden = !editable;
  if (!editable) return;
  const options = $('hairOptions');
  if (options.dataset.sect !== focus.augment) {
    options.dataset.sect = focus.augment;
    for (const option of options.children) {
      const row = editable[option.dataset.hair];
      option.hidden = row === undefined;
      if (!option.hidden) {
        // Six 34px cells per row, including a one-pixel lighting gutter.
        const portrait = option.firstElementChild;
        portrait.style.backgroundPositionY = -row * 68 + 'px';
      }
    }
  }
  for (const option of options.children)
    option.setAttribute('aria-pressed', String(Number(option.dataset.hair) === focus.hair));
}

function showLobby(state) {
  const counting = state.phase === 'countdown';
  $('lobby').classList.toggle('spectating', !wall && !state.editable);
  $('lobby').classList.toggle('counting', counting);
  if (!wall) $('openCredits').hidden = counting || !state.editable;
  label('joined', '참가 확정 ' + state.count + '명' + (state.bots ? ' · 봇 ' + state.bots + '명 포함' : ''));
  label('editing', !wall && !state.editable ? '진행시간 0:00' : '입력 중 ' + state.entering + '명');
  if (!wall && !state.editable) label('joined', '생존 ' + state.count + '명');
  const deadline = counting ? '문파 선택 마감 '+state.remaining+'초' : '';
  const waitingTitle = state.standby ? '경기 개설 대기 중' : '참가자 명단';
  const playerTitle = state.registered ? '참가가 확정됐습니다' : '';
  label('countdown',!wall && !state.editable ? '관전 대기' : deadline || (wall ? waitingTitle : playerTitle));
  if (wall) {
    label('lobbyHint', counting ? '신규 참가는 마감됐습니다. 문파와 외형을 확인하세요.' :
      state.notice || (state.bots ? '게임 시작 전까지 새 참가자가 봇 자리를 대신합니다.' :
        '모두 모이면 진행자가 게임을 시작합니다.'));
    const list = $('roster');
    const key = JSON.stringify(state.roster);
    if (list.dataset.roster !== key) {
      list.dataset.roster = key;
      list.replaceChildren(...state.roster.map(p => {
        const item = document.createElement('li');
        item.append(p.nickname);
        if (!p.online) {
          const offline = document.createElement('small');
          offline.textContent = '자동';
          item.append(offline);
        }
        return item;
      }));
    }
  } else {
    showLoadout(state);
    $('profile').hidden = !state.editable;
    $('strategyPanel').hidden = true;
    enable(false);
    label('stage', state.editable ? '참가 대기실' : '관전 대기실');
    let hint = state.registered ? '' : '우승하면 승리 대사가 공개됩니다.';
    if (state.notice) hint = state.notice;
    if (counting) hint = state.registered ? '0초에 문파와 외형이 확정됩니다.' : '0초까지 닉네임이 없으면 관전으로 전환됩니다.';
    if (!state.editable) hint = counting ? '문파 선택 마감까지 '+state.remaining+'초 · 전투가 시작되면 자동 관전합니다.' : '정원이 찼습니다. 전투가 시작되면 자동 관전합니다.';
    label('lobbyHint', hint);
  }
}

function showRoomCode(code) {
  $('roomCodePanel').hidden = !code;
  label('roomCode',code || '');
}

function showWall(state) {
  const closed = !!state.result && !state.acceptingNext;
  showRoomCode(state.standby || closed ? null : state.roomNumber);
  const waiting = state.phase === 'waiting' && !state.standby;
  $('invite').hidden = closed;
  $('closed').hidden = !closed;
  $('next').hidden = !roomKey || !state.result;
  $('fill').hidden = !allowBots || !waiting || state.count === rules.capacity;
  $('botSetup').hidden = !allowBots || !waiting || state.bots !== rules.capacity;
  if ($('botSetup').hidden && $('botDialog').open) $('botDialog').close();
  label('bots',state.bots ? '봇 ' + state.bots + '명 포함' : '');
  $('startWithBots').hidden = !roomKey || !waiting || state.count >= rules.capacity;
  if ($('botStart').open) {
    if ($('startWithBots').hidden || Number($('botSeats').value) <= state.count) $('botStart').close();
    else updateBotSeats(state);
  }
  $('start').hidden = !roomKey || !waiting;
  $('start').disabled = !roomKey || !waiting || state.count < state.required;
  label('start', state.count < state.required ? state.required + '명 모이면 시작 가능' : '게임 시작');
  label('spectators', state.acceptingNext ? '로비 입장 가능' : '관전 ' + (state.spectators ?? 0) + '명');
  $('link').hidden = !!state.standby;
  const action = state.acceptingNext ? '로비 입장' : state.standby ? '개설 대기' : !state.canJoin ? '관전하기' : '참가하기';
  $('invite').classList.toggle('scan', !state.standby && $('link').href.startsWith('https:'));
  label('join', state.standby ? '경기 개설 대기 중' : ($('link').href.startsWith('https:') ? '휴대폰으로 QR을 스캔하세요' : '이 PC에서 ' + action));
  $('qr').alt = action + ' QR 코드';
  if (!state.result) return;
  label('phase', '경기 종료');
  label('summary', state.count + '명 참가');
  label('note', '각자 결과를 확인한 뒤 로비로 돌아갈 수 있습니다.');
}

// Kept between frames. The server resends it only after a change.
let ranking = null;

// The leader comes first. This phone's own row follows when it is outside the top five.
function drawRanking(list, top, place, value, unit) {
  const rows = top.map(row => ({...row, place:1 + top.findIndex(r => r.value === row.value)}));
  if (place && !rows.some(row => row.id === me)) rows.push({id:me, value, place});
  while (list.children.length > rows.length) list.lastChild.remove();
  while (list.children.length < rows.length) {
    const item = document.createElement('li');
    item.append(...['small','span','b','i'].map(tag => document.createElement(tag)));
    list.append(item);
  }
  for (const [i,row] of rows.entries()) {
    const item = list.children[i], [rank,name,amount,bar] = item.children;
    item.classList.toggle('mine', row.id === me);
    rank.textContent = row.place + '위';
    name.textContent = row.id === me ? '나' : row.nickname || nicknames[row.id] || '#' + row.id;
    amount.textContent = row.value.toLocaleString('ko-KR') + unit;
    bar.style.width = 100 * row.value / top[0].value + '%';
  }
}

function showRanking(state) {
  const final = state.result?.ranking, board = final || ranking;
  $('ranking').hidden = !board;
  if (!board) return;
  const mine = (final ? state.record?.places : board.mine) || {};
  drawRanking($('damageRanking'), board.damage, mine.damage, state.record?.dealt, '');
  drawRanking($('killRanking'), board.kills, mine.kills, state.kills, '킬');
}

function showRecord(state) {
  showRanking(state);
  const record = state.record;
  const board = state.result?.ranking || ranking;
  const first = key => {
    const p=board?.[key]?.[0];
    return p ? (p.nickname || nicknames[p.id] || '#'+p.id)+' '+p.value : '–';
  };
  $('details').hidden = !record && !board && !state.spectating;
  $('details').classList.toggle('victory', !!record && !!me && state.result?.winner===me);
  label('summaryRanks',state.result ? (record ? (state.result.winner === me ? '나의 우승 기록' : '순위와 내 기록') : '경기 순위') : record ? '나의 전투 기록 · '+record.rank+'위' : state.alive===2 ? '순위와 기록' :
    '킬  '+first('kills')+'　·　딜  '+first('damage'));
  $('stats').hidden = !record;
  if (record) {
    label('personal', '나의 전투 기록 · ' + state.kills + '킬');
    label('rank', (record.tied ? '공동 ' : '') + record.rank + '위');
    label('duration', record.seconds + '초');
    label('dealt', record.dealt);
    label('received', record.received);
  }
  $('watch').hidden = Boolean(state.result);
  if (state.result) return;
  $('automatic').hidden = !state.spectating || state.alive===2;
  label('automatic',state.manual ? '자동 복귀' : '개인 추적');
  $('cheer').hidden = !state.watching || state.phase!=='battle';
  const wait=Math.ceil((cheerReady-state.tick)*rules.tickMs/1000);
  $('cheer').disabled=wait>0;
  label('cheer',wait>0?'응원 '+wait+'초':'♥ 응원');
  const list = $('target');
  const ids = JSON.stringify([state.targets,state.targetNames]);
  if (list.dataset.ids !== ids) {
    list.dataset.ids = ids;
    const placeholder = new Option('생존자 선택', '0');
    placeholder.disabled = true;
    list.replaceChildren(placeholder, ...state.targets.map((id,i) =>
      new Option(state.targetNames[i], String(id))));
  }
  list.disabled = !state.targets.length;
  if (list.value !== String(state.watching)) list.value = String(state.watching);
  const view = state.alive===2 ? '최후의 결투' : state.manual ? '직접 관전' : '자동 중계';
  label('watchHelp', state.spectating ? view+' · 캐릭터를 눌러 증강 확인' :
    state.watching ? '캐릭터를 눌러 증강 확인' : '전투 시작 시 자동 관전');
}

const zonePanel = document.createElement('section');
zonePanel.id = 'zones';
zonePanel.hidden = true;
zonePanel.setAttribute('aria-labelledby','zoneTitle');
zonePanel.innerHTML = `
  <div class="row"><h2 id="zoneTitle">시작 구역 선택</h2><b id="zoneTime" role="timer"></b></div>
  <progress id="zoneClock" aria-label="구역 선택 남은 시간"></progress>
  <div id="zoneMap"><svg viewBox="0 0 960 600" aria-hidden="true"></svg></div>
  <strong id="zoneChoice" role="status"></strong>
  <p id="zoneHint"></p>`;
document.querySelector(wall ? '.arena' : '.phone').append(zonePanel);

// Clockwise from north. Each polygon meets the rail where its ray exits
// the server's arena. The label is also a keyboard-accessible button.
const zoneLevels = ['비어 있음','여유','보통','혼잡'];
const zoneButtons = [
  ['A',480,165,'345,160 444,106 544,106 624,150'],
  ['B',702,225,'624,150 889,298 873,308'],
  ['C',702,391,'873,308 618,460'],
  ['D',480,451,'618,460 524,513 444,513 342,460'],
  ['E',258,391,'342,460 92,327 92,308'],
  ['F',258,225,'92,308 92,298 345,160']
].map(([zone,x,y,edge]) => {
  const region = document.createElementNS('http://www.w3.org/2000/svg','polygon');
  region.setAttribute('points','480,308 '+edge);
  $('zoneMap').querySelector('svg').append(region);
  const button = document.createElement('button');
  button.dataset.zone = zone;
  button.style.left = (x/9.6)+'%';
  button.style.top = (y/6)+'%';
  const level = document.createElement('small');
  button.append(zone,level);
  button.onclick = () => {
    if (!wall && me && frame?.phase === 'zone' && ws.readyState === WebSocket.OPEN)
      ws.send(JSON.stringify({type:'zone',zone}));
  };
  region.onclick = () => button.click();
  $('zoneMap').append(button);
  return {button,region,level,zone};
});

function showZones(state) {
  const editable = !wall && !!me;
  label('zoneTime',state.remaining+'초');
  $('zoneClock').max = rules.zoneSeconds;
  $('zoneClock').value = state.remaining;
  for (const [i,{button,region,level,zone}] of zoneButtons.entries()) {
    const selected = state.zone === zone;
    button.disabled = !editable || !state.remaining;
    button.setAttribute('aria-pressed',String(selected));
    button.dataset.level = region.dataset.level = state.density[i];
    region.classList.toggle('selected',selected);
    const value = zoneLevels[state.density[i]];
    if (level.textContent !== value) level.textContent = value;
  }
  label('zoneChoice', !editable ? '휴대폰에서 시작 구역을 선택하세요' :
    state.zone ? state.zone+' 구역 선택 완료' : '지도에서 구역을 눌러 주세요');
  label('zoneHint', state.zone ? '다른 구역으로 옮기면 그 구역의 마지막 순번이 됩니다.' :
    '먼저 선택할수록 외곽에서 시작합니다. 선택하지 않으면 가장 한산한 구역에 배정됩니다.');
}

let stories, standings, eliminationTimer;
function updateStudio(state, previous) {
  if (!state.broadcast) {
    if (studio) {
      studio.reset();
      studio=null;
      $('elimination').hidden=true;
      $('details').open=false;
      $('sectTotals').hidden = true;
      label('onAir','');
    }
    return;
  }
  studio ??= globalThis.createBroadcast(canvas,true);
  state.nicknames=nicknames;
  if (state.spectating) state.broadcast={...state.broadcast,...standings,...stories};
  studio.update(state,previous,rules);
  const counts=state.broadcast.counts;
  $('sectTotals').hidden = !counts;
  if (counts) for (const sect of ['hwasan','shaolin','tang']) label(sect+'Count',String(counts[sect] ?? 0));
  if ((state.result && !previous?.result) || (state.alive===2 && previous?.alive!==2)) $('details').open=false;
  if (state.result) $('elimination').hidden=true;
  else if (previous?.manual && !state.manual && !state.targets.includes(previous.watching)) {
    label('elimination',(nicknames[previous.watching] || '#'+previous.watching)+' 탈락 · 자동 중계');
    $('elimination').hidden=false;
    clearTimeout(eliminationTimer);
    eliminationTimer=setTimeout(()=>{ $('elimination').hidden=true; },1600);
  }
}

function update(state) {
  if (state.phase !== 'battle' || state.result || (!wall && !state.watching)) {
    if (reactionTimer || bubbles.childElementCount || (!wall && !$('reactions').hidden)) clearReactions();
  } else if (!wall) $('reactions').hidden = false;
  const previous = frame;
  if (!wall && state.result) {
    // A finished tick may be rebroadcast. Preserve the camera while its fighter is present.
    const lastDuel = previous?.spectating && previous.alive===2 ? previous.watching :
      previous?.result && previous.tick===state.tick ? previous.replayTarget : 0;
    if (lastDuel && state.players.some(p=>p.id===lastDuel)) state.replayTarget=lastDuel;
  }
  if (!previous || previous.phase!=='battle' || state.phase!=='battle' || previous.tick>state.tick)
    wallOffsets.clear();
  // A new spectator target is a camera cut, not a movement.
  arrived = performance.now();
  beginTravel(state,previous,arrived);
  updateDust(state, previous);
  // A finished round can keep broadcasting the same tick. Never restart its tail.
  if (previous?.tick !== state.tick) tickArrived = arrived;
  updateEffects(state, arrived);
  for (const [owner,c] of plumBlinks) {
    if (state.tick-c.start>=60 || (c.kind==='HU3' && !state.cues?.some(next=>next.cuts && next.owner===owner)))
      plumBlinks.delete(owner);
  }
  for (const c of state.cues || []) {
    if (!c.cuts) continue;
    // Teleport directly to the server landing position, without a 100 ms glide.
    const last = plumBlinks.get(c.owner);
    if (c.kind==='HU3Bloom' && last?.kind!=='HU3Bloom') { glide.delete(c.owner); wallOffsets.delete(c.owner); }
    plumBlinks.set(c.owner,{...c,anchors:last?.start===c.start ? last.anchors : []});
  }
  lighting.snapshot(previous,state);
  if (!previous || state.phase !== 'battle' || previous.tick > state.tick ||
      previous.watching !== state.watching) {
    inkSlashes.clear();
    fanTails.clear();
    rockTails.clear();
  }
  if (state.phase === 'battle') {
    // Continue only the debris locally once the server retires a landed rock.
    for (const [id,h] of rockTails)
      if (state.tick-h.due>=22) rockTails.delete(id);
    for (const h of state.hazards || [])
      if (h.kind==='rock' && state.tick>=h.due) rockTails.set(h.id,h);
    // Keep the last pull position for the burst after the server releases the caster.
    for (const [id,c] of fanTails)
      if (state.tick-c.start >= 40) fanTails.delete(id);
    for (const c of state.cues || [])
      if (c.kind === 'TU1') fanTails.set(c.owner,c);
    for (const [key,c] of inkSlashes)
      if (state.tick-c.start >= inkFrames) inkSlashes.delete(key);
    for (const c of state.cues || [])
      if (c.kind === 'HU1') inkSlashes.set(c.owner+':'+c.start,c);
  }
  frame = state;
  const inspectable = !wall && state.phase === 'battle' && !!state.watching && !state.result;
  canvas.classList.toggle('inspectable',inspectable);
  if (inspected && (!inspectable || !state.targets.includes(inspected))) closeInspection();
  document.querySelector('main').dataset.phase = state.phase;
  const lobby = state.phase === 'waiting' || state.phase === 'countdown';
  if (!wall && lobby) {
    document.querySelector('.phone').classList.remove('waiting-watch');
    $('watchOnly').hidden = true;
  }
  if (!wall && $('credits').open && state.phase !== 'waiting') $('credits').close();
  const zoning = state.phase === 'zone';
  zonePanel.hidden = !zoning;
  $('lobby').hidden = !lobby;
  if (wall) {
    showWall(state);
    studio?.update(state,previous,rules);
    document.querySelector('.wall').classList.toggle('packed',state.phase==='battle' && state.alive>detailLimit);
    document.querySelector('.log').hidden = lobby || zoning;
  } else {
    me = state.selfId;
    // Only the first visit during an ongoing match needs an entrance screen.
    // A participant who died, a returning watcher and a countdown guest keep their camera.
    if (me || state.record || state.result || state.phase!=='battle') awaitingEntrance=false;
    else if (!previous && !state.manual && !studio) {
      awaitingEntrance=true;
      try { awaitingEntrance=sessionStorage.getItem('hyunja.watched')!==location.pathname; } catch {}
    }
    const waiting = awaitingEntrance || (lobby ? !state.editable : !me && !state.watching && !state.result && state.phase!=='battle');
    $('previewArena').hidden = !waiting;
    if (!waiting && $('arenaPreview').open) $('arenaPreview').close();
    if (waiting) $('previewArena').setAttribute('aria-haspopup',awaitingEntrance?'false':'dialog');
    if (state.board) standings=state.board;
    if (!awaitingEntrance) updateStudio(state,previous);
    document.querySelector('.phone').classList.toggle('result-visible', !!state.result);
    document.querySelector('.arena').hidden = lobby || zoning;
    document.querySelector('.vitals').hidden = lobby || zoning;
  }
  if (wall && state.phase === 'selection' && previous?.phase !== 'selection') {
    const banner = document.createElement('h2');
    banner.className = 'draftBanner';
    banner.textContent = '무공 선택';
    document.querySelector('.wall .arena').append(banner);
    setTimeout(()=>banner.remove(), 2200);
  }
  if (wall && previous?.phase === 'finished' && state.phase !== 'finished') sound?.reset();
  sound?.update(state);
  if (!wall && !lobby && !$('previewArena').hidden) {
    const seconds = Math.floor((state.tick || 0) * rules.tickMs / 1000);
    document.querySelector('.phone').classList.add('waiting-watch');
    $('watchOnly').hidden = true;
    zonePanel.hidden = true;
    $('lobby').hidden = false;
    $('lobby').classList.add('spectating');
    $('lobby').classList.remove('counting');
    $('profile').hidden = $('appearance').hidden = true;
    $('openCredits').hidden = true;
    document.querySelector('.arena').hidden = document.querySelector('.vitals').hidden = true;
    document.querySelector('.records').hidden = document.querySelector('.controls').hidden = true;
    label('stage','관전 대기실');
    label('joined','생존 ' + (state.alive ?? state.count) + '명');
    label('editing','진행시간 ' + Math.floor(seconds/60) + ':' + String(seconds%60).padStart(2,'0'));
    label('countdown','관전 대기');
    label('lobbyHint',awaitingEntrance?'경기가 진행 중입니다.':'전투가 시작되면 자동으로 관전합니다.');
    return;
  }
  if (zoning) {
    if (wall) label('count','참가 '+state.count+'명');
    else {
      enable(false);
      document.querySelector('.controls').hidden = true;
      document.querySelector('.records').hidden = true;
    }
    showZones(state);
    return;
  }
  if (lobby) {
    if (!wall && !previous && state.editable && !state.registered && !$('nickname').value) restoreName();
    ranking = null;
    showLobby(state);
    label('count', '참가 ' + state.count + ' / ' + rules.capacity + '명');
    showOutcome(null);
    return;
  }
  if (state.ranking) ranking = state.ranking;
  const id = state.watching || me;
  const focus = wall ? null : state.players.find(p => p.id === id);
  const schoolCount = wall ? state.players.filter(p => p.hp && p.augment).length : 0;
  const selecting = state.phase === 'selection';
  if (!wall) {
    document.querySelector('.phone').classList.remove('waiting-watch');
    $('watchOnly').hidden = !state.watching || !!state.result;
  }
  label('tick', selecting ? (wall ? '선택 완료 '+state.picked+'/'+state.selecting+'명' :
    me ? '카드 '+state.round+'/'+rules.selectionRounds : '카드 선택') + ' · ' + state.remaining + '초' : '진행 ' + Math.floor(state.tick * rules.tickMs / 1000) + '초' +
    (schoolCount ? ' · 문파 ' + schoolCount + '명' : ''));
  label('count', '생존 ' + state.alive + ' / ' + state.count + '명');
  label('notice', '');
  const lines = state.hits.filter(h => wall || h.from === id || h.to === id).slice(wall ? -3 : -2);
  label('hit', lines.reverse().map(h => '#' + h.id + '　' + (hazardName[h.kind] || h.from) + ' → ' + h.to +
    '　' + (h.damage ? '−'+h.damage : h.miss ? 'MISS' : 'BLOCK') + '　체력 ' + h.hp).join('\n') || (wall ? '최근 타격이 없습니다' : ''));
  showOutcome(state.result);
  if (!wall) {
    const sect = focus?.augment || '';
    if (document.body.dataset.sect !== sect) document.body.dataset.sect = sect;
    const observing = !me || !!state.record || !!state.result;
    if (!state.result) $('returnLobby').hidden = $('endWatch').hidden = true;
    if (state.result) {
      // Older hosts may still send a result without a lobby destination.
      $('returnLobby').hidden = false;
      $('returnLobby').disabled = true;
      $('returnLobby').title = '로비 연결을 기다리고 있습니다.';
      $('endWatch').hidden = !!me || !!state.record;
    }
    if ($('name').dataset.sect !== sect) $('name').dataset.sect = sect;
    label('name', focus ? (state.watching ? '관전 중 · ' : '') + focus.nickname :
      state.result ? '경기 종료' : '관전 모드');
    const selected = augments.get(focus?.augment);
    if ($('name').title !== (selected?.name || '')) $('name').title = selected?.name || '';
    label('hp', focus ? focus.hp + ' / ' + rules.maxHp : '');
    // Automatic spectating immediately replaces our HP. Fade the old bar
    // just below the track so its trail never covers the new fighter's HP.
    if (previous?.selfId===me && !previous.record && state.record && state.watching) {
      const old=previous.players.find(p=>p.id===me);
      if (old?.hp) {
        const line=document.createElement('span');
        line.className='deathTrail';
        line.style.width=100*old.hp/rules.maxHp+'%';
        track.append(line);
        const fade=line.animate([{opacity:1},{opacity:0,transform:'scaleX(0)'}],140);
        fade.onfinish=fade.oncancel=()=>line.remove();
      }
    }
    track.hidden = !focus;
    track.classList.toggle('critical',!!focus?.hp && focus.hp*5<=rules.maxHp);
    $('health').style.width = (100 * (focus?.hp || 0) / rules.maxHp) + '%';
    document.querySelector('.controls').hidden = observing;
    document.querySelector('.records').hidden = !observing;
    if (observing) {
      if (active || canAugment) enable(false);
      showRecord(state);
    } else {
      if(selecting){
        enable(false,state.cards.length<state.round);
        cardPicker(state,previous);
        draw();
        return;
      }
      enable(true);
      setMode(focus);
      // Clear Mind shortens the existing defensive timer. Highlight its actual
      // ready transition once, never the skill button press or a reconnection.
      if (state.cards?.includes('H11') && previous?.phase==='battle' &&
          previous.selfId===state.selfId && previous.guardReady>previous.tick &&
          previous.guardReady<=state.tick && state.guardReady<=state.tick && !reducedMotion.matches) {
        const ready=actions.querySelector('[data-mode="guard"] small');
        ready.animate([{textShadow:'0 0 5px #ffda80',color:'#fff9ce'},{textShadow:'none'}],450);
      }
      showAugment(focus.augment);
    }
  }
  // The result restores the sidebar synchronously. Resize before copying
  // that frame, otherwise the wider duel canvas retains a stale right edge.
  if ((wall || state.replayTarget) && state.result && previous?.phase==='battle') sizeMap();
  draw();
  studio?.record(state);
}

// Keep only the information displayed on this phone, independent of the new
// lobby. Refreshing this history entry must never claim a seat.
function showRecap({result,record,selfId,kills,lobbyId,broadcast,nicknames:roster}) {
  if (broadcast) {
    nicknames=roster || nicknames;
    studio ??= globalThis.createBroadcast(canvas,true);
    studio.update({phase:'finished',players:[],result,broadcast,nicknames},null,rules || {tickMs:50,maxHp:300});
  }
  stopped = true;
  clearTimeout(reconnect);
  frame = null;
  resetEffects();
  $('credits').close();
  enable(false);
  $('arenaPreview').close();
  $('previewArena').hidden = zonePanel.hidden = $('lobby').hidden = true;
  document.querySelector('.phone').classList.remove('waiting-watch');
  document.querySelector('.phone').classList.add('recap');
  $('watchOnly').hidden = true;
  document.querySelector('.controls').hidden = document.querySelector('.vitals').hidden = true;
  document.querySelector('.arena').hidden = document.querySelector('.records').hidden = false;
  status('경기 종료');
  me = selfId;
  showOutcome(result);
  showRecord({result,record,kills});
  $('endWatch').hidden = !!record || !!selfId;
  $('returnLobby').hidden = false;
  $('details').open = false;
  $('returnLobby').disabled = false;
  $('returnLobby').title = '';
  const browserRoom = !!globalThis.openBrowserRoom;
  $('returnLobby').onclick = () => {
    if (!browserRoom) return location.replace('/room/'+lobbyId);
    // Keep the invitation fragment. Only this tab leaves its saved result.
    history.replaceState(null,'');
    location.reload();
  };
  if (location.pathname !== '/result') {
    try { history.replaceState({result,record,selfId,kills,lobbyId,broadcast,nicknames:roster},'',
      browserRoom ? location.href : '/result'); }
    catch { /* The last round can still be recovered with its original cookie. */ }
  }
}

function connect() {
  if (stopped) return;
  clearTimeout(reconnect);
  const roomNumber = new URLSearchParams(location.search).get('room');
  const remoteWall = wall && location.pathname.startsWith('/watch/');
  const screenPath = remoteWall ? location.pathname :
    roomNumber && /^\d{8}$/.test(roomNumber) ? '/screen/'+roomNumber : '/screen';
  const endpoint = new URL(wall ? screenPath : location.pathname + '/play', location.href);
  if (wall) endpoint.search = '?reactions=1';
  endpoint.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = ws = globalThis.openBrowserRoom?.(wall) ?? new WebSocket(endpoint, wall ? [] : globalThis.battleFrame?.protocols ?? globalThis.battleFrame?.protocol ?? []);
  socket.binaryType = 'arraybuffer';
  let frameCache;
  lastUpdate = Date.now();
  socket.onmessage = event => {
    if (socket !== ws) return;
    lastUpdate = Date.now();
    if (typeof event.data !== 'string') {
      const state = decodeFrame(event.data, rules, info, nicknames, globalThis.battleFrame.hasMotion(socket.protocol), frameCache, socket.protocol!==globalThis.battleFrame.protocol);
      if (state.canReturn && state.result) {
        if (state.broadcast) update(state);
        else sound?.update(state);
        clearReactions();
        showRecap({...state,lobbyId});
      } else update(state);
      return;
    }
    const msg = JSON.parse(event.data);
    if (wall && msg.type === 'playVoice') return sound?.playVoice(msg.round);
    if (msg.type === 'reactions' && wall && frame?.phase === 'battle') {
      showReactions(msg.counts);
      return;
    }
    if (msg.type === 'welcome') {
      rules = msg.rules;
      if (!wall) frameCache = globalThis.battleFrame.frameHistory(socket.protocol);
      skillNames = [];
      setupAugments();
      roomKey = msg.key;
      resetEffects();
      sound?.welcome();
      studio?.reset();
      stories=standings=null;
      ranking=null;
      cheerReady=0;
      frame = null;
      me = msg.id;
      attempt = 0;
      confirmed = 0;
      status('연결됨', true);
      if (wall) {
        allowBots = msg.allowBots;
        if (allowBots) setupBotForm(msg.botCards);
        $('qr').src = 'data:image/png;base64,' + msg.qr;
        $('qr').hidden = false;
        $('link').href = msg.url;
        label('link', msg.url);
      } else {
        sentViewport=null;
        reportViewport();
        lobbyId = globalThis.openBrowserRoom ? location.hash.slice(1) : msg.lobbyId;
        registered = !!msg.nickname;
        if (msg.nickname) rememberName(msg.nickname);
        lastProfile = '';
        $('nickname').maxLength = rules.nameLimit;
        $('victoryLine').maxLength = rules.lineLimit;
        $('nickname').value = msg.nickname;
        $('victoryLine').value = msg.victoryLine;
        $('nickname').disabled = $('victoryLine').disabled = false;
        showLengths();
        saved(msg.nickname ? '저장 완료 · 참가 확정' : '', !!msg.nickname);
      }
    } else if (msg.type === 'profileAck' && msg.revision === revision) {
      if (msg.status === 'saved') {
        rememberName(msg.nickname);
        const ready = msg.registered;
        if (ready && !registered) sound?.play('join');
        registered = ready;
        saved(ready ? '저장 완료 · 참가 확정' : '', ready);
      } else {
        lastProfile = '';
        sound?.play('error');
        if (msg.status === 'taken') saved('이미 사용 중인 닉네임입니다. 다른 닉네임을 입력하세요.');
        else saved(msg.status === 'full' ? '정원이 찼습니다. 이번 경기는 관전할 수 있어요.' : '입력이 마감됐습니다.');
      }
    } else if (msg.type === 'state') update(msg);
    else if (msg.type === 'stories') stories={events:msg.events, focus:msg.focus, cheers:msg.cheers};
    else if (msg.type === 'info') info = msg;
    else if (msg.type === 'names') nicknames = msg.names;
    else if (msg.type === 'skillNames') skillNames = msg.names;
    else if (msg.type === 'ultimateAck') {
      if (msg.status !== 'applied') {
        sound?.play('error');
        const id=frame?.cards?.[5];
        label('current',id==='HU1'?'일섬 불가 · 전방 벽과 대상 확인':
          id==='SU1'?'백팔나한권 · 공격 중 사용':'시전 불가 · 대상과 거리 확인');
      } else if (frame?.cards?.[5] === 'SU3') {
        // Phone frames omit the caster of a wall. Confirm only our own request.
        sound?.play('stone');
      }
    } else if (['cardAck','augmentAck','customAck','zoneAck'].includes(msg.type)) {
      if (msg.type === 'cardAck') choosing = false;
      if (msg.status === 'applied') sound?.play(msg.type === 'cardAck' ? 'card' : 'confirm');
      else if (msg.status !== 'duplicate') sound?.play('error');
    } else if (msg.type === 'cheerAck') {
      if (!msg.accepted) cheerReady=0;
      sound?.play(msg.accepted?'confirm':'error');
    } else if (msg.type === 'inspection') {
      showInspection(msg);
    } else if (msg.type === 'watchAck') {
      if (msg.accepted && !frame?.spectating) sound?.reset();
      sound?.play(msg.accepted ? 'watch' : 'error');
      if (!msg.accepted) label('watchHint','선택한 현자를 관전할 수 없습니다.');
    } else if (msg.type === 'ack' && msg.status !== 'applied') {
      if (msg.status !== 'stale') sound?.play('error');
      if (msg.status === 'cooldown') {
        pending.delete(msg.rejectedSeq);
        label('latency','전환 요청 거절 · 재사용 대기');
      }
      if (msg.status === 'stunned') {
        pending.delete(msg.rejectedSeq);
        label('current','기절 중');
      }
    } else if (msg.type === 'ack' && msg.status === 'applied' && active) {
      const mine = frame.loadout || frame.players.find(p => p.id === me);
      if (frame.phase === 'battle' && mine.mode !== msg.mode) frame.modeLeft = 1000 / rules.tickMs;
      mine.mode = msg.mode;
      mine.seq = msg.seq;
      setMode(mine);
      draw();
    }
  };
  socket.onclose = event => {
    if (socket !== ws) return;
    if (stopped) return;
    clearReactions();
    studio?.disconnect();
    if (!wall && event.code === 4007) return location.reload();
    resetEffects();
    if (stopped || event.code === 4003 || event.code === 4004) sound?.reset();
    else sound?.disconnect();
    enable(false);
    pending.clear();
    if (wall) { $('qr').hidden = true; $('link').removeAttribute('href'); label('link', ''); }
    if (!wall) { label('latency', '확정 대기 중'); label('current', '연결 끊김'); }
    if (wall) {
      showRoomCode(null);
      $('next').hidden = true;
      $('fill').hidden = true;
      $('start').disabled = true;
    } else {
      $('nickname').disabled = $('victoryLine').disabled = true;
      saved('연결이 끊겼습니다.');
    }
    if (!wall && event.code === 4003) {
      stopped = true;
      location.replace(location.href);
      return;
    }
    const reason = event.roomError || {
      4001:'다른 탭에서 조작 중입니다. 이 탭의 조작권이 해제됐습니다.', 4002:'전장 정원이 찼습니다',
      4005:remoteWall ? '방이 닫혔습니다. 진행자에게 새 공용 화면 링크를 받으세요.' : '대기실이 닫혔습니다. 새 경기에는 QR로 다시 참가하세요.',
      4006:'진행자가 퇴장 처리했습니다. 이번 경기에는 다시 입장할 수 없습니다.'
    }[event.code];
    if (reason) {
      stopped = true;
      status('연결 종료');
      if (remoteWall) {
        $('lobby').hidden = $('outcome').hidden = $('invite').hidden = $('closed').hidden = true;
        label('count','');
      }
      label('notice', reason);
      if (!wall) {
        saved(reason);
        if (event.code === 4006 || event.code === 4001) {
          document.querySelector('.phone').classList.add('detached');
          $('arenaPreview').close();
          $('previewArena').hidden = true;
          $('credits')?.close();
          $('picker').close();
          if (event.code === 4006) rememberName('');
          label('exitReason',reason);
          $('exitReason').hidden = false;
        }
      }
      return;
    }
    status('다시 연결 중');
    const hint = remoteWall ? '경기 관리에서 공용 화면 링크를 다시 확인하세요' : '서버와 최신 QR 코드를 확인하세요';
    label('notice', attempt > 3 ? hint : '연결 복구 중');
    if (remoteWall && attempt > 3) label('lobbyHint',hint);
    // A sleeping phone can miss the round-change close frame.
    if (!wall && event.code === 1006) {
      fetch(location.pathname).then(async response => {
        if (socket !== ws || stopped) return;
        if (response.redirected) location.replace(response.url);
        else if (response.ok && /id="entryTitle"|<body data-recap=/.test(await response.text()) &&
                 socket === ws && !stopped) location.reload();
      }).catch(() => {});
    }
    reconnect = setTimeout(connect, Math.min(4000, 350 * 2 ** attempt++));
  };
}
window.addEventListener('pagehide', () => {
  stopped = true;
  sound?.reset();
  clearTimeout(reconnect);
  ws?.close();
});
window.addEventListener('pageshow', event => {
  if (event.persisted && (wall || ($('exitReason').hidden && ($('returnLobby').hidden || $('returnLobby').disabled)))) {
    stopped = false;
    enable(false);
    pending.clear();
    connect();
  }
});
setInterval(() => {
  if (stopped) return;
  if (!ws?.negotiating && Date.now() - lastUpdate > 6000 && ws.readyState !== WebSocket.CLOSED) {
    // A mobile network change may leave a half-open socket for minutes.
    resetEffects();
    sound?.disconnect();
    enable(false);
    pending.clear();
    status('다시 연결 중');
    ws.close();
    connect();
  }
  for (const [id, start] of pending) {
    if (performance.now() - start > 3000) {
      pending.delete(id);
      label('latency', '확정 표시 누락');
    }
  }
}, 1000);
if (!wall && globalThis.openBrowserRoom && history.state?.result && history.state.lobbyId === location.hash.slice(1)) {
  showRecap(history.state);
} else if (!wall && document.body.dataset.recap) {
  showRecap(JSON.parse(decodeURIComponent(document.body.dataset.recap)));
} else if (!wall && location.pathname === '/result') {
  if (history.state?.result && /^[a-f0-9]{24}$/.test(history.state.lobbyId)) showRecap(history.state);
  else {
    stopped = true;
    status('결과 없음');
    $('exitReason').textContent = '이 탭에 저장된 결과가 없습니다. 방 QR로 다시 입장하세요.';
    $('exitReason').hidden = false;
  }
} else connect();
