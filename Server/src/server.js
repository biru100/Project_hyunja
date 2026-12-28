import http from 'node:http';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { WebSocket, WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { Match, RULES } from './match.js';
import {phoneSession} from './phone-session.js';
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
const uiImages = readdirSync(new URL('../public/', import.meta.url)).filter(file => /^(?:UI_\w+|Victory-(?:hwasan|tang|shaolin)-[0-2])\.webp$/.test(file));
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
  ['/phone-cinema.css', ['phone-cinema.css', 'text/css']],
  ['/wall-cinema.css', ['wall-cinema.css', 'text/css']],
  ['/wall', ['screen.html', 'text/html']],
  ['/ArenaGround.png', ['ArenaGround.png', 'image/png']],
  ['/ArenaFence.png', ['ArenaFence.png', 'image/png']],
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
  let phones = phoneSession({room,desk,connections});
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

  async function updateQr(nextPath) {
    if (!roomUrl || !qr) {
      const image = await QRCode.toBuffer(roomUrl || (portal ? portalUrl : origin + nextPath),
        {margin:4, scale:6, errorCorrectionLevel:'M'});
      qr = image.toString('base64');
    }
  }

  async function invite() {
    const nextKey = randomBytes(12).toString('hex');
    await updateQr('/join/' + nextKey);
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
    phones = phoneSession({room,desk,connections});
  }

  // Open admission once, independently of when each viewer leaves the result.
  function finishRound() {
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
        phones.sendView(ws,final,{...view,canReturn:true});
        ws.close(4007,'Results');
      }
    }
    previousRound = {key,path,records,result:final.result};
    displayedResult = {...wallState(final),phase:'finished',roomNumber,acceptingNext:!!roomNumber};
    setRoundPath(randomBytes(12).toString('hex'));
    resetRoster(match.required);
    broadcast();
  }

  async function returnToLobby(required = match.required) {
    if (rotating || standby) return false;
    if (match.result) finishRound();
    if (!displayedResult) return false;
    rotating = true;
    try {
      // Direct links have a new round key. Refresh displays only, preserving early arrivals.
      if (!roomNumber) await updateQr(path);
      if (disposed) return false;
      displayedResult = undefined;
      match.required = required;
      match.fullRoster = required === RULES.capacity;
      if (!roomNumber) refreshDisplays();
      broadcast();
      return true;
    } finally {
      rotating = false;
    }
  }

  async function closeRoom() {
    if (rotating || standby || !room.waiting) return false;
    rotating = true;
    try {
      await invite();
      if (disposed) return false;
      standby = true;
      displayedResult = previousRound = undefined;
      retired.clear();
      lobbyId = randomBytes(12).toString('hex');
      resetRoster(match.required);
      announce(snapshot());
      for (const ws of sockets.clients) {
        if (ws.member || ws.remoteWall) ws.close(4005, 'Room closed');
        else ws.close(4004, 'New round');
      }
      return true;
    } finally {
      rotating = false;
    }
  }

  async function manage({action,round,playerId,target,required = match.required}) {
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
      const started = action === 'startWithBots' ? room.startWithBots(now,target) : room.start(now);
      if (!started) return null;
      broadcast();
    } else if (action === 'next') {
      if (!await returnToLobby(required)) return null;
    } else if (action === 'close') {
      if (!await closeRoom()) return null;
    }
    return {...hostStatus(adminRound,snapshot(),admission),seats:seats(),
      ...(displayedResult ? {showingResult:true,winner:displayedResult.result.nickname || ''} : {}),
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
    if (!screen && qr && req.method === 'GET' && req.headers.host === expectedHost) {
      // Recaps live in tab history and never reserve a seat.
      if (req.url === '/result')
        return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(pages.get('/phone')[0]);
      if (!multi && !standby && req.url === '/room/' + lobbyId)
        return res.writeHead(302,{Location:path}).end();
    }
    if (!screen && qr && adminCode && req.headers.host === expectedHost) {
      if (req.url === '/host-ready' && req.method === 'GET')
        return res.writeHead(200,{'Content-Type':'text/plain'}).end('ready');
      if (req.url === '/host' || req.url === '/host-session')
        return host(req,res).catch(() => res.writeHead(500).end());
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
          const displayKey = displayedResult ? previousRound.key : key;
          send(ws, {type:'welcome', key:adminCode ? undefined : displayKey, qr, url:roomUrl || origin + path, roomNumber, rules:RULES, allowBots,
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
            if (displayedResult) {
              if (message?.type === 'next' && message.key === previousRound.key)
                returnToLobby().catch(error => console.error('로비 복귀 실패', error.message));
              return;
            }
            if (message?.type === 'fill' && allowBots && message.key === key && !rotating) {
              room.fillWithBots();
            }
            if (message?.type === 'startWithBots' && message.key === key && !rotating) {
              if (room.startWithBots(performance.now(),message.target)) broadcast();
            }
            if (message?.type === 'start' && message.key === key && !rotating) {
              if (room.start(performance.now(), allowBots ? message.botPlan : undefined)) broadcast();
            }
          });
          return;
        }
        phones.attach(ws,token,{key:adminCode ? undefined : key,lobbyId,uniqueName:!!admission});
      });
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
      else if (connections.get(ws.member) === ws) phones.sendView(ws, state);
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
        if (match.result) finishRound();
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
      restart:() => returnToLobby(), reconnectTunnel, close};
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
