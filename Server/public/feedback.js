'use strict';

// Damage tiers belong to one simulation tick. Only the yellow trail spans hits.
globalThis.createHealthBars = function createHealthBars() {
  const bars = new Map();
  function trail(bar,now) {
    const elapsed = Math.max(0,now-bar.start-(bar.hp ? 120 : 0));
    const progress = Math.min(1,elapsed/(bar.hp ? 460 : 140));
    return bar.hp+(bar.from-bar.hp)*(1-progress)**2;
  }
  function collect(state,previous,before,losses,now,maxHp,tickMs) {
    const both = state.tick-previous.tick > 1;
    for (const p of state.players) {
      const prev = before.get(p.id);
      if (!prev) { bars.delete(p.id); continue; }
      const a = both ? losses.get(p.id*2)||0 : 0;
      const b = losses.get(p.id*2+1)||0;
      const flags = p.healthEvents & (both ? 15 : 3);
      const loss = prev.hp-p.hp;
      // The wall uses its full JSON hit log. Phones carry authoritative flags
      // even if a heal masks damage or the personal hit list has been clipped.
      const afterHeal = (flags&8) && !(flags&2) && (p.impact&2);
      const healed = p.hp>0 && !afterHeal && (p.healthEvents == null ? a+b>loss : !!(flags&10) || loss<0);
      const heavy = p.healthEvents == null ? Math.max(a,b, !a&&!b ? loss : 0)*5>=maxHp : !!(flags&5);
      const hit = heavy || a || b || loss>0 || (p.impact & (both ? 10 : 2));
      if (!hit && !healed) continue;
      const prior = !afterHeal && bars.get(p.id);
      const from = healed ? p.hp : Math.max(prev.hp,prior ? trail(prior,now) : 0);
      const repeated = both && (p.healthEvents == null ? Math.min(a,b)*5>=maxHp : (flags&5)===5);
      bars.set(p.id,{hp:p.hp,from,start:now,heavy,healed,hit:!!hit,
        repeat:repeated ? tickMs : 0, end:now+(p.hp ? healed ? 340 : 580 : 140)});
    }
  }
  function advance(now) {
    for (const [id,bar] of bars) if (now>=bar.end) bars.delete(id);
    return bars.size>0;
  }
  function flash(bar,now) {
    let age=now-bar.start;
    if (bar.repeat && age>=bar.repeat) age-=bar.repeat;
    return Math.max(0,1-age/(bar.heavy ? 160 : 100));
  }
  function marker(ctx,p,x,y,width,height,color,maxHp,now) {
    if (!p.hp) return;
    const bar=bars.get(p.id);
    if (bar && bar.from>p.hp) {
      ctx.fillStyle='#ffda55';
      ctx.fillRect(x,y,width*trail(bar,now)/maxHp,height);
    }
    const fill=width*p.hp/maxHp;
    ctx.fillStyle=p.hp*5<=maxHp ? '#ff4658' : color;
    ctx.fillRect(x,y,fill,height);
    if (!bar) return;
    const alpha=ctx.globalAlpha;
    if (bar.healed) {
      ctx.globalAlpha=alpha*Math.max(0,1-(now-bar.start)/340);
      ctx.fillStyle='#baff76';
      ctx.fillRect(x,y-1,fill,height+2);
    }
    if (bar.heavy) {
      ctx.globalAlpha=alpha*flash(bar,now);
      ctx.fillStyle='#fff';
      ctx.fillRect(x,y,fill,height);
    }
    ctx.globalAlpha=alpha;
  }
  return {collect,advance,marker,trail,flash,reset:()=>bars.clear(),get:id=>bars.get(id)};
};

// The canvas and the combat strip consume the same confirmed events. Never
// infer a contact from a button, a telegraph, a swing or a missing player.
globalThis.createBattleFeedback = function createBattleFeedback(ctx,wall) {
  const fire='#ffac82',gold='#ffda80',mint='#67f3c0',ice='#99dfff',ink='#09182d';
  const colors={hwasan:fire,shaolin:gold,tang:mint};
  const damage=new Set(['hit','H01','H03','H04','H06','H09','H10','H13','H14','HU1','HU2','HU3',
    'S04','S11','SU1','poison','T04','T05','TU3']);
  const poison=new Set(['poison','T04','T05']);
  const heal=new Set(['heal','S10','SU2','T12']);
  const labels={
    H01:'돌파',H03:'분광',H04:'강검',H06:'장검',H08:'반전',H09:'차력',H10:'잔향',H13:'복귀',H14:'회풍',H15:'잔영',
    HU1:'일섬',HU2:'매화검',HU3:'무영검',S01:'추격',S02:'밀침',S03:'끌어오기',S04:'파산',
    S07:'금강불괴',S09:'고정',S11:'벽 충돌',S13:'사자후',S14:'돌파',S15:'금강보',SU1:'연권',SU3:'장벽 형성',
    T04:'오독 폭발',T05:'잔독 폭발',T06:'전이',T07:'독무호신',T08:'반혼향',T09:'독막',T13:'연막',
    T14:'무효',T15:'봉독',TU3:'만천화우',hit:'명중',kill:'처치',guard:'흡수',mark:'표식',charge:'축적',
    poison:'독 폭발',counter:'반격',evade:'무효'
  };
  const strong=new Set(['H04','H09','HU1','HU2','HU3','SU1','TU3']);
  const popupMs=750;
  const popups=[],active=[],winds=[];
  let message=null;
  function reset(){
    active.length=0;
    popups.length=0;
    winds.length=0;
    message=null;
  }
  function announce(text,color,start,rank){
    if(!wall&&(!message||message.until<=start||message.rank<=rank))
      message={text,color,rank,until:start+(rank===6?1350:rank>3?650:410)};
  }
  // Numbers outlive the impact sparks. Alternate sides and heights on rapid hits.
  function popup(e,start,label,color,big=false){
    const result=label==='MISS'||label==='BLOCK';
    if(result&&popups.some(p=>p.target===e.target&&p.tick===e.tick&&p.label===label))return;
    const prior=popups.findLast(p=>p.target===e.target&&start-p.start<popupMs);
    const lane=prior?(prior.lane+1)%4:0;
    if(popups.length>=32)popups.shift();
    popups.push({target:e.target,tick:e.tick,x:e.x,y:e.y,start,label,color,big,lane,result});
  }
  function collect(state,prev,now,tickMs,baseReach,maxHp){
    const people=new Map(state.players.map(p=>[p.id,p]));
    const focus=wall?0:state.watching||state.selfId;
    const mine=people.get(focus);
    const tint=colors[mine?.augment]||gold;
    const fresh=t=>t>prev.tick&&t<=state.tick&&state.tick-t<2;
    const grouped=new Map();
    let victims=0,kills=0;
    const events=(state.feedback||[]).filter(e=>fresh(e.tick));
    // A phone snapshot can contain two releases. Match each to its own cast point.
    for(const p of state.players){
      if(p.augment!=='tang'||!p.spraying||!p.hp)continue;
      for(let age=1;age>=0;age--){
        const tick=state.tick-age;
        if(!fresh(tick)||!(p.actionMask & (1<<age)))continue;
        const cue=events.find(e=>e.owner===p.id&&e.tick===tick&&
          (e.kind==='T13'||e.kind==='T07'||e.kind==='T15'));
        const at=cue||p;
        // Only the newer release has a radius in a double snapshot.
        const reach=age && p.actionMask===3 && cue ? (cue.kind==='T13' ? 64.8 : cue.kind==='T15' ? 115.2 : baseReach) : p.reach||baseReach;
        winds.push({...(p.fivePoisons && {strong:true}),x:at.x,y:at.y,reach,start:now-age*tickMs});
      }
    }
    const previousTargets=new Set(events.filter(e=>e.tick<state.tick&&e.target&&damage.has(e.kind)).map(e=>e.target));
    // Even when the three-hit phone history is clipped, parries and full
    // absorptions have their own confirmations. Never infer them from stance.
    for(const cue of state.cues||[])if(cue.kind==='H07Parry'&&fresh(cue.start)&&(wall||cue.owner===focus)){
      const p=people.get(cue.owner);
      if(p)popup({target:p.id,tick:cue.start,x:p.x,y:p.y},now,'BLOCK',ice);
      if(cue.owner===focus)announce('패링 · '+cue.guards+'회 남음',ice,now,3);
    }
    if(mine)for(let age=1;age>=0;age--){
      const tick=state.tick-age;
      if(fresh(tick)&&((mine.impact>>(2*age))&3)===1)
        popup({target:focus,tick,x:mine.x,y:mine.y},now,'BLOCK',ice);
    }
    if(mine?.hp&&!state.watching&&state.cards?.includes('H11')&&prev.guardReady>prev.tick&&
       state.guardReady===prev.guardReady&&state.guardReady<=state.tick)announce('수비 준비',ice,now,1);
    for(const e of events) {
      const {owner,target,kind,value}=e;
      if(kind==='stack')continue; // The persistent crest replaces legacy stack cues.
      if(!target&&kind==='H14')continue; // Ignore legacy range rings.
      if(!target&&kind==='hit'){
        if(owner===focus)victims=Math.max(victims,value);
        continue;
      }
      const color=colors[people.get(owner)?.augment]||({H:fire,S:gold,T:mint})[kind[0]]||gold;
      const start=now+(e.tick===state.tick&&previousTargets.has(target)?tickMs:0);
      // Directed evades also cover a released attack that missed its original target.
      if(kind==='evade'||kind==='T14'){
        if(wall||owner===focus||target===focus)popup(e,start,'MISS',mint);
        if(owner!==target)continue;
      }
      if(target&&damage.has(kind)){
        if(!value)continue;
        const key=e.tick+':'+owner+':'+target;
        const last=grouped.get(key);
        if(last){
          last.value+=value;
          last.big ||= strong.has(kind);
          last.venom ||= poison.has(kind);
          if(kind==='H10')last.echo=true;
          if(kind==='H09')last.charge=true;
          if(last.kind==='hit')last.kind=kind;
        }else{
          const echo=kind==='H10';
          const charge=kind==='H09'||(echo&&state.swings?.some(s=>s.from===owner&&s.tick===e.tick&&s.force));
          grouped.set(key,{...e,color,start,impact:true,echo,charge,big:charge||strong.has(kind),venom:poison.has(kind)});
        }
        continue;
      }
      if(kind==='kill'&&owner===focus)kills++;
      if(kind==='SU3'&&wall)continue;
      if(owner===focus&&kind!=='kill'){
        if(value&&heal.has(kind))popup(e,start,'+'+value,mint);
        const absorbed=kind==='guard'||kind==='S07';
        if(value&&absorbed&&!popups.some(p=>p.tick===e.tick&&p.target===target&&p.label==='BLOCK')&&
          !state.hits?.some(h=>h.tick===e.tick&&h.to===target&&h.damage===0&&!h.miss))
          popup(e,start,(kind==='guard'?'흡수 ':'차단 ')+value,kind==='guard'?ice:gold);
        if(heal.has(kind))announce('회복 +'+value,mint,now,1);
        else if(kind==='guard')announce('흡수 '+value,ice,now,3);
        else if(kind==='S07')announce('금강불괴 · '+value+' 차단',gold,now,3);
        else if(kind==='charge')announce('차력 '+value+'/3',fire,now,2);
        else if(kind==='T09')announce('독막 −'+value+'%',mint,now,2);
        else if(kind==='counter')announce('반격 · '+value+'명',gold,now,3);
        else if(labels[kind]&&kind!=='H14')announce(labels[kind],color,now,2);
      }
      if(kind!=='S03'&&kind!=='counter'&&kind!=='T07'&&kind!=='T15')active.push({...e,color,start});
    }
    // The hit log overlaps feedback, but also contains hazards and basic attacks.
    // Each stream can be truncated separately. Never add the two totals together.
    for(const h of state.hits||[]){
      if(!fresh(h.tick)||(!wall&&h.from!==focus&&h.to!==focus))continue;
      if(h.damage===0){
        const target=people.get(h.to)||prev.players?.find(p=>p.id===h.to);
        if(target)popup({target:h.to,tick:h.tick,x:target.x,y:target.y},now,h.miss?'MISS':'BLOCK',h.miss?mint:ice);
        continue;
      }
      const key=h.tick+':'+h.from+':'+h.to;
      let row=grouped.get(key);
      if(!row){
        const target=people.get(h.to)||prev.players?.find(p=>p.id===h.to);
        if(!target)continue;
        row={owner:h.from,target:h.to,x:target.x,y:target.y,kind:'hit',value:0,start:now};
        grouped.set(key,row);
      }
      row.logged=(row.logged||0)+h.damage;
    }
    let best;
    for(const e of grouped.values()){
      const amount=Math.max(e.value,e.logged||0);
      const big=e.big||amount>=20;
      const received=e.target===focus;
      if(wall?big||state.alive<=16:received||e.owner===focus){
        const color=e.venom?'#d89bff':received?'#ff6069':big?gold:'#fff';
        popup(e,e.start,(received&&e.venom?'독 ':'')+'−'+amount,color,big);
      }
      if(!e.impact)continue;
      active.push(e);
      if(e.owner===focus&&(!best||e.value>best.value))best=e;
    }
    if(!best&&victims>1)announce('명중  '+victims+'명',tint,now,3);
    if(best){
      const title=best.charge&&best.echo?'차력·잔향':best.charge?'차력':best.echo?'잔향':labels[best.kind];
      announce(title+'  '+(victims>1?victims+'명':best.value),tint,now,3);
    }
    kills=Math.max(kills,(state.kills||0)-(prev.kills||0));
    // Only label a comeback with evidence of a real kill reward. A phone
    // can miss a feedback slot, or take another hit in the second tick.
    if(kills && mine?.hp && !state.watching && state.phase==='battle'){
      const reward=Math.floor(maxHp/2);
      const restored=events.find(e=>e.owner===focus && e.kind==='heal' && e.value===reward);
      if(restored && (restored.tick===state.tick || !(mine.impact&3))){
        // Same-tick passive healing precedes the reward and already belongs
        // to the pre-reward HP. Discard only healing from a later tick.
        const later=events.filter(e=>e.owner===focus && e.tick>restored.tick && heal.has(e.kind));
        const start=mine.hp-reward-later.reduce((sum,e)=>sum+e.value,0);
        if(start>0 && start<=maxHp*.1 && mine.hp<maxHp)
          announce('기사회생  '+start+' → '+(start+reward),mint,now,6);
      }
    }
    if(kills)announce((victims>1?victims+'명 명중 · ':'')+(best?.kind==='TU3'?'만천화우 · ':'')+(kills>1?kills+'명 ':'')+'처치',gold,now,5);
    // Prefer death locations and high-impact contacts in a packed arena.
    if(active.length>48){
      const weight=e=>e.kind==='kill'?4:e.kind==='T13'?3:e.impact?2:1;
      active.sort((a,b)=>weight(b)-weight(a)||b.start-a.start);
      active.length=48;
    }
  }

  function ring(x,y,r,color,width,part=1) {
    ctx.beginPath();
    ctx.arc(x,y,r,-Math.PI/2,-Math.PI/2+2*Math.PI*part);
    ctx.lineWidth=width;ctx.strokeStyle=color;ctx.stroke();
  }
  function line(a,b,color,width){
    ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);
    ctx.lineWidth=width;ctx.strokeStyle=color;ctx.stroke();
  }
  function text(value,x,y,color,size){
    ctx.font='bold '+size+'px HyeanGungseo, Gungsuh, 궁서, serif';
    ctx.strokeStyle=ink;ctx.lineWidth=3;ctx.strokeText(value,x,y);
    ctx.fillStyle=color;ctx.fillText(value,x,y);
  }
  function world(now,positions,markers,ox,oy,scale,r,focus,dense){
    ctx.save();
    ctx.lineJoin=ctx.lineCap='round';
    ctx.textAlign='center';ctx.textBaseline='middle';
    for(let i=active.length-1;i>=0;i--){
      const e=active[i],{owner,target,kind,value}=e;
      const t=(now-e.start)/(kind==='kill'?450:e.impact?300:320);
      if(t>=1){active.splice(i,1);continue;}
      if(t<0||kind==='S09'||kind==='S11'||kind==='S13'||kind==='S15')continue;
      const fixed={x:ox+e.x*scale,y:oy+e.y*scale};
      const from=markers?.get(owner)||positions.get(owner);
      const to=markers?.get(target)||positions.get(target);
      const {x,y}=kind==='kill'?fixed:to||fixed;
      const color=e.color;
      ctx.globalAlpha=(1-t*t)*(dense&&owner!==focus?.id ? .64:1);
      if(e.impact){
        const venom=poison.has(kind);
        const power=value>=60?3:value>=30?2:value>=13?1:0;
        const a=from?Math.atan2(y-from.y,x-from.x):0;
        const extent=r*(.72+.21*power+t*.5);
        if(venom||kind==='TU3'||kind==='HU2')ring(x,y,extent+5*t,color,2+power*.7);
        const p=venom?6+power*2:4;
        for(let j=0;j<p;j++){
          const angle=a+j*2*Math.PI/p+(venom?t*.55:.62);
          const dx=Math.cos(angle),dy=Math.sin(angle);
          const end=extent+(1-t)*(6+power*3);
          line({x:x+dx*extent,y:y+dy*extent},{x:x+dx*end,y:y+dy*end},j%2?color:'#fff9da',1.6+power*.5);
        }
        if(kind==='HU3'||kind==='H01'||kind==='H13'){
          // Keep the connection between the bodies so it cannot cover either face.
          if(from&&Math.hypot(x-from.x,y-from.y)>r*1.6){
            const dx=Math.cos(a)*r*.8,dy=Math.sin(a)*r*.8;
            line({x:from.x+dx,y:from.y+dy},{x:x-dx,y:y-dy},color,2);
          }
        }
        if(e.echo||kind==='H10'||kind==='H04'||e.charge){
          const d=r*(1+t*.5);
          line({x:x-d,y:y+d*.55},{x:x+d,y:y-d*.55},e.echo?'#ffbae2':'#fff4a0',3);
        }
      }else if(kind==='kill'){
        ring(x,y,r*(.6+t*1.3),gold,2);
        if(owner===focus?.id)text('처치',x,y-14*t,gold,14);
      }else if(kind==='mark'){
        if(!dense||owner===focus?.id)ring(x,y,r*(.9+.5*t),color,2);
      }else if(kind==='T06'||kind==='T08'||kind==='S01'||kind==='S02'){
        if(to)line(kind==='T08'&&from?from:fixed,to,color,2.5);
      }else if(['H08','S14','H15','T13'].includes(kind)){
        if(from)line(fixed,from,color,2);
      }else if(!heal.has(kind)){
        ring(x,y,r*(.9+.35*t),kind==='S07'?'#ffdc53':['guard','evade','T14'].includes(kind)?ice:color,2.5);
      }
    }
    const width=ctx.canvas.clientWidth,height=ctx.canvas.clientHeight;
    for(let i=0;i<popups.length;){
      const p=popups[i],t=(now-p.start)/popupMs;
      if(t>=1){popups.splice(i,1);continue;}
      i++;
      if(t<0)continue;
      const point=markers?.get(p.target)||positions.get(p.target)||{x:ox+p.x*scale,y:oy+p.y*scale};
      const side=p.lane%2?-1:1;
      if(point.x<0||point.x>width||point.y<0||point.y>height)continue;
      const size=Math.round((p.big?23:18)*(1+.32*Math.max(0,1-5*t)));
      const margin=p.result?48:p.label.length>3?44:30;
      const offset=Math.max(margin,r+10)+6*t;
      const x=Math.max(margin,Math.min(width-margin,point.x+side*offset));
      const gap=r+43+28*(p.lane>>1);
      // Keep an upper-edge label on the same side for its entire flight.
      p.below ??= point.y-gap-32<(wall?16:64);
      const y=point.y+(p.below?gap+32:-gap)-32*t*(2-t);
      ctx.globalAlpha=Math.min(1,(1-t)*2.5);
      text(p.label,x,Math.max(size,Math.min(height-size,y)),p.color,size);
    }
    ctx.restore();
  }

  function status(frame,me,now,w,positions,markers,r){
    if(wall||!me?.hp||frame.watching||frame.phase!=='battle')return;
    const g=frame.gauge;
    const cards=frame.cards||[];
    const parts=[];
    const tint=colors[me.augment]||gold;
    ctx.save();ctx.textAlign='center';ctx.textBaseline='middle';
    const buff=frame.cues?.find(c=>c.owner===me.id&&['TU1','TU2','SU1','SU2'].includes(c.kind));
    if(buff){
      const [title,duration]={TU1:['흡인',24],TU2:['광역',60],SU1:['연권',60],SU2:['회복',80]}[buff.kind];
      const left=Math.max(0,duration-(frame.tick-buff.start));
      const paused=buff.kind==='TU1'&&me.mode==='evade'||buff.kind==='SU1'&&me.mode!=='attack';
      parts.push(paused?(buff.kind==='TU1'?'흡인 · 종료 시 살포':'연권 · 공격 대기'):title+' '+(left*.05).toFixed(1)+'초');
    }
    if(me.shield)parts.push('방패 '+me.shield);
    if(g){
      const {power,flags,timer,target}=g;
      const enemy=markers?.get(target)||positions.get(target);
      if(me.augment==='hwasan'){
        if(power&3)parts.push('차력 '+(power&3));
        if(flags&16)parts.push('잔향');
        if(cards.includes('H04'))parts.push(power>=16?'강검 준비':'매화 '+(power>>2)+'/5');
        if(flags&8)parts.push('유운보 '+(power>>2)+'/5');
        if(flags&7)parts.push('속검 '+(flags&7));
        if(timer)parts.unshift('복귀 '+(timer*.05).toFixed(1)+'초');
      }else if(me.augment==='shaolin'){
        if(power)parts.push('반격 '+power+'/18');
        if(flags&8)parts.push('고정');
        if(flags&16)parts.push('금강보');
        if(flags&7)parts.push(cards.includes('S05')?'나한연권 +20%':'연속 '+(flags&7));
        if(timer)parts.unshift('파산 표식');
      }else{
        if(power&8)parts.push(cards.includes('T01')?'속사':'확산');
        if(power&16)parts.push(cards.includes('T07')?'고속 살포':cards.includes('T08')?'반혼향':'독막');
        if(flags&16)parts.push('유지');
        if(flags&8)parts.push('추적');
        if(flags&7)parts.push('경신 '+(flags&7));
      }
      if(enemy&&timer&&me.augment!=='tang'){
        const time=me.augment==='shaolin'?60:44;
        ring(enemy.x,enemy.y,r+4,ink,3);
        ring(enemy.x,enemy.y,r+4,tint,2,Math.min(1,timer/time));
      }
    }
    const lines=[];
    if(message&&message.until>now)lines.push([message.text,message.color]);
    if(parts.length)lines.push([parts.slice(0,3).join(' · '),tint]);
    ctx.font='bold 12px HyeanGungseo, Gungsuh, 궁서, serif';
    const width=lines.map(([s])=>Math.min((w-16)/lines.length,ctx.measureText(s).width+18));
    let x=(w-width.reduce((s,v)=>s+v,0)-(lines.length-1)*5)/2;
    lines.forEach(([s,color],i)=>{
      ctx.fillStyle='#1c364e';ctx.beginPath();ctx.roundRect(x,32,width[i],21,6);ctx.fill();
      ctx.fillStyle=color;ctx.fillText(s,x+width[i]/2,43,Math.max(1,width[i]-10));
      x+=width[i]+5;
    });
    ctx.restore();
  }
  return {reset,collect,world,status,winds,get active(){return winds.length>0||active.length>0||popups.length>0;}};
};
