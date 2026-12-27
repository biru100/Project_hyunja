import {Match,RULES} from './match.js';
import {Room} from './room.js';
import {Broadcast} from './broadcast.js';
import {phoneSession} from './phone-session.js';

// Only the local wall can send controls. Peer input always goes through phoneSession.
const peers = new Map();
let room, match, desk, phones, round = 0, spoken = false, displayedResult;
function reset() {
  round++;
  match = new Match();
  room = new Room(match);
  desk = new Broadcast(RULES);
  phones = phoneSession({room,desk,connections:new Map()});
}
reset();

function attach(id,token) {
  if (peers.has(id) || !/^[a-f0-9]{32}$/.test(token)) return;
  if (!room.members.has(token) && room.members.size >= RULES.capacity) {
    const free = [...room.members].find(([,m])=>!m.online && !m.nickname);
    if (!free) return postMessage({id,close:4002});
    room.members.delete(free[0]);
  }
  const handlers = {};
  const peer = {
    readyState:1, protocol:globalThis.battleFrame.protocol, bufferedAmount:0,
    on(event,fn) { handlers[event] = fn; },
    input(data) { handlers.message(data,false); },
    send(data) {
      postMessage({id,data},data instanceof ArrayBuffer ? [data] : []);
    },
    close(code) {
      if (!peers.delete(id)) return;
      this.readyState = 3;
      handlers.close();
      if (code) postMessage({id,close:code});
    }
  };
  peers.set(id,peer);
  phones.attach(peer,token);
}

function wall(data) { postMessage({data:JSON.stringify(data),welcome:data.type==='welcome'}); }
function broadcast() {
  const state = room.snapshot(performance.now());
  const display = displayedResult ?? {...state,voiceRound:match.result?.winner ? round : undefined,
    broadcast:state.players.length ? desk.view(match) : undefined};
  wall(display);
  if (state.result) {
    // The wall keeps its final frame while the same invite admits returning phones.
    displayedResult = display;
    for (const peer of peers.values()) {
      phones.sendView(peer,state,{...room.view(state,peer.member),canReturn:true});
      peer.close(4007);
    }
    reset();
    return;
  }
  const counts = desk.takeReactions();
  if (counts && state.phase === 'battle') wall({type:'reactions',counts});
  for (const peer of peers.values()) {
    if (peer.bufferedAmount <= 1024) phones.sendView(peer,state);
  }
}

onmessage = ({data:{id,token,data,close,bufferedAmount}}) => {
  if (id) {
    if (token) return attach(id,token);
    const peer = peers.get(id);
    if (!peer) return;
    if (close) peer.close();
    else if (bufferedAmount !== undefined) peer.bufferedAmount = bufferedAmount;
    else peer.input(data);
    return;
  }
  const message = JSON.parse(data);
  if (displayedResult && message.type === 'claimVoice' && message.round === displayedResult.voiceRound && !spoken) {
    spoken = true;
    wall({type:'playVoice',round:message.round});
  }
  if (displayedResult && message.type === 'next') {
    displayedResult = undefined;
    spoken = false;
    wall({type:'welcome',key:'local',rules:RULES});
    broadcast();
    return;
  }
  if (displayedResult) return;
  if (message.type === 'startWithBots') room.startWithBots(performance.now(),message.target);
  if (message.type === 'start') room.start(performance.now());
  if (message.type === 'open') wall({type:'welcome',key:'local',rules:RULES});
};

let due = performance.now(), pulse = 0;
function advance() {
  const now = performance.now();
  if (now - due > RULES.tickMs * 4) due = now;
  let refresh = false;
  while (due <= now) {
    const placing = room.zoneEnd !== null;
    room.step(due);
    desk.observe(match);
    due += RULES.tickMs;
    if (++pulse % 2 === 0) refresh = true;
    if (match.result || (placing && room.zoneEnd === null)) {
      broadcast();
      refresh = false;
    }
  }
  if (refresh) broadcast();
  setTimeout(advance,Math.max(1,Math.ceil(due-performance.now())));
}
advance();
