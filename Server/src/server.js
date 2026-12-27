import http from 'node:http';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { Match, RULES } from './match.js';
import {ultimate} from './effects.js';
import { cards } from './cards.js';
import { createDirectory } from './directory.js';
import { Room } from './room.js';
import { createHostHandler, hostStatus } from './admin.js';
import { createAdmission } from './admission.js';
import { portalUrl } from './portal.js';
import '../public/frame.js';
import {Broadcast} from './broadcast.js';

const skillSheets = ['PoisonWind','PoisonWindStrong','PoisonStack','PoisonStackStrong','SoulScent','SoulScentStrong','QuickFist','MountainBreakFistMark','HundredStepFist','Fist','Gold','Mint','Wall','Rain','Fan','InkSlash','PlumSeal','PlumBlink','PlumAfterimage','DiamondBody','Rebound','GuardingQi','DiamondStep','ThousandWeight','WallBreakPalm','WallImpact','FallingRock','ArrowPath','ArrowShot','LionRoar'].map(name=>'/Skill'+name+'.webp');
const soundBanks = Object.values(JSON.parse(readFileSync(new URL('../public/sfx.json', import.meta.url), 'utf8')));
const previews = cards.map(c=>'previews/'+c.id+'.webp')
  .filter(file=>existsSync(new URL('../public/'+file,import.meta.url)));
const uiImages = readdirSync(new URL('../public/', import.meta.url)).filter(file => /^UI_\w+\.webp$/.test(file));
const pages = new Map([
  ['/HyeanGungseo-Regular.woff2',['HyeanGungseo-Regular.woff2','font/woff2']],
  ['/HyeanGungseo-OFL.txt',['HyeanGungseo-OFL.txt','text/plain']],
  ...uiImages.map(file => ['/' + file, [file, 'image/webp']]),
  ...previews.map(file=>['/'+file,[file,'image/webp']]),
  ...soundBanks.map(({file}) => [file,[file.slice(1),'audio/mpeg']]),
  ['/music.js', ['music.js', 'text/javascript']],
  ['/lotus-pond.mp3', ['lotus-pond.mp3', 'audio/mpeg']],
  ['/epic-boss-battle.mp3', ['epic-boss-battle.mp3', 'audio/mpeg']],
  ['/sfx.json', ['sfx.json', 'application/json']],
  ['/sfx.js', ['sfx.js', 'text/javascript']],
  ['/sfx-events.js', ['sfx-events.js', 'text/javascript']],
  ['/victory-voice.js', ['victory-voice.js', 'text/javascript']],
  ...skillSheets.map(file=>[file,[file.slice(1),'image/webp']]),
  ['/phone', ['index.html', 'text/html']],
  ['/entry', ['entry.html', 'text/html']],
  ['/entry.js', ['entry.js', 'text/javascript']],
  ['/entry.css', ['entry.css', 'text/css']],
  ['/broadcast.js', ['broadcast.js', 'text/javascript']],
  ['/spectator.css', ['spectator.css', 'text/css']],
  ['/broadcast.css', ['broadcast.css', 'text/css']],
  ['/wall', ['screen.html', 'text/html']],
  ['/BG.webp', ['BG.webp', 'image/webp']],
  ['/Abata_run_sorim_1.png', ['Abata_run_sorim_1.png', 'image/png']],
  ['/Hair_run_sorim_1_2.png', ['Hair_run_sorim_1_2.png', 'image/png']],
  ['/Hair_run_sorim_2_2.png', ['Hair_run_sorim_2_2.png', 'image/png']],
  ['/Abata_run_hwassan_2.png', ['Abata_run_hwassan_2.png', 'image/png']],
  ['/Hair_run_hwassan_1_1.png', ['Hair_run_hwassan_1_1.png', 'image/png']],
  ['/Hair_run_hwassan_2_3.png', ['Hair_run_hwassan_2_3.png', 'image/png']],
  ['/Hair_run_hwassan_3_1.png', ['Hair_run_hwassan_3_1.png', 'image/png']],
  ['/Abata_run_dang_2.png', ['Abata_run_dang_2.png', 'image/png']],
  ['/Hair_run_dang_1_1.png', ['Hair_run_dang_1_1.png', 'image/png']],
  ['/Hair_run_dang_2_1.png', ['Hair_run_dang_2_1.png', 'image/png']],
  ['/Hair_run_dang_3_3.png', ['Hair_run_dang_3_3.png', 'image/png']],
  ['/characters.png', ['characters.png', 'image/png']],
  ['/sage.png', ['sage.png', 'image/png']],
  ['/foot-dust.png', ['foot-dust.png', 'image/png']],
  ['/thrust.png', ['thrust.png', 'image/png']],
  ['/attack.webp', ['attack.webp', 'image/webp']],
  ['/attack-strong.webp', ['attack-strong.webp', 'image/webp']],
  ['/SkillWhirlBack.webp', ['SkillWhirlBack.webp', 'image/webp']],
  ['/SkillWhirlFront.webp', ['SkillWhirlFront.webp', 'image/webp']],
  ['/SkillVeilBack.webp', ['SkillVeilBack.webp', 'image/webp']],
  ['/SkillVeilFront.webp', ['SkillVeilFront.webp', 'image/webp']],
  ['/SkillParry.webp', ['SkillParry.webp', 'image/webp']],
  ['/SkillQiGuard.webp', ['SkillQiGuard.webp', 'image/webp']],
  ['/SkillQiGuardHit.webp', ['SkillQiGuardHit.webp', 'image/webp']],
  ['/SkillForceStack.webp', ['SkillForceStack.webp', 'image/webp']],
  ['/SkillForceCombo.webp', ['SkillForceCombo.webp', 'image/webp']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/lighting.js', ['lighting.js', 'text/javascript']],
  ['/phone-view.js', ['phone-view.js', 'text/javascript']],
  ['/frame.js', ['frame.js', 'text/javascript']],
  ['/feedback.js', ['feedback.js', 'text/javascript']],
  ['/style.css', ['style.css', 'text/css']]
].map(([route, [file, mime]]) => {
  const body = readFileSync(new URL('../public/' + file, import.meta.url));
  return [route, [body, mime, '"' + createHash('sha256').update(body).digest('base64url') + '"']];
}));
// Bypass the previous twelve-row sheet cached by returning clients.
pages.set('/characters.png?v=23', pages.get('/characters.png'));
pages.set('/SkillGuardingQi.webp?v=2', pages.get('/SkillGuardingQi.webp'));

// Keep the private HTML, admission and sockets on the PC. Distribute public
// assets via the fixed Site, pinning scripts and styles to this server build.
const assetRoot = portalUrl + '/arena/';
function sitePage(route) {
  return pages.get(route)[0].toString('utf8').replace(/(src|href)="\/([\w-]+\.(?:css|js))"/g,(_,attr,file)=>{
    const source = pages.get('/'+file)[0].toString('utf8').replaceAll('\r\n','\n');
    const hash = createHash('sha384').update(source).digest('base64');
    return attr+'="'+assetRoot+file+'" crossorigin="anonymous" integrity="sha384-'+hash+'"';
  });
}
const siteEntry = sitePage('/entry'), sitePhone = sitePage('/phone');

function session(req) {
  return /(?:^|; *)hyunja=([a-zA-Z0-9_-]{32})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
}

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}

async function listen(server, port) {
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

// Each arena owns its simulation, cookies, round links and socket set. Only
// the two HTTP listeners, public origin and signed relay are shared.
async function createArena({display, origin, openTunnel, portal, adminCode, standby,
    match, allowBots, host, multi, roomNumber, codeInUse}) {
  // Only previously issued links can lead to a fresh session. Never forward old sockets.
  const retired = new Set();
  let lobbyId = randomBytes(12).toString('hex');
  let key, path, adminRound, rotating = false;
  let displayedResult, previousRound;
  let voiceRound = 0, spokenRound;
  let admission = adminCode && !standby ? createAdmission() : undefined;
  let room = new Room(match);
  let desk = new Broadcast(RULES);
  const connections = new Map();
  // Players, spectators and unnamed lobby clients share one budget.
  // Displays and admin requests do not occupy a phone seat.
  const phoneLimit = RULES.capacity, screenLimit = 8;
  function seats() {
    let reserved = 0;
    for (const m of room.members.values()) if (m.nickname && !m.online) reserved++;
    return {used:connections.size + reserved, reserved, limit:phoneLimit};
  }
  function hasSeat(token) {
    const member = room.members.get(token);
    return member?.online || !!member?.nickname || seats().used < phoneLimit;
  }
  function announce(state) {
    // Occupancy is only needed for the portal, never in the per-phone frame.
    if (roomNumber) return;
    return portal?.update(origin + path, {...state,multi,full:seats().used >= phoneLimit}, !!adminCode);
  }
  let screens = 0;
  const sockets = new WebSocketServer({noServer: true, maxPayload: 512, perMessageDeflate: false,
    handleProtocols(offered) {
      const {protocol, hasViewport} = globalThis.battleFrame;
      if (offered.has(protocol)) return protocol;
      // The previous app offers health first for compatibility with older hosts.
      for (const key of offered) if (hasViewport(key)) return key;
      return offered.values().next().value;
    }
  });
  let qr, timer, heartbeat, disposed = false;
  const roomUrl = roomNumber && (portal ? portalUrl : origin) + '/room/' + lobbyId;
  // Only the authenticated host receives this room-scoped display link.
  // It survives round changes independently of the QR and player sessions.
  const wallPath = roomNumber && adminCode && '/watch/' + randomBytes(24).toString('hex');

  async function invite() {
    const nextKey = randomBytes(12).toString('hex');
    const nextPath = '/join/' + nextKey;
    if (!roomUrl || !qr) {
      const image = await QRCode.toBuffer(roomUrl || (portal ? portalUrl : origin + nextPath),
        {margin:4, scale:6, errorCorrectionLevel:'M'});
      qr = image.toString('base64');
    }
    setRoundPath(nextKey);
  }

  function setRoundPath(nextKey) {
    voiceRound++;
    if (path) retired.add(path);
    key = nextKey;
    adminRound = randomBytes(12).toString('hex');
    path = '/join/' + key;
  }

  function snapshot() {
    if (match.result) admission?.expire();
    const state = room.snapshot(performance.now());
    // Keep the existing waiting phase for Unity and the browser wall.
    if (standby) Object.assign(state,{standby:true,canJoin:false,notice:'진행자가 홈페이지에서 경기를 개설하면 참가할 수 있습니다.'});
    return state;
  }

  function wallState(state) {
    if (displayedResult) return displayedResult;
    return {...state,...(state.result?.winner && {voiceRound}),...(roomNumber && !standby && {roomNumber}),
      ...(state.players.length && {broadcast:desk.view(match)})};
  }

  function resetRoster(required) {
    admission = adminCode && !standby ? createAdmission() : undefined;
    const winner=match.players.find(p=>p.id===match.result?.winner);
    desk=new Broadcast(RULES,!standby && winner && !winner.bot ? winner.nickname : undefined);
    match = new Match({fullRoster:required === RULES.capacity});
    match.required = required;
    connections.clear();
    room = new Room(match);
  }

  // Numbered rooms keep the same QR. Commit the result and open admission in
  // one tick, even when all viewers have temporarily disconnected.
  function finishHostedRound() {
    const final = snapshot();
    const records = new Map();
    const summary = desk.phone(final,match).summary;
    const names = Object.fromEntries(final.players.map(p=>[p.id,p.nickname]));
    for (const [token,member] of room.members) {
      const ws = connections.get(member);
      const view = room.view(final,member);
      const {selfId,record} = view;
      records.set(token,{selfId,record,kills:member.player?.kills ?? 0,
        ...((!member.player || member.wasWatching) && {broadcast:summary, nicknames:names})});
      // The last frame must not be skipped by the normal slow-link filter.
      if (ws) {
        sendView(ws,final,{...view,canReturn:true});
        ws.close(4007,'Results');
      }
    }
    previousRound = {path,records,result:final.result};
    displayedResult = {...wallState(final),phase:'finished',roomNumber,acceptingNext:true};
    setRoundPath(randomBytes(12).toString('hex'));
    resetRoster(match.required);
    broadcast();
  }

  async function nextRound(expectedKey, required = match.required, closing = false) {
    if (rotating || standby || expectedKey !== key || (!match.result && !(closing && room.waiting))) return false;
    rotating = true;
    try {
      await invite();
      if (disposed) return false;
      if (closing) {
        standby = true;
        displayedResult = previousRound = undefined;
        retired.clear();
        lobbyId = randomBytes(12).toString('hex');
      }
      resetRoster(required);
      announce(snapshot());
      // A new socket also renews the Unity welcome/QR. Old inputs lose ownership first.
      for (const ws of sockets.clients) {
        if (closing && (ws.member || ws.remoteWall)) ws.close(4005, 'Room closed');
        else ws.close(ws.member ? 4003 : 4004, 'New round');
      }
      return true;
    } finally {
      rotating = false;
    }
  }

  async function manage({action,round,playerId,required = match.required}) {
    if (action !== 'status' && (rotating || round !== adminRound)) return null;
    if (action === 'open') {
      if (!standby) return null;
      match.required = required;
      match.fullRoster = required === RULES.capacity;
      admission = adminCode ? createAdmission() : undefined;
      standby = false;
      adminRound = randomBytes(12).toString('hex');
      broadcast();
    } else if (action === 'kick') {
      if (!admission || standby || match.result || room.deadline !== null || admission.kicked.has(playerId)) return null;
      const target = [...room.members].find(([,m])=>m.id===playerId && m.nickname);
      if (!target) return null;
      const [token, member] = target;
      admission.revoke(token,playerId);
      const ws = connections.get(member);
      connections.delete(member);
      room.leave(member);
      // Never rewrite the simulation or ranks after the countdown.
      room.members.delete(token); // Keep the fighter in match.players, release the revoked seat.
      ws?.close(4006,'Removed by host');
      broadcast();
    } else if (action === 'start' || action === 'startWithBots') {
      if (standby || match.result || displayedResult) return null;
      const now = performance.now();
      const started = action === 'startWithBots' ? room.startWithBots(now) : room.start(now);
      if (!started) return null;
      broadcast();
    } else if (action === 'next' && roomNumber) {
      if (!displayedResult) return null;
      displayedResult = undefined;
      match.required = required;
      match.fullRoster = required === RULES.capacity;
      broadcast();
    } else if (action === 'next' || action === 'close') {
      if (!await nextRound(key,required,action === 'close')) return null;
    }
    return {...hostStatus(adminRound,snapshot(),admission),seats:seats(),
      ...(displayedResult ? {showingResult:true} : {}),
      ...(roomNumber && !standby ? {roomNumber,roomUrl,qr,wallUrl:origin + wallPath} : {})};
  }

  function handleRequest(screen, req, res) {
    res.setHeader('Cache-Control', 'no-store');
    const expectedHost = screen ? display.host : origin && new URL(origin).host;
    const wsOrigin = screen ? 'ws://' + expectedHost : origin?.replace(/^http/, 'ws');
    const remoteWall = !screen && req.url === wallPath;
    const parent = origin.startsWith('https:') ? portalUrl : 'http://127.0.0.1:*';
    const fromSite = !screen && portal && adminCode && openTunnel && req.url === path;
    const assets = fromSite ? ' '+assetRoot : '';
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'"+assets+
      "; style-src 'self'"+assets+"; font-src 'self'"+assets+"; img-src 'self' data:"+assets+"; connect-src 'self' " +
      wsOrigin + "; frame-ancestors " + (remoteWall ? parent : "'none'") + "; base-uri 'none'; object-src 'none'");
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!screen && qr && adminCode && req.headers.host === expectedHost) {
      if (req.url === '/host-ready' && req.method === 'GET')
        return res.writeHead(200,{'Content-Type':'text/plain'}).end('ready');
      if (req.url === '/host' || req.url === '/host-session')
        return host(req,res).catch(() => res.writeHead(500).end());
      // This page contains no result data. It restores the tab's history entry.
      if (multi && req.url === '/result' && req.method === 'GET')
        return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(pages.get('/phone')[0]);
      if (standby && !(multi && pages.has(req.url))) return res.writeHead(404).end('Waiting for the host.');
    }
    if (!screen && qr && req.method === 'GET' && req.headers.host === expectedHost && retired.has(req.url)) {
      // Recover a missed final frame only for the previous round's own cookie.
      const record = previousRound?.path === req.url && previousRound.records.get(session(req));
      if (record) {
        const data = encodeURIComponent(JSON.stringify({...record,result:previousRound.result,lobbyId}));
        const body = pages.get('/phone')[0].toString('utf8').replace('<body>','<body data-recap="'+data+'">');
        return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(body);
      }
      res.writeHead(302, {Location:path}).end();
      return;
    }
    const entry = remoteWall || req.url === (screen ? '/' : path);
    let asset;
    if (entry) asset = pages.get(screen || remoteWall ? '/wall' : '/phone');
    else if (!['/phone','/wall','/entry'].includes(req.url)) asset = pages.get(req.url);
    if (!qr || req.method !== 'GET' || !asset || req.headers.host !== expectedHost) {
      res.writeHead(404).end('This match is unavailable.');
      return;
    }
    const phoneEntry = entry && !screen && !remoteWall;
    if (phoneEntry && (admission || !hasSeat(session(req)))) {
      if (match.result) admission?.expire();
      const token = session(req);
      const action = admission ? admission.entry(token,res,path,origin.startsWith('https:'),!hasSeat(token)) : 'full';
      if (action !== 'member') {
        const page = fromSite ? siteEntry : pages.get('/entry')[0];
        const body = page.toString('utf8').replace('<body>','<body data-'+action+'>');
        return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(body);
      }
      if (fromSite) return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(sitePhone);
    } else if (phoneEntry && !session(req)) {
      const secure = origin.startsWith('https:') ? '; Secure' : '';
      res.setHeader('Set-Cookie', 'hyunja=' + randomBytes(24).toString('base64url') +
        '; Path=' + path + '; HttpOnly; SameSite=Lax' + secure);
    }
    if (!entry) {
      // Every round reloads all phones at once. Images are reused without asking,
      // code is revalidated so an updated server never runs with an old client.
      // Only the versioned MP3 URLs are immutable. Revalidate the index on every round.
      res.setHeader('Cache-Control', asset[1] === 'audio/mpeg' && req.url.startsWith('/sfx-') ? 'public, max-age=31536000, immutable' :
        asset[1].startsWith('image/') ? 'public, max-age=3600' : 'no-cache');
      res.setHeader('ETag', asset[2]);
      // A proxy that recompresses the body marks the same tag as weak.
      if (req.headers['if-none-match']?.replace(/^W\//, '') === asset[2]) {
        res.writeHead(304).end();
        return;
      }
    }
    res.writeHead(200, {'Content-Type': asset[1].startsWith('text/') ? asset[1] + '; charset=utf-8' : asset[1]}).end(asset[0]);
  }
  function upgrade(localScreen, req, socket, head, reactions) {
      const token = session(req);
      const remoteWall = !localScreen && req.url === wallPath;
      const screen = localScreen || remoteWall;
      const allowed = localScreen
        ? req.url === '/screen' && req.headers.host === display.host &&
          (!req.headers.origin || req.headers.origin === 'http://' + display.host)
        : !standby && origin && req.headers.origin === origin && req.headers.host === new URL(origin).host &&
          (remoteWall || (req.url === path + '/play' && token && (!adminCode || admission?.canConnect(token))));
      if (!qr || !allowed) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      const refuse = () => socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      if (screen) {
        if (screens >= screenLimit) return refuse();
      } else {
        // Include sockets closing after a replacement but leave room for a full reconnect.
        if (sockets.clients.size >= phoneLimit + RULES.capacity + screenLimit) return refuse();
        // Recheck even for previously authenticated guests racing for the last seat.
        if (!hasSeat(token)) return refuse();
        const existing = room.members.get(token);
        // Discard only inactive, unregistered sessions when their pool fills.
        if (!existing && room.members.size >= phoneLimit) {
          for (const [id,member] of room.members) {
            if (member.online || member.nickname) continue;
            room.members.delete(id);
            break;
          }
        }
      }
      sockets.handleUpgrade(req, socket, head, ws => {
        ws.on('error', () => ws.terminate());
        ws.on('pong', () => { ws.active = true; });
        ws.active = true;
        if (screen) {
          ws.remoteWall = remoteWall;
          ws.reactions = reactions;
          screens++;
          ws.once('close', () => { screens--; });
          send(ws, {type:'welcome', key:adminCode ? undefined : key, qr, url:roomUrl || origin + path, roomNumber, rules:RULES, allowBots,
            botCards:allowBots ? cards.map(({id,name,sect,round}) => ({id,name,sect,round})) : undefined});
          send(ws, wallState(snapshot()));
          ws.on('message', (data, binary) => {
            if (standby || binary || ws.readyState !== WebSocket.OPEN) return;
            let message;
            try { message = JSON.parse(data.toString()); }
            catch { return ws.close(1007, 'Bad JSON'); }
            // Hosted rooms open the next roster while the previous result is still on screen.
            if (message?.type === 'claimVoice') {
              const round = displayedResult ? displayedResult.voiceRound : match.result?.winner ? voiceRound : undefined;
              if (round && message.round === round && spokenRound !== round) {
                spokenRound = round;
                send(ws, {type:'playVoice', round});
              }
              return;
            }
            if (adminCode) return; // Hosted displays cannot control the match.
            if (message?.type === 'fill' && allowBots && message.key === key && !rotating) {
              room.fillWithBots();
            }
            if (message?.type === 'startWithBots' && message.key === key && !rotating) {
              if (room.startWithBots(performance.now())) broadcast();
            }
            if (message?.type === 'start' && message.key === key && !rotating) {
              if (room.start(performance.now(), allowBots ? message.botPlan : undefined)) broadcast();
            }
            if (message?.type === 'next') {
              nextRound(message.key).catch(error => console.error('새 경기 준비 실패', error.message));
            }
          });
          return;
        }
        const member = room.enter(token);
        ws.member = member;
        ws.frameHistory = globalThis.battleFrame.frameHistory(ws.protocol);
        const old = connections.get(member);
        connections.set(member, ws);
        if (old) old.close(4001, 'Replaced');
        ws.on('close', () => {
          if (connections.get(member) !== ws) return;
          connections.delete(member);
          room.leave(member);
        });
        let budget = 30;
        let refill = Date.now();
        ws.on('message', (data, binary) => {
          if (connections.get(member) !== ws) return;
          const now = Date.now();
          budget = Math.min(30, budget + (now - refill) / 50);
          refill = now;
          if (budget < 1 || binary) return ws.close(1008, 'Invalid input');
          budget--;
          let request;
          try { request = JSON.parse(data.toString()); }
          catch { return ws.close(1007, 'Bad JSON'); }
          // Only clients that understand wide row indices report a canvas.
          // This is a display preference, never a change to combat range.
          if (request?.type === 'viewport') {
            const {width,height} = request;
            if (globalThis.battleFrame.hasViewport(ws.protocol) &&
                Number.isInteger(width) && width>0 && width<=4096 &&
                Number.isInteger(height) && height>104 && height<=8192)
              ws.viewport = {width,height};
            return;
          }
          if (request?.type === 'profile') {
            const status = room.save(member, request, performance.now(), !!admission);
            send(ws, {type:'profileAck', status, nickname:member.nickname, registered:!!member.nickname, revision:request.revision});
            return;
          }
          const player = member.player;
          const loadout = player || (member.nickname && !room.started ? member.loadout : null);
          if (request?.type === 'zone') {
            const status = room.selectZone(member, request, performance.now());
            send(ws, {type:'zoneAck', status});
            return;
          }
          if (request?.type === 'custom') {
            const status = room.customize(member, request, performance.now());
            send(ws, {type:'customAck', status, hair:loadout?.hair});
            return;
          }
          if (request?.type === 'augment' || request?.type==='card') {
            const status = room.pick(member, request, performance.now());
            send(ws, {type:request.type==='card'?'cardAck':'augmentAck', status, augment:loadout?.augment, tick:match.tick});
            return;
          }
          if(request?.type==='ultimate' && player && match.tick && !match.result){
            send(ws,{type:'ultimateAck',status:ultimate(player,match.tick,match.players)});
            return;
          }
          if (request?.type === 'react') {
            desk.react(match, member, request.counts);
            return;
          }
          if (request?.type === 'cheer') {
            send(ws,{type:'cheerAck',accepted:desk.cheer(match,member,request.target)});
            return;
          }
          if (request?.type === 'inspect') {
            const {target, seq} = request;
            const allowed = !player?.hp && !match.result && Number.isSafeInteger(seq) &&
              ws.inspectable?.some(p => p.id === target && p.hp);
            const subject = allowed && match.players.find(p => p.id === target && p.hp);
            const selected = subject ? subject.cards.map(id => {
              const {name, effect, opening} = cards.find(card => card.id === id);
              return {name, effect, opening};
            }) : null;
            send(ws, {type:'inspection', seq:Number.isSafeInteger(seq) ? seq : null, cards:selected});
            return;
          }
          if (request?.type === 'watch') {
            const subject = player || member;
            const modern = globalThis.battleFrame.hasStudio(ws.protocol);
            const automatic = modern && request.target===0 && Object.keys(request).length===2 &&
              room.started && !subject.hp && !match.result;
            const accepted = automatic || match.watch(subject, request);
            if (modern && accepted) subject.manualTarget = request.target;
            send(ws, {type:'watchAck', accepted});
            sendView(ws, room.snapshot(performance.now()));
            return;
          }
          const strategy = match.fullRoster ? loadout : player;
          // The first battle snapshot can precede the first simulation step.
          const inBattle = room.started && room.selectionEnd === null && room.zoneEnd === null;
          const status = strategy ? match.choose(strategy, request, inBattle) : 'invalid';
          send(ws, {type:'ack', status, seq:strategy?.seq,
            rejectedSeq:status==='stunned' || status==='cooldown' ? request.seq : undefined, mode:strategy?.mode, tick:match.tick});
        });
        send(ws, {type:'welcome', key:adminCode ? undefined : key, lobbyId, id:member.id, rules:RULES,
          nickname:member.nickname, victoryLine:member.victoryLine});
        sendView(ws, room.snapshot(performance.now()));
      });
  }

  // Fighters never receive this. Observers get it on arrival and whenever a row or their own place changes.
  function freshRanking(ws, player) {
    const live = match.liveRanking();
    if (ws.rankingTick === live.tick) return;
    ws.rankingTick = live.tick;
    const ranking = {damage:live.damage, kills:live.kills, mine:player ? match.places(player) : {damage:0, kills:0}};
    const key = JSON.stringify(ranking);
    if (key === ws.ranking) return;
    ws.ranking = key;
    return ranking;
  }

  // Positions change every frame and travel as binary. Names are fixed for a round and sent once.
  // Everything else is resent only when it differs.
  function sendView(ws, state, view) {
    if (ws.readyState !== WebSocket.OPEN) return;
    const modern = globalThis.battleFrame.hasStudio(ws.protocol);
    const member = ws.member;
    const observer = !member.player || !member.player.hp;
    const shot = modern && observer && (state.phase==='battle' || (state.result && (!member.player || member.wasWatching)))
      ? desk.phone(state,match) : null;
    view ??= room.view(state,member,shot,ws.viewport);
    // The result clears watching. Keep the last two visible fighters for the
    // decisive hit, including a double KO, before the numbered room closes.
    if (shot && state.result && ws.inspectable?.length===2 && ws.duel) {
      const ids=new Set(ws.inspectable.map(p=>p.id));
      view.players=state.players.filter(p=>ids.has(p.id));
      view.hits=state.hits.filter(h=>ids.has(h.to)).slice(-8);
      view.swings=state.swings.filter(s=>ids.has(s.from));
    }
    const {tick, alive, players, hits, swings, cues, walls, images, feedback, gauge:meter, targetNames, targets, hazards, ...rest} = view;
    let gauge = meter;
    if (room.started && !ws.named) {
      ws.named = true;
      send(ws, {type:'names', names:Object.fromEntries(state.players.map(p => [p.id, p.nickname]))});
    }
    const player = ws.member.player;
    // Only inspect fighters in this spectator's last delivered battle view.
    ws.duel = !!shot && state.alive===2;
    ws.inspectable = state.phase === 'battle' && rest.watching && !player?.hp ? players : null;
    // Names are fixed after selection. Send only our three active names once per connection.
    if (!ws.skillsNamed && player?.cards.length === RULES.selectionRounds) {
      send(ws, {type:'skillNames', names:[0,2,4].map(i => cards.find(c => c.id === player.cards[i]).name)});
      ws.skillsNamed = true;
    }
    let camera;
    if (shot && rest.watching) {
      member.wasWatching = true;
      camera = {target:rest.watching, manual:!!(player || member).manualTarget};
      if (ws.boardKey !== shot.boardKey) camera.board=shot.board;
      ws.boardKey=shot.boardKey;
      delete rest.watching;
      rest.spectating = true;
      // Variable-length narrative text only travels when the commentary changes.
      if (ws.stories !== shot.stories) ws.send(shot.stories);
      ws.stories = shot.stories;
    }
    if (shot && (camera || state.result)) rest.broadcast = shot.summary;
    if (!ws.frameHistory) Object.assign(rest,{targets,hazards});
    const info = JSON.stringify({...rest, type:'info'});
    if (info !== ws.info) ws.send(info);
    ws.info = info;
    const self = {id:rest.selfId, seq:ws.member.player?.seq ?? 0, kills:ws.member.player?.kills ?? 0,
      stealthReady:player?.stealthReady, whirlReady:player?.whirlReady, modeReady:player?.hp && !state.result ? player.modeReady : 0};
    // A skipped broadcast leaves the owner's activations queued until the next writable frame.
    const skillCasts = player?.hp && !state.result ? player.skillCasts?.splice(0,255) : undefined;
    // Pages opened before an update keep the format that they can read.
    const withMotion = globalThis.battleFrame.hasMotion(ws.protocol);
    const withHealth = modern || withMotion || ws.protocol === globalThis.battleFrame.healthProtocol;
    const withPalette = withHealth || ws.protocol === 'arena-ranking-v2';
    const withRanking = withPalette || ws.protocol === 'arena-ranking-v1';
    const withStrong = withRanking || ws.protocol === 'arena-scent-v2';
    const withScent = withStrong || ws.protocol === 'arena-scent-v1';
    const withPoison = withScent || ws.protocol === 'arena-poison-v1';
    const ranking = withRanking && state.phase === 'battle' && !player?.hp ? freshRanking(ws, player) : undefined;
    if (withPoison && player?.augment === 'tang' && gauge) {
      // Keep spray bonuses and card flags, omit the obsolete personal poison meter.
      const power = gauge.power & 24;
      gauge = power || gauge.flags ? {power,flags:gauge.flags,timer:0,target:0} : undefined;
    }
    ws.send(globalThis.battleFrame.encodeFrame({tick, alive, players, hits, swings, cues, walls, images, camera,
      history:ws.frameHistory, targets, hazards, legacy:ws.protocol!==globalThis.battleFrame.protocol,
      healthEvents:withHealth ? match.healthEvents : undefined,
      feedback:withPoison ? feedback?.filter(e=>e.kind!=='stack') : feedback, gauge, skillCasts, ranking}, self, RULES, withPoison, withScent, withStrong, withPalette, withMotion));
  }

  function broadcast() {
    const state = snapshot();
    announce(state);
    // Drain once per room, even when every display is slow or disconnected.
    const counts = desk.takeReactions();
    for (const ws of sockets.clients) {
      // A slow link skips to the newest state. The heartbeat drops one that never recovers.
      if (ws.bufferedAmount > 1024) continue;
      if (!ws.member) {
        // Refresh a stationary result below the browser's six-second timeout.
        if (displayedResult && ws.nextResultAt > performance.now()) continue;
        ws.nextResultAt = displayedResult ? performance.now()+2000 : 0;
        send(ws, wallState(state));
        if (counts && state.phase === 'battle' && ws.reactions)
          send(ws, {type:'reactions', counts});
      }
      else if (connections.get(ws.member) === ws) sendView(ws, state);
    }
  }

  function reconnectTunnel(nextOrigin) {
    if (!openTunnel || typeof nextOrigin !== 'string' ||
        !/^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.trycloudflare\.com$/.test(nextOrigin))
      throw new Error('유효한 Quick Tunnel 주소가 필요합니다.');
    origin = nextOrigin;
    if (portal) {
      if (!roomNumber) portal.resume?.();
      announce(snapshot());
    } else {
      return QRCode.toBuffer(origin + path,{margin:4,scale:6,errorCorrectionLevel:'M'}).then(image=>{
        qr = image.toString('base64');
        refreshDisplays();
      });
    }
    refreshDisplays();
    return true;
  }

  function refreshDisplays() {
    // Renew only the display welcome, keeping all players and their match intact.
    for (const ws of sockets.clients) if (!ws.member) ws.close(4004, 'New tunnel');
  }

  function close() {
    clearTimeout(timer);
    clearInterval(heartbeat);
    for (const ws of sockets.clients) ws.terminate();
    sockets.close();
    disposed = true;
  }
  try {
    await invite();
    announce(snapshot());
    let pulse = 0;
    // Anchor deadlines to a monotonic clock. A late Windows timer must not slow every later tick.
    let due = performance.now() + RULES.tickMs;
    function advance() {
      const now = performance.now();
      let shouldBroadcast = false;
      // Bound catch-up after a suspended laptop, and send only the newest snapshot.
      if (now - due > 4 * RULES.tickMs) due = now;
      while (now >= due) {
        const placing = room.zoneEnd !== null;
        room.step(due);
        desk.observe(match);
        if (roomNumber && match.result) finishHostedRound();
        // Publish the exact starting sites before any catch-up movement.
        if (placing && room.zoneEnd === null) {
          broadcast();
          shouldBroadcast = false;
          pulse = 0;
        }
        due += RULES.tickMs;
        if (++pulse % 2 === 0) shouldBroadcast = true;
      }
      timer = setTimeout(advance, Math.max(1, Math.ceil(due - performance.now())));
      if (shouldBroadcast && (sockets.clients.size || (portal && !roomNumber))) broadcast();
    }
    timer = setTimeout(advance, RULES.tickMs);
    heartbeat = setInterval(() => {
      for (const ws of sockets.clients) {
        if (!ws.active) { ws.terminate(); continue; }
        ws.active = false;
        ws.ping();
      }
    }, 5000);
    return {handleRequest,upgrade,manage,refreshDisplays,
      get url() { return origin + path; },
      get lobbyId() { return lobbyId; },
      get idle() { return !connections.size && !(displayedResult && screens) && (room.waiting || !!match.result); },
      accepts(route) { return path === route || wallPath === route || retired.has(route); },
      restart:() => nextRound(key), reconnectTunnel, close};
  } catch (error) {
    close();
    throw error;
  }
}

export async function serve({port = 8787, screenPort = 8788, publicOrigin, openTunnel, portal,
    adminCode, operators, standby = false, multi = false, fullRoster = standby, match = new Match({fullRoster})} = {}) {
  if ((standby || adminCode !== undefined) && (typeof adminCode !== 'string' || !/^[0-9a-f]{64}$/.test(adminCode)))
    throw new Error('서버 인증 키가 필요합니다.');
  if (multi && !standby) throw new Error('다중 방은 관리 모드에서만 사용할 수 있습니다.');
  const allowBots = match.fullRoster && !adminCode && !publicOrigin && !openTunnel;
  let base, directory, origin;
  const host = adminCode && createHostHandler(adminCode,(command,owner) =>
    directory ? directory.manage(command,owner) : base.manage(command),operators);

  function request(screen, req, res) {
    if (!base) return res.writeHead(503).end();
    if (directory && !screen && req.url.startsWith('/room/')) {
      const id = req.url.slice(6);
      if (req.method !== 'GET' || req.headers.host !== new URL(origin).host)
        return res.writeHead(404).end();
      const arena = directory.find(id);
      const headers = {'Cache-Control':'no-store','Referrer-Policy':'no-referrer'};
      if (!arena && !portal) return res.writeHead(404,headers).end('Room closed');
      return res.writeHead(302,{...headers,Location:arena ? new URL(arena.url).pathname : portalUrl+'/?closed'}).end();
    }
    if (directory && screen && req.url.startsWith('/?room=')) {
      if (!/^\/\?room=\d{8}$/.test(req.url) || !directory.find(req.url.slice(7))) return res.writeHead(404).end('Room closed');
      req.url = '/';
    }
    const arena = !screen && directory?.forRoute(req.url);
    (arena || base).handleRequest(screen,req,res);
  }
  const phones = http.createServer((req,res)=>request(false,req,res));
  // Unity and local controls stay on loopback. Remote walls use their own read-only links.
  const display = http.createServer((req,res)=>request(true,req,res));
  for (const server of [phones,display]) {
    server.on('upgrade',(req,socket,head)=>{
      const screen = server === display;
      // Strip the browser display option before resolving local and hosted room paths.
      const reactions = req.url.endsWith('?reactions=1');
      if (reactions) req.url = req.url.slice(0, -'?reactions=1'.length);
      let arena = base;
      if (directory && screen && req.url.startsWith('/screen/')) {
        arena = directory.find(req.url.slice(8));
        req.url = '/screen';
      } else if (directory && screen) arena = directory.first() || base;
      else if (directory) arena = directory.forRoute(req.url.replace(/\/play$/,''));
      if (!arena) return socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      arena.upgrade(screen,req,socket,head,reactions);
    });
  }
  function close() {
    directory?.close();
    base?.close();
    for (const server of [phones, display]) {
      server.close();
      server.closeAllConnections();
    }
    return portal?.close();
  }
  try {
    const local = 'http://127.0.0.1:' + await listen(phones, port);
    display.host = '127.0.0.1:' + await listen(display, screenPort);
    origin = openTunnel ? await openTunnel(local) : publicOrigin || local;
    if (origin !== local && (new URL(origin).protocol !== 'https:' || new URL(origin).origin !== origin))
      throw new Error('PUBLIC_URL must be an HTTPS origin without a trailing slash or path.');
    if (origin === local) portal = undefined;
    const options = {display,openTunnel,portal,adminCode,host,multi};
    base = await createArena({...options,origin,standby,match,allowBots});
    if (multi) directory = createDirectory(base,(roomNumber,required)=>{
      const simulation = new Match({fullRoster:required === RULES.capacity});
      simulation.required = required;
      return createArena({...options,origin,match:simulation,roomNumber});
    });
    function reconnectTunnel(nextOrigin) {
      const result = base.reconnectTunnel(nextOrigin);
      origin = nextOrigin;
      directory?.reconnect(nextOrigin);
      return result;
    }
    return {get url() { return (directory?.first() || base).url; }, local, screen:'ws://' + display.host + '/screen',
      restart:base.restart, reconnectTunnel, close};
  } catch (error) {
    close();
    throw error;
  }
}
