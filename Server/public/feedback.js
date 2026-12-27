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
      const edge=Math.min(fill,Math.max(3,width*.18));
      ctx.fillRect(x+fill-edge,y-1,edge,height+2);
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
    S07:'금강불괴',S09:'고정',S11:'벽 충돌',S13:'사자후',S14:'후퇴',S15:'금강보',SU1:'연권',SU3:'장벽 형성',
    T04:'오독 폭발',T05:'잔독 폭발',T06:'전이',T07:'독무호신',T08:'반혼향',T09:'독막',T13:'연막',
    T14:'무효',T15:'봉독',TU3:'만천화우',hit:'명중',kill:'처치',guard:'흡수',mark:'표식',charge:'축적',
    poison:'독 폭발',counter:'반격',evade:'무효'
  };
  const strong=new Set(['H04','H09','HU1','HU2','HU3','SU1','TU3']);
  const popupMs=750, venomColor='#d89bff';
  const windStrength=new WeakMap();
  const wideStarts=new Map();
  let featured=0;
  const popups=[],active=[],winds=[];
  let message=null;
  function reset(){
    active.length=0;
    popups.length=0;
    winds.length=0;
    message=null;
    featured=0;
    wideStarts.clear();
  }
  function announce(text,color,start,rank){
    if(!wall&&(!message||message.until<=start||message.rank<=rank))
      message={text,color,rank,until:start+(rank===6?1350:rank>3?740:460)};
  }
  function priority(e) {
    if(!featured)return 0;
    return e.target===featured?2:e.owner===featured?1:0;
  }
  // A parry, an impact flag and a hit log may all describe the same block.
  // Keep the directional sprites for each contact, but just one word in flight.
  function popup(e,start,label,color,big=false){
    const result=label==='MISS'||label==='BLOCK';
    if(result) {
      const existing=popups.find(p=>p.target===e.target&&p.label===label&&start-p.start<popupMs);
      if(existing) {
        if(existing.tick<e.tick){existing.tick=e.tick;existing.start=start;}
        return;
      }
    }
    const prior=popups.findLast(p=>p.target===e.target&&start-p.start<popupMs);
    const lane=prior?(prior.lane+1)%4:0;
    if(popups.length>=32){
      // A sweep through a crowd must not push the subject's own loss off screen.
      let drop=0;
      for(let i=1;i<popups.length&&priority(popups[drop]);i++){
        if(priority(popups[i])<priority(popups[drop]))drop=i;
      }
      if(priority(popups[drop])>priority(e))return;
      popups.splice(drop,1);
    }
    popups.push({owner:e.owner,target:e.target,tick:e.tick,x:e.x,y:e.y,start,label,color,big,lane,result});
  }
  function windAlpha(wind,opacity){
    return Math.min(1,opacity*(windStrength.get(wind)??1));
  }
  function collect(state,prev,now,tickMs,baseReach,maxHp){
    const people=new Map(state.players.map(p=>[p.id,p]));
    const focus=wall?0:state.watching||state.selfId;
    featured=wall ? state.broadcast?.focus?.id || 0 : focus;
    const mine=people.get(focus);
    const tint=colors[mine?.augment]||gold;
    const fresh=t=>t>prev.tick&&t<=state.tick&&state.tick-t<2;
    const grouped=new Map(),recovery=new Map(),transfers=new Set();
    let victims=0,kills=0;
    const events=(state.feedback||[]).filter(e=>fresh(e.tick));
    // Preserve real cast points, including two releases in one snapshot.
    for(const [id,until] of wideStarts)if(until<=state.tick)wideStarts.delete(id);
    for(const p of state.players){
      if(p.augment!=='tang'||!p.spraying||!p.hp)continue;
      for(let age=1;age>=0;age--){
        const tick=state.tick-age;
        if(!fresh(tick)||!(p.actionMask & (1<<age)))continue;
        const cue=events.find(e=>e.owner===p.id&&e.tick===tick&&
          (e.kind==='T13'||e.kind==='T07'||e.kind==='T15'));
        const at=cue||p;
        // Only the newer release has a radius in a double snapshot.
        const older=age&&p.actionMask===3;
        const reach=older ? (cue?.kind==='T13' ? 64.8 : cue?.kind==='T15' ? 115.2 : baseReach) : p.reach||baseReach;
        const wind={...(p.fivePoisons && {strong:true}),x:at.x,y:at.y,reach,start:now-age*tickMs};
        // TU2 can begin while hidden. Emphasize its first actual wide release only.
        const wide=Math.abs(reach-172.8)<.05&&state.cues?.find(c=>c.owner===p.id&&c.kind==='TU2'&&c.start<=tick);
        const firstWide=wide && wideStarts.get(p.id)!==wide.start+60;
        if(wide)wideStarts.set(p.id,wide.start+60);
        const uncertain=!cue&&(older||(!wall&&p.id!==focus&&(p.hidden||reach===64.8)));
        if(uncertain)windStrength.set(wind,.45);
        else if(wide)windStrength.set(wind,firstWide?1.2:.65);
        winds.push(wind);
      }
    }
    const previousTargets=new Set(events.filter(e=>e.tick<state.tick&&e.target&&damage.has(e.kind)).map(e=>e.target));
    for(const h of state.hits||[])if(fresh(h.tick)&&h.tick<state.tick)previousTargets.add(h.to);
    const contactTime=(tick,target)=>now+(tick===state.tick&&previousTargets.has(target)?tickMs:0);
    // A disappearing veil has zero guards too. Only explicit parries prove the third block.
    let remaining;
    if(message?.parry && !state.cues?.some(c=>c.kind==='H07'&&c.owner===focus&&c.guards>0))
      message=null;
    for(const cue of state.cues||[])if(cue.kind==='H07Parry'&&fresh(cue.start)&&(wall||cue.owner===focus)){
      const p=people.get(cue.owner);
      if(!p)continue;
      if(cue.start<state.tick)previousTargets.add(p.id);
      const start=contactTime(cue.start,p.id);
      popup({target:p.id,tick:cue.start,x:p.x,y:p.y},start,'BLOCK',ice);
      if(cue.owner===focus)remaining=Math.min(remaining??3,cue.guards);
      if(cue.guards===0)active.push({...cue,target:p.id,x:p.x,y:p.y,start});
    }
    if(remaining&&state.cues.some(c=>c.kind==='H07'&&c.owner===focus&&c.guards===0))remaining=undefined;
    if(remaining!=null){
      announce(remaining?'패링 · '+remaining+'회 남음':'3회 차단 · 검막 종료',ice,now,remaining?4:7);
      if(remaining&&message?.rank===4)message.parry=true;
    }
    if(mine)for(let age=1;age>=0;age--){
      const tick=state.tick-age;
      if(fresh(tick)&&((mine.impact>>(2*age))&3)===1)
        popup({target:focus,tick,x:mine.x,y:mine.y},contactTime(tick,focus),'BLOCK',ice);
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
      const start=contactTime(e.tick,target);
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
          if(kind==='S11')last.wallLoss=value;
          if(kind==='H09')last.charge=true;
          if(last.kind==='hit')last.kind=kind;
        }else{
          const echo=kind==='H10';
          const charge=kind==='H09'||(echo&&state.swings?.some(s=>s.from===owner&&s.tick===e.tick&&s.force));
          grouped.set(key,{...e,color,start,impact:true,echo,charge,wallLoss:kind==='S11'?value:0,
            big:charge||strong.has(kind),venom:poison.has(kind)});
        }
        continue;
      }
      if(kind==='kill'&&owner===focus)kills++;
      if(kind==='SU3'&&wall)continue;
      if(heal.has(kind)){
        if(owner===focus&&value){
          const sum=recovery.get(e.tick);
          if(sum)sum.value+=value;
          else recovery.set(e.tick,{...e,start});
        }
        continue;
      }
      if(owner===focus&&kind!=='kill'){
        // Report the exact amount once in the strip. BLOCK on the body is
        // reserved for complete absorption; a partial block shows actual loss.
        if(kind==='guard')announce('흡수 '+value,ice,now,4);
        else if(kind==='S07')announce('금강불괴 · '+value+' 차단',gold,now,4);
        else if(kind==='charge')announce('차력 '+value+'/3',fire,now,2);
        else if(kind==='T09')announce('독막 −'+value+'%',mint,now,4);
        else if(kind==='counter')announce('반격 · '+value+'명',gold,now,3);
        else if(kind==='T06'&&target)transfers.add(target);
        else if(labels[kind]&&kind!=='H14')announce(labels[kind],color,now,2);
      }
      if(kind!=='counter'&&kind!=='T07'&&kind!=='T15'&&kind!=='S09'&&kind!=='S13'&&kind!=='S15')
        active.push({...e,color,start});
    }
    // The hit log overlaps feedback, but also contains hazards and basic attacks.
    // Each stream can be truncated separately. Never add the two totals together.
    for(const h of state.hits||[]){
      if(!fresh(h.tick)||(!wall&&h.from!==focus&&h.to!==focus))continue;
      if(h.damage===0){
        const target=people.get(h.to)||prev.players?.find(p=>p.id===h.to);
        if(target)popup({owner:h.from,target:h.to,tick:h.tick,x:target.x,y:target.y},contactTime(h.tick,h.to),h.miss?'MISS':'BLOCK',h.miss?mint:ice);
        continue;
      }
      const key=h.tick+':'+h.from+':'+h.to;
      let row=grouped.get(key);
      if(!row){
        const target=people.get(h.to)||prev.players?.find(p=>p.id===h.to);
        if(!target)continue;
        row={owner:h.from,target:h.to,tick:h.tick,x:target.x,y:target.y,kind:'hit',value:0,start:contactTime(h.tick,h.to)};
        grouped.set(key,row);
      }
      row.logged=(row.logged||0)+h.damage;
    }
    let best,wallLoss=0;
    for(const e of grouped.values()){
      const amount=Math.max(e.value,e.logged||0);
      const big=e.big||amount>=20;
      const received=e.target===focus;
      if(wall?big||state.alive<=16||priority(e):received||e.owner===focus){
        const color=e.venom?venomColor:received?'#ff6069':big?gold:'#fff';
        popup(e,e.start,(received&&e.venom?'독 ':'')+'−'+amount,color,big);
      }
      if(!e.impact)continue;
      if(e.kind==='H01'||e.kind==='H13')e.origin=prev.players?.find(p=>p.id===e.owner);
      active.push(e);
      if(e.owner===focus&&e.wallLoss)wallLoss+=e.wallLoss;
      if(e.owner===focus&&(!best||e.value>best.value))best=e;
    }
    for(const e of recovery.values()){
      popup(e,e.start,'+'+e.value,mint);
      if(e.kind==='S10'||e.kind==='T12')announce(e.kind==='S10'?'역근경':'해독환',mint,now,1);
    }
    if(!best&&victims>1)announce('명중  '+victims+'명',tint,now,3);
    const spread=transfers.size?'전이 '+transfers.size+'명':'';
    if(spread&&!best)announce(spread,mint,now,3);
    if(best){
      const title=best.charge&&best.echo?'차력·잔향':best.charge?'차력':best.echo?'잔향':labels[best.kind];
      const suffix=spread&&best.venom?' · '+spread:'';
      announce(title+'  '+(victims>1?victims+'명':best.value)+suffix,tint,now,3);
    }
    // S11 can share its tick and target with the first impact. The floating number
    // covers the total loss; only the confirmed collision portion belongs here.
    if(wallLoss)announce('벽 충돌  '+wallLoss,gold,now,4);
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
    if(kills){
      // A kill delta alone cannot identify a finishing skill in a multi-hit frame.
      const rain=events.some(k=>k.kind==='kill'&&k.owner===focus&&events.some(e=>
        e.kind==='TU3'&&e.owner===focus&&e.target===k.target&&e.tick===k.tick&&e.value===k.value));
      announce((victims>1?victims+'명 명중 · ':'')+(rain?'만천화우 · ':'')+(kills>1?kills+'명 ':'')+'처치',gold,now,5);
    }
    // Prefer death locations and high-impact contacts in a packed arena.
    if(active.length>48){
      const weight=e=>priority(e)*8+(e.kind==='kill'||e.kind==='H07Parry'?4:
        e.kind==='T06'||e.wallLoss||e.venom?3:e.impact?2:1);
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
  function spark(x,y,size,color){
    // A hard pixel edge remains legible against both the map and bright sprite sheets.
    const left=Math.round(x-size/2),top=Math.round(y-size/2);
    ctx.fillStyle=ink;ctx.fillRect(left-1,top-1,size+2,size+2);
    ctx.fillStyle=color;ctx.fillRect(left,top,size,size);
  }
  function trail(from,to,t,color,width,pad=0){
    if(!from||!to)return;
    const dx=to.x-from.x,dy=to.y-from.y,len=Math.hypot(dx,dy);
    if(len<=pad*2+1)return;
    const inset=pad/len;
    const point=u=>({x:from.x+dx*u,y:from.y+dy*u});
    const head=point(inset+Math.min(1,t*2.7)*(1-2*inset));
    const tail=point(inset+t*t*(1-2*inset));
    line(tail,head,ink,width+2);
    line(tail,head,color,width);
  }
  function world(now,positions,markers,ox,oy,scale,r,focus,dense,labels=[]){
    if(!active.length&&!popups.length)return;
    ctx.save();
    ctx.lineJoin=ctx.lineCap='round';
    ctx.textAlign='center';ctx.textBaseline='middle';
    for(let i=active.length-1;i>=0;i--){
      const e=active[i],{owner,target,kind,value}=e;
      const age=now-e.start;
      const t=age/(kind==='kill'?400:e.impact||kind==='H07Parry'?230:260);
      if(t>=1){active.splice(i,1);continue;}
      if(t<0)continue;
      const fixed={x:ox+e.x*scale,y:oy+e.y*scale};
      const from=markers?.get(owner)||positions.get(owner);
      const to=markers?.get(target)||positions.get(target);
      const {x,y}=kind==='kill'?fixed:to||fixed;
      const quiet=dense&&!priority(e);
      const color=e.color;
      ctx.globalAlpha=(1-t*t)*(quiet ? .38 : 1);
      if(e.impact){
        const power=value>=60?3:value>=30?2:value>=13?1:0;
        const a=from?Math.atan2(y-from.y,x-from.x):0;
        const dx=Math.cos(a),dy=Math.sin(a);
        const extent=r*(.78+.14*power+t*.48);
        const accent=e.venom?venomColor:color;
        // Read the collision at the edge of the body. The actual wall stamp
        // is drawn separately at the server's fixed position, even on BLOCK.
        const front={x:x-dx*r*.8,y:y-dy*r*.8};
        if(e.venom){
          ring(x,y,extent+4*t,venomColor,quiet?1.5:2+power*.45);
          if(!quiet&&age<70)spark(x,y+r*.68,5,'#f9d8ff');
        }else if(color===gold){
          line({x:front.x-dx*(6+power*3),y:front.y-dy*(6+power*3)},front,gold,quiet?2:4);
        }else if(kind==='TU3'||kind==='HU2'){
          ring(x,y,extent+5*t,color,2);
        }
        if(e.origin)
          trail({x:ox+e.origin.x*scale,y:oy+e.origin.y*scale},from,t,color,quiet?1:2,r*.6);
        else if(kind==='HU3'||kind==='H01'||kind==='H13')
          trail(from,to,t,color,quiet?1:2,r*.8);
        if(!quiet){
          const count=e.venom?6:4;
          for(let j=0;j<count;j++){
            const angle=a+j*2*Math.PI/count+(e.venom?t*.55:.62);
            const vx=Math.cos(angle),vy=Math.sin(angle);
            const end=extent+(1-t)*(5+power*3);
            line({x:x+vx*extent,y:y+vy*extent},{x:x+vx*end,y:y+vy*end},j%2?accent:'#fff9da',1.5+power*.4);
          }
          if(!e.venom&&age<70)spark(front.x,front.y,e.big||power>=2?5:3,'#fff9da');
        }
        if(e.echo||kind==='H04'||e.charge){
          const d=r*(1+t*.5);
          if(e.charge||kind==='H04')line({x:x-d,y:y+d*.55},{x:x+d,y:y-d*.55},'#fff4a0',3);
          if(e.echo)line({x:x-d,y:y+d*.55+4},{x:x+d,y:y-d*.55+4},'#ffbae2',1.5);
        }
      }else if(kind==='H07Parry'){
        const angle=e.angle*Math.PI/180;
        if(age<75)spark(x+Math.cos(angle)*r,y+Math.sin(angle)*r,quiet?3:6,'#fff9da');
      }else if(kind==='kill'){
        ring(x,y,r*(.6+t*1.3),gold,2);
        if(owner===focus?.id)text('처치',x,y-14*t,gold,14);
      }else if(kind==='mark'){
        if(!quiet)ring(x,y,r*(.9+.5*t),color,2);
      }else if(kind==='T06'||kind==='T08'){
        // T06 records the bursting victim's location, not the caster's.
        // No destination in view means there is no safe branch to draw.
        const origin=kind==='T06'?fixed:from;
        if(origin&&to){
          trail(origin,to,t,mint,quiet?1:2.5,r*.5);
          if(t>=.37)ring(x,y,r*(.9+.22*t),mint,quiet?1:2);
        }
      }else if(kind==='S01'||kind==='S02'||kind==='S03'){
        trail(fixed,to,t,gold,quiet?1:2.5);
      }else if(['H08','S14','H15','T13'].includes(kind)){
        trail(fixed,from,t,color,quiet?1:2);
      }else if(kind==='T09'){
        ring(x,y,r*(1.35-.45*t),mint,2.5);
      }else{
        ring(x,y,r*(.9+.35*t),kind==='S07'?'#ffdc53':['guard','evade','T14'].includes(kind)?ice:color,2.5);
      }
    }
    const width=ctx.canvas.clientWidth,height=ctx.canvas.clientHeight;
    const occupied=labels.slice();
    if(!dense&&popups.length)for(const point of positions.values()){
      occupied.push({cx:point.x,cy:point.y,half:r+2,height:r+12});
    }
    for(let i=0;i<popups.length;){
      const p=popups[i],t=(now-p.start)/popupMs;
      if(t>=1){popups.splice(i,1);continue;}
      i++;
      if(t<0)continue;
      const point=markers?.get(p.target)||positions.get(p.target)||{x:ox+p.x*scale,y:oy+p.y*scale};
      const side=p.lane%2?-1:1;
      if(point.x<0||point.x>width||point.y<0||point.y>height)continue;
      const quiet=dense&&!priority(p);
      const size=quiet?14:Math.round((p.big?22:17)*(1+.22*Math.max(0,1-5*t)));
      const half=p.result?size*1.9:p.label.length>3?size*2:size*1.25;
      const margin=half+3,offset=Math.max(margin,r+12)+5*t;
      const placeX=direction=>Math.max(margin,Math.min(width-margin,point.x+direction*offset));
      const top=wall?18:64,bottom=height-(wall?18:50);
      const gap=r+48+28*(p.lane>>1);
      // Reserve a different height for recovery so a same-tick loss stays visible.
      p.below ??= p.label.startsWith('+') ? point.y+gap+24<bottom : point.y-gap-28<top;
      const y=point.y+(p.below?gap+24:-gap)-25*t*(2-t);
      const cy=Math.max(top,Math.min(bottom,y));
      // Keep the chosen offset for the rest of the flight, even when another
      // caption fades. Avoid sweeping through the owner's name and health bar.
      if(p.lift==null){
        p.lift=0;
        p.direction=side;
        const sign=p.below?1:-1;
        findSlot: for(const shift of [0,sign*24,sign*48,-sign*24,-sign*48]){
          const candidate=cy+shift;
          if(candidate<top||candidate>bottom||Math.abs(candidate-point.y)<r+14)continue;
          for(const direction of [side,-side,side*1.7,-side*1.7]){
            const cx=placeX(direction);
            if(occupied.some(b=>Math.abs(cx-b.cx)<half+b.half&&Math.abs(candidate-b.cy)<(b.height??10)+size*.6+3))continue;
            p.lift=shift;p.direction=direction;
            break findSlot;
          }
        }
      }
      const x=placeX(p.direction),labelY=Math.max(top,Math.min(bottom,cy+p.lift));
      occupied.push({cx:x,cy:labelY,half});
      ctx.globalAlpha=Math.min(1,(1-t)*2.5)*(quiet ? .75 : 1);
      text(p.label,Math.round(x),Math.round(labelY),p.color,size);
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
      const state=paused?(buff.kind==='TU1'?'흡인 · 종료 시 살포':'연권 · 공격 대기'):title;
      if(left)parts.push(state+' '+(left*.05).toFixed(1)+'초');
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
    ctx.font='bold 12px HyeanGungseo, Gungsuh, 궁서, serif';
    const measure=s=>Math.ceil(ctx.measureText(s).width)+18;
    const space=w-16-(lines.length?measure(lines[0][0])+5:0);
    // Drop secondary hints instead of squeezing the result into half a small screen.
    while(parts.length>1&&measure(parts.join(' · '))>space)parts.pop();
    if(parts.length&&measure(parts[0])<=space)lines.push([parts.join(' · '),tint]);
    const width=lines.map(([s])=>Math.min(w-16,measure(s)));
    let x=(w-width.reduce((s,v)=>s+v,0)-(lines.length-1)*5)/2;
    lines.forEach(([s,color],i)=>{
      ctx.fillStyle=ink;ctx.beginPath();ctx.roundRect(x,32,width[i],21,6);ctx.fill();
      ctx.fillStyle=color;ctx.fillRect(Math.round(x+3),38,2,10);
      ctx.fillStyle=color;ctx.fillText(s,x+width[i]/2,43,Math.max(1,width[i]-10));
      x+=width[i]+5;
    });
    ctx.restore();
  }
  return {reset,collect,world,status,winds,windAlpha,get active(){return winds.length>0||active.length>0||popups.length>0;}};
};
