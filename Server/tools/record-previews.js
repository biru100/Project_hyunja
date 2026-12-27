// Offline only. Record the same Match, phone snapshots and renderer as the game.
// Run in Server with Chrome and sharp >= 0.34.3 available to Node (optional build tool).
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdir} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {cards} from '../src/cards.js';
import {Match, nearby, RULES} from '../src/match.js';
import {ultimate, privateState, poisonThreshold} from '../src/effects.js';
import {serve} from '../src/server.js';


const width = 184, height = 140;

// Each entry describes a practice encounter, never a hand-animated substitute.
// Captions change at the indicated simulation tick (20 ticks per second).
const scenes = {
  H01: ['관통 돌진', 12, '처치 시 재돌진'],
  H02: ['첫 검격 3연타', 16, '연속 타격 가속'],
  H03: ['공격 전환', 6, '여럿이면 7갈래'],
  H04: ['첫 검격', 11, '다음 검격 강화'],
  H05: ['검격 적중', 8, '최대 5중첩'],
  H06: ['사거리 2.4', 24, '네 번째에 검기'],
  H07: ['수비 전환', 9, '최대 3회 차단'],
  H08: ['방향 반전', 10, '등 뒤로 이동'],
  H09: ['피격 시 축적', 26, '검격 강화'],
  H10: ['수비 발동', 26, '추가 피해 +8'],
  H11: ['수비 발동', 9, '8초 → 6초'],
  H12: ['수비 발동', 7, '보호막 +8'],
  H13: ['회피로 시작', 14, '복귀 후 베기'],
  H14: ['회피 전환', 6, '주변 한 번 베기'],
  H15: ['잔상 남기기', 8, '추적 해제'],
  HU1: ['직선 돌파', 14, '적 모으기'],
  HU2: ['한 명 집중', 9, '최대 6연타'],
  HU3: ['피해 무시', 7, '최대 4명 베기'],
  S01: ['즉시 발동', 7, '이동 속도 +20%'],
  S02: ['첫 주먹 폭 2배', 11, '근접 시 더 멀리'],
  S03: ['긴 첫 주먹', 10, '먼 적 끌어오기'],
  S04: ['첫 주먹 명중', 28, '추가 피해 +8'],
  S05: ['첫 주먹 명중', 13, '공격 속도 +20%'],
  S06: ['연속 명중', 24, '주먹 폭 증가'],
  S07: ['1초간 최대 90 차단', 12, '반격 충전'],
  S08: ['수비 전환', 11, '0.25초 뒤 반격'],
  S09: ['밀림 차단', 8, '최대 3명 도발'],
  S10: ['수비 중 피격', 30, '체력 회복'],
  S11: ['반격으로 밀기', 14, '벽 충돌 피해'],
  S12: ['여럿 반격', 14, '보호막 8 + 1명당 4'],
  S13: ['회피 전환', 6, '주변 밀어내기'],
  S14: ['뒤로 돌진', 6, '길 옆으로 밀기'],
  S15: ['회피 전환', 6, '보호막 12'],
  SU1: ['필살기', 9, '3초간 연속 펀치'],
  SU2: ['즉시 체력 +40', 26, '4초간 매초 +10'],
  SU3: ['돌벽에 가두기', 14, '공격은 통과'],
  T01: ['첫 독 2겹', 14, '한 명 맞히면 가속'],
  T02: ['넓은 첫 살포', 17, '둘 이상이면 유지'],
  T03: ['독 많은 적 추적', 9, '속도 +20%'],
  T04: ['독 5겹 쌓기', 30, '폭발 피해 72'],
  T05: ['독 폭발', 9, '두 겹 유지'],
  T06: ['독 폭발', 9, '주변에 두 겹씩'],
  T07: ['즉시 살포', 12, '연속 살포'],
  T08: ['근접 피격', 10, '공격자 중독'],
  T09: ['중독된 적', 10, '받는 피해 감소'],
  T10: ['독 지속 시간', 9, '1.5초 → 2.2초'],
  T11: ['주변 중독자', 9, '첫 추격 보너스 +12%'],
  T12: ['독 폭발', 8, '체력 +3'],
  T13: ['독 뿌리기', 7, '은신 후 이탈'],
  T14: ['은신', 8, '피해 무시'],
  T15: ['은신 중 독 유지', 26, '끝나면 독 2겹'],
  TU1: ['제자리 고정', 8, '끌어당겨 중독'],
  TU2: ['독 살포', 8, '반경 2배'],
  TU3: ['광역 공격', 18, '처형 후 은신'],
};

function replay(card) {
  const {id, sect, round} = card;
  const match = new Match({random:()=>.5});
  // Leave unrelated slots inert to isolate the card being explained.
  const slots = ['attack','offence','guard','survival','evade','ultimate'];
  slots[round-1] = id;
  const join = (x,y,augment,mode='guard') => Object.assign(match.join(),{
    x:720+x, y:450+y, augment, mode, ready:999, hair:0
  });
  const p = join(0,0,sect,round <= 2 ? 'guard' : 'attack');
  p.cards = slots;
  p.hair = 1;
  const q = join(68,0,sect==='hwasan'?'shaolin':'hwasan');
  const actions = new Map();
  const at = (tick,fn)=>actions.set(tick,fn);
  const mode = (who,value)=>assert.equal(match.choose(who,{type:'choose',mode:value,seq:who.seq+1}),'applied',id+' at '+match.tick);
  const attack = (who,ready)=>{who.ready=ready;mode(who,'attack');};
  if(round<=2) at(5,()=>attack(p,6));
  if(round===3 || round===4) at(5,()=>mode(p,'guard'));
  // The opening retreat keeps the original target in the preview until the return.
  if(round===5) at(id==='H13'?0:5,()=>mode(p,'evade'));
  if(round===6) at(5,()=>assert.equal(ultimate(p,match.tick,match.players),'applied',id));
  // End the retreat before the opponent leaves the thumbnail.
  if(round===5 && !['H13','T15'].includes(id))at(25,()=>mode(p,'guard'));
  // Use non-guarding practice targets for raw damage examples.
  if(['H10','S04','T04'].includes(id))Object.assign(q,{mode:'attack',root:60});
  switch(id){
    case 'H01':
      Object.assign(q,{x:765,hp:1});
      join(139,14,'tang');
      break;
    case 'SU3': {
      q.x=824;
      const outside=join(199,-10,'shaolin');
      at(6,()=>{mode(p,'guard'); mode(q,'evade');});
      at(10,()=>{outside.target=p;attack(outside,12);});
      break;
    }
    case 'H02': case 'H04': case 'H05': break;
    case 'H03':
      join(56,37,'tang');join(14,38,'shaolin');break;
    case 'H06':q.x=804;break;
    case 'H07':case 'H09':
      q.augment='hwasan';
      at(6,()=>attack(q,6));
      if(id==='H09')at(25,()=>attack(p,26));
      break;
    case 'H08':q.x=756;break;
    case 'H13':at(13,()=>attack(p,14));break;
    case 'H14':q.x=767;join(-62,8,'tang');break;
    case 'H15':attack(q,30);break;
    case 'HU1':q.x=816;join(144,4,'tang');break;
    case 'HU2':break;
    case 'HU3':join(-58,5,'tang');join(5,-42,'shaolin');join(8,41,'tang');break;
    case 'S01':case 'S04':case 'S05':case 'S06':case 'SU1':break;
    case 'S02':q.x=755;join(74,30,'tang');break;
    case 'S03':q.x=852;break;
    case 'S07':case 'S10':case 'S11':case 'S12':case 'S15':
      q.augment='shaolin';
      if(id==='S11'){
        // Put the defender just inside the north railing.
        p.y=218;q.x=p.x;q.y=174;
      }
      if(id==='S12'){q.x=754;join(-86,-12,'tang');}
      if(id==='S11'||id==='S12')at(7,()=>{p.counter=16;});
      if(id==='S15')q.x=746;
      at(3,()=>attack(q,4));
      break;
    case 'S08':case 'S13':
      q.x=766;join(-52,8,'tang');break;
    case 'S09':{
      const r=join(-79,-10,'shaolin');
      join(7,57,'hwasan');
      at(6,()=>{attack(q,7);attack(r,8);});
      break;
    }
    case 'S14':join(-68,11,'tang');join(-70,-14,'hwasan');break;
    case 'SU2':
      p.hp=165;at(6,()=>attack(q,7));break;
    case 'T01':break;
    case 'T02':join(-100,15,'shaolin');break;
    case 'T03':{
      q.x=673;
      const r=join(121,0,'shaolin');
      p.poison.set(r,{count:2,until:30});
      break;
    }
    case 'T04':p.poison.set(q,{count:poisonThreshold-3,until:30});break;
    case 'T05':case 'T06':case 'T12':
      p.poison.set(q,{count:poisonThreshold-1,until:30});
      if(id==='T06')join(116,14,'shaolin');
      if(id==='T12')p.hp=148;
      at(5,()=>attack(p,6));
      break;
    case 'T07':join(-65,14,'shaolin');break;
    case 'T08':case 'T09':
      if(id==='T09')p.poison.set(q,{count:2,until:30});
      at(6,()=>attack(q,7));break;
    case 'T10':at(5,()=>attack(p,6));at(8,()=>{p.ready=60;});break;
    case 'T11':
      q.x=870;
      p.poison.set(q,{count:1,until:28});
      at(5,()=>attack(p,6));break;
    case 'T13':q.x=768;break;
    case 'T14':
      q.x=759;
      at(4,()=>attack(q,5));break;
    case 'T15':
      // Retreat to the railing so the final spray reaches the same target.
      p.y=188;q.x=p.x;q.y=224;
      p.poison.set(q,{count:1,until:12});
      at(25,()=>mode(p,'guard'));break;
    case 'TU1':case 'TU2':
      q.x=836;join(-109,0,'shaolin');join(31,55,'hwasan');
      p.ready=6;break;
    case 'TU3':
      q.hp=18;q.cards=['attack'];join(-88,12,'shaolin');break;
    case 'H10': at(25,()=>attack(p,26));break;
    case 'H11': case 'H12': at(7,()=>attack(q,9));break;
  }
  const states=[], events=new Set();
  let demonstrated=false;
  const {encodeFrame,decodeFrame}=globalThis.battleFrame;
  const names=Object.fromEntries(match.players.map(v=>[v.id,'']));
  for(let i=0;i<48;i++){
    actions.get(i)?.();
    match.step();
    for(const e of p.recentFeedback)events.add(e.kind);
    // Some passives have no named feedback event. Check the actual server state
    // during the shot, not just the selected card or its caption.
    switch(id){
      case 'H01':demonstrated ||= p.kills===1 && p.x>860;break;
      case 'H02':demonstrated ||= p.speedStacks>=3;break;
      case 'H05':demonstrated ||= p.swiftStacks===5;break;
      case 'H06':demonstrated ||= events.has('H06') && p.blades.some(b=>b.reach>72);break;
      case 'H07':demonstrated ||= p.parry>match.tick && p.blocks===0;break;
      case 'H11':demonstrated ||= p.guardReady===125;break;
      case 'H12':demonstrated ||= p.shield===8;break;
      case 'HU1':demonstrated ||= match.hits.length===2 && q.x===match.players[2].x;break;
      case 'HU2':demonstrated ||= match.hits.length===6;break;
      case 'HU3':demonstrated ||= match.hits.length===4;break;
      case 'S05':demonstrated ||= p.chainEnd>match.tick;break;
      case 'S06':demonstrated ||= p.combo>=2;break;
      case 'S08':demonstrated ||= events.has('counter') && q.x>790;break;
      case 'S12':demonstrated ||= p.shield>=10;break;
      case 'S15':demonstrated ||= p.shield===12 && p.counter===0;break;
      case 'SU3':demonstrated ||= match.walls.length && match.hits.some(h=>h.from===3 && h.to===1);break;
      case 'T01':demonstrated ||= p.poison.get(q)?.count===2 && p.ready-p.sprayed===10;break;
      case 'T02':demonstrated ||= p.wide && p.sprayed>6 && p.sprayRadius>100;break;
      case 'T03':demonstrated ||= p.target===match.players[2] && p.x-p.beforeX>5;break;
      case 'T10':demonstrated ||= p.poison.get(q)?.until===match.tick+44;break;
      case 'T15':demonstrated ||= events.has('T15') && p.poison.get(q)?.count===3;break;
      case 'T11':demonstrated ||= p.x-p.beforeX>5 && p.poison.has(q);break;
      case 'TU1':demonstrated ||= p.pull>match.tick && p.poison.size>=2;break;
      case 'TU2':demonstrated ||= p.sprayRadius>170 && p.poison.size>=2;break;
      case 'TU3':demonstrated ||= p.kills>0 && p.hidden>match.tick;break;
      default:demonstrated ||= events.has(id);
    }
    if(i%2===0)continue;
    const state=nearby(match.snapshot(),p);
    states.push(structuredClone(decodeFrame(encodeFrame(state,p,RULES),RULES,
      {...state,...privateState(p),cards:p.cards,selfId:p.id},names)));
  }
  assert(demonstrated,id+' effect missing, events: '+[...events].join(', '));
  return states;
}

async function record(browser,url,card,states,sharp) {
  const page=await browser.newPage({viewport:{width:420,height:850}});
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  try {
    await page.goto(url);
    await page.waitForFunction(()=>frame && rules && characters.naturalWidth && background.naturalWidth);
    await page.evaluate(async()=>{
      ws.onmessage=null;
      await Promise.all(performance.getEntriesByType('resource')
        .filter(r=>/\.(png|webp)/.test(r.name)).map(r=>{const img=new Image();img.src=r.name;return img.decode();}));
    });
    const data=await page.evaluate(({states,labels,width,height})=>{
      // Eliminate lobby chrome, player names and duplicate stance labels at thumbnail size.
      phoneLabels=()=>[];
      battleText=()=>{};
      canvas.style.cssText='width:440px;height:318px';
      document.querySelector('.arena').hidden=false;
      canvas.width=canvas.clientWidth; canvas.height=canvas.clientHeight;
      let now=1000;
      performance.now=()=>now;
      frame=null;
      const film=document.createElement('canvas');
      film.width=width;film.height=height*states.length;
      const out=film.getContext('2d');
      const [before,change,after]=labels;
      for(const [index,state] of states.entries()){
        update(state);
        now+=95;
        draw();
        const y=index*height;
        const focus=state.players.find(v=>v.id===state.selfId);
        const others=state.players.filter(v=>v.hp && v!==focus);
        const dx=others.map(v=>v.x-focus.x), dy=others.map(v=>v.y-focus.y);
        const cx=(Math.min(0,...dx)+Math.max(0,...dx))*.35;
        const cy=(Math.min(0,...dy)+Math.max(0,...dy))*.35;
        const left=Math.round(canvas.width/2+Math.max(-70,Math.min(70,cx))-width/2);
        const top=Math.round(canvas.height/2+Math.max(-39,Math.min(39,cy))-60);
        out.drawImage(canvas,left,top,width,112,0,y,width,112);
        out.fillStyle='#0b1a2e';
        out.fillRect(0,y+112,width,28);
        const active=state.tick>=change;
        out.fillStyle=active?'#72ffd5':'#ffe1a2';
        out.font='bold 20px "Malgun Gothic",sans-serif';
        out.textAlign='center';
        out.textBaseline='middle';
        out.fillText(active?after:before,width/2,y+126,width-8);
        now+=5;
      }
      return film.toDataURL().split(',')[1];
    },{states,labels:scenes[card.id],width,height});
    assert.deepEqual(errors,[]);
    const raw=await sharp(Buffer.from(data,'base64')).removeAlpha().raw().toBuffer();
    const path='public/previews/'+card.id+'.webp';
    const meta=await sharp(raw,{raw:{width,height:height*states.length,channels:3,pageHeight:height}})
      .webp({quality:64,effort:5,loop:0,delay:states.map(()=>100)}).toFile(path);
    const info=await sharp(path,{animated:true}).metadata();
    assert(info.pages>1 && info.delay.reduce((a,b)=>a+b)===2400,card.id);
    console.log(card.id,card.name,meta.size,info.pages);
  } finally {await page.close();}
}

const args=process.argv.slice(2);
const chosen=args.length ? args.map(id=>cards.find(c=>c.id===id)) : cards;
assert(chosen.every(c=>c && scenes[c.id]));
const allStates=chosen.map(replay);
const sharp=createRequire(import.meta.url)('sharp');
await mkdir('public/previews',{recursive:true});
const game=await serve({port:0,screenPort:0});
let browser;
try {
  browser=await chromium.launch({channel:process.env.BROWSER||'chrome'});
  for(const [i,card] of chosen.entries())await record(browser,game.url,card,allStates[i],sharp);
} finally {
  await browser?.close();
  await game.close();
}