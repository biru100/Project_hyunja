import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';

import {portalUrl} from '../Server/src/portal.js';
import worker from '../Logs/sites/dist/server/index.js';
import {cards} from '../Server/src/cards.js';

const require = createRequire(new URL('../Server/package.json',import.meta.url));
const {chromium} = require('playwright-core');
const {PNG} = require('pngjs');
const jsQR = require('jsqr');
let mode='offline';
const env = {BUCKET:{get:async()=>({json:async()=>({mode,expires:Date.now()+10000,url:mode==='offline'?null:'https://test.trycloudflare.com/join/'+'1'.repeat(24)})})}};
const server = createServer(async (req,res)=>{
  const resp = await worker.fetch(new Request('http://localhost'+req.url),env);
  if(resp.status === 302 && resp.headers.get('location') === 'https://test.trycloudflare.com/join/'+'1'.repeat(24)) {
    res.writeHead(302,{location:'/test-landing'});
    return res.end();
  }
  if(req.url === '/test-landing') return res.end('ok');
  res.writeHead(resp.status,Object.fromEntries(resp.headers));
  res.end(Buffer.from(await resp.arrayBuffer()));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try {
  browser = await chromium.launch({channel:'chrome'});
  const live=process.argv.includes('--live');
  const url=live ? portalUrl : 'http://127.0.0.1:'+server.address().port;
  for (const [width,height] of [[390,844],[1440,900],[320,568],[768,1024]]) {
    const page=await browser.newPage({viewport:{width,height},isMobile:width<800,hasTouch:width<800});
    page.setDefaultTimeout(7000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const response=await page.goto(url);
    assert.ok(response.ok());
    await page.waitForSelector('#join:enabled');
    const text = await page.locator('#join').textContent();
    console.log(width,text,await page.evaluate(()=>[innerWidth,innerHeight,document.documentElement.scrollWidth,document.documentElement.scrollHeight]));
    await page.waitForSelector('.title.ready');
    assert.equal(await page.locator('.calligraphy img').getAttribute('src'),'/arena/UI_C01_Logo_Original_2x.webp');
    await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished)));
    await page.screenshot({path:'Logs/main'+width+'.png',fullPage:true});
    assert.ok(text==='경기 다시 확인' || (live && text==='내 방 입장하기'));
    assert.equal(await page.locator('h1').innerText(),'천하제일 현자대전');
    const schools=['shaolin','hwasan','tang'];
    assert.deepEqual(await page.locator('.sects button').evaluateAll(items=>items.map(b=>b.dataset.sect)),schools);
    if (!live && width===390) {
      await page.click('#opening');
      const film=page.locator('#film');
      await page.click('#pause');
      await page.waitForFunction(()=>document.querySelector('#film').getAnimations({subtree:true}).every(a=>a.playState==='paused'));
      assert.equal(await film.locator('figure').count(),5);
      await page.click('#pause');
      await page.click('#film .close');
      assert.ok(await film.isHidden());
      await page.click('#opening');
      await film.evaluate(el=>el.getAnimations({subtree:true}).forEach(a=>a.finish()));
      await film.waitFor({state:'hidden'});
      assert.ok(await page.isEnabled('#join'));
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth));
    if (await page.locator('.host-open').isVisible()) {
      await page.click('.host-open');
      assert.equal(await page.locator('.host-download').getAttribute('href'),'/HyunjaHost.exe');
      await page.click('#host .close');
    }
    await page.click('button[data-dialog="guide"]');
    await page.click('#guide .secondary');
    await page.waitForSelector('details');
    for (const id of ['hwasan','shaolin','tang']) {
      await page.click('#filter [data-sect="'+id+'"]');
      const artwork=page.locator('.master img');
      await artwork.evaluate(img=>img.decode());
      assert.equal(await artwork.getAttribute('src'),'/arena/UI_Cinema'+id[0].toUpperCase()+id.slice(1)+'.webp');
      assert.equal(await page.locator('details').count(),18);
      assert.equal(await page.locator('#cards img').count(),0);
      const sectCards=cards.filter(c=>c.sect===id);
      // Check the entire local catalogue once, then sample compact and desktop layouts.
      const count=!live && width===390 ? 18 : 1;
      for(let i=0;i<count;i++){
        const card=sectCards[i], detail=page.locator('#cards details').nth(i);
        const heading=detail.locator('summary');
        assert.equal(await heading.textContent(),card.name);
        await heading.click();
        const image=detail.locator('img');
        await image.evaluate(img=>img.decode());
        assert.equal(await image.getAttribute('src'),'/arena/previews/'+card.id+'.webp');
        assert.equal(await page.locator('#cards img').count(),1);
        const text=await detail.locator('p').textContent();
        assert.ok(text.includes(card.effect));
        if(card.opening)assert.ok(text.includes(card.opening));
        if(card.id==='H03')assert.ok(!text.includes('지속 효과'));
        assert.ok(await detail.evaluate(d=>d.scrollWidth<=d.clientWidth));
        if(i+1<count){
          await heading.click();
          await image.waitFor({state:'detached'});
        }
      }
    }
    await page.screenshot({path:'Logs/book'+width+'.png'});
    if(!live && width===390){
      await page.route('**/previews/H01.webp',r=>r.abort());
      await page.click('#filter [data-sect=hwasan]');
      const failed=page.waitForEvent('requestfailed',r=>r.url().endsWith('/previews/H01.webp'));
      await page.locator('#cards summary').first().click();
      await failed;
      await page.waitForFunction(()=>!document.querySelector('#cards img'));
      assert.ok(await page.locator('#cards details p').first().isVisible());
    }
    await page.click('#book .close');
    await page.waitForFunction(()=>!document.querySelector('#cards img'));
    await page.click('.share');
    const png=PNG.sync.read(await page.locator('#share img').screenshot());
    assert.equal(jsQR(new Uint8ClampedArray(png.data),png.width,png.height)?.data,portalUrl);
    await page.click('#share .close');
    if(!live) {
      mode='join';
      await page.click('#join');
      await page.waitForURL('**/test-landing');
      mode='offline';
    }
    assert.deepEqual(errors,[]);
    await page.close();
  }
} finally { await browser?.close(); server.close(); }
