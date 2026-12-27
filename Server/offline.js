import { spawn } from 'node:child_process';
import { serve } from './src/server.js';

// 매 실행마다 Windows가 사용 가능한 루프백 포트 두 개를 배정한다.
const game = await serve({port: 0, screenPort: 0, fullRoster: true});
const url = 'http://' + new URL(game.screen).host + '/';
console.log(url);
console.log('Keep this window open. Open the URL above if the browser does not start.');
const opener = spawn('powershell.exe', [
  '-NoProfile', '-NonInteractive', '-Command', "Start-Process '" + url + "'"
], {windowsHide: true, stdio: 'ignore'});
opener.on('error', () => console.log(url));
process.on('SIGINT', () => game.close());
