import { WebSocket } from 'ws';
import { once } from 'node:events';
import '../public/frame.js';

export async function ticket(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Entry failed ' + response.status);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  await response.arrayBuffer();
  return cookie;
}

// A protocol selects the current phone format. Without one, the peer acts as an older page.
export function peer(url, cookie, protocol = []) {
  const options = cookie ? {headers:{Cookie:cookie},origin:new URL(url).origin} : {};
  const ws = new WebSocket(cookie ? url.replace(/^http/,'ws') + '/play' : url, protocol, options);
  const waiting = new Set();
  let state, hello, info, history, names = {};
  function until(check, ms = 4000) {
    return new Promise((resolve,reject) => {
      const receive = msg => {
        if (!check(msg)) return;
        clearTimeout(timer);
        waiting.delete(receive);
        resolve(msg);
      };
      const timer = setTimeout(() => {
        waiting.delete(receive);
        reject(new Error('Frame timeout: ' + String(check)));
      }, ms);
      waiting.add(receive);
    });
  }
  ws.on('message', (data, binary) => {
    const msg = binary ? globalThis.battleFrame.decodeFrame(data, hello.rules, info, names, globalThis.battleFrame.hasMotion(ws.protocol), history, ws.protocol!==globalThis.battleFrame.protocol) : JSON.parse(data);
    if (msg.type === 'info') { info = msg; return; }
    if (msg.type === 'names') { names = msg.names; return; }
    if (msg.type === 'state') state = msg;
    if (msg.type === 'welcome') {
      hello = msg;
      history = globalThis.battleFrame.frameHistory(ws.protocol);
    }
    for (const fn of waiting) fn(msg);
  });
  return {
    ws, get state() {return state;}, get id() {return hello?.id;},
    until, ready:until(m => m.type === 'welcome'),
    close() { const closed=once(ws,'close'); ws.close(); return closed; },
    async profile(nickname, victoryLine = '') {
      const reply = until(m => m.type === 'profileAck');
      ws.send(JSON.stringify({type:'profile', nickname, victoryLine}));
      return (await reply).status;
    },
    async start() {
      const playing = until(m => m.phase === 'battle', (hello.rules.countdownSeconds + hello.rules.selectionSeconds + hello.rules.zoneSeconds + 3) * 1000);
      ws.send(JSON.stringify({type:'start',key:hello.key}));
      await playing;
    },
    send(message) {
      const ack = until(m => m.type === 'ack');
      ws.send(JSON.stringify(message));
      return ack;
    }
  };
}
