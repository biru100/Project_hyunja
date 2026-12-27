import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { Match, nearby } from '../src/match.js';
import { sites } from '../src/zones.js';
import { serve } from '../src/server.js';

// Feed deterministic snapshots through the real browser renderer. Measure
// painted sprite, text and HP rectangles, not just the placement function.
const game = await serve({port:0, screenPort:0});
let browser;
try {
  await mkdir('../Logs',{recursive:true});
  browser = await chromium.launch({channel:process.env.BROWSER || 'chrome'});
  const wall = await browser.newPage();
  const phone = await browser.newPage({isMobile:true,hasTouch:true});
  await wall.goto(game.screen.replace('ws:', 'http:').replace('/screen','/'));
  await phone.goto(game.url);
  for (const page of [wall,phone]) {
    await page.waitForFunction(()=>frame?.phase==='waiting' && characters.naturalWidth);
    await page.evaluate(()=>{stopped=true; ws.onmessage=null;});
  }
  const match = new Match({fullRoster:true});
  for (let id=1; id<=150; id++) {
    const p = match.join({id,nickname:'현자'+id});
    p.augment = id%2 ? 'hwasan' : 'shaolin';
    p.mode = 'guard';
  }
  async function check(page,state,expected,name,details=0,compact=false) {
    const {shadows,...result} = await page.evaluate(state=>{
      frame = null;
      update({...state,spectators:0});
      const boxes = [], sizes = new Set(), shadows=[];
      let tags=0, bars=0;
      const originals = {};
      for (const op of ['drawImage','fillText','fillRect']) {
        originals[op] = ctx[op];
        ctx[op] = function(...args) {
          if (op==='drawImage' && lighting.frames.has(args[0])) {
            boxes.push(args.slice(-4));
            sizes.add([args[3],args[4],args[7],args[8]].join(','));
          } else if (op==='drawImage' && args[0]===lighting.shadow) {
            shadows.push(args[3]);
          } else if (op==='fillText' && /^(#|현자)/.test(args[0])) {
            tags++;
            const [text,x,y,max]=args;
            const width=Math.min(max??Infinity,this.measureText(text).width);
            boxes.push([x-width/2,y-6.5,width,13]);
          } else if (op==='fillRect' && this.fillStyle===colors.guard) {
            bars++;
            boxes.push(args);
          }
          return originals[op].apply(this,args);
        };
      }
      try { draw(); } finally { Object.assign(ctx,originals); }
      const top = wall && canvas.clientWidth>600 ? 40 : 58;
      let collisions=0, outside=0;
      for(const [i,[x,y,w,h]] of boxes.entries()){
        if (x<0 || y<top || x+w>canvas.clientWidth || y+h>canvas.clientHeight-46) outside++;
        for(const [a,b,c,d] of boxes.slice(0,i))
          if (x<a+c && a<x+w && y<b+d && b<y+h) collisions++;
      }
      return {sprites:boxes.length-tags-bars,collisions,outside,sizes:[...sizes],tags,bars,shadows};
    },state);
    if (name) await page.screenshot({path:'../Logs/'+name+'.png'});
    if (compact || (page===phone && shadows.some(size=>size<32))) {
      // The focus keeps its 32px body and arrow. Every other body and its
      // shadow shrink together, including on a phone with only 230px of arena.
      const small=shadows.find(size=>size<32);
      assert.ok(small>0);
      assert.equal(shadows.filter(size=>size===small).length,expected-1);
      assert.equal(shadows.filter(size=>size===32).length,1);
      const painted=small*34/32;
      assert.deepEqual(result,{sprites:expected,collisions:0,outside:0,
        sizes:['34,34,'+painted+','+painted,'34,34,34,34'],tags:0,bars:0});
      return;
    }
    const scale = details && await page.evaluate(()=>studio.lastLens.scale);
    let size = details ? Math.round(Math.max(24,Math.min(80,32*scale))) : 32;
    if (!details && page===wall) {
      const [w,h]=await page.evaluate(()=>[canvas.clientWidth,
        canvas.clientHeight-(canvas.clientWidth>600?40:58)-46]);
      const capacity=s=>Math.floor(w/s)*Math.floor(h/s);
      if (capacity(34)<expected) {
        // Only permit a smaller sprite when the canvas cannot hold native
        // cells. Test the painted size, count, bounds and overlaps independently.
        size=shadows[0];
        assert.ok(size>=20 && size<32 && size%2===0);
        assert.ok(capacity(size+2)>=expected && capacity(size+4)<expected);
      }
    }
    const painted = size*34/32;
    assert.deepEqual(result,{sprites:expected,collisions:0,outside:0,sizes:['34,34,'+painted+','+painted],tags:details,bars:details});
    return size;
  }

  for (const [width,height] of [[1366,768],[1280,720],[1920,1080],[761,560],[375,800],[320,568]]) {
    await wall.setViewportSize({width,height});
    for (const zone of 'CBADEF') {
      match.players.forEach((p,i)=>Object.assign(p,sites.get(zone)[i]));
      const state = match.snapshot();
      await check(wall,state,150,width===1366 && zone==='C'?'crowd-wall':null);
    }
    console.log('PASS wall',width,height,'A-F, 150 fitted sprites, no labels or HP bars');
  }
  for (const [width,height] of [[390,844],[320,568],[844,390]]) {
    await phone.setViewportSize({width,height});
    for (const [zone,points] of sites) {
      match.players.forEach((p,i)=>Object.assign(p,points[i]));
      const full=match.snapshot();
      await phone.evaluate(state=>update({...state,selfId:1}),full);
      const viewport=await phone.evaluate(()=>({width:canvas.clientWidth,height:canvas.clientHeight}));
      const state=nearby(full,match.players[0],false,false,viewport);
      assert.ok(state.players.length>13);
      await check(phone,{...state,selfId:1},state.players.length,width===390 && zone==='C'?'crowd-phone':null);
    }
    console.log('PASS phone',width,height,'A-F, all fighters in the viewport');
  }
  await wall.setViewportSize({width:1366,height:768});
  for (let step=1; step<=20; step++) {
    match.players.forEach((p,i)=>{
      const a=sites.get('C')[i], b=sites.get('ABCDEF'[i%6])[Math.floor(i/6)];
      p.x=a.x+(b.x-a.x)*step/20;
      p.y=a.y+(b.y-a.y)*step/20;
    });
    await check(wall,match.snapshot(),150);
  }
  console.log('PASS 20 frames from concentrated to distributed');
  for (const p of match.players) Object.assign(p,{x:480,y:300});
  await check(wall,match.snapshot(),150);
  await check(phone,{...nearby(match.snapshot(),match.players[0]),selfId:1},13);
  for (const [width,height] of [[390,844],[320,568],[844,390]]) {
    await phone.setViewportSize({width,height});
    await check(phone,{...match.snapshot(),selfId:1},150,null,0,true);
  }
  console.log('PASS coincident fighters, including all 150 on narrow phones');

  // One walker crosses a neighbour with a fixed camera. Sample all bodies,
  // including bystanders displaced by the grid, at 60 Hz between snapshots.
  match.players.forEach((p,i)=>Object.assign(p,{x:100+(i%15)*80,y:100+Math.floor(i/15)*60}));
  for (const width of [1366,761]) {
    await wall.setViewportSize({width,height:width===1366?768:560});
    const peak=await wall.evaluate(state=>{
      frame=null;
      let time=performance.now(), last=[], current=[], peak=0;
      const sprite=lighting.sprite;
      performance.now=()=>time;
      lighting.sprite=function(...args) {
        current.push(args.slice(4,6));
        return sprite.apply(this,args);
      };
      try {
        for(let i=0;i<=60;i++) {
          current=[];
          if(i%6===0) {
            state.players[76].x=180+i*2;
            update({...structuredClone(state),tick:i/3,spectators:0});
          } else draw();
          if(current.length!==150) throw Error('missing fighters');
          current.forEach(([x,y],j)=>{
            if(last[j]) peak=Math.max(peak,Math.hypot(x-last[j][0],y-last[j][1]));
          });
          last=current;
          time+=1000/60;
        }
        for(let i=0;i<40;i++) {
          time+=50;
          draw();
          if(!layoutMoving) break;
        }
        if(layoutMoving) throw Error('layout did not settle');
        return peak;
      } finally {
        delete performance.now;
        lighting.sprite=sprite;
        frame=null;
      }
    },match.snapshot());
    console.log('Peak movement per frame',width,peak);
    assert.ok(peak<=10,'crowd movement jumped '+peak+' pixels');
  }

  await wall.setViewportSize({width:1366,height:768});
  // Sample a spread-out final group so every label and bar is countable.
  match.players.forEach((p,i)=>Object.assign(p,{x:300+(i%4)*285,y:180+Math.floor(i/4)*180,hp:i<16?300:0}));
  const far = await check(wall,match.snapshot(),16,'final-16',16);
  for (const p of match.players) Object.assign(p,{x:480,y:300});
  for (const [width,height] of [[1366,768],[761,560],[375,800],[320,568]]) {
    await wall.setViewportSize({width,height});
    const near = await check(wall,match.snapshot(),16,null,16);
    if (width===1366) assert.ok(near>far, 'zoom in enlarges all 16 fighters');
  }
  console.log('PASS 16 survivors with labels and health bars');

  await phone.setViewportSize({width:390,height:844});
  async function phoneSize(distance,count) {
    match.players.forEach((p,i)=>Object.assign(p,{hp:i<count?300:0,x:480+(i?distance:0)}));
    return phone.evaluate(state=>{
      frame=null;
      update({...state,selfId:1,spectators:0});
      const original=lighting.sprite;
      let size;
      lighting.sprite=function(...args) {
        size=args[6];
        return original.apply(this,args);
      };
      try { draw(); } finally { lighting.sprite=original; }
      return size;
    },nearby(match.snapshot(),match.players[0]));
  }
  for (const count of [2,6]) {
    assert.equal(await phoneSize(0,count),32);
    const centres=await phone.evaluate(()=>{
      const seen=new Set(), original=lighting.sprite;
      lighting.sprite=function(...args) {
        seen.add(args.slice(4,6).join(','));
        return original.apply(this,args);
      };
      try { draw(); } finally { lighting.sprite=original; }
      return seen.size;
    });
    assert.equal(centres,count);
  }
  assert.equal(await phoneSize(90,7),32);
  const distant = await phoneSize(240,2);
  const close = await phoneSize(90,2);
  assert.ok(close>distant, 'phone zoom enlarges duelists');
  assert.equal(await phoneSize(240,2),distant);
  console.log('PASS phone crowd and duel zoom',distant,close);
} finally {
  await browser?.close();
  game.close();
}
