import {spawn} from 'node:child_process';
import {serve} from './server.js';
import {quickTunnel} from './tunnel.js';

// No portal registration or admin credentials. Each process owns only its own listeners.
export function openRoom(openTunnel) {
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
    console.log('방을 여는 중입니다. 인터넷 연결이 필요합니다.');
    game = await openRoom(tunnel.open);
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
