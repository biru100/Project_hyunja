'use strict';
// Presentation is local to the display. Replays never feed states back into the game.
globalThis.createBroadcast = function createBroadcast(map, mobile = false, art) {
  const el = id=>document.getElementById(mobile && id==='stage' ? 'matchStage' : id);
  const wall=document.querySelector(mobile ? '.phone' : '.wall');
  const schools={hwasan:'화산파',shaolin:'소림',tang:'사천당가'};
  const modes={guard:'수비',attack:'공격',evade:'회피'};
  const paint=['#ffaf79','#7ad8ff'];
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  function title(n,count) {
    if (n===2) return '최후의 결투';
    if (n<=4 && count>=4) return '사강 결전';
    if (n<=8 && count>=8) return '최후의 8인';
    if (n<=16 && count>=16) return '천하십육강';
    if (n<=16) return n+'명 생존';
    return n<=50?'강호의 고수':'천하대전';
  }
  const text=(node,s)=>{if (node.textContent!==s) node.textContent=s;};
  function make(tag,value) {
    const node=document.createElement(tag);
    if (value!=null) node.textContent=value;
    return node;
  }
  const time=seconds=>Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
  let lens, tracking=false, duelIds=[], leader, focus, defender, end=false;
  let film=[], playback, tickMs, maxHp, lastKey, lastStory, currentStage;
  let intensity=0, featureStart=0, featureSeq, featureId, shot, duelStory=false;
  const tint={hwasan:'#ffac82',shaolin:'#ffda80',tang:'#67f3c0'};
  let featureTint;
  const panels=[el('duel').firstElementChild,el('duel').lastElementChild];
  for (const panel of panels) {
    // Only fixed markup here. Player names and victory lines always use textContent.
    panel.innerHTML='<div><b></b><strong></strong></div><div class="gauge"><i></i><i></i></div><small></small>';
  }
  let autoPending=false, automatic=false, finaleDelay=0;
  let victory;
  const centers={hwasan:513,tang:565,shaolin:480};
  const stop=()=>{
    cancelAnimationFrame(playback);
    victory=null;
    delete el('review').dataset.victory;
    el('review').hidden=true;
    el('outcome').inert=false;
    if (automatic) wall.classList.add('ending');
    automatic=autoPending=false;
    finaleDelay=0;
  };
  el('stopReplay').onclick=stop;
  el('historyOpen').onclick=()=>el('history').showModal();
  el('recapPlay').onclick=()=>replay(false);
  // Unity VFX rendered on transparent 480x270 sheets, eight columns at 30 fps.
  // Load only the winning school while the automatic replay is running.
  function playVictory() {
    const {sect,sheets,winner,rival}=victory;
    const canvas=el('replay'), ctx=canvas.getContext('2d');
    const ready=image=>image.complete && image.naturalWidth;
    const waiting=performance.now();
    const base=make('canvas'), stage=base.getContext('2d');
    base.width=canvas.width=960;
    base.height=canvas.height=540;
    stage.imageSmoothingEnabled=true;
    for (const image of [art.background,art.arenaFence]) {
      if (ready(image)) stage.drawImage(image,0,0,960,540);
    }
    stage.imageSmoothingEnabled=false;
    function actor(p,x) {
      const styles=art.appearances[p.augment];
      const row=styles?.[p.hair] ?? styles?.[0] ?? 0;
      stage.drawImage(art.characters,1,1+34*row,32,32,x-54,232,108,108);
    }
    if (ready(art.characters)) {
      actor(winner,rival ? centers[sect]-85 : 480);
      if (rival) actor(rival,centers[sect]+85);
    }
    ctx.imageSmoothingEnabled=false;
    ctx.drawImage(base,0,0);
    automatic=true;
    el('outcome').inert=true;
    el('review').dataset.victory=sect;
    el('review').hidden=false;
    text(el('stopReplay'),'승리 연출　건너뛰기');
    let start,previous=-1;
    function next(now) {
      if (reduced.matches) return stop();
      if (start===undefined) {
        if (!sheets.every(ready)) {
          if (now-waiting>1500 || sheets.some(s=>s.complete && !s.naturalWidth)) return stop();
          playback=requestAnimationFrame(next);
          return;
        }
        start=now;
      }
      const frame=Math.floor((now-start)*.03);
      if (frame>=159) return stop();
      if (frame!==previous) {
        previous=frame;
        ctx.clearRect(0,0,960,540);
        ctx.drawImage(base,0,0);
        const tile=frame%56;
        ctx.drawImage(sheets[Math.floor(frame/56)],tile%8*480,Math.floor(tile/8)*270,480,270,0,0,960,540);
      }
      playback=requestAnimationFrame(next);
    }
    playback=requestAnimationFrame(next);
  }

  function replay(auto) {
    if (!end || film.length<2 || !el('review').hidden) return;
    automatic=auto;
    el('outcome').inert=true;
    text(el('stopReplay'),auto?'마지막 일격　× 0.5　건너뛰기':'REPLAY　× 0.5　닫기');
    const canvas=el('replay');
    canvas.width=film[0].canvas.width;
    canvas.height=film[0].canvas.height;
    const ctx=canvas.getContext('2d'),start=performance.now();
    el('review').hidden=false;
    // Hold the confirmed final frame, then replay just the decisive exchange.
    // Reuse the manual replay buffer. Never drive update(), sound or input here.
    const last=film.at(-1);
    let index=auto ? film.findIndex(f=>(last.tick-f.tick)*tickMs<=850) : 0;
    const first=film[index].tick;
    function next(now) {
      const elapsed=now-start-(auto?150:0);
      const tick=first+elapsed/tickMs/2;
      while(index+1<film.length && film[index+1].tick<=tick) index++;
      if (tick>last.tick+(auto?110:400)/tickMs) return auto && victory ? playVictory() : stop();
      const source=elapsed<0 ? last.canvas : film[index].canvas;
      const scale=Math.min(canvas.width/source.width,canvas.height/source.height);
      const w=source.width*scale, h=source.height*scale;
      ctx.clearRect(0,0,canvas.width,canvas.height);
      ctx.drawImage(source,(canvas.width-w)/2,(canvas.height-h)/2,w,h);
      playback=requestAnimationFrame(next);
    }
    next(start);
  }

  function reset(){
    stop();
    film=[];
    end=tracking=false;
    intensity=0;
    featureId=featureSeq=shot=undefined;
    duelStory=false;
    delete wall.dataset.act;
    map.style.removeProperty('transform-origin');
    lens=lastKey=lastStory=currentStage=leader=focus=defender=null;
    duelIds=[];
    el('history').close();
    for(const id of ['duel','desk','stage','headline','recapPlay']) el(id).hidden=true;
    wall.classList.remove('live','final','ending','preview','pair');
    text(el('onAir'),'공용 전장');
  }

  function record(state){
    // The phone can lose its focus as soon as results arrive. Finish from the
    // last delivered battle image, never capture the empty results canvas.
    if (mobile && state.result && (!state.replayTarget || !map.width || !map.height)) {
      el('recapPlay').hidden=film.length<3;
      if (autoPending) { autoPending=false; replay(true); }
      return;
    }
    if (state.phase!=='battle' && !state.result) return;
    if (!map.width || !map.height || film.at(-1)?.tick===state.tick) {
      if (autoPending) { autoPending=false; replay(true); }
      return;
    }
    // A fixed 31-frame pool, at most 31 × 896 × 560 × 4 bytes. No readback or video encoding.
    const canvas=film.length>=31 ? film.shift().canvas : make('canvas');
    const scale=mobile ? Math.min(1,320/map.width,480/map.height) : Math.min(896/map.width,560/map.height);
    const w=Math.max(1,Math.round(map.width*scale)), h=Math.max(1,Math.round(map.height*scale));
    if (canvas.width!==w || canvas.height!==h) { canvas.width=w; canvas.height=h; }
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#101f36';
    ctx.fillRect(0,0,w,h);
    ctx.drawImage(map,0,0,w,h);
    if (duelIds.length && (!state.result || state.replayTarget)) {
      ctx.font='bold '+Math.max(12,Math.round(w*.021))+'px HyeanGungseo, Gungsuh, 궁서, serif';
      duelIds.forEach((id,i)=>{
        const p=state.players.find(p=>p.id===id);
        ctx.fillStyle=paint[i];
        ctx.textAlign=i?'right':'left';
        ctx.fillText(p.nickname+'   HP '+p.hp,i?w-14:14,Math.min(31,h*.08),w*.46);
      });
    }
    film.push({canvas,tick:state.tick});
    while ((state.tick-film[0].tick)*tickMs>3000) film.shift();
    if (end) el('recapPlay').hidden=film.length<3;
    if (autoPending) {
      autoPending=false;
      replay(true);
    }
  }

  // Fade the floor through progressively cooler shadows. Draw all combat
  // indicators afterwards at full brightness, including the hazard telegraphs.
  function backdrop(ctx,points,w,h,now) {
    const amount=prominence(now);
    const at=amount && points.get(featureId);
    if (!intensity && !at) return;
    const x=at ? at.x : w/2, y=at ? at.y : h/2;
    const peak=at && shot?.id===featureId ? strength(now) : 0;
    const range=Math.max(w,h)*(.62-.23*peak);
    const light=ctx.createRadialGradient(x,y,0,x,y,range);
    light.addColorStop(0,at ? featureTint+'70' : 'transparent');
    light.addColorStop(.21,'#0d13301a');
    light.addColorStop(.52,'#0d13308c');
    light.addColorStop(1,'#040714eb');
    ctx.save();
    ctx.globalAlpha=Math.min(.88,intensity+(at ? amount*.46+peak*.31 : 0));
    ctx.fillStyle=light;
    ctx.fillRect(0,0,w,h);
    // Taper the outer ink strokes towards the subject. Leave the inner
    // third clear for the attack, and draw every hazard and label above it.
    if (peak>0) {
      ctx.translate(Math.round(x),Math.round(y));
      const reach=Math.max(w,h);
      for(let i=0;i<28;i++){
        const angle=(i+.45+(i%3)*.11)*Math.PI/14;
        const dx=Math.cos(angle),dy=Math.sin(angle);
        const end=reach*(.31+.045*(i%5)-.15*peak);
        const thickness=reach*(i%4 ? .009 : .007);
        ctx.globalAlpha=peak*(i%4 ? .36 : .32);
        ctx.fillStyle=i%4 ? '#081427' : featureTint;
        ctx.beginPath();
        ctx.moveTo(dx*end,dy*end);
        ctx.lineTo(dx*reach,dy*reach);
        ctx.lineTo(dx*reach-dy*thickness,dy*reach+dx*thickness);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  function prominence(now) {
    if (!featureId || end || reduced.matches) return 0;
    const age=now-featureStart;
    if (duelStory) return Math.max(0,Math.min(1,age/65,(450-age)/150));
    return Math.max(0,Math.min(1,age/260,(2100-age)/550));
  }

  // A headline names the protagonist. Only the matching combat record can
  // authorize a cut. A cast, a kill count or a translated title cannot.
  const decisive = new Set(['HU1','HU2','HU3','SU1','S11','TU3','T04','T05']);
  function contact(state, event) {
    const {id, tick} = event;
    if (state.cues?.some(c=>c.owner===id && c.start===tick && c.kind==='H07Parry' && c.guards===0))
      return {id};
    let burst, transfer;
    for (const hit of state.feedback || []) {
      if (hit.owner!==id || hit.tick!==tick || !hit.target) continue;
      if (hit.kind==='T06') transfer=hit;
      if (hit.value<=0) continue;
      if (decisive.has(hit.kind)) return {id,x:hit.x,y:hit.y};
      if (hit.kind==='poison') burst=hit;
    }
    if (burst && transfer) return {id,x:transfer.x,y:transfer.y};
  }

  function strength(now) {
    if (!shot) return 0;
    const age=now-shot.start;
    const t=Math.max(0,Math.min(1,age/80,(450-age)/150));
    const weight=t*t*(3-2*t);
    return shot.release==null ? weight :
      Math.min(weight,shot.weight*Math.max(0,1-(now-shot.release)/120));
  }

  // Blend over the live overview, never over the previous close-up. The
  // ordinary camera keeps tracking survivors throughout the 450 ms cut.
  function compose(view,world,w,h,top,now,rules,floorHeight) {
    if (!shot) return view;
    const amount=strength(now);
    if (reduced.matches || end || !world.has(shot.id) || (!amount && now>shot.start)) {
      shot=null;
      return view;
    }
    const actor=world.get(shot.id);
    const peak=view.scale*(lens ? 1.45 : 2.3);
    const midY=(h+top-46)/2;
    const drift=(value,center,room)=>Math.max(-room,Math.min(room,((value??center)-center)*.3*peak));
    const dx=drift(shot.x,actor.x,w*.21);
    const dy=drift(shot.y,actor.y,Math.max(0,(h-top-46)*.21));
    const mix=(a,b)=>a+(b-a)*amount;
    // Near an outer railing, place the fighter off centre rather than
    // bringing the empty space outside the arena into the shot.
    const cover=(offset,length,lo,hi)=>length>=hi-lo ?
      Math.max(hi-length,Math.min(lo,offset)) : (lo+hi-length)/2;
    const x=cover(w/2-dx-actor.x*peak,rules.width*peak,0,w);
    const inset=(rules.height-floorHeight)*peak/2;
    const y=cover(midY-dy-actor.y*peak+inset,floorHeight*peak,top,h-46)-inset;
    return {scale:mix(view.scale,peak),ox:mix(view.ox,x),oy:mix(view.oy,y),amount,id:shot.id};
  }

  function camera(living,world,hazards,w,h,top,now){
    const xs=[],ys=[];
    for (const p of living) {
      const {x,y}=world.get(p.id);
      xs.push(x); ys.push(y);
    }
    for (const a of hazards) {
      const r=a.radius||0;
      xs.push(a.x-r,a.x+r,(a.endX??a.x)-r,(a.endX??a.x)+r);
      ys.push(a.y-r,a.y+r,(a.endY??a.y)-r,(a.endY??a.y)+r);
    }
    const l=Math.min(...xs),r=Math.max(...xs),u=Math.min(...ys),d=Math.max(...ys);
    const cap=living.length<=2?3.6:living.length<=4?2.8:living.length<=8?2.1:1.6;
    const amount=mobile ? prominence(now) : 0;
    const at=amount && world.get(featureId);
    const width=Math.max(1,w-(mobile?84:146)), height=Math.max(1,h-top-(mobile?132:170));
    const zoom=cap*(mobile ? Math.min(.68,w/740) : w/1150);
    const target=Math.max(.001,Math.min(zoom*(1+.14*amount),width/Math.max(1,r-l),height/Math.max(1,d-u)));
    let cx=(l+r)/2,cy=(u+d)/2;
    if (at) {
      cx+=(at.x-cx)*amount*.6;
      cy+=(at.y-cy)*amount*.6;
    }
    const blend=!lens || reduced.matches ? 1 : 1-Math.exp(-Math.max(0,now-lens.t)/165);
    const follow=(a,b)=>a+(b-a)*blend;
    const fit=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
    const scale=Math.min(target,follow(lens?.scale??target,target));
    const rx=width/scale/2,ry=height/scale/2;
    // Always retain a fitted overview behind the optional public close-up.
    cx=fit(cx,r-rx,l+rx);
    cy=fit(cy,d-ry,u+ry);
    const x=fit(follow(lens?.x??cx,cx),r-rx,l+rx);
    const y=fit(follow(lens?.y??cy,cy),d-ry,u+ry);
    tracking=amount>0 || Math.abs(x-cx)+Math.abs(y-cy)+100*Math.abs(scale-target)>.1;
    lens={x,y,scale,t:now,duel:living.length===2,w,h,top};
    return {scale,ox:w/2-x*scale,oy:(h+top-46)/2-y*scale};
  }

  function mark(ctx,p,x,y,r){
    if (p.id!==leader && p.id!==focus && p.id!==defender) return;
    ctx.save();
    ctx.strokeStyle=p.id===defender?'#fbf8e6':'#ffd269';
    ctx.lineWidth=2.5;
    ctx.shadowColor='#8d4914';ctx.shadowBlur=4;
    ctx.beginPath();ctx.ellipse(x,y+r*.8,r+4,6,0,0,Math.PI*2);ctx.stroke();
    if (p.id===defender) {
      ctx.fillStyle='#ffdb88';
      ctx.font='bold 15px HyeanGungseo, Gungsuh, 궁서, serif';
      ctx.fillText('♛',x+r+4,y-2);
    }
    if (p.id===focus) {
      ctx.beginPath();ctx.arc(x,y,r+4,0,Math.PI*2);ctx.stroke();
    }
    ctx.restore();
  }
  function identify(ctx,p,x,y,seal){
    const i=duelIds.indexOf(p.id);
    if (i<0) return;
    ctx.save();
    ctx.font='900 14px HyeanGungseo, Gungsuh, 궁서, serif';
    ctx.fillStyle=paint[i];
    ctx.lineWidth=4;
    const tag=p.nickname || '#'+p.id;
    const half=ctx.measureText(tag).width/2;
    const tagX=Math.max(half+2,Math.min(map.clientWidth-half-18,x-8));
    ctx.strokeText(tag,tagX,y-8);ctx.fillText(tag,tagX,y-8);
    if (seal?.naturalWidth) {
      ctx.beginPath(); ctx.arc(tagX+half+9,y-8,7,0,Math.PI*2);
      ctx.fillStyle='#ffefcb';ctx.fill();
      ctx.drawImage(seal,tagX+half+3,y-14,12,12);
    }
    ctx.restore();
  }

  function score(p,i,kills,tick){
    const panel=panels[i];
    panel.querySelector('b').dataset.sect=p.augment;
    text(panel.querySelector('b'),p.nickname);
    panel.querySelector('b').title = p.nickname;
    text(panel.querySelector('strong'),String(p.hp));
    const info=[schools[p.augment],kills+'킬',p.stunUntil>tick?'기절':modes[p.mode]];
    if (p.shield) info.push('보호막 '+p.shield);
    text(panel.querySelector('small'),info.join('  ·  '));
    panel.classList.toggle('danger',p.hp<=maxHp*.2);
    for(const bar of panel.querySelectorAll('i'))bar.style.width=(p.hp/maxHp*100)+'%';
  }

  function post(state,byId,prev) {
    const liveEnd=prev?.phase==='battle';
    const duration=Math.max(1,state.tick || state.broadcast?.tick || 0);
    const {result,broadcast:stats={}}=state;
    const {finish,best}=stats;
    text(el('verdict'),'최종 판정');
    el('prologue').hidden=!result.victoryLine;
    wall.classList.add('final');
    const first=film.findIndex(f=>(state.tick-f.tick)*tickMs<=850);
    autoPending=liveEnd && duelIds.length===2 && !reduced.matches && first>=0 && film.length-first>=3;
    finaleDelay=autoPending ? .15+2*(state.tick-film[first].tick)*tickMs/1000 : 0;
    const sect=result.sect;
    if (!mobile && art && liveEnd && !reduced.matches && result.winner && Object.hasOwn(centers,sect)) {
      const winner=prev.players.find(p=>p.id===result.winner);
      const rival=prev.alive===2 && prev.players.find(p=>p.hp>0 && p.id!==result.winner);
      const sheets=[0,1,2].map(i=>art.loadImage('Victory-'+sect+'-'+i+'.webp',null));
      victory={sect,sheets,winner:{...winner,augment:sect},rival};
      if (!autoPending) playVictory();
    }
    wall.classList.toggle('ending',liveEnd && !autoPending && !victory);
    el('highlight').hidden=!best;
    if(best)text(el('highlight'),['경기 명장면',time(best.tick*tickMs/1000),(byId.get(best.id)?.nickname ?? state.nicknames?.[best.id]),best.title,best.detail].filter(Boolean).join('  ·  '));
    el('journey').hidden=!finish;
    el('historyOpen').hidden=!finish?.victims.length;
    if(!finish)return;
    const chart=el('chart'),ctx=chart.getContext('2d');
    ctx.clearRect(0,0,chart.width,chart.height);
    ctx.strokeStyle='#65e5c8';ctx.lineWidth=3;
    ctx.beginPath();
    ctx.moveTo(0,4);
    for (const [tick,hp] of finish.hp)ctx.lineTo(tick/duration*798,4+64*(1-hp/maxHp));
    ctx.stroke();
    ctx.fillStyle='#ffd377';
    const list=el('history').querySelector('ol');
    list.replaceChildren(...finish.victims.map(({tick,target})=>{
      ctx.fillRect(tick/duration*798-2,62,4,10);
      return make('li',time(tick*tickMs/1000)+'　'+(byId.get(target)?.nickname ?? state.nicknames?.[target] ?? '현자'));
    }));
    text(el('journey').firstElementChild,'우승자 체력 변화　·　'+finish.victims.length+'킬　·　'+time(duration*tickMs/1000));
  }

  function update(state,prev,rules){
    const live=state.phase==='battle',preview=['selection','zone'].includes(state.phase);
    if ((!live && !preview && !state.result) || (prev && state.tick<prev.tick) || (end && !state.result)) {
      if (end || currentStage || film.length) reset();
    }
    if (end || (!live && !preview && !state.result)) return;
    tickMs=rules.tickMs;maxHp=rules.maxHp;
    const data=state.broadcast||{};
    const names=state.nicknames||{};
    if (mobile && prev?.watching!==state.watching && !state.result) lens=null;
    const byId=new Map(state.players.map(p=>[p.id,p]));
    const kills=new Map(state.players.map((p,i)=>[p.id,data.kills?.[i]||0]));
    const standings=data.leaders?.map(([id,value,augment])=>{
      kills.set(id,value);
      return byId.get(id) || {id,nickname:names[id],augment};
    });
    if (state.result) {
      end=true;tracking=false;shot=null;
      wall.classList.remove('live','preview','pair');
      el('duel').hidden=el('stage').hidden=el('headline').hidden=el('desk').hidden=true;
      text(el('onAir'),'경기 종료');
      post(state,byId,prev);
      return;
    }
    const alive=state.players.filter(p=>p.hp);
    const n=mobile ? state.alive : alive.length;
    const stats='개인전　 /　 '+(state.count-n)+'명 탈락';
    if(el('tick').dataset.stats!==stats)el('tick').dataset.stats=stats;
    const order=standings || alive.slice().sort((a,b)=>kills.get(b.id)-kills.get(a.id)||a.id-b.id);
    const stage=live?title(n,state.count):'출전 문파';
    if (n>16 || (mobile && state.manual && n>2)) {lens=null;tracking=false;}
    leader=kills.get(order[0]?.id)>0 ? order[0].id : 0;
    defender=data.defender;
    focus=data.focus?.id;
    const act=n<=2?5:n<=4?4:n<=8?3:n<=16?2:n<=50?1:0;
    intensity=live ? [0,.18,.33,.49,.65,.83][act] : 0;
    if (wall.dataset.act!==String(act)) wall.dataset.act=String(act);
    const event=data.focus;
    const now=performance.now();
    if (!live || !prev || prev.phase!=='battle' || prev.tick>state.tick) {
      featureId=featureSeq=shot=undefined;
      duelStory=false;
    }
    const fresh=event?.id && (featureSeq==null || event.seq>featureSeq);
    if (shot && shot.release==null && (fresh || !byId.get(shot.id)?.hp || !event)) {
      shot.weight=strength(now);
      shot.release=now;
    }
    if (!live || !event?.id || !byId.get(event.id)?.hp) {
      featureId=undefined;
      duelStory=false;
    }
    if (live && fresh) {
      featureSeq=event.seq;
      const recent=prev?.phase==='battle' && event.tick>prev.tick &&
        event.tick<=state.tick && state.tick-event.tick<2 && byId.get(event.id)?.hp;
      const subject=!mobile && recent && contact(state,event);
      duelStory=!!subject;
      featureId=recent && (n!==2 || duelStory || event.title==='기사회생') ? event.id : undefined;
      featureStart=now;
      featureTint=tint[byId.get(event.id)?.augment] || '#ffcc76';
      if (subject && !reduced.matches && (!shot || now-shot.start>=450))
        shot={...subject,start:now};
    }
    wall.classList.toggle('live',live);
    wall.classList.toggle('preview',preview);
    wall.classList.toggle('pair',live && n===2);
    el('stage').hidden=!live;
    text(el('stage'),stage);
    if (live && stage!==currentStage && !reduced.matches) {
      el('stage').animate([{opacity:.3,transform:'scale(.92)'},{opacity:1,transform:'scale(1)'}],{duration:380});
    }
    text(el('onAir'),live?'● LIVE　'+time(state.tick*tickMs/1000):'공용 전장');
    const duel=live && n===2;
    el('desk').hidden=duel;
    el('duel').hidden=!duel;
    if (duel) {
      if (!duelIds.length || duelIds.some(id=>!byId.get(id)?.hp)) duelIds=alive.slice().sort((a,b)=>a.x-b.x).map(p=>p.id);
      duelIds.forEach((id,i)=>score(byId.get(id),i,kills.get(id),state.tick));
    } else duelIds=[];
    const key=JSON.stringify([live,n,data.counts,order.slice(0,n<=8?8:5).map(p=>[p.id,kills.get(p.id),n<=8?p.hp:0]),defender]);
    if(key!==lastKey) {
      lastKey=key;
      text(el('schoolTitle'),live?'문파별 생존':'문파별 출전');
      el('schoolCounts').replaceChildren(...Object.entries(schools).map(([key,name])=>{
        const item=make('div');item.className=key;
        item.dataset.sect=key;
        item.append(make('small',name),make('b',data.counts?.[key] ?? alive.filter(p=>p.augment===key).length));
        return item;
      }));
      text(el('ladderTitle'),n<=8?'생존자  /  '+n:'생존 킬 순위');
      el('standings').replaceChildren(...order.slice(0,n<=8?8:5).map((p,i)=>{
        const row=make('li');
        row.className=p.augment;
        const name=make('b',p.nickname);
        name.dataset.sect=p.augment;
        const rank=make('span',p.id===defender?'♛':String(i+1).padStart(2,'0'));
        row.append(rank,name,make('strong',kills.get(p.id)+' 킬'));
        if(p.id===leader)row.classList.add('leading');
        if(n<=8 && p.hp!=null) {
          const hp=make('i');hp.style.width=p.hp/maxHp*100+'%';
          row.append(hp);
          name.append(make('small','　HP '+p.hp));
        }
        return row;
      }));
    }
    const supported=Number(Object.keys(data.cheers||{})[0]);
    const top=mobile && supported ? {id:supported,nickname:names[supported]} : alive.filter(p=>data.cheers?.[p.id]).sort((a,b)=>data.cheers[b.id]-data.cheers[a.id])[0];
    const support=top?'♥ '+top.nickname+'　응원 '+data.cheers[top.id]+'회':
      data.previousName?'♛ 직전 우승　'+data.previousName:'';
    el('support').hidden=!support;text(el('support'),support);
    const stories=data.events||[];
    const storyKey=stories[0]?.seq||0;
    if(lastStory!==storyKey){
      lastStory=storyKey;
      el('stories').replaceChildren(...stories.map(e=>{
        const item=make('div');
        item.append(make('b',e.title),make('span',[(byId.get(e.id)?.nickname ?? state.nicknames?.[e.id]),e.detail].filter(Boolean).join(' · ')));
        return item;
      }));
      if (!stories.length) text(el('stories'),'첫 교전을 기다리고 있습니다');
    }
    const headline=el('headline');
    const e=data.focus;
    const banner=e && live && (!duel || duelStory || e.title==='기사회생');
    headline.hidden=!banner;
    if (banner) {
      text(headline,[(byId.get(e.id)?.nickname ?? state.nicknames?.[e.id]),e.title,e.detail].filter(Boolean).join('　'));
      if(headline.dataset.seq!==String(e.seq)) {
        headline.dataset.seq=e.seq;
        if (!reduced.matches)headline.animate([{opacity:0,transform:'translateY(10px)'},{opacity:1,transform:'none'}],{duration:180});
      }
    }
    currentStage=stage;
  }
  return {update,reset,record,mark,identify,camera,compose,backdrop,disconnect:stop,
    get finaleDelay(){return finaleDelay;},
    get tracking(){return tracking || !!shot || prominence(performance.now())>0;},
    get duel(){return !!duelIds.length && !end;},
    get lastLens(){return lens;}};
};
