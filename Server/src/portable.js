import {spawn} from 'node:child_process';
import {argon2} from 'node:crypto';
import {promisify} from 'node:util';
import {roomVerifier,roomProof} from './room-access.js';
import {serve} from './server.js';
import {quickTunnel} from './tunnel.js';
import {portalUrl} from './portal.js';
import {readPassword} from './password-input.js';

// Verify once before opening either listener or starting the tunnel.
export async function openRoom(openTunnel,password,request=fetch) {
  const path = '/api/host-access';
  const post = body=>request(portalUrl+path,{
    method:'POST', redirect:'error', signal:AbortSignal.timeout(10000),
    headers:{'Content-Type':'application/json',Origin:portalUrl},
    body:JSON.stringify(body)
  }).catch(()=>null);
  const unavailable = '비밀번호를 확인할 수 없습니다. 홈페이지 연결을 확인해 주세요.';
  if (!password || Buffer.byteLength(password)>128) throw Error('방 만들기 비밀번호를 확인해 주세요.');
  const challenge = await post({action:'challenge'});
  if (challenge?.status!==200) throw Error(unavailable);
  const {salt,nonce} = await challenge.json().catch(()=>({}));
  if (!/^[a-f0-9]{32}$/.test(salt) || !/^\d{13}-[a-f0-9]{32}$/.test(nonce)) throw Error(unavailable);
  const tag = await promisify(argon2)('argon2id',{message:Buffer.from(password),nonce:Buffer.from(salt,'hex'),
    parallelism:1,memory:65536,passes:3,tagLength:32});
  const record = await roomVerifier({version:1,salt,hash:tag.toString('hex')});
  const response = await post(await roomProof(record,path,nonce));
  if (response?.status===401 || response?.status===400) throw Error('방 만들기 비밀번호를 확인해 주세요.');
  if (response?.status===429) throw Error('시도가 많습니다. 잠시 후 다시 시도해 주세요.');
  if (response?.status!==204) throw Error(unavailable);
  return serve({port:0, screenPort:0, openTunnel});
}

if (import.meta.main) {
  let game;
  const tunnel = quickTunnel(url => game.reconnectTunnel(url), {
    launch:(_,args,options)=>spawn(process.env.HYUNJA_TUNNEL,args,options)
  });
  function stop() {
    tunnel.close();
    game?.close();
  }
  process.once('SIGINT',stop);
  process.once('SIGTERM',stop);
  process.on('exit',()=>tunnel.close());
  try {
    game = await openRoom(tunnel.open,await readPassword('방 만들기 비밀번호를 입력하세요. (입력 내용은 표시되지 않습니다.)'));
    const screen = 'http://' + new URL(game.screen).host + '/';
    console.log('방장 화면  ' + screen);
    console.log('방장 화면의 QR이나 참가 링크를 공유하세요. 연결에 1분 이상 걸릴 수 있습니다.');
    console.log('경기 중에는 이 창을 열어 두세요. 창을 닫으면 방이 종료됩니다.');
    if (!process.argv.includes('--no-browser')) {
      const browser = spawn(process.env.SystemRoot + '\\explorer.exe',[screen],{stdio:'ignore'});
      browser.on('error',()=>console.log('브라우저에서 위 방장 화면 주소를 여세요.'));
      browser.unref();
    }
  } catch (error) {
    stop();
    console.error(error.message);
    process.exitCode = 1;
  }
}
