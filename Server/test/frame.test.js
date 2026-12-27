import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { Match, RULES, nearby } from '../src/match.js';
import { cards, choices } from '../src/cards.js';
import { ultimate, prepare, damage } from '../src/effects.js';
import { serve } from '../src/server.js';
import { peer, ticket } from '../tools/peer.js';

const {encodeFrame, decodeFrame} = globalThis.battleFrame;

test('two impulse ticks coexist with sects, action bits, health and hair at 16 bytes per fighter',()=>{
  const players=Array.from({length:150},(_,i)=>({id:i+300,mode:'attack',knockback:i%4,
    augment:['','shaolin','hwasan','tang'][i>>2&3],hair:i>>4&3,actionMask:i%4,
    force:i%4,walkFrame:i%6,impact:i%16,hp:300}));
  const healthEvents=new Map(players.map(p=>[p.id,13]));
  const pack=motion=>encodeFrame({tick:12,alive:150,players,hits:[],swings:[],healthEvents},
    players[0],RULES,true,true,true,true,motion);
  for(const motion of [true,false]){
    const bytes=pack(motion);
    assert.equal(bytes.byteLength,19+16*150);
    const copy=decodeFrame(bytes,RULES,{},{},motion);
    for(const [i,p] of copy.players.entries()){
      const original=players[i];
      for (const key of ['augment','hair','impact','walkFrame','actionMask','force'])
        assert.equal(p[key]??0,original[key]);
      assert.equal(p.healthEvents,13);
      assert.equal(p.knockback??0,motion ? original.knockback : 0);
      if(!motion) assert.equal(new DataView(bytes).getUint16(19+i*16+8)>>8&15,
        RULES.augments.findIndex(a=>a.id===original.augment)+1);
    }
  }
  players[0].knockback=4;
  assert.throws(()=>pack(true),RangeError);
});

test('large phone views use one extra byte only for compact references to rows 15 and up',()=>{
  for (const count of [16,17,150]) {
    const players=Array.from({length:count},(_,i)=>({id:65535-i,mode:'guard',augment:'shaolin'}));
    const cues=players.map(p=>({kind:'S07',owner:p.id,start:6}));
    const input={tick:8,alive:count,players,hits:[],swings:[],cues};
    const bytes=encodeFrame(input,players[0],RULES);
    assert.equal(bytes.byteLength,19+count*(16+2)+(count>16 ? count-15 : 0));
    const copy=decodeFrame(bytes,RULES,{},{});
    assert.deepEqual(copy.cues,cues);
    assert.deepEqual(copy.feedback,[]);
    assert.equal(copy.kills,0);
    assert.equal(copy.stealthLeft,0);
  }
});

test('150-player frames preserve scent, compact effects, blink targets, walls, camera and feedback together',()=>{
  const players=Array.from({length:150},(_,i)=>({id:500+i,x:400,y:350,hp:250,mode:'attack',augment:'tang'}));
  Object.assign(players[0],{scentTarget:649,scentAge:18,scentMoving:true,fivePoisons:true});
  Object.assign(players[149],{scentTarget:515,scentAge:4,scentMoving:false,mountainMark:25});
  const cues=[
    {kind:'S09Eye',owner:515,start:89},{kind:'S12',owner:516,start:98,guards:4},
    {kind:'rebound',owner:630,start:99,x:400,y:350},{kind:'rebound',owner:631,start:89,x:800,y:305},
    {kind:'H07',owner:632,start:99,guards:1},{kind:'H07Parry',owner:633,start:92,guards:0,angle:25},
    {kind:'H12',owner:634,start:86,guards:6},{kind:'H12Hit',owner:635,start:92,guards:2,angle:135},
    {kind:'HU3',owner:636,start:95,x:444,y:333,cuts:[{id:0,x:500,y:222,target:649}]},
    {kind:'H14',owner:637,start:90},{kind:'S07Hit',owner:649,start:90}
  ];
  const walls=[{x:510,y:310,until:179,owner:645},{x:520,y:311,until:178}];
  const feedback=[{kind:'hit',tick:99,owner:649,target:644,value:4,x:450,y:360}];
  const gauge={power:4,timer:18,flags:2,target:635};
  const camera={target:644,manual:true,board:{counts:{hwasan:0,shaolin:0,tang:150},leaders:[[649,1,'tang']]}};
  const input={tick:100,alive:150,players,hits:[],swings:[],cues,walls,feedback,gauge,camera};
  const bytes=encodeFrame(input,{id:0,kills:3,stealthReady:112},RULES);
  const copy=decodeFrame(bytes,RULES,{spectating:true},{});
  const {frameHistory,protocol}=globalThis.battleFrame;
  const history=frameHistory(protocol), receiver=frameHistory(protocol);
  for (let i=0;i<2;i++) {
    const packet=encodeFrame({...input,history},{id:0,kills:3,stealthReady:112},RULES);
    assert.deepEqual(decodeFrame(packet,RULES,{spectating:true},{},true,receiver),{...copy,hazards:[]});
  }
  for (const i of [0,149]) for (const key of ['scentTarget','scentAge','scentMoving','fivePoisons','mountainMark'])
    assert.equal(copy.players[i][key],players[i][key],key);
  assert.deepEqual([copy.cues,copy.walls,copy.feedback,copy.gauge],[cues,walls,feedback,gauge]);
  assert.deepEqual([copy.watching,copy.manual,copy.board,copy.kills,copy.stealthLeft],[644,true,camera.board,3,12]);
});

test('sword lines encode a point and up to five blades in six bytes, even off camera',()=>{
  const self={id:1,mode:'attack',augment:'hwasan'};
  const pack=cues=>encodeFrame({tick:60,alive:1,players:[self],hits:[],swings:[],cues},self,RULES);
  const first={kind:'H03',x:2047,y:1023,angle:-180,guards:5,radius:145,start:57};
  const cues=[first,{...first,angle:0,radius:0,guards:1,start:60},
    {...first,angle:180,kind:'H06',radius:144,guards:0}];
  assert.equal(pack(cues).byteLength-pack([]).byteLength,6*cues.length);
  assert.deepEqual(decodeFrame(pack(cues),RULES,{},{}).cues,cues);
  for(const bad of [{guards:6},{angle:181},{start:56},{x:2048},{radius:150},{radius:54}])
    assert.throws(()=>pack([{...first,...bad}]),RangeError);
});

test('v2 and older clients keep the old wall, cue boundaries and following records',()=>{
  const {frameHistory}=globalThis.battleFrame;
  const self={id:99,mode:'attack',augment:'shaolin'};
  const cues=[{kind:'H08',owner:99,start:99},{kind:'H06',angle:0,x:1,y:1,start:100,radius:144,guards:0},
    {kind:'S09Eye',owner:99,start:63},{kind:'S07Hit',owner:99,start:99}];
  const w={x:1152,y:817,owner:99,until:180};
  for(const key of ['arena-studio-motion-v2','arena-studio-motion-v1','arena-health-v1']){
    const motion=globalThis.battleFrame.hasMotion(key);
    const packet=encodeFrame({tick:100,alive:1,players:[self],hits:[],swings:[],cues,walls:[w],
      legacy:true,history:frameHistory(key),skillCasts:[1,2]},self,RULES,true,true,true,true,motion);
    const view=decodeFrame(packet,RULES,{},{},motion,frameHistory(key),true);
    assert.deepEqual(view.cues,[cues.at(-1)]);
    assert.deepEqual(view.walls,[{x:1152,y:817,until:160,...(motion&&{owner:self.id})}]);
    assert.deepEqual(view.skillCasts,[1,2]);
  }
});

test('H14 reuses the private stealth byte for the remaining slash cooldown',()=>{
  const state={tick:90,alive:1,players:[],hits:[],swings:[]};
  for(const left of [0,1,80]){
    const data=encodeFrame(state,{id:1,seq:1,whirlReady:90+left},RULES);
    const result=decodeFrame(data,RULES,{cards:'H03 H06 H07 H10 H14'.split(' ')},{});
    assert.equal(result.whirlLeft,left);
    assert.equal(result.stealthLeft,0);
    assert.equal(data.byteLength,left?21:19);
  }
});

test('wall landing identifies only a visible caster on the new protocol without extra bytes',()=>{
  const players=Array.from({length:16},(_,i)=>({id:300+i,mode:'attack',augment:'shaolin'}));
  const coords={x:1440,y:900,until:179};
  for (const owner of [300,315,500]) for(const motion of [true,false]){
    const bytes=encodeFrame({tick:100,alive:16,players,swings:[],hits:[],walls:[{...coords,owner}]},
      players[0],RULES,true,true,true,true,motion);
    assert.equal(bytes.byteLength,19+16*16+4);
    const result=decodeFrame(bytes,RULES,{},{},motion);
    assert.deepEqual(result.walls,[motion && owner!==500 ? {...coords,owner} : coords]);
  }
});

test('v2 preserves rows by ID across skipped updates, changing views and fresh connections',()=>{
  const {frameHistory,protocol}=globalThis.battleFrame;
  const players=Array.from({length:150},(_,i)=>({id:i===149 ? 65535 : i===148 ? 255 : i+1,
    x:400+i,y:300,hp:300,mode:'attack',augment:'tang',hair:i%4,walkFrame:0,online:true}));
  const names=Object.fromEntries(players.map(p=>[p.id,'현자'+p.id]));
  const self={id:1,seq:123456};
  const state={tick:10,alive:150,players,hits:[],swings:[],hazards:[],targets:players.map(p=>p.id)};
  const sender=frameHistory(protocol), receiver=frameHistory(protocol);
  function check(input, tx=sender, rx=receiver) {
    const packet=encodeFrame({...input,history:tx},self,RULES);
    // Exercise both browser ArrayBuffers and Node buffers with a nonzero byte offset.
    const data=Buffer.alloc(packet.byteLength+7);
    data.set(packet,7);
    const got=decodeFrame(data.subarray(7),RULES,{},names,true,rx);
    const expected=decodeFrame(encodeFrame(input,self,RULES),RULES,
      {targets:input.targets,hazards:input.hazards},names);
    assert.deepEqual(got,expected);
    return packet.byteLength;
  }
  const first=check(state);
  assert.ok(check(state)<first/4);
  state.tick+=8;
  players.reverse();
  Object.assign(players[0],{hp:32,online:false,mode:'guard',reach:43,width:21,
    shield:31,hidden:true,stunUntil:45,impact:15,scentTarget:1,scentMoving:true,scentAge:18,
    x:1000,y:888,poisonStage:5,poisonAge:4,poisonStrong:true,knockback:3,walkFrame:5});
  state.cues=[{kind:'S07',owner:1,start:17}];
  state.healthEvents=new Map([[65535,15]]);
  state.targets=[65535,255,1];
  check(state);
  check({...state,players:[],targets:[],cues:[]});
  check({...state,players:players.slice(-4),targets:[1,255,65535]});
  const delta=check(state);
  assert.ok(check(state,frameHistory(protocol),frameHistory(protocol))>delta);
  assert.throws(()=>check({...state,targets:[65536]}),RangeError);
  assert.equal(frameHistory('arena-studio-motion-v1'),null);
});

test('v2 warnings preserve precise geometry, first appearance, reuse and removal',()=>{
  const {frameHistory,protocol}=globalThis.battleFrame;
  const history=frameHistory(protocol), receiver=frameHistory(protocol);
  const start=98765;
  const rock={id:70000,batch:69851,start,due:start+30,kind:'rock',radius:36,x:-3.123,y:910.333};
  const arrow={id:70001,batch:70001,start,due:start+20,kind:'arrow',radius:14,
    x:127.1,y:789.3,endX:0,endY:611.22,travel:Math.PI};
  function check(hazards) {
    const packet=encodeFrame({tick:start,alive:2,players:[],hits:[],swings:[],history,hazards},{id:0},RULES);
    const data=packet.buffer.slice(packet.byteOffset,packet.byteOffset+packet.byteLength);
    assert.deepEqual(decodeFrame(data,RULES,{}, {},true,receiver).hazards,hazards);
    return packet.byteLength;
  }
  const empty=check([]);
  assert.equal(check([rock,arrow]),empty+27+51);
  assert.equal(check([rock,arrow]),empty);
  check([rock]);
  check([arrow]);
  assert.equal(check([]),empty);
});

test('a phone negotiates motion and reconnects on the legacy health protocol',async t=>{
  const game=await serve({port:0,screenPort:0});
  t.after(game.close);
  const cookie=await ticket(game.url);
  const {protocol,protocols,healthProtocol}=globalThis.battleFrame;
  assert.equal(protocols[0],'arena-health-v1'); // an older server echoes the first proposal
  const {hasStudio,hasMotion}=globalThis.battleFrame;
  for(const [offer,expected,studio,motion] of [[protocols,protocol,true,true],
    [[healthProtocol,'arena-studio-motion-v2'],'arena-studio-motion-v2',true,true],
    [[healthProtocol,'arena-studio-motion-v1'],'arena-studio-motion-v1',true,true],
    ['arena-studio-v1','arena-studio-v1',true,false],['arena-motion-v1','arena-motion-v1',false,true],
    [healthProtocol,healthProtocol,false,false],[protocols,protocol,true,true]]){
    const client=peer(game.url,cookie,offer);
    await client.ready;
    assert.equal(client.ws.protocol,expected);
    assert.equal(hasStudio(client.ws.protocol),studio);
    assert.equal(hasMotion(client.ws.protocol),motion);
    const state=await client.until(s=>s.type==='state');
    assert.equal(state.phase,'waiting');
    await client.close();
  }
});

test('health flags share the HP word without affecting poison, legacy phones or frame size',()=>{
  const players=Array.from({length:150},(_,i)=>({id:i+1,hp:i ? 300 : 511,mode:'attack',
    impact:10,poisonStrong:true,poisonStage:5,poisonAge:5}));
  const healthEvents=new Map(players.map(p=>[p.id,p.id%16]));
  const pack=flags=>encodeFrame({tick:3,alive:150,players,hits:[],swings:[],healthEvents:flags},players[0],RULES);
  const data=pack(healthEvents),legacy=pack();
  assert.equal(data.byteLength,legacy.byteLength);
  assert.equal(decodeFrame(legacy,RULES,{},{}).players[0].healthEvents,undefined);
  for(const p of decodeFrame(data,RULES,{},{}).players){
    assert.equal(p.hp,players[p.id-1].hp);
    assert.equal(p.healthEvents,p.id%16);
    assert.equal(p.poisonAge,5);
    assert.equal(p.impact,10);
  }
  healthEvents.set(1,16);
  assert.throws(()=>pack(healthEvents),RangeError);
  healthEvents.clear();
  players[0].hp=512;
  assert.throws(()=>pack(healthEvents),RangeError);
});

test('the server counts actual losses by tick before phone history clipping',()=>{
  const m=new Match(), victim=m.join(), foe=m.join();
  Object.assign(victim,{x:400,y:300,mode:'attack',ready:100,augment:'shaolin'});
  Object.assign(foe,{x:800,y:300,mode:'attack',ready:100,augment:'shaolin'});
  const strike=(...values)=>{
    for(const value of values) foe.extra.push([foe,victim,value]);
    m.step();
    return m.healthEvents.get(victim.id);
  };
  assert.equal(strike(59),0);
  assert.equal(strike(30),0);
  assert.equal(strike(15,15,15,15),1);
  assert.equal(strike(),4);
  assert.equal(strike(),0);
  victim.cards=['S10'];
  victim.recover=10;
  assert.equal(strike(60),3);
  assert.equal(strike(),12);
});

test('rebound follows only the focus, then carries a fixed 11/10-bit impact point',()=>{
  const m=new Match();
  const monk=Object.assign(m.join(),{x:560,y:440,augment:'shaolin',mode:'guard',ready:999,
    cards:'S02 S06 S08 S10 S13 SU1'.split(' ')});
  const other=Object.assign(m.join(),{x:800,y:450,augment:'tang',ready:999});
  for(let age=0;age<=13;age++){
    m.step();
    const state=m.snapshot();
    assert.deepEqual(nearby(state,other).cues,[]);
    for(const self of [monk,{watching:monk.id,id:0}]){
      const view=nearby(state,self);
      assert.equal(view.cues.length,age<13?1:0);
      const pack=cues=>encodeFrame({...view,cues},self,RULES);
      const data=pack(view.cues);
      assert.equal(data.byteLength-pack([]).byteLength,age<5?2:age<13?5:0);
      assert.deepEqual(decodeFrame(data,RULES,{},{}).cues,view.cues);
      if(age===5){
        const max={...view.cues[0],x:2047,y:1023};
        assert.deepEqual(decodeFrame(pack([max]),RULES,{},{}).cues,[max]);
        for(const bad of [{x:2048},{y:1024},{owner:999},{start:-10},{start:10}])
          assert.throws(()=>pack([{...max,...bad}]),RangeError);
      }
    }
  }
});

test('environmental arrows and rocks share the existing two hit type bits',()=>{
  const m=new Match(), a=m.join();
  const hits=['arrow','rock'].map((kind,i)=>({id:i+1,tick:19,from:0,to:a.id,kind,damage:i?20:13,hp:i?267:287}));
  const pack=hits=>encodeFrame({...m.snapshot(),tick:20,hits},a,RULES);
  assert.equal(pack(hits).byteLength-pack([]).byteLength,26);
  assert.deepEqual(decodeFrame(pack(hits),RULES,{},{}).hits,hits);
});

test('Shaolin cue bounds, shield levels and frozen poses round trip without other rows',()=>{
  const players=Array.from({length:16},(_,i)=>({id:300+i,mode:'guard',augment:'shaolin'}));
  const actor=players[15], owner=actor.id;
  const pack=cues=>encodeFrame({tick:100,alive:16,players,hits:[],swings:[],cues},actor,RULES);
  const body=[{kind:'S09',owner,start:61},{kind:'S09Eye',owner,start:61},{kind:'H08',owner,start:85},
    ...[1,2,3,4].map(guards=>({kind:'S12',owner,guards,start:41}))];
  const point={x:2047,y:1023};
  const fixed=[{kind:'S13',start:78,...point},{kind:'S15',start:87,pose:17,right:true,...point},
    ...[-1,0,1].map(angle=>({kind:'wallImpact',angle,start:92,...point})),
    ...[-1,0,1].map(angle=>({kind:'S11',angle,start:83,...point}))];
  const cues=[...body,...fixed];
  assert.equal(pack(cues).byteLength-pack([]).byteLength,2*body.length+5*fixed.length);
  assert.deepEqual(decodeFrame(pack(cues),RULES,{},{}).cues,cues);
  for(const c of cues)assert.throws(()=>pack([{...c,start:c.start-1}]),RangeError);
  for(const c of [{...body[3],guards:5},{...body[0],owner:0},{...fixed[1],pose:18},
    {...fixed[0],x:2048},{...fixed[0],y:1024},{...fixed[2],angle:-2}])assert.throws(()=>pack([c]),RangeError);
});

test('a crowded phone shows nearby Shaolin effects and independent taunt targets',()=>{
  const m=new Match({fullRoster:true});
  m.fillWithBots(150);
  m.players.forEach((p,i)=>Object.assign(p,{x:500+i,y:450,augment:'shaolin'}));
  const state=m.snapshot(), focus=state.players[0], far=state.players[149];
  state.cues=state.players.map(p=>({kind:'S13',owner:p.id,start:0,x:p.x,y:p.y}));
  state.cues.push({kind:'S09Eye',owner:focus.id,start:0},{kind:'S09',owner:far.id,start:0},
    {kind:'S11',owner:far.id,target:focus.id,x:500,y:450,start:0,angle:0});
  for(const self of [focus,{watching:focus.id}]){
    const view=nearby(state,self);
    assert.equal(view.players.length,13);
    assert.equal(view.cues.filter(c=>c.kind==='S13').length,87);
    assert.deepEqual(view.cues.slice(-2).map(c=>c.kind),['S09Eye','S11']);
    assert.ok(!view.cues.some(c=>c.kind==='S09'));
  }
});

test('Hwasan cuts share the nine aim bits without growing any of 150 player rows',()=>{
  const players=Array.from({length:150},(_,i)=>({
    id:i+1, mode:'attack', augment:'hwasan', aim:-1, walkFrame:i%6, hair:i%4, stunUntil:163,
    cut:{tick:100-i%2,ticks:1+(i>>2)%8,right:!!(i&2)}
  }));
  Object.assign(players[149],{augment:'shaolin',aim:359,cut:undefined});
  const pack=()=>encodeFrame({tick:100,alive:150,players,hits:[],swings:[]},players[0],RULES);
  const data=pack();
  assert.equal(data.byteLength,19+150*16);
  const view=decodeFrame(data,RULES,{},{}).players;
  for(const [i,p] of players.entries())
    for(const key of Object.keys(p))assert.deepEqual(view[i][key],p[key]);
  for(const cut of [{tick:98,ticks:4},{tick:101,ticks:4},{tick:99,ticks:9},{tick:99,ticks:0}]){
    players[0].cut=cut;
    assert.throws(pack,RangeError);
  }
});

test('quick fists and pulls fit the original 13 bytes even for 150 fighters',()=>{
  const self={id:1,seq:0};
  const state={tick:42,alive:150,players:[],hits:[],swings:[]};
  const size=encodeFrame(state,self,RULES).byteLength;
  state.swings=Array.from({length:150},(_,i)=>({from:i+1,tick:41,thrust:true,x:850,y:505,
    angle:-86.2,width:i===1?409.5:108,reach:i===0?204.7:151.2,...(i%3 ? {pull:i%3===1?155:95} : {quick:true})}));
  const bytes=encodeFrame(state,self,RULES);
  assert.equal(bytes.byteLength,size+150*13);
  assert.deepEqual(decodeFrame(bytes,RULES,{},{}).swings,state.swings);
  for(const invalid of [{width:409.6},{pull:160},{pull:94},{reach:204.8}]){
    Object.assign(state.swings[0],{pull:95},invalid);
    assert.throws(()=>encodeFrame(state,self,RULES),RangeError);
  }
});

test('owner casts use two bits each and leave the existing frame intact when absent', () => {
  const self = {id:12, seq:7, kills:149, stealthReady:300};
  const state = {tick:100, alive:1, players:[], hits:[], swings:[
    {from:12,tick:99,x:12,y:21,angle:12,thrust:true}
  ], feedback:[{kind:'H07',tick:99,owner:12,target:0,x:40,y:33,value:1}],
    gauge:{power:31,timer:63,flags:31,target:65535}};
  const base = encodeFrame(state,self,RULES);
  const original = decodeFrame(base,RULES,{},{});
  assert.deepEqual(original.skillCasts,[]);
  for (const count of [0,1,2,3,4,5,254,255]) {
    const skillCasts = Array.from({length:count},(_,i)=>[0,0,3,1,2][i%5]);
    const data = encodeFrame({...state,skillCasts},self,RULES);
    assert.equal(data.byteLength-base.byteLength,count ? 1+Math.ceil(count/4) : 0);
    assert.deepEqual(decodeFrame(Buffer.from(data),RULES,{},{}),{...original,skillCasts});
    if (!count) assert.deepEqual(data,base);
  }
  const empty = {tick:1,alive:1,players:[],hits:[],swings:[]};
  const first = encodeFrame({...empty,skillCasts:[0]}, {id:1},RULES);
  assert.equal(first.byteLength,21);
  assert.deepEqual(decodeFrame(first,RULES,{},{}).skillCasts,[0]);
  for (const skillCasts of [[4],[-1],Array(256).fill(1)])
    assert.throws(()=>encodeFrame({...state,skillCasts},self,RULES),RangeError);
});

test('H15 freezes all 48 poses in four bytes even across the count escape',()=>{
  assert.ok(RULES.width<=2047 && RULES.height<=1023);
  const self={id:4,seq:1,kills:8};
  const feedback=[{kind:'H15',tick:99,owner:4,target:0,x:15,y:22,value:0}];
  for(const n of [0,1,150,254,255,256,2400]){
    const images=Array.from({length:n},(_,i)=>({x:i%2?0:RULES.width,y:i%2?RULES.height:0,
      hair:Math.floor(i/12)%4,walkFrame:Math.floor(i/2)%6,right:!!(i%2),until:116-i%16}));
    const bytes=encodeFrame({tick:100,alive:1,players:[],hits:[],swings:[],images,feedback},self,RULES);
    assert.equal(bytes.byteLength,19+4*n+(n>=255?2:0)+2+9);
    const result=decodeFrame(bytes,RULES,{},{});
    assert.deepEqual(result.images,images);
    assert.deepEqual(result.feedback,feedback);
    assert.equal(result.kills,8);
  }
});

test('immunity and full blocks share the 13-byte hit row without changing HP or hazard kinds',()=>{
  const state={tick:100,alive:2,players:[],swings:[],hits:[]};
  const self={id:1};
  const header=encodeFrame(state,self,RULES).byteLength;
  const blocked={id:1,tick:99,from:65535,to:1,damage:0,hp:511};
  state.hits=[blocked,{...blocked,id:2,tick:40,miss:true},{...blocked,id:3,tick:100,from:0,kind:'arrow',miss:true},
    {...blocked,id:4,tick:100,damage:11,hp:500}];
  const bytes=encodeFrame(state,self,RULES);
  assert.equal(bytes.byteLength,header+13*state.hits.length);
  assert.deepEqual(decodeFrame(bytes,RULES,{},{}).hits,state.hits);
});

test('phone feedback keeps all 64 kinds, both ticks and full ID ranges in nine bytes per event', () => {
  const kinds = [...cards.map(c=>c.id),'hit','kill','stack','poison','guard','charge','mark','counter','heal','evade'];
  assert.equal(new Set(kinds).size,64);
  assert.ok(RULES.width <= 4095 && RULES.height <= 4095);
  const feedback = kinds.map((kind,i)=>({
    kind, tick:100-(i%2), owner:i ? 65535 : 0, target:i ? 300+i : 65535,
    x:i ? 4095-i : 4095, y:i ? 4095 : 0, value:i ? 511 : 0
  }));
  const self = {id:300,seq:10,kills:149,stealthReady:300};
  const state = {tick:100,alive:1,players:[],hits:[],swings:[],images:[{x:55,y:65,hair:1,walkFrame:2,right:true,until:116}]};
  const base = encodeFrame(state,self,RULES).byteLength;
  for (const gauge of [undefined,{power:0,timer:0,flags:0,target:0},{power:31,timer:63,flags:31,target:65535}]) {
    for (const rows of [[], feedback]) {
      const data = encodeFrame({...state,gauge,feedback:rows},self,RULES);
      assert.equal(data.byteLength, base + rows.length*9 + (gauge ? 4 : 0));
      const view = decodeFrame(Buffer.from(data),RULES,{},{});
      assert.deepEqual(view.feedback,rows);
      assert.deepEqual(view.gauge,gauge);
      assert.deepEqual(view.images,state.images);
      assert.equal(view.kills,149);
      assert.equal(view.stealthLeft,200);
    }
  }
});

test('feedback and gauge preserve the optional kill and stealth bytes through state changes', () => {
  const state = {tick:90,alive:1,players:[],hits:[],swings:[]};
  const row = {tick:89,owner:1,target:0,kind:'guard',x:0,y:901,value:256};
  const gauge = {power:12,timer:32,flags:9,target:541};
  for (const kills of [0,149]) for (const left of [0,200]) {
    const self = {id:1,kills,stealthReady:90+left};
    for (const effect of [{feedback:[row]}, {gauge,feedback:[]}, {feedback:[row],gauge}, {feedback:[]}]) {
      const data = encodeFrame({...state,...effect},self,RULES);
      const view = decodeFrame(data,RULES,{},{});
      assert.deepEqual(view.feedback,effect.feedback);
      assert.deepEqual(view.gauge,effect.gauge);
      assert.equal(view.kills,kills);
      assert.equal(view.stealthLeft,left);
      if (!effect.feedback?.length && !effect.gauge) assert.equal(data.byteLength,19+(left ? 2 : kills ? 1 : 0));
    }
  }
});

test('H09 uses two bits per fighter and blade without growing a 150-player frame',()=>{
  const m=new Match({fullRoster:true});
  m.fillWithBots(300);
  const state=m.snapshot();
  const plain=state.players.map(p=>({...p,shield:31,reach:204.7,width:204.7,hidden:true,impact:10}));
  const blades=plain.map((p,i)=>({from:p.id,x:123,y:456,tick:state.tick,angle:-45,
    reach:72,width:1638.3,strong:true,...(i%4===0&&{followUp:true})}));
  const size=encodeFrame({...state,players:plain,swings:blades},m.players[0],RULES).byteLength;
  state.players=plain.map((p,i)=>({...p,augment:RULES.augments[i%3].id,actionMask:i%4,force:i%4}));
  state.swings=blades.map((s,i)=>i%4?{...s,force:4-i%4}:s);
  const bytes=encodeFrame(state,m.players[0],RULES);
  assert.equal(state.players.length,150);
  assert.equal(bytes.byteLength,size);
  const view=decodeFrame(bytes,RULES,{},{});
  assert.deepEqual(view.swings,state.swings);
  for(const [i,p] of view.players.entries()){
    assert.equal(p.force??0,i%4);
    assert.equal(p.actionMask??0,i%4);
    for(const key of ['augment','impact','hidden','shield','width','reach'])
      assert.equal(p[key],state.players[i][key]);
  }
});

test('Sword Veil and Whirlwind Sword use two bytes each plus four per parry at index 15',()=>{
  const m=new Match();
  for(let i=0;i<16;i++)m.join({id:300+i});
  const self=m.players[15], owner=self.id;
  const state={...m.snapshot(),tick:50};
  const cues=[{kind:'H07',owner,start:8,guards:0},
    ...[-180,0,179.99].map((angle,i)=>({kind:'H07Parry',owner,start:35,guards:2-i,angle}))];
  const normal={kind:'HU2',start:45,x:450,y:350,owner,target:300,angle:-32};
  const whirl={kind:'H14',owner,start:31};
  state.cues=[normal,...cues,whirl,normal];
  const data=encodeFrame(state,self,RULES);
  assert.equal(data.byteLength,19+16*16+24+2+3*4+2);
  assert.deepEqual(decodeFrame(data,RULES,{},{}).cues,state.cues);
  for(const invalid of [{...whirl,owner:0},{...whirl,start:51},{...whirl,start:-206}])
    assert.throws(()=>encodeFrame({...state,cues:[invalid]},self,RULES),RangeError);
  const full={...state,cues:Array(255).fill(cues[0])};
  assert.equal(decodeFrame(encodeFrame(full,self,RULES),RULES,{},{}).cues.length,255);
  const extended=[...full.cues,normal];
  assert.deepEqual(decodeFrame(encodeFrame({...full,cues:extended},self,RULES),RULES,{},{}).cues,extended);
});

test('Diamond Body uses two bytes and replaces guard with the latest confirmed hit',()=>{
  const m=new Match();
  const p=Object.assign(m.join(),{x:500,y:400,mode:'guard',augment:'shaolin',ready:999,
    cards:'S02 S06 S07 S11 S13 SU1'.split(' ')});
  const q=Object.assign(m.join(),{x:550,y:400,mode:'guard',augment:'shaolin',ready:999});
  m.step();
  const check=expected=>{
    const state=m.snapshot();
    assert.deepEqual(state.cues,expected);
    for(const self of [p,q,{watching:q.id}]){
      const view=nearby(state,self);
      const bytes=encodeFrame(view,self,RULES);
      assert.equal(bytes.byteLength-encodeFrame({...view,cues:[]},self,RULES).byteLength,2*expected.length);
      assert.deepEqual(decodeFrame(bytes,RULES,{},{}).cues,expected);
    }
  };
  const guard=[{kind:'S07',owner:p.id,start:1}];
  check(guard);
  damage([null,p,10,'rock'],m.players);
  check(guard);
  assert.equal(damage([q,p,10],m.players),0);
  const hit=[{kind:'S07Hit',owner:p.id,start:1}];
  check(hit);
  m.tick=p.now=2;
  assert.equal(damage([q,p,10],m.players),0);
  hit[0].start=2;
  check(hit);
  m.tick=22;
  check(hit);
  m.tick=23;
  check([]);
});

test('Diamond Body fades only on timeout and cancels immediately on mode change',()=>{
  const m=new Match();
  const p=Object.assign(m.join(),{x:500,y:400,mode:'guard',augment:'shaolin',ready:999,
    cards:'S02 S06 S07 S11 S13 SU1'.split(' ')});
  Object.assign(m.join(),{x:550,y:400,mode:'guard',augment:'shaolin',ready:999});
  m.step();
  const guard=[{kind:'S07',owner:p.id,start:1}];
  for(const tick of [20,21,28]){
    m.tick=tick;
    assert.deepEqual(m.snapshot().cues,guard);
  }
  m.tick=29;
  assert.deepEqual(m.snapshot().cues,[]);
  m.tick=180;
  m.choose(p,{type:'choose',mode:'attack',seq:1});
  m.tick=200;
  m.choose(p,{type:'choose',mode:'guard',seq:2});
  m.step();
  assert.equal(m.snapshot().cues[0].start,201);
  m.tick=220;
  m.choose(p,{type:'choose',mode:'attack',seq:3});
  assert.deepEqual(m.snapshot().cues,[]);
});

test('Diamond Body sends only visible monks in a full room',()=>{
  const m=new Match({fullRoster:true});
  while(m.canJoin) Object.assign(m.join(),{x:500,y:400,mode:'guard',augment:'shaolin',ready:999,
    cards:'S02 S06 S07 S11 S13 SU1'.split(' ')});
  m.step();
  const state=m.snapshot(), self=m.players.at(-1);
  assert.equal(state.cues.length,150);
  const view=nearby(state,self);
  assert.equal(view.cues.length,13);
  const data=encodeFrame(view,self,RULES);
  assert.equal(data.byteLength-encodeFrame({...view,cues:[]},self,RULES).byteLength,26);
  assert.deepEqual(decodeFrame(data,RULES,{},{}).cues,view.cues);
});

test('all 13 visible whirlwinds survive the feedback cap, follow the camera and expire independently',()=>{
  const m=new Match({fullRoster:true});
  while(m.canJoin) Object.assign(m.join(),{x:1200,y:800,augment:'shaolin',mode:'guard',ready:999});
  const group=m.players.slice(0,14), [caster,other]=group;
  for(const [i,p] of group.entries()) Object.assign(p,{x:450+i*2,y:400,mode:'evade',augment:'hwasan',
    cards:'H02 H04 H07 H11 H14 HU3'.split(' ')});
  m.step();
  const state=m.snapshot();
  const local=nearby(state,caster);
  const roundTrip=view=>decodeFrame(encodeFrame(view,caster,RULES),RULES,{},{}).cues;
  assert.equal(state.cues.length,14);
  assert.equal(local.feedback.filter(e=>e.owner===caster.id&&e.kind==='H14').length,4);
  assert.equal(local.cues.length,13);
  assert.deepEqual(roundTrip(local),local.players.map(p=>({kind:'H14',owner:p.id,start:1})).sort((a,b)=>a.owner-b.owner));
  assert.equal(encodeFrame(local,caster,RULES).byteLength-encodeFrame({...local,cues:[]},caster,RULES).byteLength,26);
  assert.deepEqual(roundTrip(nearby(state,{watching:caster.id})),local.cues);
  assert.deepEqual(roundTrip(nearby(state,{watching:m.players.at(-1).id})),[]);
  for(let i=0;i<6;i++)m.step();
  caster.mode='attack'; // A retry at tick 8 cannot bypass the cooldown.
  m.choose(caster,{type:'choose',mode:'evade',seq:caster.seq+1});
  m.step();
  const whirls=()=>m.snapshot().cues.filter(c=>c.kind==='H14');
  assert.deepEqual(whirls().filter(c=>c.owner===caster.id),[{kind:'H14',owner:caster.id,start:1}]);
  assert.equal(whirls().find(c=>c.owner===other.id).start,1);
  for(let i=0;i<13;i++)m.step();
  assert.equal(m.tick,21);
  assert.deepEqual(whirls(),[]);
});

test('Sword Veil parries survive the hit cap and follow the spectator camera',()=>{
  const m=new Match({fullRoster:true});
  m.fillWithBots(300);
  const [p,q,far]=m.players;
  Object.assign(p,{x:420,y:410,augment:'hwasan',mode:'guard',cards:['H02','H04','H07','H10','H15','HU1']});
  Object.assign(q,{x:420,y:370});
  Object.assign(far,{x:1200,y:400});
  for(const f of m.players){f.ready=100;f.stunUntil=0;}
  for(let i=0;i<4;i++)q.extra.push([q,p,10]);
  m.step();
  const state=m.snapshot();
  const local=nearby(state,p);
  assert.equal(local.hits.length,3);
  const check=view=>decodeFrame(encodeFrame(view,p,RULES),RULES,{},{}).cues.filter(c=>c.owner===p.id);
  assert.deepEqual(check(local).map(c=>c.kind),['H07','H07Parry','H07Parry','H07Parry']);
  assert.equal(check(local)[1].angle,-90);
  assert.deepEqual(check(nearby(state,{watching:p.id})),check(local));
  assert.deepEqual(check(nearby(state,{watching:far.id})),[]);
});

test('H12 uses two bytes for the ring and three per hit without clipping age, direction or owner',()=>{
  const m=new Match();
  for(let i=0;i<16;i++)m.join({id:300+i});
  const self=m.players[15], owner=self.id;
  const state={...m.snapshot(),tick:70};
  const cues=[{kind:'H12',owner,start:14,guards:8},
    {kind:'H12Hit',owner,start:55,guards:7,angle:-180},
    {kind:'H12Hit',owner,start:55,guards:0,angle:180},
    {kind:'H12',owner:m.players[0].id,start:70,guards:1}];
  const data=encodeFrame({...state,cues},self,RULES);
  assert.equal(data.byteLength,encodeFrame(state,self,RULES).byteLength+10);
  assert.deepEqual(decodeFrame(data,RULES,{},{}).cues,cues);
  for(const bad of [{...cues[0],guards:9},{...cues[1],start:54},{...cues[2],owner:0}])
    assert.throws(()=>encodeFrame({...state,cues:[bad]},self,RULES),RangeError);
});

test('H12 follows visible neighbours and spectator changes in a full arena',()=>{
  const m=new Match({fullRoster:true});
  m.fillWithBots(300);
  const [p,q,far]=m.players;
  for(const f of m.players){f.ready=100;f.stunUntil=0;f.x=1100;f.y=450;}
  Object.assign(p,{x:420,y:410,augment:'hwasan',mode:'guard',cards:'H02 H04 H09 H12 H15 HU1'.split(' ')});
  Object.assign(q,{x:420,y:370});
  q.extra.push([q,p,5],[q,p,5]);
  m.step();
  const state=m.snapshot();
  const check=self=>decodeFrame(encodeFrame(nearby(state,self),self,RULES),RULES,{},{}).cues
    .filter(c=>c.owner===p.id).map(c=>[c.kind,c.guards]);
  const expected=[['H12',2],['H12Hit',5],['H12Hit',2]];
  assert.deepEqual(check(p),expected);
  assert.deepEqual(check(q),expected);
  assert.deepEqual(check({watching:q.id}),expected);
  assert.deepEqual(check({watching:far.id}),[]);
});

test('personal kills use zero or one byte after the last effect, through a full 150-player sweep', () => {
  const self = {id:4, seq:2};
  const state = {tick:90, alive:1, players:[], hits:[], swings:[], images:[{x:520,y:310,hair:0,walkFrame:0,right:false,until:91}]};
  for (const kills of [0, 1, RULES.capacity-1]) {
    const data = encodeFrame(state,{...self,kills},RULES);
    const view = decodeFrame(data,RULES,{},{});
    assert.equal(data.byteLength,19+4+(kills ? 1 : 0));
    assert.equal(view.kills,kills);
    assert.deepEqual(view.images,state.images);
  }
});

test('personal stealth cooldown shares the optional tail with kills', () => {
  const state = {tick:90, alive:1, players:[], hits:[], swings:[]};
  for (const kills of [0,149]) for (const left of [0,1,200]) {
    const data = encodeFrame(state,{id:1,seq:1,kills,stealthReady:90+left},RULES);
    const view = decodeFrame(data,RULES,{},{});
    assert.equal(view.stealthLeft,left);
    assert.equal(view.kills,kills);
    assert.equal(data.byteLength,19+(left ? 2 : kills ? 1 : 0));
  }
});

test('two impact ticks preserve all 16 player bytes, including no-card defaults', () => {
  const players = [];
  for (const previous of [0,1,2]) for (const current of [0,1,2]) {
    for (const cards of [false,true]) players.push({
      id:players.length+1, mode:'evade', impact:previous*4+current,
      ...(cards ? {reach:204.7,width:204.7,hidden:true,shield:31} : {})
    });
  }
  const data = encodeFrame({tick:90,alive:18,players,hits:[],swings:[]},players[0],RULES);
  assert.equal(data.byteLength,19+16*players.length);
  const result = decodeFrame(data,RULES,{},{}).players;
  for (const [i,p] of players.entries())
    for (const key of ['impact','reach','width','shield','hidden']) assert.equal(result[i][key],p[key]);
});

test('a frame preserves a signed windup and completed swing after 255, 256 or 300 hits', () => {
  const self = {id:403,seq:44};
  const swings = Array.from({length:150},(_,i)=>[
    {from:i+300,tick:102,x:432,y:127,angle:-168.93},
    {from:i+300,tick:97,x:200,y:420,angle:180}
  ]).flat();
  for (const count of [255,256,300]) {
    const hits = Array.from({length:count}, (_,i) =>
      ({id:i+1,from:2,to:self.id,tick:97,damage:1,hp:300-i-1}));
    const frame = encodeFrame({tick:100,alive:16,players:[],hits,swings},self,RULES);
    const result = decodeFrame(frame,RULES,{},{});
    assert.deepEqual(result.hits,hits);
    assert.deepEqual(result.swings,swings);
  }
});

test('plum blades survive a skipped update and round-trip in 13 bytes each', () => {
  const m = new Match({random:()=>.5});
  const p = Object.assign(m.join(),{x:440,y:350,augment:'hwasan',count:3,
    cards:'H02 H04 H09 H10 H15 HU1'.split(' ')});
  Object.assign(m.join(),{x:490,y:350,augment:'shaolin',ready:100});
  const damage = [];
  for (let i=0; i<5; i++) {
    m.step();
    damage.push(...m.tickHits.map(h=>h.damage));
  }
  assert.deepEqual(damage,[6,13,6]);
  const local = nearby(m.snapshot(),p);
  assert.deepEqual(local.swings.map(s=>[s.tick,!!s.strong,!!s.followUp]),
    [[1,false,false],[3,true,true],[5,false,true]]);
  const data = encodeFrame(local,p,RULES);
  assert.equal(data.byteLength - encodeFrame({...local,swings:[]},p,RULES).byteLength,3*13);
  assert.deepEqual(decodeFrame(data,RULES,{},{}).swings,local.swings);
  m.step();
  m.step();
  // The completed triple primes the next strike. Its first blade has now expired.
  assert.deepEqual(m.snapshot().swings.map(s=>[s.tick,!!s.strong]),[[3,true],[5,false],[7,true]]);
});

test('the warning and the committed swing survive encoding and a skipped update', () => {
  const m = new Match();
  const a = m.join(), b = m.join();
  Object.assign(a,{x:400,ready:0,augment:'hwasan'});
  Object.assign(b,{x:430,augment:'shaolin',mode:'guard'});
  let warning;
  for (let i=0; i<5; i++) {
    m.step();
    const local = nearby(m.snapshot(),a);
    const data = encodeFrame(local,a,RULES);
    const view = decodeFrame(data,RULES,{},{});
    warning ??= local.swings[0];
    assert.equal(warning.tick,3);
    assert.deepEqual(view.swings,[warning]);
    assert.equal(view.players.find(p=>p.id===b.id).hp,i<2 ? 300 : 298);
  }
});

test('a phone frame carries the same battle state as the full view through a full round', () => {
  const m = new Match({fullRoster:true});
  m.join({id:70,nickname:'현자'});
  m.fillWithBots(300); // ids above one byte
  m.players[7].online = false;
  m.players[7].seq = 70000;
  const names = Object.fromEntries(m.players.map(p=>[p.id,p.nickname]));
  let hits = 0, walking = 0;
  while (!m.result) {
    assert.ok(m.tick < 12000);
    if (m.tick === 2100) for (const p of m.players) p.mode = 'attack';
    m.step();
    if (m.tick % 20) continue;
    const state = m.snapshot();
    for (const self of m.players) {
      const local = nearby(state,self);
      const {tick, alive, players, hits:recent, swings, feedback, gauge, ...info} = local;
      const data = Buffer.from(encodeFrame(local,self,RULES));
      const view = decodeFrame(data,RULES,info,names);
      assert.equal(view.kills,self.kills);
      assert.deepEqual(view.swings,swings);
      assert.deepEqual(view.feedback,feedback);
      assert.deepEqual(view.gauge,gauge);
      assert.deepEqual([view.tick,view.alive,view.hits,view.targetNames],[tick,alive,recent,info.targetNames]);
      // Other fighters' request numbers and the bot flag are not shown on a phone.
      assert.deepEqual(view.players.map(({seq,...p})=>p),players.map(({seq,bot,...p})=>p));
      assert.equal(view.players.find(p=>p.id===self.id)?.seq,players.find(p=>p.id===self.id)?.seq);
      hits += recent.length;
      walking += players.filter(p=>p.walkFrame).length;
    }
  }
  assert.ok(hits && walking);
});

test('card ranges, shields, ultimates, walls and afterimages travel in the binary frame', () => {
  let seed = 7;
  const random = () => (seed = seed * 48271 % 2147483647) / 2147483647;
  const m = new Match({fullRoster:true,random});
  m.fillWithBots(300);
  for (const p of m.players) {
    p.augment = RULES.augments[p.id % 3].id;
    for (let round=1; round<=6; round++) p.cards.push(choices(p,round)[Math.floor(random()*3)].id);
  }
  const round = (value,scale) => Math.round(value*scale)/scale;
  const shape = ({reach,width,...rest}) => reach ? {...rest,reach:round(reach,10),width:round(width,10)} : rest;
  const spot = ({x,y}) => ({x:Math.round(x),y:Math.round(y)});
  const seen = new Set();
  while (!m.result && m.tick < 600) {
    for (const p of m.players) {
      if (!p.hp) continue;
      if (random() < 0.02) m.choose(p,{type:'choose',mode:['attack','guard','evade'][Math.floor(random()*3)],seq:p.seq+1});
      if (random() < 0.02) ultimate(p,m.tick,m.players);
    }
    m.step();
    if (m.tick % 2) continue;
    const state = m.snapshot();
    for (const self of m.players.slice(0,30)) {
      const local = nearby(state,self);
      const view = decodeFrame(encodeFrame(local,self,RULES),RULES,{},{});
      // A field added to a fighter, swing or cue fails here until frame.js carries it.
      assert.ok(local.feedback.length <= 8);
      assert.deepEqual(view.feedback,local.feedback);
      assert.deepEqual(view.gauge,local.gauge);
      assert.deepEqual(view.players.map(({seq,nickname,...p})=>p),
        local.players.map(({seq,nickname,bot,...p})=>shape(p)));
      assert.deepEqual(view.swings.map(({angle,...s})=>s),local.swings.map(({angle,...s})=>shape(s)));
      assert.deepEqual(view.cues,local.cues.map(({until,...c})=>({
        ...c,...(c.x!=null && spot(c)),...(c.angle!=null && {angle:round(c.angle,100)})
      })));
      assert.deepEqual(view.walls,local.walls.map(w=>({...spot(w),until:w.until,
        ...(w.until-local.tick>=79 && local.players.some(p=>p.id===w.owner) && {owner:w.owner})})));
      assert.deepEqual(view.images,local.images.map(({owner,...image})=>image));
      for (const c of view.cues) seen.add(c.kind);
      if (view.walls.length) seen.add('wall');
      if (view.images.length) seen.add('image');
      if (view.players.some(p=>p.shield)) seen.add('shield');
      if (view.players.some(p=>p.hidden)) seen.add('hidden');
    }
  }
  assert.deepEqual([...seen].sort(),['H03','H06','H07','H07Parry','H08','H12','H12Hit','H14','HU1','HU2','HU3','HU3Bloom','S07','S07Hit','S09','S09Eye','S11','S12','S13','S15','SU1','SU1Finish','SU2','TU1','TU2','TU3','TU3Burst','hidden','image','rebound','shield','wall','wallImpact']);
});

test('Plum Blink freezes each cut and landing even if the caster is omitted',()=>{
  const m=new Match({fullRoster:true});
  const focus=m.join();
  Object.assign(focus,{x:300,y:450});
  for(let i=1;i<=RULES.nearbyEnemies;i++) Object.assign(m.join(),{x:300+i,y:450});
  const caster=m.join();
  Object.assign(caster,{x:500,y:450,augment:'hwasan',cards:['H01','H02','H03','H04','H14','HU3']});
  m.tick=40;
  assert.equal(ultimate(caster,m.tick,m.players),'invalid');
  assert.equal(m.snapshot().cues.length,0);
  caster.x=390;
  assert.equal(ultimate(caster,m.tick,m.players),'applied');
  const hits=[];
  const cuts=[];
  for(let age=0;age<=16;age++){
    m.tick++;
    if(age===13)focus.x-=25; // Move away without changing the 12 nearest neighbours.
    if(age===13)m.players[RULES.nearbyEnemies].x-=1;
    caster.y=450+age;
    prepare(m,m.players,hits);
    const local=nearby(m.snapshot(),focus);
    assert.ok(!local.players.some(p=>p.id===caster.id));
    const data=encodeFrame(local,focus,RULES);
    const {cues}=decodeFrame(data,RULES,{},{});
    if(age===12)assert.deepEqual([caster.x,caster.y],[321,450]);
    if([1,4,7,10].includes(age)){
      // The closest fighter is both the landing target and the first cut.
      const offset=RULES.nearbyEnemies-cuts.length;
      cuts.push({id:cuts.length,target:offset+1,x:300+offset,y:450});
    }
    assert.equal(data.byteLength,19+16*local.players.length+(age<16?6+cuts.length*4:0));
    if(age===16)assert.deepEqual(cues,[]);
    else assert.deepEqual(cues,[{kind:age<12?'HU3':'HU3Bloom',start:41,owner:caster.id,
      x:age<12?390:312,y:age<12?450+age:450,cuts}]);
  }
  assert.equal(caster.invulnerable,53);
  assert.deepEqual([caster.x,caster.y],[321,466]); // Caster keeps moving after landing.
  assert.deepEqual(hits.map(h=>h[2]),[16,16,16,16]);
});

test('Plum Blink packs the arena limits and a sparse owner ID into a single cue',()=>{
  assert.ok(RULES.width<=2047 && RULES.height<=1023);
  const m=new Match(), p=m.join();
  const state=m.snapshot();
  const c={kind:'HU3Bloom',start:0,owner:65535,x:2047,y:1023,
    cuts:[{id:0,x:0,y:0},{id:3,x:2047,y:1023}]};
  const data=encodeFrame({...state,tick:15,cues:[c]},p,RULES);
  assert.deepEqual(decodeFrame(data,RULES,{},{}).cues,[c]);
});

test('Plum Blink uses one cut per living target, keeps strike slots and adds no blossom damage',()=>{
  for(const count of [1,2,3,4,5]){
    const m=new Match(), caster=m.join(), hits=[];
    Object.assign(caster,{x:600,y:450,augment:'hwasan',cards:['H01','H02','H03','H04','H14','HU3']});
    const targets=Array.from({length:count},(_,i)=>Object.assign(m.join(),{x:610+i*10,y:450}));
    m.tick=10;
    assert.equal(ultimate(caster,m.tick,m.players),'applied');
    const expected=[];
    for(let age=0;age<=60;age++){
      m.tick++;
      if(age===3 && count===5)targets[1].hp=0;
      for(const p of targets)p.y++;
      prepare(m,m.players.filter(p=>p.hp),hits);
      const index=(age-1)/3;
      if(Number.isInteger(index) && index<4 && targets[index]?.hp)
        expected.push({id:index,target:targets[index].id,x:targets[index].x,y:targets[index].y});
      assert.deepEqual(m.snapshot().cues[0]?.cuts,age<16?expected:undefined);
      assert.deepEqual(hits.map(row=>row[2]),expected.map(()=>16));
    }
  }
});

test('walls retain 1..80 ticks alongside images, and a finishing cue can reach an observer outside the actor list',()=>{
  const m=new Match();
  const a=m.join(),b=m.join();
  Object.assign(a,{x:220,y:300});
  Object.assign(b,{x:600,y:300});
  const state={...m.snapshot(),tick:200,walls:[{x:RULES.width,y:RULES.height,until:280},{x:0,y:0,until:201}],
    images:[{x:RULES.width,y:1,hair:3,walkFrame:5,right:true,until:211}],cues:[{kind:'SU1Finish',owner:b.id,start:197,x:600,y:300,angle:-180,target:0}]};
  const view=nearby(state,{watching:a.id});
  assert.deepEqual(view.players.map(p=>p.id),[a.id]);
  assert.deepEqual(view.cues,state.cues);
  const data=encodeFrame(view,a,RULES);
  const result=decodeFrame(data,RULES,{}, {});
  assert.equal(data.byteLength,19+16+12+3*4);
  assert.deepEqual(result.cues,state.cues);
  assert.deepEqual(result.walls,state.walls);
  assert.deepEqual(result.images,state.images);
  state.cues[0].x=800;
  assert.deepEqual(nearby(state,a).cues,[]);
});

test('unchanged details are not resent, and a slow phone skips to the newest state without a disconnect', async t => {
  const match = new Match({fullRoster:true});
  const game = await serve({port:0,screenPort:0,match});
  t.after(game.close);
  const wall = peer(game.screen);
  const {key} = await wall.ready;
  const a = peer(game.url,await ticket(game.url));
  let names = 0, frames = 0;
  const details = [];
  a.ws.on('message',(data,binary)=>{
    if (binary) return frames++;
    const message = JSON.parse(data);
    if (message.type==='names') names++;
    if (message.type==='info') details.push(message);
  });
  await a.ready;
  await a.profile('현자');
  wall.ws.send(JSON.stringify({type:'fill',key}));
  await wall.until(m=>m.bots===149);
  await wall.start();
  const view = await a.until(m=>m.phase==='battle' && m.players.length>1);
  assert.equal(view.players.find(p=>p.id===a.id).nickname,'현자');
  assert.ok(view.players.every(p=>p.nickname));
  const initial = details.at(-1);
  assert.ok(details.every(info=>!('skillCasts' in info)));
  assert.ok(details.every(info=>!('feedback' in info) && !('gauge' in info)));
  details.length = frames = 0;
  await wait(1000);
  assert.ok(frames >= 8);
  assert.equal(names,1);
  // New and expired warnings change info, flight progress alone must not.
  const rareKeys=['phase','result','hazards','watching','targets','record','used','attackReady','guardReady'];
  let previous=initial;
  for (const current of details) {
    assert.ok(!('feedback' in current) && !('gauge' in current));
    assert.deepEqual(current.cards,initial.cards);
    assert.equal(current.selfId,initial.selfId);
    assert.notDeepEqual(current,previous);
    // One changed value resends the whole message, so only rare events may change it.
    // Values that move with combat belong in frame.js.
    const changed=Object.keys(current).filter(k=>JSON.stringify(current[k])!==JSON.stringify(previous[k]));
    assert.deepEqual(changed.filter(k=>!rareKeys.includes(k)),[]);
    previous=current;
  }

  // Report a backlog on the server's sockets, as a stalled network would.
  const socket = Object.getPrototypeOf(a.ws);
  const backlog = Object.getOwnPropertyDescriptor(socket,'bufferedAmount');
  t.after(()=>Object.defineProperty(socket,'bufferedAmount',backlog));
  Object.defineProperty(socket,'bufferedAmount',{configurable:true,get:()=>5000});
  await wait(100);
  const before = frames;
  const player = match.players.find(p=>p.id===a.id);
  player.skillCasts.push(1,2,2);
  await wait(500);
  assert.equal(frames,before);
  assert.equal(a.ws.readyState,1);
  Object.defineProperty(socket,'bufferedAmount',backlog);
  const newest = await a.until(m=>m.type==='state');
  assert.ok(Math.abs(newest.tick-match.tick) <= 2);
  assert.deepEqual(newest.skillCasts.slice(0,3),[1,2,2]);
  assert.deepEqual((await a.until(m=>m.type==='state')).skillCasts,[]);
});

test('세 문파의 모든 외형은 이동 프레임, 문파와 함께 16바이트에 들어간다', () => {
  const players = [];
  for (const augment of ['hwasan','tang','shaolin']) {
    for (const hair of augment==='shaolin' ? [0,1,2] : [0,1,2,3])
      players.push({id:players.length+1, hair, augment, walkFrame:players.length%6, mode:'evade', online:true});
  }
  const data = encodeFrame({tick:1,alive:players.length,players,hits:[],swings:[]},players[0],RULES);
  assert.equal(data.byteLength,19+16*players.length);
  const result = decodeFrame(data,RULES,{},{}).players;
  for (const [i,p] of players.entries())
    for (const key of Object.keys(p)) assert.equal(result[i][key],p[key]);
});

test('S04 visible target bitmap preserves mark and break ticks independently',()=>{
  const self={id:300,seq:0};
  const players=Array.from({length:150},(_,i)=>({id:300+i,mode:'attack',aim:-1}));
  const state={tick:50,alive:150,players,swings:[],hits:[{id:9,tick:49,from:300,to:449,damage:8,hp:60}]};
  const base=encodeFrame(state,self,RULES).byteLength;
  self.modeReady=70;
  assert.equal(encodeFrame(state,self,RULES).byteLength,base);
  players[7].mountainMark=1;
  players[8].mountainBreaks=3;
  Object.assign(players[149],{mountainMark:60,mountainBreaks:255});
  const bytes=encodeFrame(state,self,RULES);
  assert.equal(bytes.byteLength,base+19+3+2);
  const copy=decodeFrame(bytes,RULES,{},{});
  assert.deepEqual(copy.hits,state.hits);
  assert.equal(copy.modeLeft,20);
  for (const left of [-1,0,1,31]) {
    self.modeReady=state.tick+left;
    assert.equal(decodeFrame(encodeFrame(state,self,RULES),RULES,{},{}).modeLeft,Math.max(0,left));
  }
  self.modeReady=state.tick+32;
  assert.throws(()=>encodeFrame(state,self,RULES),RangeError);
  const read=p=>[p.id,p.mountainMark,p.mountainBreaks];
  assert.deepEqual(copy.players.map(read),players.map(read));
});

test('poison crest shares X without adding bytes for 150 players, including legacy clients',()=>{
  const players=Array.from({length:150},(_,i)=>({
    id:i+1,x:i===149?8191:i*9,y:900-i,mode:'guard',hp:300,poisonStage:i%6
  }));
  const pack=enabled=>encodeFrame({tick:12,alive:150,players,hits:[],swings:[]},players[0],RULES,enabled);
  for(const enabled of [true,false]){
    const data=pack(enabled);
    assert.equal(data.byteLength,19+150*16);
    const view=decodeFrame(data,RULES,{},{}).players;
    players.forEach((p,i)=>{
      assert.equal(view[i].x,p.x);
      assert.equal(view[i].y,p.y);
      assert.equal(view[i].poisonStage??0,enabled?p.poisonStage:0);
      if(!enabled)assert.equal(new DataView(data).getUint16(19+i*16+2),p.x);
    });
  }
  players[0].poisonStage=6;
  assert.throws(()=>pack(true),RangeError);
  Object.assign(players[0],{x:8192,poisonStage:0});
  assert.throws(()=>pack(true),RangeError);
});

test('T03 follows personal stacks, restarts on transfer and stops on defensive modes',()=>{
  const m=new Match();
  const fighter=(x,augment='shaolin')=>Object.assign(m.join(),{x,y:450,augment,mode:'guard',ready:999});
  const p=Object.assign(fighter(600,'tang'),{cards:['T03'],mode:'attack'});
  const a=fighter(736), b=fighter(480), other=fighter(900,'tang');
  p.poison.set(a,{count:3,until:99});
  p.poison.set(b,{count:2,until:99});
  other.poison.set(b,{count:4,until:99});
  function chase(){
    m.step();
    const state=m.snapshot(), owner=state.players[0];
    const phone=nearby(state,p);
    const packet=encodeFrame(phone,p,RULES);
    const legacy=encodeFrame(phone,p,RULES,true,false);
    assert.equal(packet.byteLength,legacy.byteLength);
    const decoded=decodeFrame(packet,RULES,{},{}).players[0];
    assert.equal(decodeFrame(legacy,RULES,{},{}).players[0].scentTarget,undefined);
    for(const key of ['scentTarget','scentAge','scentMoving','y','aim','poisonStage'])
      assert.equal(decoded[key],owner[key],key);
    return [owner.scentTarget,owner.scentAge,owner.scentMoving];
  }
  assert.deepEqual(chase(),[a.id,0,true]);
  assert.deepEqual(chase(),[a.id,1,true]);
  p.poison.get(b).count=4;
  assert.deepEqual(chase(),[b.id,0,true]);
  b.x=p.x-60;
  assert.deepEqual(chase(),[b.id,1,false]);
  b.x=p.x-120;
  p.mode='evade';
  assert.equal(chase()[0],undefined);
  p.mode='guard';
  assert.equal(chase()[0],undefined);
  p.mode='attack';
  assert.deepEqual(chase(),[b.id,0,true]);
  p.poison.clear();
  assert.equal(chase()[0],undefined);
});

test('a crowded phone keeps the watched hunter’s prey within its twelve neighbours',()=>{
  const m=new Match({fullRoster:true});
  while(m.canJoin) Object.assign(m.join(),{x:500,y:440,augment:'tang'});
  const state=m.snapshot(), [owner,other]=state.players;
  const prey=state.players.at(-1), outside=state.players.at(-2);
  prey.x=630;
  outside.x=610;
  Object.assign(owner,{scentTarget:prey.id,scentMoving:true,scentAge:3});
  Object.assign(other,{scentTarget:outside.id,scentMoving:true,scentAge:2});
  for(const self of [owner,{watching:owner.id}]){
    const view=nearby(state,self);
    assert.equal(view.players.length,13);
    assert.ok(view.players.includes(prey));
    assert.equal(view.players.find(p=>p.id===other.id).scentTarget,undefined);
    assert.equal(other.scentTarget,outside.id);
    assert.equal(decodeFrame(encodeFrame(view,owner,RULES),RULES,{},{}).players.at(-1).scentTarget,prey.id);
  }
});

test('scent uses view slots even for large IDs, omitting targets outside the camera',()=>{
  const m=new Match();
  for(let i=0;i<16;i++) Object.assign(m.join(),{id:300+i,augment:'tang',x:400,y:500});
  const s=m.snapshot(), owner=s.players[15];
  Object.assign(owner,{scentTarget:300,scentAge:18,scentMoving:true});
  Object.assign(s.players[0],{scentTarget:315,scentAge:17,scentMoving:false});
  const read=()=>decodeFrame(encodeFrame(s,owner,RULES),RULES,{},{}).players;
  const decoded=read();
  assert.equal(decoded[15].scentTarget,300);
  assert.equal(decoded[15].scentAge,18);
  assert.equal(decoded[0].scentTarget,315);
  assert.equal(decoded[0].scentMoving,false);
  s.players.shift();
  assert.equal(read().at(-1).scentTarget,undefined);
});

test('strong poison preserves coordinates and frame length for v2, v1 and unversioned phones',()=>{
  const players=Array.from({length:150},(_,i)=>({
    id:i+1,x:8191-i,y:i?i:8191,hp:i?300:8191,mode:'guard',poisonStrong:true,
    poisonStage:Math.min(5,1+i%10),poisonAge:Math.max(0,i%10-4)
  }));
  const pack=(poison,strong)=>encodeFrame({tick:12,alive:150,players,hits:[],swings:[]},players[0],RULES,poison,strong);
  for(const [poison,strong] of [[true,true],[true,false],[false,false]]){
    const data=pack(poison,strong);
    assert.equal(data.byteLength,19+150*16);
    const decoded=decodeFrame(data,RULES,{},{}).players;
    players.forEach((p,i)=>{
      const q=decoded[i];
      assert.equal(q.x,p.x);
      assert.equal(q.y,p.y);
      assert.equal(q.poisonStage,poison?p.poisonStage:undefined);
      assert.equal(q.hp,p.hp);
      assert.equal(!!q.poisonStrong,strong);
      assert.equal(q.poisonAge,strong&&p.poisonStage===5?p.poisonAge:undefined);
      if(!strong)assert.equal(new DataView(data).getUint16(19+i*16+6),p.hp);
    });
  }
  players[0].hp=8192;
  assert.throws(()=>pack(true,true),RangeError);
  Object.assign(players[0],{hp:300,poisonStage:5,poisonAge:6});
  assert.throws(()=>pack(true,true),RangeError);
});

test('T03 pursuit and T04 burst coexist without changing health or position',()=>{
  const m=new Match();
  const p=Object.assign(m.join(),{augment:'tang',x:400,y:500});
  const q=m.join();
  const s=m.snapshot();
  Object.assign(s.players[0],{scentTarget:q.id,scentAge:18,scentMoving:true,poisonStage:5,poisonStrong:true,poisonAge:4});
  for(const strong of [true,false]){
    const data=encodeFrame(s,p,RULES,true,true,strong);
    const view=decodeFrame(data,RULES,{},{}).players[0];
    for(const key of ['scentTarget','scentAge','scentMoving','x','y','hp','poisonStage'])
      assert.equal(view[key],s.players[0][key],key);
    assert.equal(!!view.poisonStrong,strong);
    assert.equal(view.poisonAge,strong?4:undefined);
  }
});

test('live ranking fits beside every optional tail and stays under 40 bytes',()=>{
  const m=new Match();
  const a=m.join(), b=m.join();
  for(let i=0;i<6;i++) m.join();
  for(const [i,p] of m.players.entries()) Object.assign(p,{dealt:i*1000,kills:i%3});
  Object.assign(b,{dealt:70000,kills:149});
  const top=m.liveRanking();
  assert.deepEqual(top.damage.map(r=>r.id),[2,8,7,6,5]);
  assert.deepEqual(top.kills.map(r=>r.value),[149,2,2,1,1]);
  assert.deepEqual([m.places(a),m.places(b),m.places(m.players[2])],
    [{damage:0,kills:0},{damage:1,kills:1},{damage:7,kills:2}]);
  const view=nearby(m.snapshot(),b);
  const rows=list=>list.map(({id,value})=>({id,value:Math.min(65535,value)}));
  for(const kills of [0,3]) for(const skillCasts of [[],[1,2,3]]) for(const gauge of [undefined,{power:3,timer:9,flags:5,target:300}]){
    const self={id:2,seq:4,kills};
    const pack=ranking=>encodeFrame({...view,skillCasts,gauge,ranking},self,RULES);
    const data=pack({...top,mine:{damage:150,kills:12}}), read=decodeFrame(data,RULES,{},{});
    assert.equal(data.byteLength-pack().byteLength,38);
    assert.deepEqual(read.ranking,{damage:rows(top.damage),kills:rows(top.kills),mine:{damage:150,kills:12}});
    assert.deepEqual([read.kills,read.skillCasts,read.gauge],[kills,skillCasts,gauge]);
    assert.equal(decodeFrame(pack(),RULES,{},{}).ranking,undefined);
  }
});

test('T04 palette follows the caster independently of poison received, without extra bytes',()=>{
  const m=new Match();
  const owner=Object.assign(m.join(),{augment:'tang',cards:['T04']});
  const target=Object.assign(m.join(),{augment:'tang'});
  const state=m.snapshot();
  Object.assign(state.players[1],{poisonStage:5,poisonStrong:true,poisonAge:3});
  for(const moving of [undefined,false,true]){
    if(moving!==undefined) Object.assign(state.players[0],{scentTarget:target.id,scentAge:17,scentMoving:moving});
    const legacy=encodeFrame(state,owner,RULES,true,true,true,false);
    const bytes=encodeFrame(state,owner,RULES);
    assert.equal(bytes.byteLength,legacy.byteLength);
    const [caster,victim]=decodeFrame(bytes,RULES,{},{}).players;
    assert.equal(caster.fivePoisons,true);
    assert.equal(victim.fivePoisons,undefined);
    assert.equal(victim.poisonStrong,true);
    assert.equal(caster.scentMoving,moving);
    const {fivePoisons,...rest}=caster;
    assert.deepEqual(decodeFrame(legacy,RULES,{},{}).players,[rest,victim]);
  }
});

test('spectator camera uses one byte, full lobby IDs and an optional live board',()=>{
  const self={id:0,kills:4};
  const players=Array.from({length:16},(_,i)=>({id:500+i,hp:250,mode:'guard',augment:'tang'}));
  players[15].knockback=3;
  const state={tick:10,alive:16,players,hits:[],swings:[],ranking:{mine:{kills:0,damage:0},
    kills:[{id:512,value:4}],damage:[]}};
  const pack=camera=>encodeFrame({...state,camera},self,RULES);
  const decode=bytes=>decodeFrame(bytes,RULES,{spectating:true},{});
  const board={counts:{hwasan:150,shaolin:0,tang:0},
    leaders:Array.from({length:8},(_,i)=>[65535-i,149-i,RULES.augments[i%3].id])};
  for(const manual of [true,false]){
    const camera={manual,target:515};
    const plain=pack(), full=pack({...camera,board});
    assert.equal(pack(camera).byteLength,plain.byteLength+1);
    assert.equal(full.byteLength,plain.byteLength+31);
    const view=decode(full);
    assert.deepEqual([view.players[15].augment,view.players[15].knockback],['tang',3]);
    assert.deepEqual([view.manual,view.watching,view.board,view.ranking,view.kills],
      [manual,515,board,state.ranking,4]);
    assert.equal(decode(pack(camera)).board,undefined);
    assert.equal(decodeFrame(plain,RULES,{},{}).kills,4);
  }
  state.players=players.slice(0,1);
  assert.equal(decode(pack({target:500})).watching,500);
  state.players=[];
  assert.equal(decodeFrame(pack(),RULES,{},{}).players.length,0);
  assert.throws(()=>pack({target:500}),RangeError);
  state.players=[...players,players[0]];
  assert.throws(()=>pack({target:500}),RangeError);
});

test('opposite corners, invisible targets and independent spectator views',()=>{
  const m=new Match({fullRoster:true});
  m.fillWithBots(300);
  for (const p of m.players) p.hp=0;
  const [a,b]=m.players;
  Object.assign(a,{x:40,y:40,hp:30});
  Object.assign(b,{x:1400,y:865,hp:50});
  const state=m.snapshot();
  state.cues=[{kind:'SU3',owner:b.id,x:b.x,y:b.y,start:0}];
  state.hazards=[{kind:'rock',x:b.x,y:b.y,radius:10}];
  const self={watching:a.id};
  assert.equal(nearby(state,self).players.length,1);
  const wide=nearby(state,self,true);
  const bytes=encodeFrame({...wide,camera:{target:a.id,manual:true}},{id:0},RULES);
  const result=decodeFrame(bytes,RULES,{spectating:true},{});
  assert.deepEqual(result.players.map(p=>p.id),[a.id,b.id]);
  assert.equal(result.cues[0].owner,b.id);
  assert.deepEqual(wide.hazards,state.hazards);
  assert.equal(nearby(state,a).players.length,1);
});
