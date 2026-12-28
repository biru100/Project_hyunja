// Build the same self-contained Worker on Windows and Linux, without npm or bash.
import {readdirSync,readFileSync,writeFileSync,mkdirSync,copyFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
import {cards} from '../Server/src/cards.js';
import {portalUrl as home} from '../Server/src/portal.js';

const require = createRequire(new URL('../Server/package.json',import.meta.url));
const QRCode = require('qrcode');
const dir = fileURLToPath(new URL('.',import.meta.url));
const publish = process.argv.includes('--publish');
const out = resolve(dir,publish ? process.env.HYUNJA_SITES_CHECKOUT || '../.sites-worker/.sites-checkout' : '../Logs/sites');
// Keep the signed administrator PC's SRI assets paired with its installed release.
const arenaRoot = process.env.HYUNJA_ARENA_PUBLIC || resolve(dir,'../Server/public');
const hostFile = resolve(dir,'../Logs/host/HyunjaHost.exe');
const read = name => readFileSync(resolve(dir,name),'utf8');
const assets = {
  '/':['text/html; charset=utf-8',read('index.html')],
  '/style.css':['text/css; charset=utf-8',read('style.css')],
  '/app.js':['text/javascript; charset=utf-8',read('app.js')],
  '/admin':['text/html; charset=utf-8',read('admin.html')],
  '/admin.css':['text/css; charset=utf-8',read('admin.css')],
  '/admin.js':['text/javascript; charset=utf-8',read('admin.js')],
  '/cards.json':['application/json',JSON.stringify(cards)]
};
// Only game client assets belong on Sites. HTML and all session data stay on the PC.
for (const file of ['entry.css','entry.js','style.css','broadcast.css','spectator.css','phone-cinema.css','wall-cinema.css','broadcast.js','music.js','victory-voice.js','frame.js','phone-view.js','lighting.js','sfx.js','sfx-events.js','feedback.js','app.js']) {
  const type = file.endsWith('.js') ? 'text/javascript' : 'text/css';
  // Older signed PC releases don't reference the new phase-specific sheets.
  if (file.endsWith('-cinema.css') && !existsSync(resolve(arenaRoot,file))) continue;
  // Match the byte sequence used for the host's integrity attributes.
  assets['/arena/'+file] = [type+'; charset=utf-8',readFileSync(resolve(arenaRoot,file),'utf8').replaceAll('\r\n','\n')];
}
assets['/arena/HyeanGungseo-Regular.woff2'] = ['font/woff2',readFileSync(resolve(arenaRoot,'HyeanGungseo-Regular.woff2')).toString('base64'),true];
assets['/arena/HyeanGungseo-OFL.txt'] = ['text/plain; charset=utf-8',readFileSync(resolve(arenaRoot,'HyeanGungseo-OFL.txt'),'utf8')];
for (const file of ['BG.webp','characters.png','attack.webp','attack-strong.webp','foot-dust.png','thrust.png',
  ...readdirSync(arenaRoot).filter(file=>/^UI_\w+\.webp$/.test(file) || /^Skill[A-Za-z0-9]+\.webp$/.test(file)).sort()]) {
  assets['/arena/'+file] = [file.endsWith('.png')?'image/png':'image/webp',
    readFileSync(resolve(arenaRoot,file)).toString('base64'),true];
}
// Older PC bundles predate the portal and browser-room artwork.
const publicDir = resolve(dir,'../Server/public');
for (const file of ['ArenaGround.png','ArenaFence.png']) {
  assets['/arena/'+file] = ['image/png',readFileSync(resolve(publicDir,file)).toString('base64'),true];
}
for (const file of readdirSync(publicDir).filter(file=>/^(?:UI_\w+|Victory-(?:hwasan|tang|shaolin)-[0-2])\.webp$/.test(file))) {
  assets['/arena/'+file] ??= ['image/webp',readFileSync(resolve(publicDir,file)).toString('base64'),true];
}
for (const file of ['Fist.webp','Fan.webp']) {
  assets['/'+file] = ['image/webp',readFileSync(resolve(dir,file)).toString('base64'),true];
}
for (const {id} of cards) {
  const file = 'previews/'+id+'.webp';
  const path = resolve(arenaRoot,file);
  if (existsSync(path)) assets['/arena/'+file] = ['image/webp',readFileSync(path).toString('base64'),true];
}
// Browser rooms always ship the matching simulation and client, even if the
// signed administrator installation still pins an older /arena release.
const script = source => ['text/javascript; charset=utf-8',source];
const game = name => read('../Server/public/'+name);
for (const path of ['/host','/play']) {
  const html = game(path === '/host' ? 'screen.html' : 'index.html')
    .replace('<script defer src="/lighting.js">', (path==='/host' ? '<script defer src="/frame.js"></script>' : '')+'<script defer src="/lighting.js">')
    .replaceAll('href="/','href="/web/').replaceAll('src="/','src="/web/')
    .replace('<script defer src="/web/app.js">','<script defer src="/rtc.js"></script><script defer src="/web/app.js">');
  assets[path] = ['text/html; charset=utf-8',html];
}
for (const name of ['match','arena','combat','broadcast','effects','cards','feedback','hazards','room','zones','phone-session']) {
  assets['/src/'+name+'.js'] = script(read('../Server/src/'+name+'.js'));
}
assets['/relay.js'] = script(read('relay.js'));
assets['/src/rtc-worker.js'] = script(read('rtc-worker.js'));
assets['/src/room-access.js'] = script(read('../Server/src/room-access.js'));
assets['/password.js'] = script(read('password.js'));
const hashWasm = resolve(require.resolve('hash-wasm'),'../..');
assets['/password-worker.js'] = script('/*\n'+read(resolve(hashWasm,'LICENSE'))+'\n*/\n'+
  read(resolve(hashWasm,'dist/argon2.umd.min.js'))+'\n'+read('password-worker.js'));
for (const name of ['phone-view.js','frame.js']) assets['/public/'+name] = script(game(name));
for (const name of readdirSync(resolve(dir,'../Server/public'))) {
  if (name.endsWith('.js')) assets['/web/'+name] = script(game(name));
  if (name.endsWith('.css')) assets['/web/'+name] = ['text/css',game(name)+(name==='broadcast.css' ? '\n'+read('host.css') : '')];
  if (name.endsWith('.mp3')) assets['/'+name] = ['audio/mpeg',readFileSync(resolve(dir,'../Server/public',name)).toString('base64'),true];
}
assets['/sfx.json'] = ['application/json',game('sfx.json')];
// Bundle the installed QR encoder's CommonJS modules without a CDN or eval.
const modules = new Map();
function bundleQR(file) {
  if (modules.has(file)) return modules.get(file).id;
  const entry = {id:modules.size};
  modules.set(file,entry);
  const local = createRequire(file);
  entry.source = readFileSync(file,'utf8').replace(/require\(['"]([^'"]+)['"]\)/g,
    (_,name)=>'load('+bundleQR(local.resolve(name))+')');
  return entry.id;
}
bundleQR(require.resolve('qrcode/lib/core/qrcode.js'));
assets['/rtc.js'] = script('(()=>{const cache=[], modules=['+
  [...modules.values()].map(m=>'function(module,exports,load){\n'+m.source+'\n}').join(',')+
  '];function load(i){if(!cache[i]){const m=cache[i]={exports:{}};modules[i](m,m.exports,load)}return cache[i].exports}\n'+
  'const qrEncoder=load(0);\n'+read('rtc.js')+'\n})();');
if (existsSync(hostFile)) {
  assets['/HyunjaHost.exe'] = ['application/octet-stream',readFileSync(hostFile).toString('base64'),true];
} else {
  if (publish) throw new Error('Run Server/tools/build-host.ps1 before publishing.');
  assets['/'][1] = assets['/'][1].replace('<button class="host-open"', '<button hidden class="host-open"');
}
const qr = await QRCode.toBuffer(home,{errorCorrectionLevel:'M',scale:24,margin:4});
writeFileSync(resolve(dir,'hyunja-qr.png'),qr);
assets['/hyunja-qr.png'] = ['image/png',qr.toString('base64'),true];
for (const path of ['worker','dist/server','dist/.openai']) mkdirSync(resolve(out,path),{recursive:true});
if (publish) {
  const path = resolve(out,'.openai/hosting.json');
  if (!existsSync(path)) throw new Error('Open the existing Sites source checkout before --publish');
  const manifest = JSON.parse(readFileSync(path,'utf8'));
  if (manifest.project_id !== 'appgprj_6b301f011c68819193be74b009378e5d') throw new Error('Wrong Site');
  manifest.r2 = 'BUCKET';
  manifest.d1 = 'DB';
  // The Sites packager copies source migrations into the deployment archive.
  mkdirSync(resolve(out,'drizzle'),{recursive:true});
  copyFileSync(resolve(dir,'0000_rtc_relay.sql'),resolve(out,'drizzle/0000_rtc_relay.sql'));
  writeFileSync(path,JSON.stringify(manifest,null,2)+'\n');
  copyFileSync(path,resolve(out,'dist/.openai/hosting.json'));
}
const bundle = read('worker.mjs') + '\nconst assets = ' + JSON.stringify(assets) +
  ";\nfor(const path of Object.keys(assets)) if(path.startsWith('/arena/') && !path.endsWith('.js') && !path.endsWith('.css')) assets[path.replace('/arena/','/web/')]=assets[path];" +
  // Reuse the same image bytes on the landing page without doubling the bundle size.
  ";\nfor (const path of ['/BG.webp','/characters.png','/ArenaGround.png','/ArenaFence.png']) assets[path] = assets['/arena'+path];" +
  '\nexport default {fetch:(request,env)=>handle(request,env,assets)};\n';
writeFileSync(resolve(out,'worker/index.js'),bundle);
copyFileSync(resolve(out,'worker/index.js'),resolve(out,'dist/server/index.js'));
