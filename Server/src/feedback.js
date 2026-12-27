// Cosmetic records never drive a hit, a skill timer or a movement decision.
// Keep the last two simulation ticks, including actors removed by a lethal hit.
export function note(p,kind,target=p,value=0,point=target) {
  if(!p.feedback)return;
  // Multiple attacks can hit the same guard within 50 ms. Show the total
  // absorbed and the resulting charge once, keeping slots for other effects.
  if(kind==='guard'||kind==='S07'||kind==='charge'||kind==='evade'||kind==='T14'){
    const prior=p.feedback.find(e=>e.kind===kind&&e.target===target.id);
    if(prior){
      prior.value=kind==='guard'||kind==='S07'?prior.value+value:value;
      return;
    }
  }
  p.feedback.push({tick:p.now,owner:p.id,target:target?.id??0,kind,
    x:Math.round(point.x),y:Math.round(point.y),value:Math.round(value)});
}

// The damage pipeline mutates the amount. Preserve its origin until HP is lost.
export function strike(rows,p,q,amount,kind,type) {
  const row=[p,q,amount];
  if(type)row[5]=type;
  row.signal=kind;
  rows.push(row);
}

export function landed(p,q,loss,kind='hit') {
  if(!p?.cards?.length||!loss)return;
  p.contacts.add(q.id);
  note(p,kind,q,loss);
  if(!q.hp)note(p,'kill',q,loss);
}

function priority(e) {
  if(!e.target||e.kind==='T13')return 6;
  if(e.kind==='kill')return 5;
  if(e.kind==='stack'||e.kind==='mark')return 0;
  if(['S01','S02','S03','T06'].includes(e.kind))return 1;
  if(e.kind==='hit')return 2;
  return 3;
}

// Bound the visual work before broadcasting. Count every struck fighter even
// when the phone only has room for a few individual contact positions.
export function finishFeedback(p) {
  if(p.contacts.size>1)note(p,'hit',null,p.contacts.size,p);
  p.contacts.clear();
  if(p.feedback.length>8)p.feedback.sort((a,b)=>priority(b)-priority(a)).length=8;
  p.previousFeedback=p.recentFeedback;
  p.recentFeedback=p.feedback;
  p.feedback=[];
}

export function personalFeedback(events,focus,visible) {
  if(!focus)return [];
  const own=[],others=[];
  for(const e of events) {
    if(e.owner===focus.id)own.push(e);
    else if(e.kind==='T13'&&visible.has(e.owner))others.push(e);
    else if(e.target===focus.id&&e.kind!=='stack'&&e.kind!=='mark')others.push(e);
  }
  // Give the owner first claim on the eight records. Don't replicate the
  // entire arena to every phone when a single sweep contacts 149 players.
  if(own.length>8)own.sort((a,b)=>priority(b)-priority(a)||b.tick-a.tick);
  return own.concat(others).slice(0,8);
}

// The phone's four-byte gauge describes the selected school only. No hidden
// opponent coordinates, no per-enemy maps and no frequently changing JSON.
export function gauge(p,tick,visible) {
  if(!p?.hp||!p.cards?.length||!tick)return;
  let power=0,timer=0,flags=0,target=0;
  const has=id=>p.cards.includes(id);
  if(p.augment==='hwasan') {
    // Three charges, five sword stages and up to six speed stacks.
    power=(has('H04')?p.count*4:(p.swiftStacks||0)*4)+(p.charged>tick?p.stored:0);
    flags=p.speedStacks | (p.swift>tick?8:0) | (p.echo>tick?16:0);
    if(p.back?.hp&&p.backUntil>tick&&visible.has(p.back.id)){
      timer=p.backUntil-tick;target=p.back.id;
    }
  } else if(p.augment==='shaolin') {
    power=Math.min(18,Math.floor(p.counter));
    flags=(p.chainEnd>tick&&!(p.fury>tick)?1:p.combo||0) | (p.anchor>tick?8:0) | (p.gold>tick&&p.goldLeft?16:0);
    if(has('S04'))for(const [q,until] of p.marks) {
      if(!q.hp||until<=tick||!visible.has(q.id))continue;
      timer=until-tick;target=q.id;
      if(q===p.target)break;
    }
  } else {
    let nearby=0;
    for(const [q,s] of p.poison) {
      if(!q.hp||s.until<=tick)continue;
      if(has('T11')&&Math.hypot(p.x-q.x,p.y-q.y)<=172.8)nearby++;
      if(!visible.has(q.id)||target===p.target?.id||q!==p.target&&s.count<=power)continue;
      target=q.id;power=s.count;timer=s.until-tick;
    }
    flags=Math.min(4,nearby) | (has('T03')&&p.poison.has(p.target)?8:0) |
      (has('T15')&&p.hidden>tick&&power?16:0);
    // Bits 0..2 hold the stack count. The next spray and guard bonuses
    // each have one slot because those cards are mutually exclusive.
    if((has('T01')&&p.ready>tick&&p.ready-p.sprayed===10)||(has('T02')&&p.wide))power|=8;
    if(p.fast>tick||p.retort>tick||p.veil>tick)power|=16;
  }
  if(power||timer||flags)return {power,timer,flags,target};
}
