import {RULES} from './match.js';
import {ultimate} from './effects.js';
import {cards} from './cards.js';
import '../public/frame.js';

function send(ws, data) {
  if (ws.readyState === 1) ws.send(JSON.stringify(data));
}

// The transport owns authentication and capacity. Both hosts enforce the same inputs and views.
export function phoneSession({room,desk,connections}) {
  const match = room.match;
  function attach(ws, token, {key,lobbyId,uniqueName=false} = {}) {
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
        const status = room.save(member, request, performance.now(), uniqueName);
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
    send(ws, {type:'welcome', key, lobbyId, id:member.id, rules:RULES,
      nickname:member.nickname, victoryLine:member.victoryLine});
    sendView(ws, room.snapshot(performance.now()));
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
    if (ws.readyState !== 1) return;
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

  return {attach,sendView};
}
