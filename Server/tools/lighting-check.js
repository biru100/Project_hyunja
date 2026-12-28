// Replay the same server snapshots on Chrome's public and mobile canvases.
// Run from Server. --profile also samples three runs of requestAnimationFrame intervals.
// --baseline <original public directory> replays the old client and skips new-feature assertions.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { Match, nearby } from '../src/match.js';
import { serve } from '../src/server.js';

const baseline = process.argv.indexOf('--baseline');
const profile = process.argv.includes('--profile');
const dir = '../Logs/lighting/' + (baseline > 0 ? 'before' : 'after');
const game = await serve({port:0,screenPort:0});
const captures = {};

function replay(count, phone) {
  const match = new Match({fullRoster:count === 150,random:()=>.5});
  for(let i=0;i<count;i++) {
    const p = match.join({nickname:'현자'+(i+1)});
    p.augment = ['shaolin','hwasan','tang'][i%3];
    p.hair = p.augment==='shaolin' ? (i%2===0 ? 2 : 0) : i%4;
    if (count===4) [p.x,p.y] = [[720,450],[788,450],[650,462],[742,532]][i];
    if (count===150) {
      p.x = 370 + (i%15)*50;
      p.y = 216 + Math.floor(i/15)*52;
    }
  }
  const id = count === 4 ? 1 : 83;
  const states = [];
  for(let n=0;n<24;n++) {
    match.step();
    match.step();
    const state = match.snapshot();
    const self = state.players.find(p=>p.id===id);
    states.push(structuredClone(phone ? {...nearby(state,self), selfId:id} : state));
  }
  return states;
}

async function capture(page,name) {
  const data = await page.evaluate(()=>canvas.toDataURL());
  await writeFile(join(dir,name+'.png'),Buffer.from(data.split(',')[1],'base64'));
}

async function benchmark(page,states) {
  return page.evaluate(async states=>{
    const results = [];
    function stats(ms) {
      ms.sort((a,b)=>a-b);
      return [0.5,0.95,1].map(q=>Number(ms[Math.ceil(ms.length*q)-1].toFixed(2)));
    }
    for(let pass=0;pass<3;pass++) {
      const intervals=[], cpu=[];
      let last;
      frame = null;
      for(let i=0;i<states.length*6;i++) {
        const timestamp = await new Promise(requestAnimationFrame);
        const start = measuredNow();
        clock = i*1000/60;
        if (i%6===0) update(states[i/6]);
        else draw();
        if (i>=24) {
          intervals.push(timestamp-last);
          cpu.push(measuredNow()-start);
        }
        last=timestamp;
      }
      results.push({frameMs:stats(intervals),drawMs:stats(cpu)});
    }
    return results;
  },states);
}

// Use the same 32 px source cell at either screen scale. Inspect the displayed
// skin, not just the list of lights: overlapping effects must not bleach it.
function checkPixels(state) {
  function expect(ok,description) {
    if (!ok) throw new Error(description);
  }
  const center=state.players[0];
  // The camera zooms during a duel and can spread out labels and bodies.
  // Sample the displayed fighter at its measured transform on both screens.
  const sprite=lighting.sprite;
  const isolated=surface(cell,cell).getContext('2d',{willReadFrequently:true});
  let body;
  lighting.sprite=function(context,row,pose,at,left,top,size,flash,flip){
    const focus=position(frame.players.find(p=>p.id===center.id));
    if(at.x===focus.x && at.y===focus.y) {
      body={left,top,unit:size/32,matrix:context.getTransform()};
      // Capture the actual lighting pass separately from ink and petals that
      // may cover the face after a skill's local light has already expired.
      isolated.clearRect(0,0,cell,cell);
      sprite.call(this,isolated,row,pose,at,1,1,32,flash,flip);
    }
    return sprite.apply(this,arguments);
  };
  function sample(x,y,w=1,h=1) {
    const {left,top,unit,matrix}=body;
    const point=matrix.transformPoint({x:left+x*unit,y:top+y*unit});
    return ctx.getImageData(Math.round(point.x),Math.round(point.y),
      Math.round(w*unit*Math.abs(matrix.a)),Math.round(h*unit*Math.abs(matrix.d))).data;
  }
  const face=()=>isolated.getImageData(12,9,11,5).data;
  const diff=(a,b)=>a.reduce((sum,v,i)=>sum+Math.abs(v-b[i]),0);
  function reset() {
    frame=null;
    clock=0;
    update(state);
  }
  function paint(change,elapsed=35) {
    const next=structuredClone(state);
    next.tick+=2;
    change(next);
    clock=100;
    update(next);
    clock+=elapsed;
    draw();
    return next;
  }
  reset();
  const base=face();
  // Zoom the isolated ground pass onto transparency so filtering shows up as extra alpha levels.
  const ground = surface(128,128).getContext('2d');
  ground.scale(2,2);
  for (const radius of [16,18,20]) {
    ground.clearRect(0,0,64,64);
    lighting.ground(ground,[{id:1}],new Map([[1,{x:32,y:32}]]),radius);
    const data = ground.getImageData(0,0,128,128).data;
    const tones = new Set();
    for (let i=3;i<data.length;i+=4) if (data[i]) tones.add(data[i]);
    expect(tones.size===2 && Math.max(...tones)>140 && Math.min(...tones)>65,
      'expected two crisp, dark shadow tones at radius '+radius);
    // The atlas border must not shift the darkest tone away from the feet.
    const footY = Math.round(2 * (32 + 0.875 * radius));
    expect(data[(footY*128+64)*4+3]===Math.max(...tones),'shadow detached at radius '+radius);
    expect(ground.imageSmoothingEnabled,'shadow filtering leaked into other passes');
  }
  expect(sample(12,10)[0]>sample(21,10)[0],'upper left sunlight');
  // Keep one foot shadow attached and the selected accessory visible in all
  // six poses. On mobile the camera tracks the moving player.
  for(let i=0;i<6;i++) {
    const shades=[];
    for (const hidden of [false,true]) {
      const head=hair=>{
        reset();
        paint(s=>Object.assign(s.players[0],{x:center.x-25+10*i,augment:'shaolin',hair,hidden,walkFrame:i}));
        return sample(7,3,18,16);
      };
      expect(diff(head(2),head(0))>80,'missing Shaolin hair at pose '+i);
      shades.push(sample(23,30)[0]);
    }
    expect(shades[0]<shades[1],'ground shadow missing at pose '+i);
  }
  const flashes = [];
  function expectColour(kind,colour) {
    expect(lighting.lights.length>0 && lighting.lights.every(l=>l.colour===colour),kind+' light colour');
    expect(diff(base,face())>80,kind+' reflection on skin');
    expect(!impacts.size,kind+' light produced false damage');
    flashes.push(kind);
  }
  for(const [i,name] of ['blade','thrust','poison'].entries()) {
    reset();
    const next=paint(s=>{
      if (i===2) Object.assign(s.players[0],{spraying:true,actionMask:1,augment:'tang',reach:115.2});
      else s.swings=[{x:center.x-50,y:center.y,tick:s.tick-1,angle:0,from:2,thrust:i===1}];
    });
    if (i===2) {
      // The spray now uses a half-second Poison Wind sheet instead of a light.
      expect(feedback.winds.length===1 && feedback.winds[0].reach===115.2,'poison wind');
      expect(!impacts.size && !lighting.lights.length,'poison triggered an extra flash');
      clock=200;
      next.players[0].actionMask=0;
      update({...next,tick:next.tick+2});
      expect(feedback.winds.length===1,'duplicate poison wind');
    } else expectColour(name,i);
    clock=600;
    draw();
    expect(!lighting.lights.length && !feedback.winds.length,name+' residual light or wind');
  }
  if (!wall) {
    reset();
    const visible=paint(s=>Object.assign(s.players.find(p=>p.id===3),{spraying:true,actionMask:1,reach:172.8}));
    const first=feedback.winds[0];
    clock=200;
    update({...visible,tick:4,players:visible.players.filter(p=>p.id!==3)});
    expect(!lighting.lights.length,'offscreen poison');
    clock=600;
    update({...visible,tick:12});
    expect(feedback.winds.length===1 && feedback.winds[0].start>first.start,'new poison on re-entry');
  }
  const durations={HU1:8,HU2:24,HU3:12,SU1:60,SU2:80,SU3:80,TU1:24,TU2:60,TU3:12};
  const cue=kind=>({kind,x:center.x,y:center.y,owner:1,target:1,angle:0,start:state.tick+2,until:state.tick+2+durations[kind]});
  // The two back layers can extend down to the ankles. Check the whole pose,
  // including simultaneous lighting of the selected hair and body.
  for (const augment of ['hwasan','tang']) for (let pose=0;pose<6;pose++) {
    const shown=[];
    for (let hair=0;hair<4;hair++) {
      const display=lit=>{
        reset();
        paint(s=>{
          Object.assign(s.players[0],{augment,hair,walkFrame:pose});
          if (lit) s.cues=[cue('HU3')];
        });
        return sample(1,1,30,30);
      };
      const plain=display(false), lit=display(true);
      expect(diff(plain,lit)>80,'unlit '+augment+' '+hair+' pose '+pose);
      expect(shown.every(other=>diff(other,plain)>80),'duplicate '+augment+' '+hair+' pose '+pose);
      shown.push(plain);
    }
  }
  for (const kind of Object.keys(durations)) {
    reset();
    const active=cue(kind);
    const next=paint(s=>{
      // The compact phone protocol omits end ticks and sends SU3 as a wall only.
      s.cues=wall ? [active] : kind==='SU3' ? [] : [{...active,until:undefined}];
      if(kind==='SU3') s.walls=[{x:center.x-72,y:center.y,...(wall && {owner:1,until:active.until})}];
    });
    const finish=kind==='HU1' || kind==='TU3';
    clock=finish ? 100+durations[kind]*50 : 200;
    const tick=finish ? active.until : next.tick+2;
    const end={...next,tick,cues:[],walls:[]};
    if (finish) update(end);
    expectColour(kind,'HST'.indexOf(kind[0]));
    if (!finish) {
      // Loss of the wall should clear SU3 even if the cast itself is still listed.
      if (kind==='SU3') end.cues=next.cues;
      update(end);
    }
    clock+=180;
    draw();
    expect(!lighting.lights.length && !diff(base,face()),kind+' did not clear');
  }
  reset();
  const overlap=s=>{s.cues=[cue('HU3'),cue('SU2'),cue('TU2')];};
  paint(overlap);
  const mixed=face();
  const strongest=lighting.lights.reduce((a,b)=>a.power>b.power?a:b).colour;
  reset();
  paint(s=>s.cues=[cue(['HU3','SU2','TU2'][strongest])]);
  expect(!diff(mixed,face()),'weaker lights should not overexpose an existing glow');
  reset();
  paint(s=>{overlap(s);s.players[0].hp--;},flashMs-1);
  expect(impacts.size===1 && diff(mixed,face())>80,'white impact has priority');
  reset();
  paint(s=>{
    Object.assign(s.players[0],{augment:'shaolin',mode:'guard',impact:1});
    s.cues=[{kind:'S07Hit',start:s.tick,owner:center.id}];
  });
  const pixel=isolated.getImageData(0,0,cell,cell).data;
  expect(pixel.some((v,i)=>i%4===0 && v===255 && pixel[i+1]===220 && pixel[i+2]===83),'yellow Diamond Body flash');
  reset();
  const warning=paint(s=>s.cues=[{...cue('TU3'),owner:2}]);
  const lastX=warning.players[1].x;
  const resolved=structuredClone(warning);
  resolved.tick=warning.cues[0].until;
  resolved.cues=[];
  Object.assign(resolved.players[1],{x:lastX+40,hidden:true});
  clock=700;
  update(resolved);
  clock+=100;
  draw();
  expect(lighting.lights[0].x===lastX,'poison followed hidden caster');
  reset();
  const old=paint(s=>s.cues=[cue('TU3')]);
  clock=700;
  update({...old,tick:old.cues[0].until,watching:2,cues:[],targets:[1,2],targetNames:['A','B']});
  expect(!lighting.lights.length,'spectator cut replayed a stale cue');
  lighting.sprite=sprite;
  return flashes;
}

function still(phone) {
  const match = new Match();
  Object.assign(match.join({nickname:'현자'}),{x:720,y:450,augment:'hwasan',hair:0});
  Object.assign(match.join({nickname:'법사'}),{x:650,y:450,augment:'shaolin',hair:2});
  Object.assign(match.join({nickname:'도사'}),{x:790,y:450,augment:'tang'});
  const snap=match.snapshot();
  return phone ? {...nearby(snap,snap.players[0]),selfId:1} : snap;
}

// Use the same camera for an unlit frame, a cast and its fade-out.
function checkFence(state) {
  frame=null;
  clock=500;
  state.players.forEach((p,i)=>Object.assign(p,{x:200+75*i,y:430-50*i}));
  update(state);
  function sample(start) {
    spotlight={id:state.players[0].id,kind:'HU1',color:'#ff8800',start,duration:900};
    draw();
    const pixel=(x,y)=>Array.from(fenceLayer.getImageData(x,y,1,1).data);
    return {post:pixel(140,360),gap:pixel(260,430)};
  }
  const base=sample(clock), lit=sample(clock-400), restored=sample(clock);
  clearSpotlight();
  if (base.post[3]!==255 || lit.post[3]!==255 || lit.gap[3]!==0)
    throw Error('Fence lighting changed occlusion');
  if (base.post.join()===lit.post.join() || base.post.join()!==restored.post.join())
    throw Error('Fence did not follow the spotlight');
}

async function check(page,phone) {
  const view = phone ? 'phone' : 'wall';
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  if(baseline > 0) {
    const original = process.argv[baseline+1];
    await page.route('**/app.js',route=>route.fulfill({path:join(original,'app.js')}));
    await page.route('**/frame.js',route=>route.fulfill({path:join(original,'frame.js')}));
    await page.route('**/style.css',route=>route.fulfill({path:join(original,'style.css')}));
  }
  await page.goto(phone ? game.url : game.screen.replace('ws:', 'http:').replace('/screen','/'));
  await page.waitForFunction(oldClient => {
    if (!frame || !rules) return false;
    const sprites = oldClient ? [sage, ...Object.values(appearances).flatMap(Object.values).flat()] : [characters,arenaFence];
    return [background,attack,thrust,dustSheet,...sprites].every(image=>image.complete && image.naturalWidth);
  }, baseline > 0);
  // Profile normal lobby entry. Without --profile jump straight to battle to
  // also exercise late entry while the client may still be building its cache.
  if (profile) {
    await page.waitForTimeout(500);
    if (baseline<0) await page.waitForFunction(()=>lighting.frames.size===lastAppearanceRow+1);
  }
  const firstDrawMs=await page.evaluate(state=>{
    ws.onmessage=null;
    stopped=true;
    // Drive the animation on one clock, but sample the browser's actual frame intervals.
    window.measuredNow=performance.now.bind(performance);
    window.clock=0;
    performance.now=()=>clock;
    animation=-1;
    frame=null;
    const start=measuredNow();
    update(state);
    return Number((measuredNow()-start).toFixed(2));
  },replay(4,phone)[0]);
  captures[view+'FirstUpdateMs']=firstDrawMs;
  await page.waitForFunction(()=>canvas.width>0 && canvas.clientWidth>0);
  for(const count of [4,150]) {
    const states=replay(count,phone);
    const name=view+'-'+count;
    if(profile) {
      captures[name]=await benchmark(page,states);
      console.log(name,JSON.stringify(captures[name]));
    }
    await page.evaluate(states=>{
      frame=null;
      for(let i=0;i<=5;i++) {
        clock=i*100;
        update(states[i]);
      }
      clock+=75;
      draw();
    },states);
    await capture(page,name);
  }
  const state=still(phone);
  await page.evaluate(state=>{frame=null;clock=0;update(state);},state);
  await capture(page,view+'-still');
  await page.evaluate(state=>{
    const cues=['HU3','SU2','TU2'].map((kind,i)=>({
      ...state.players[i],owner:state.players[i].id,kind,start:2,until:[14,82,62][i]
    }));
    clock=100;
    update({...state,tick:2,cues});
    clock+=35;
    draw();
  },state);
  await capture(page,view+'-three');
  if(phone) {
    const box=await page.locator('#map').boundingBox();
    const clip={x:Math.ceil(box.x),y:Math.round(box.y+box.height/2-99),width:Math.floor(box.width),height:198};
    await page.screenshot({path:join(dir,'three-preview.png'),clip});
  }
  if (baseline < 0) console.log(view,await page.evaluate(checkPixels,state));
  // Same camera and time for all four appearances, deep into the expanded arena.
  for (const augment of ['hwasan','tang']) for (let hair=0;hair<4;hair++) {
    await page.evaluate(({state,augment,hair})=>{
      for (const p of state.players) {p.x+=315;p.y+=95;}
      Object.assign(state.players[0],{augment,hair,walkFrame:1});
      frame=null;clock=0;update(state);
      clock=100;
      update({...state,tick:2,cues:[{kind:'HU3',owner:1,x:1035,y:545,start:2,until:14}]});
      clock+=40;draw();
    },{state,augment,hair});
    if (phone) {
      const box=await page.locator('#map').boundingBox();
      const clip={x:Math.round(box.x+box.width/2-68),y:Math.round(box.y+box.height/2-99),width:136,height:198};
      await page.screenshot({path:join(dir,augment+'-'+hair+'.png'),clip});
    } else await capture(page,'wall-'+augment+'-'+hair);
  }
  if (baseline < 0) await page.evaluate(checkFence,still(phone));
  assert.deepEqual(errors,[]);
}

let browser;
try {
  await mkdir(dir,{recursive:true});
  browser = await chromium.launch({channel:process.env.BROWSER || 'chrome'});
  console.log(browser.version(),dir,'frameMs and drawMs are [median,p95,max]');
  for(const phone of [false,true]) {
    const page = await browser.newPage(phone ?
      {viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2} :
      {viewport:{width:1440,height:900}});
    await check(page,phone);
    await page.close();
  }
  if(profile) await writeFile(join(dir,'timing.json'),JSON.stringify(captures,null,2));
} finally {
  await browser?.close();
  game.close();
}
