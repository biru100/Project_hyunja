// Offline comparison on matched drafts. Run the same file against both revisions.
import assert from 'node:assert/strict';
import {Match,RULES} from '../src/match.js';
import {choices} from '../src/cards.js';
import {ZoneSelection} from '../src/zones.js';
import {ultimate} from '../src/effects.js';

const sects=RULES.augments.map(s=>s.id);
const rounds=120, capacity=150;
// These signals represent damage dealt or HP restored. Other cards use shared
// feedback or passive effects, so their absence cannot be counted as a miss.
const tracked=new Set(['H03','H06','H13','H14','HU2','S04','S10','SU2','T12']);
assert.equal(RULES.capacity,capacity);
assert.equal(RULES.tickMs,50);
const pool=Object.fromEntries(sects.map(augment=>[augment,Array.from({length:6},
  (_,i)=>choices({augment,cards:[]},i+1).map(c=>c.id))]));
const rng=seed=>()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
function shuffle(a,r){
  for(let i=a.length-1;i>0;i--){
    const j=Math.floor(r()*(i+1));
    [a[i],a[j]]=[a[j],a[i]];
  }
  return a;
}
function choose(m,p,mode){
  m.choose(p,{type:'choose',mode,seq:p.seq+1});
}
function play(m,scenario,limit){
  const mixed=scenario==='mixed';
  let alive=m.players;
  const observe=scenario==='rotation'||mixed;
  const signals=new Map(alive.map(p=>[p,{}]));
  while(!m.result&&m.tick<limit){
    if(scenario!=='attack')for(const p of alive){
      if(mixed&&((p.opening==='evade'&&m.tick===12)||(p.opening==='guard'&&m.tick===24)))
        choose(m,p,'attack');
      const phase=(m.tick-p.offset)%(mixed?170:200);
      if(phase===0)choose(m,p,'guard');
      if(phase===25||phase===110)choose(m,p,'attack');
      if(phase===85)choose(m,p,'evade');
      if(!p.used&&p.hp<=220&&p.mode==='attack'&&m.tick%4===0&&
        alive.some(q=>q!==p&&(q.x-p.x)**2+(q.y-p.y)**2<=108**2))ultimate(p,m.tick,alive);
    }
    m.step();
    if(observe)for(const p of alive){
      const seen=signals.get(p);
      for(const {kind,value} of p.recentFeedback)if(tracked.has(kind))seen[kind]=(seen[kind]??0)+value;
    }
    if(m.tickHits.some(h=>h.hp===0))alive=alive.filter(p=>p.hp);
  }
  assert.ok(m.result,scenario+' timed out at '+m.tick);
  return observe?signals:null;
}
function record(rows,m,duel,signals){
  for(const p of m.players){
    const keys=[p.augment,...p.cards,p.cards.slice(0,2).join('+')];
    if(duel)keys.push(p.augment+'-'+m.players.find(q=>q!==p).augment);
    for(const key of keys){
      const row=rows[key]??={n:0,wins:0,damage:0,kills:0,top16:0,life:0,alive10:0};
      row.n++;
      row.wins+=Number(m.result.winner===p.id);
      row.damage+=p.dealt;
      row.kills+=p.kills;
      row.top16+=Number(p.rank<=16);
      row.life+=p.ended-p.joined;
      row.alive10+=Number(p.ended-p.joined>200);
      if(signals&&tracked.has(key)){
        const value=signals.get(p)[key]??0;
        row.shown=(row.shown??0)+Number(value>0);
        row.total=(row.total??0)+value;
      }
    }
  }
}
function arena(scenario){
  const rows={};
  let ticks=0;
  for(let seed=0;seed<rounds;seed++){
    const r=rng(123789+seed*9127);
    const m=new Match({fullRoster:true,random:rng(seed*299+325)});
    const roster=shuffle(Array.from({length:capacity},(_,i)=>sects[i%3]),r);
    for(const augment of roster){
      const p=m.join();
      p.augment=augment;
      p.cards=pool[augment].map(row=>row[Math.floor(r()*3)]);
      p.offset=50+Math.floor(60*r());
    }
    new ZoneSelection().place(m.players,r);
    if(scenario==='mixed'){
      const modes=shuffle(Array.from({length:capacity},(_,i)=>['attack','guard','evade'][i%3]),r);
      for(const p of m.players){
        p.opening=modes[p.id-1];
        choose(m,p,p.opening);
        p.offset=140+Math.floor(r()*30);
      }
    }
    const signals=play(m,scenario,6000);
    ticks+=m.tick;
    record(rows,m,false,signals);
  }
  return {matches:rounds,meanSeconds:ticks/20/rounds,rows};
}
function duels(kills){
  const rows={};
  let matches=0;
  // Each of 3^6 decks faces one shuffled deck of each other school per kill setting.
  for(let a=0;a<3;a++)for(let b=a+1;b<3;b++){
    const opponents=shuffle(Array.from({length:729},(_,i)=>i),rng(22012+331*a+19*b));
    for(let i=0;i<729;i++){
      const r=rng(i*82561+113+a*13982+b*32567);
      const m=new Match({random:rng(i*123)});
      const flip=r()>.5,angle=r()*Math.PI*2,gap=54+90*r();
      const left=m.join(),right=m.join();
      function equip(p,augment,deck,side){
        const cards=pool[augment].map((row,k)=>row[Math.floor(deck/3**k)%3]);
        Object.assign(p,{augment,cards,kills,offset:50+Math.floor(60*r()),
          x:720+side*(Math.cos(angle)*gap/2),y:450+side*(Math.sin(angle)*gap/2)});
      }
      equip(flip?left:right,sects[a],i,-1);
      equip(flip?right:left,sects[b],opponents[i],1);
      play(m,'duel',2400);
      record(rows,m,true);
      matches++;
    }
  }
  return {matches,rows};
}

const scenarios={rotation:()=>arena('rotation'),mixed:()=>arena('mixed'),attack:()=>arena('attack'),
  duel0:()=>duels(0),duel5:()=>duels(5)};
// Preserve the original five-scenario run. Request duel1, duel2 or duel3 to test the threshold.
const defaults=Object.keys(scenarios);
for(const k of [1,2,3])scenarios['duel'+k]=()=>duels(k);
const requested=process.argv.slice(2);
for(const name of requested.length?requested:defaults){
  assert.ok(Object.hasOwn(scenarios,name),'Unknown scenario '+name);
  const {matches,meanSeconds,rows}=scenarios[name]();
  const duel=name.startsWith('duel');
  const metrics={};
  for(const [key,{n,wins,damage,kills,top16,shown,total,life,alive10}] of Object.entries(rows)){
    metrics[key]={n,wins,damage:+(damage/n).toFixed(2),
      ...(shown!==undefined&&{feedbackPct:+(100*shown/n).toFixed(2),meanFeedbackValue:+(total/n).toFixed(2)}),
      ...(duel?{winPct:+(100*wins/n).toFixed(1)}:
      {kills:+(kills/n).toFixed(2),top16Pct:+(100*top16/n).toFixed(2),
       meanLife:+(life/n/20).toFixed(2),alive10Pct:+(100*alive10/n).toFixed(2)})};
  }
  console.log(JSON.stringify({name,matches,meanSeconds,metrics}));
}
