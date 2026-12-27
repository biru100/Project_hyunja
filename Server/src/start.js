import { existsSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { quickTunnel } from './tunnel.js';
import { setTimeout as delay } from 'node:timers/promises';
import { createInterface } from 'node:readline';
import { serve } from './server.js';
import {loadOperators} from './operators.js';
import { createPortal, portalUrl } from './portal.js';

const background = process.argv.includes('--background');
const stopFile = new URL('../.tools/login.stop',import.meta.url);
function report(status) {
  if (!background) return;
  try { writeFileSync(new URL('../.tools/login.status',import.meta.url),status); }
  catch { /* A locked status file must not interrupt a match. */ }
}
let game, portal, commands, stopCheck, stopping = false;
const tunnel = quickTunnel(url=>game.reconnectTunnel(url), {
  onDisconnect:()=>portal?.pause()
});
function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  clearInterval(stopCheck);
  commands?.close();
  game?.close();
  tunnel.close();
  process.exitCode = code;
}

process.on('SIGINT', () => shutdown());
process.on('SIGTERM', () => shutdown());
process.on('exit', () => tunnel.close());
try {
  const internet = process.argv.includes('--internet');
  const standby = process.argv.includes('--admin');
  if (background) {
    if (!standby || !internet) throw new Error('자동 실행은 인터넷 관리 모드에서만 지원합니다.');
    stopCheck = setInterval(()=>{ if (existsSync(stopFile)) shutdown(); },1000);
  }
  const fullRoster = standby || process.argv.includes('--150');
  const secret = internet ? randomBytes(32).toString('hex') : undefined;
  portal = internet ? await createPortal(undefined,fetch,secret,report) : undefined;
  if (stopping) process.exit(0);
  if (standby && !portal) throw new Error('홈페이지 경기 관리는 등록한 Windows 계정에서만 사용할 수 있습니다.');
  const adminCode = portal ? secret : undefined;
  if (internet && !portal) console.warn('홈페이지 등록 키가 없어 경기별 직통 QR을 사용합니다.');
  const options = {
    portal, adminCode, standby, multi:standby, fullRoster, operators:background ? loadOperators() : undefined,
    publicOrigin: internet ? process.env.PUBLIC_URL : undefined,
    openTunnel: internet && !process.env.PUBLIC_URL ? tunnel.open : null
  };
  for (;;) {
    try {
      game = await serve(options);
      break;
    } catch (error) {
      if (!background || error.code !== 'EADDRINUSE') throw error;
      // Do not take over another server or publish anything until both listeners are ours.
      report('waiting-port');
      await delay(10000);
      if (stopping) process.exit(0);
    }
  }
  if (adminCode) console.log('홈페이지 경기 관리',portalUrl+'/admin');
  if (standby) console.log('홈페이지 연결 완료 후 경기 관리에서 최소 인원을 정하고 경기를 개설하세요.');
  else if (fullRoster) console.log('150인 배틀로얄 · 150명 등록 후 진행자가 시작하면 5초 뒤 전투' +
    (internet ? '' : ' · 공용 브라우저에서 빈자리 봇 채우기 가능'));
  if (!standby) console.log(game.url.startsWith('https:') ? '인터넷 참가 주소' : '이 PC에서만 사용할 수 있는 테스트 주소', game.url);
  console.log('공용 화면  http://127.0.0.1:8788/  또는 Unity SampleScene 재생  ·  종료 Ctrl+C');
  console.log(adminCode ? '홈페이지 경기 관리에서 로그인 후 진행하세요. 공용 화면은 표시 전용입니다.' :
    'PC 브라우저 공용 화면에서 참가 명단을 확인하고 게임 시작을 누르세요.');
  if (!adminCode && process.stdin.isTTY) {
    console.log('경기 종료 후 공용 화면을 로비로 돌리려면 이 창에서 N을 입력하고 Enter를 누르세요.');
    commands = createInterface({input:process.stdin, terminal:false});
    commands.on('line', async line => {
      if (line.trim().toLowerCase() !== 'n') return;
      try {
        if (await game.restart()) console.log('로비 참가 주소', game.url);
        else console.log('경기 결과 화면에서만 로비로 돌아갈 수 있습니다.');
      } catch (error) { console.error('로비 복귀 실패', error.message); }
    });
  }
  if (process.argv.includes('--wall') && process.platform === 'win32') {
    const opener = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Start-Process 'http://127.0.0.1:8788/'"], {windowsHide:true, stdio:'ignore'});
    opener.on('error', () => console.log('브라우저에서 공용 화면 주소를 여세요.'));
  }
} catch (error) {
  console.error(error.message);
  shutdown(1);
}
