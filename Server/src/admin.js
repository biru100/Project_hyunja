import {timingSafeEqual} from 'node:crypto';
import {RULES} from './match.js';
import {hostGrant, portalUrl} from './portal.js';

// Only the signed Site's proxy uses this endpoint. The local screen socket
// and the browser session cookie convey no rights here.
export function createHostHandler(code, execute, operators) {
  let reset = 0, failures = 0;
  // A group of hosts can sign in together. Keep Argon2 work serialized and
  // recheck the normal attempt limits when each request reaches the front.
  let pending = 0, tail = Promise.resolve();
  async function login(password,source,issueSession) {
    if (pending >= 16) return {status:429};
    pending++;
    const work = tail.then(()=>operators.login(password,source,issueSession));
    tail = work.catch(()=>{});
    try { return await work; }
    finally { pending--; }
  }
  return async (req,res) => {
    if (req.method !== 'POST') return res.writeHead(405).end();
    const auth = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization || '');
    const now = Date.now();
    const token = auth && Buffer.from(auth[1]);
    if (!token || !(timingSafeEqual(token,Buffer.from(hostGrant(code,now))) ||
        timingSafeEqual(token,Buffer.from(hostGrant(code,now-30000))))) {
      // Use one bounded counter, independent of IP forwarding. The host keeps access.
      if (now >= reset) { reset = now + 60000; failures = 0; }
      res.setHeader('Connection','close');
      if (++failures > 20) {
        res.setHeader('Retry-After',Math.ceil((reset-now)/1000));
        return res.writeHead(429).end();
      }
      return res.writeHead(401).end();
    }
    return handleHost(req,res,execute,operators,login);
  };
}

async function handleHost(req, res, execute, operators, login) {
  const fail = status => res.writeHead(status).end();
  if (req.headers.origin !== undefined && req.headers.origin !== portalUrl) return fail(403);
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') return fail(415);
  if (Number(req.headers['content-length']) > 512) return fail(413);

  let command;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({destroyOnReturn:false})) {
      size += chunk.length;
      if (size > 512) {
        req.resume();
        return fail(413);
      }
      chunks.push(chunk);
    }
    command = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { return fail(400); }
  const delegate=req.url==='/host-session';
  if (['changePassword','beginReset','resetPassword'].includes(command?.action)) {
    // Only the authenticated owner relay may change credentials.
    if (delegate || req.headers['x-arena-session']!==undefined) return fail(403);
    if (!operators) return fail(503);
    if (command.action==='beginReset') {
      if (Object.keys(command).length!==2) return fail(400);
      const result=operators.beginReset(command.owner);
      if(result.status!==200) return fail(result.status);
      return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({ticket:result.ticket}));
    }
    if (command.action==='resetPassword') {
      if (Object.keys(command).length!==4) return fail(400);
      return fail(await operators.resetPassword(command.owner,command.ticket,command.next));
    }
    if (Object.keys(command).length!==3) return fail(400);
    return fail(await operators.changePassword(command.current,command.next));
  }
  if (delegate && !operators) return fail(503);
  if (delegate && (command?.action==='login' || command?.action==='verifyHost')) {
    if (Object.keys(command).length!==2) return fail(400);
    const result=await login(command.password,req.headers['x-arena-source'],command.action==='login');
    if(result.status!==200) return fail(result.status);
    return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({token:result.token}));
  }
  if (delegate && command?.action==='logout') return fail(operators.authorize(req.headers['x-arena-session'],'logout'));
  if (!['status','open','start','startWithBots','next','close','kick'].includes(command?.action)) return fail(400);
  const fields = command.action === 'status' ? ['action'] :
    command.action === 'startWithBots' ? ['action','round','target'] :
    command.action === 'kick' ? ['action','round','playerId'] : ['action','round','required'];
  if (command.action === 'kick' && (!Number.isSafeInteger(command.playerId) || command.playerId < 1)) return fail(400);
  if (Object.keys(command).some(field => !fields.includes(field))) return fail(400);
  if (command.round !== undefined && (typeof command.round !== 'string' || !/^[0-9a-f]{24}$/.test(command.round))) return fail(400);
  if (command.required !== undefined && (!['open','next'].includes(command.action) ||
      !Number.isInteger(command.required) || command.required < 2 || command.required > RULES.capacity)) return fail(400);
  if (delegate) {
    const status=operators.authorize(req.headers['x-arena-session'],command.action);
    if(status!==200)return fail(status);
  }
  const state = await execute(command,req.headers['x-arena-room-key']);
  if (!state) return fail(409);
  if (state.limited) return fail(429);
  res.writeHead(200,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(state));
}

export function hostStatus(round, state, admission) {
  // Project only public nicknames and attendance, never the full simulation.
  const {required,count,alive,spectators,remaining = 0} = state;
  const phase = state.standby ? 'standby' : state.result ? 'finished' : state.phase;
  const roster = (state.roster || state.players).map(({id,nickname,online,bot}) => ({
    id,nickname,online,bot,...(admission?.kicked.has(id) ? {kicked:true} : {})
  }));
  return {round,phase,required,count,bots:state.bots,alive,spectators,remaining,roster,winner:state.result?.nickname || ''};
}
