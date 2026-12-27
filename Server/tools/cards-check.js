import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { serve } from '../src/server.js';
import { peer,ticket } from './peer.js';

const game=await serve({port:0,screenPort:0});
let browser;
try{
  browser=await chromium.launch({channel:process.env.BROWSER||'chrome'});
  const phone=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors=[];
  phone.on('pageerror',e=>errors.push(e.message));
  const wall=peer(game.screen),other=peer(game.url,await ticket(game.url));
  await Promise.all([wall.ready,other.ready]);
  await other.profile('상대');
  await phone.goto(game.url);
  await phone.fill('#nickname','테스트');
  await wall.until(m=>m.count===2);
  const sect = process.argv.includes('--tang') ? 'tang' : process.argv.includes('--hwasan') ? 'hwasan' : 'shaolin';
  const prefix = {shaolin:'S',hwasan:'H',tang:'T'}[sect];
  const picks = [sect, ...['02','06','08','11','14','U1'].map(id=>prefix+id)];
  await phone.locator('[data-choice="'+picks[0]+'"]').tap();
  const hair = n => phone.locator('[data-hair="'+n+'"]');
  await hair(2).waitFor({state:'visible',timeout:15000});
  assert.equal(await phone.locator('[data-hair]:visible').count(), sect==='shaolin' ? 3 : 4);
  await phone.waitForFunction(()=>characters.naturalWidth === 204 && characters.naturalHeight === 782);
  const sequence = sect==='shaolin' ? [0,2,1] : [0,1,3,2];
  const selected = sequence.at(-1);
  for (const n of sequence) {
    const row = sect==='shaolin' ? [1,11,2][n] : (sect==='tang' ? 7 : 3) + n;
    const preview = await hair(n).locator('span').evaluate(el=>getComputedStyle(el).backgroundPositionY);
    assert.equal(preview, -row*68+'px');
    assert.equal(await hair(n).locator('span').evaluate(el=>getComputedStyle(el).backgroundSize),'408px auto');
    await hair(n).tap();
    await phone.waitForFunction(n=>frame?.loadout?.hair===n,n);
  }
  await phone.screenshot({path:'../Logs/lobby-'+picks[0]+'.png',fullPage:true});
  const alternate = sect==='tang' ? 'hwasan' : 'tang';
  await phone.locator('[data-choice="'+alternate+'"]').tap();
  await phone.waitForFunction(id=>frame.loadout.augment===id && frame.loadout.hair==null,alternate);
  assert.equal(await phone.locator('[data-hair]:visible').count(),4);
  await hair(0).tap();
  await phone.waitForFunction(()=>frame.loadout.hair===0);
  await phone.locator('[data-choice="'+picks[0]+'"]').tap();
  await phone.waitForFunction(n=>frame.loadout.hair===n,selected);
  await phone.reload();
  await phone.locator('[data-hair="'+selected+'"][aria-pressed="true"]').waitFor({timeout:6000});
  const started=wall.start();
  for(const [round,id] of picks.entries()){
    if(!round) continue;
    const button=phone.locator('[data-choice="'+id+'"]');
    await button.waitFor({state:'visible',timeout:18000});
    if(round===1){
      await phone.evaluate(()=>document.fonts.ready);
      assert.ok(await phone.evaluate(()=>[...document.fonts].some(f=>f.family==='HyeanGungseo' && f.status==='loaded')));
      assert.equal(await phone.locator('#choices [data-mark]').count(),3);
      await phone.waitForFunction(()=>[...document.querySelectorAll('#choices img')].every(img=>img.naturalWidth));
      for(const [width,height] of [[1280,720],[390,844]]){
        await phone.setViewportSize({width,height});
        await phone.screenshot({path:'../Logs/'+sect+'-draft-'+width+'.png'});
        await phone.tap('#later');
        await phone.tap('#augment');
        await button.waitFor({state:'visible'});
      }
    }
    if(round===6)await phone.screenshot({path:'../Logs/cards.png'});
    await button.tap();
    await phone.waitForFunction(n=>frame.cards.length===n,round);
    if(round===6) {
      const waiting=await wall.until(m=>m.phase==='selection'&&m.picked===1);
      assert.equal(waiting.selecting,2);
      assert.ok(waiting.remaining>0);
      await other.close();
    }
    if(round===3)await phone.reload();
  }
  await phone.locator('[data-zone="A"]').waitFor({timeout:13000});
  assert.equal(await phone.locator('[data-zone]').count(),6);
  for (const zone of ['A','B','A']) {
    await phone.locator('[data-zone="'+zone+'"]').tap();
    await phone.locator('[data-zone="'+zone+'"][aria-pressed="true"]').waitFor({timeout:1500});
    await wall.until(m=>m.phase==='zone' && m.density[zone==='A'?0:1]===1);
  }
  await phone.reload();
  await phone.locator('[data-zone="A"][aria-pressed="true"]').waitFor({timeout:3000});
  await phone.screenshot({path:'../Logs/zone-choice.png'});
  await started;
  const chosen = wall.state.players.find(p=>p.nickname==='테스트');
  assert.equal(chosen.augment,sect);
  assert.equal(chosen.hair,selected);
  await phone.waitForFunction(n=>frame.phase==='battle' && frame.players.find(p=>p.id===frame.selfId)?.hair===n,selected);
  await phone.locator('#ultimate:enabled').waitFor();
  await phone.screenshot({path:'../Logs/outline-' + picks[0] + '-battle.png'});
  await phone.locator('#ultimate:enabled').tap();
  await phone.getByText('사용 완료',{exact:true}).waitFor({timeout:4000});
  assert.deepEqual(errors,[]);
  console.log('PASS: 7 choices, hair switch, zone changes, reconnect, ultimate',picks);
}finally{
  await browser?.close();
  game.close();
}
