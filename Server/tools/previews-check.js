// Exercise the live picker using server-issued option sets without waiting for 18 rounds.
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {cards,choices} from '../src/cards.js';
import {serve} from '../src/server.js';

const game=await serve({port:0,screenPort:0});
const root='../Logs/previews/';
let browser;
try{
  await mkdir(root,{recursive:true});
  browser=await chromium.launch({channel:process.env.BROWSER||'chrome'});
  const page=await browser.newPage({isMobile:true,hasTouch:true});
  const errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',r=>{if(r.url().includes('/previews/'))requests.push(r.url());});
  await page.goto(game.url);
  await page.waitForFunction(()=>frame&&rules&&ws.readyState===1);
  // Ignore lobby updates, but keep the normal six-second disconnect watchdog fed.
  await page.evaluate(()=>{ws.onmessage=()=>{lastUpdate=Date.now();};});
  const popup=page.locator('#picker');
  const show=async (sect,round)=>{
    const options=choices({augment:sect,cards:cards.map(c=>c.id)},round);
    return page.evaluate(({round,options})=>{
      window.openedAt=performance.now();
      // Exercise a player at the end of the request window.
      frame={...frame,selfId:29,round,options,cards:Array(round-1),remaining:rules.selectionSeconds};
      enable(false,true);
      cardPicker(frame,null);
    },{round,options});
  };
  const times=[];
  const issues=[];
  for(const [width,height] of [[320,568],[390,844],[844,390],[568,320]]){
    await page.setViewportSize({width,height});
    const batch=[];
    for(const sect of ['hwasan','shaolin','tang']){
      for(const round of [1,2,3,4,5,6]){
        await show(sect,round);
        const key=sect+'-'+round+'-'+width;
        await page.waitForFunction(()=>[...document.querySelectorAll('#choices img')].every(img=>img.hasAttribute('src')));
        const result=await page.evaluate(async()=>{
          const picker=document.getElementById('picker');
          const buttons=[...picker.querySelectorAll('[data-choice]')];
          const ids=await Promise.all(buttons.map(async b=>{
            const img=b.querySelector('img');
            await img.decode();
            if(['H03','H05','H10','S01','S05','S07','S12','S15','SU2','T04','T05','T06','T11'].includes(b.dataset.choice)){
              const {width,height}=img.getBoundingClientRect();
              if(getComputedStyle(img).objectFit!=='cover'||Math.abs(height-width*112/184)>1)throw Error('Caption visible on '+b.dataset.choice+' '+width+'x'+height);
            }
            if(!img.src.endsWith('/'+b.dataset.choice+'.webp'))throw Error(img.src);
            return b.dataset.choice;
          }));
          await new Promise(requestAnimationFrame);
          const last=buttons.at(-1).getBoundingClientRect();
          return {ids,ms:Math.round(performance.now()-window.openedAt),
            overflow:Math.max(picker.scrollWidth-picker.clientWidth,Math.ceil(last.bottom-picker.getBoundingClientRect().bottom),picker.scrollTop)};
        });
        assert.deepEqual(result.ids,choices({augment:sect,cards:[]},round).map(c=>c.id));
        times.push(result.ms);
        batch.push(result.ms);
        if(result.overflow>1)issues.push([key,result.overflow]);
        if((sect==='hwasan' && [1,4,6].includes(round)) || result.overflow>1)
          await popup.screenshot({path:root+key+'.png'});
      }
    }
    console.log(width,'x',height,'max for all three',Math.max(...batch),'ms');
  }
  assert.equal(new Set(requests).size,54);
  // A delayed or failed image must not cover or disable a choice.
  await page.route('**/previews/*',async route=>{
    await new Promise(resolve=>setTimeout(resolve,400));
    await route.abort();
  });
  await page.evaluate(()=>{window.picks=[];ws.send=m=>window.picks.push(JSON.parse(m));});
  await show('hwasan',4);
  await page.locator('[data-choice=H11]').tap();
  await page.locator('[data-choice=H12]').tap();
  await page.waitForFunction(()=>!document.querySelector('#choices img'));
  assert.deepEqual(await page.evaluate(()=>window.picks),[{type:'card',round:4,choice:'H11'}]);
  await show('hwasan',6);
  await page.evaluate(()=>cardPicker({...frame,cards:[1,2,3,'H11',5,'HU1'],options:undefined},frame));
  assert.equal(await popup.isVisible(),false);
  assert.equal(await page.locator('#choices img').count(),0);
  times.sort((a,b)=>a-b);
  console.log('Browser samples',times.length,'p95',times[Math.ceil(.95*times.length)-1],'ms. Layout issues',issues);
  assert(times[Math.ceil(.95*times.length)-1]<=2000);
  assert.deepEqual(errors,[]);
  assert.deepEqual(issues,[]);
}finally{
  await browser?.close();
  await game.close();
}