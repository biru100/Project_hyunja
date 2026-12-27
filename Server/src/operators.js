import crypto from 'node:crypto';
import {readPassword} from './password-input.js';
import {promisify} from 'node:util';
import {readFileSync,writeFileSync,renameSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const idle = 15*60_000, absolute = 4*60*60_000;
const location = () => join(process.env.LOCALAPPDATA,'HyunjaArena','operator.json');
async function digest(password,salt) {
  // Native Argon2id runs off the game loop. Only one calculation at a time.
  return promisify(crypto.argon2)('argon2id',{
    message:Buffer.from(password,'utf8'),nonce:Buffer.from(salt,'hex'),
    parallelism:1,memory:65536,passes:3,tagLength:32
  });
}
export async function verifier(password) {
  if (typeof password!=='string'||password.length<14||Buffer.byteLength(password)>128)
    throw Error('Use 14 or more characters and at most 128 bytes.');
  const salt=crypto.randomBytes(16).toString('hex');
  return {version:1,salt,hash:(await digest(password,salt)).toString('hex')};
}

function saveRecord(target,record) {
  const tmp=target+'.'+crypto.randomBytes(10).toString('hex');
  writeFileSync(tmp,JSON.stringify(record),{flag:'wx',mode:0o600,flush:true});
  try { renameSync(tmp,target); }
  catch (error) {
    try { unlinkSync(tmp); } catch {}
    throw error;
  }
}

export function loadOperators() {
  if (!process.env.LOCALAPPDATA || typeof crypto.argon2!=='function') return;
  try {
    const path=location();
    return operators(JSON.parse(readFileSync(path,'utf8')),Date.now,path);
  } catch (err) {
    if (err.code!=='ENOENT') console.warn('진행자 비밀번호 설정을 확인하세요.');
  }
}

export function operators(config,clock=Date.now,path) {
  if (config?.version!==1 || !/^[a-f0-9]{32}$/.test(config.salt) || !/^[a-f0-9]{64}$/.test(config.hash))
    throw Error('Invalid operator settings.');
  let expected=Buffer.from(config.hash,'hex');
  let changeFailures=0, changeWindowEnd=0;
  const sessions=new Map();
  const fingerprint=token=>crypto.createHash('sha256').update(token).digest('hex');
  let busy=false, failed=0, windowEnd=0;
  const sources=new Map();
  function prune(now) {
    for(const [id,s] of sessions) if(now>=s.idle||now>=s.end) sessions.delete(id);
  }
  let recovery, resetCount=0, resetWindow=0;
  function validPassword(next) {
    return typeof next==='string' && [...next].length>=15 && Buffer.byteLength(next)<=128 &&
      !!next.trim() && !/[\p{Cc}\p{Cs}]/u.test(next);
  }
  async function replacePassword(next) {
    const record=await verifier(next);
    saveRecord(path,record);
    config=record;
    expected=Buffer.from(record.hash,'hex');
    recovery=undefined;
    sessions.clear();
    changeFailures=failed=0;
    sources.clear();
    return 204;
  }
  return {
    beginReset(owner) {
      if(!path) return {status:503};
      if(typeof owner!=='string'||!/^[a-f0-9]{64}$/.test(owner)) return {status:400};
      const now=clock();
      if(now>=resetWindow){resetWindow=now+60000;resetCount=0;}
      if(busy||resetCount>=5) return {status:429};
      resetCount++;
      const ticket=crypto.randomBytes(32).toString('hex');
      recovery={owner,id:fingerprint(ticket),expires:now+300000};
      return {status:200,ticket};
    },
    async resetPassword(owner,ticket,next) {
      if(!path) return 503;
      if(!recovery||clock()>=recovery.expires||owner!==recovery.owner||
          typeof ticket!=='string'||!/^[a-f0-9]{64}$/.test(ticket)||
          recovery.id!==fingerprint(ticket)) return 409;
      if(busy) return 429;
      // Consume before awaiting any work. A stale request cannot reset a newer password.
      recovery=undefined;
      if(!validPassword(next)) return 400;
      busy=true;
      try {
        if(crypto.timingSafeEqual(await digest(next,config.salt),expected)) return 400;
        return await replacePassword(next);
      } finally {busy=false;}
    },
    async changePassword(current,next) {
      if(!path) return 503;
      if(typeof current!=='string'||!current||Buffer.byteLength(current)>128 ||
          !validPassword(next)||current===next) return 400;
      const now=clock();
      if(now>=changeWindowEnd){changeFailures=0;changeWindowEnd=now+60000;}
      // Serialize with login so an in-flight verification cannot restore old access.
      if(busy||changeFailures>=5) return 429;
      busy=true;
      try {
        if(!crypto.timingSafeEqual(await digest(current,config.salt),expected)){
          changeFailures++;
          return 422;
        }
        return await replacePassword(next);
      } finally {busy=false;}
    },
    async login(password,source,issueSession=true) {
      if(typeof password!=='string' || !password || Buffer.byteLength(password)>128) return {status:400};
      const now=clock();
      prune(now);
      if(now>=windowEnd){ windowEnd=now+60000; failed=0; sources.clear(); }
      // A global ceiling is enforced even if edge address metadata is absent.
      const key=fingerprint(source||'unknown');
      if(busy || failed>=15 || (sources.get(key)||0)>=5) return {status:429};
      busy=true;
      try {
        const proof=await digest(password,config.salt);
        if(!crypto.timingSafeEqual(proof,expected)) {
          failed++;
          sources.set(key,(sources.get(key)||0)+1);
          return {status:401};
        }
        // A room check shares login throttling but never grants console access.
        if(!issueSession) return {status:204};
        if(sessions.size>=16) return {status:429};
        const token=crypto.randomBytes(32).toString('hex');
        sessions.set(fingerprint(token),{idle:now+idle,end:now+absolute,window:now,count:0});
        return {status:200,token};
      } finally { busy=false; }
    },
    authorize(token,action) {
      const now=clock();
      prune(now);
      if(typeof token!=='string'||!/^[0-9a-f]{64}$/.test(token))return 401;
      const key=fingerprint(token), session=sessions.get(key);
      if(!session)return 401;
      if(action==='logout'){sessions.delete(key);return 204;}
      if(now-session.window>=60000){session.count=0;session.window=now;}
      if(++session.count>100)return 429;
      // Polls must not keep an unattended console signed in.
      if(action!=='status')session.idle=now+idle;
      return 200;
    }
  };
}

// Run only in a trusted, privately installed release under the operator account.
// Raw TTY input is never echoed or supplied in command-line arguments.
async function configure() {
  if(!process.stdin.isTTY || !process.env.LOCALAPPDATA || typeof crypto.argon2!=='function')
    throw Error('Use an interactive terminal with Node.js 24.7+.');
  saveRecord(location(),await verifier(await readPassword('Enter new operator password (hidden)')));
  console.log('Operator verifier stored. Restart the service to apply.');
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href && process.argv[2]==='--configure')
  configure().then(()=>process.exit(0),()=>{console.error('Password was not configured. Check the input and trusted installation.');process.exit(1);});
