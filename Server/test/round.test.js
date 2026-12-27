import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Match, RULES, nearby } from '../src/match.js';
import { serve } from '../src/server.js';
import { Room } from '../src/room.js';
import { peer, ticket } from '../tools/peer.js';

const second = 1000 / RULES.tickMs;
const choose = (mode, seq = 1) => ({type:'choose', mode, seq});
const watch = target => ({type:'watch', target});
const step = (match,n) => { for (let i=0; i<n; i++) match.step(); };

test('waiting freezes time and distant guards stay unharmed at the edges', () => {
  const m = new Match();
  m.join();
  step(m, second);
  assert.equal(m.tick, 0);
  assert.equal(m.snapshot().phase,'waiting');
  m.join();
  const [a,b] = m.players;
  Object.assign(a,{x:150,mode:'guard',online:false});
  Object.assign(b,{x:1320,mode:'guard'});
  step(m,120 * second);
  assert.deepEqual([a.x,b.x,a.hp,b.hp],[150,1320,RULES.maxHp,RULES.maxHp]);
  assert.equal(m.snapshot().phase,'battle');
  assert.deepEqual(m.hits,[]);
});

test('switching locks only the owner for one second, including the opening battle frame',()=>{
  const m=new Match(), a=m.join(), b=m.join();
  assert.equal(m.choose(a,choose('guard',1)),'applied');
  assert.equal(m.choose(a,choose('attack',2)),'applied');
  assert.equal(m.choose(a,choose('guard',3),true),'applied');
  step(m,second-1);
  assert.equal(m.choose(b,choose('evade')),'applied');
  assert.equal(m.choose(a,choose('guard',4)),'applied');
  assert.equal(m.choose(a,choose('attack',4)),'stale');
  for (const mode of ['attack','evade']) assert.equal(m.choose(a,choose(mode,5)),'cooldown');
  assert.deepEqual([a.mode,a.seq,a.modeReady],['guard',4,second]);
  m.step();
  assert.equal(m.choose(a,choose('evade',6)),'applied');
  assert.equal(m.choose(a,choose('attack',7)),'cooldown');
  assert.equal(a.modeReady,2*second);
});

for (const mode of ['guard','evade']) {
  test(mode+' to attack picks the closest visible enemy only on a successful switch',()=>{
    const m=new Match(), a=m.join(), old=m.join(), near=m.join(), hidden=m.join();
    m.step();
    Object.assign(a,{mode,target:old,x:600,y:400,modeReady:m.tick+1});
    Object.assign(old,{mode:'guard',x:400,y:400});
    Object.assign(near,{mode:'guard',x:700,y:400});
    Object.assign(hidden,{mode:'evade',x:620,y:400});
    assert.equal(m.choose(a,choose('attack')),'cooldown');
    assert.equal(a.target.id,old.id);
    m.step();
    assert.equal(m.choose(a,choose('attack',2)),'applied');
    assert.equal(a.target.id,near.id);
    old.x=560;
    assert.equal(m.choose(a,choose('attack',3)),'applied');
    m.step();
    assert.equal(a.target.id,near.id);
  });
}

test('evade persists beyond ten seconds, with manual exit and re-entry after cooldown', () => {
  const m = new Match();
  const a = m.join(), b = m.join();
  m.choose(a,choose('guard'));
  step(m,7);
  assert.equal(m.choose(a,choose('evade',2)),'applied');
  assert.equal(m.choose(b,choose('evade')),'applied');
  step(m,11*second);
  assert.equal(a.mode,'evade');
  assert.equal(b.mode,'evade');
  assert.equal(nearby(m.snapshot(),a).players.find(p=>p.id===a.id).mode,'evade');
  for (const mode of ['evade','guard','evade','attack','evade']) {
    assert.equal(m.choose(a,choose(mode,a.seq+1)),'applied');
    step(m,second);
    assert.equal(a.mode,mode);
  }
});

test('fighters trade attacks at the map edge and the final state freezes', () => {
  const m = new Match();
  const a = m.join(), b = m.join();
  for (const p of m.players) p.augment='hwasan';
  Object.assign(a,{x:1320, ready:0, hp:5});
  Object.assign(b,{x:1285, ready:0});
  step(m,1+RULES.windup);
  assert.equal(a.hp,0);
  assert.equal(b.hp,b.maxHp);
  assert.equal(b.received,6);
  assert.deepEqual(m.hits.map(h => [h.from,h.damage]),[[a.id,6],[b.id,5]]);
  assert.equal(m.result.winner,b.id);
  assert.equal(m.result.reason,'survivor');
  assert.deepEqual(m.result.topKills,{nickname:'#2',value:1,sect:'hwasan'});
  assert.deepEqual(m.result.topDamage,{nickname:'#1',value:6,sect:'hwasan'});
  assert.equal(m.choose(b,choose('guard')), 'finished');
  assert.equal(m.join(),null);
  const final = m.snapshot();
  step(m,100);
  assert.deepEqual(m.snapshot(),final);
});

test('final portraits use the actual winners, even when eliminated names coincide', () => {
  const m = new Match();
  m.required = 4;
  const [winner, rival, killer, dealer] = Array.from({length:4}, () => m.join({nickname:'현자'}));
  Object.assign(winner,{augment:'hwasan',x:480,y:300});
  Object.assign(rival,{augment:'hwasan',x:480,y:300,hp:1});
  Object.assign(killer,{augment:'shaolin',hp:0,rank:3,kills:3});
  Object.assign(dealer,{augment:'tang',hp:0,rank:4,dealt:1200});
  step(m,1+RULES.windup);
  assert.equal(m.result.winner,winner.id);
  assert.equal(m.result.sect,'hwasan');
  assert.deepEqual(m.result.topKills,{nickname:'현자',value:3,sect:'shaolin'});
  assert.deepEqual(m.result.topDamage,{nickname:'현자',value:1200,sect:'tang'});
});

for (const [hpA,hpB,reason,winner] of [[12,3,'survivor',1],[4,3,'health',1],[4,4,'draw',0]]) {
  test('final attacks ' + hpA + ' vs ' + hpB + ' is independent of iteration order', () => {
    for (const reverse of [false,true]) {
      const m = new Match();
      const a = m.join(), b = m.join();
      for (const p of m.players) p.augment='hwasan';
      Object.assign(a,{hp:hpA, x:480, ready:0, online:false});
      Object.assign(b,{hp:hpB, x:480, ready:0});
      if (reverse) m.players.reverse();
      step(m,1+RULES.windup);
      assert.equal(m.result.reason,reason);
      assert.equal(m.result.winner,winner);
      assert.equal(m.result.sect,winner ? 'hwasan' : undefined);
      assert.deepEqual(m.result.topKills,{nickname:'#1',value:1,sect:'hwasan'});
      if (reason === 'draw') assert.deepEqual(m.result.topDamage,{nickname:'#1',value:4,sect:'hwasan'});
      assert.equal(a.hp, reason==='survivor' ? hpA - 6 + 150 : 0);
      assert.equal(a.rank,1);
      assert.equal(b.rank, winner ? 2 : 1);
      assert.equal(a.tied,!winner);
      if (!m.snapshot().alive) assert.deepEqual(m.result.finalists.map(f=>f.hp),[hpA,hpB]);
    }
  });
}

test('a bot with a better survival rank wins both ties over a lower player id', () => {
  const m = new Match();
  const a = m.join({nickname:'현자'}), b = m.join({nickname:'봇 2'});
  for (const p of m.players) Object.assign(p,{augment:'hwasan',x:480,y:300,ready:0});
  Object.assign(a,{hp:3});
  Object.assign(b,{hp:4,bot:true,dealt:1});
  step(m,1+RULES.windup);
  assert.deepEqual([a.rank,b.rank,a.kills,b.kills,a.dealt,b.dealt],[2,1,1,1,4,4]);
  assert.deepEqual(m.result.topKills,{nickname:'봇 2',value:1,sect:'hwasan'});
  assert.deepEqual(m.result.topDamage,{nickname:'봇 2',value:4,sect:'hwasan'});
});

test('simultaneous attacks on one tick use the HP of all and only the final survivors', () => {
  const m = new Match();
  const a = m.join(), b = m.join(), c=m.join(), d=m.join(), e=m.join();
  for (const p of m.players) p.augment='hwasan';
  Object.assign(d,{x:a.x, y:a.y, hp:1});
  a.ready=0;
  step(m,1+RULES.windup);
  assert.equal(d.rank,5);
  Object.assign(a,{x:760,y:300,hp:3,ready:0});
  Object.assign(b,{x:775,y:300,hp:3,ready:0});
  Object.assign(c,{x:850,y:300,hp:5,ready:0});
  Object.assign(e,{x:860,y:300,hp:3,ready:0});
  a.target=b; b.target=a; c.target=e; e.target=c;
  step(m,1+RULES.windup);
  assert.equal(m.result.winner,c.id);
  assert.equal(m.result.finalists.length,4);
  assert.deepEqual(m.players.map(p=>p.rank),[2,2,1,5,2]);
  assert.equal(a.tied,true);
});

test('elimination follows the nearest survivor, then switches from the manually watched death position', () => {
  const m = new Match();
  const a=m.join(), b=m.join(), c=m.join(), d=m.join();
  for (const p of m.players) p.augment='hwasan';
  assert.equal(m.watch(a,watch(b.id)),false);
  Object.assign(a,{x:180,hp:1});
  Object.assign(b,{x:720});
  Object.assign(c,{x:710,y:b.y});
  Object.assign(d,{x:190,y:a.y,ready:0});
  step(m,1+RULES.windup);
  assert.equal(m.canJoin,false);
  const room = new Room(m);
  const member = {player:a};
  const first = room.view(m.snapshot(),member);
  assert.equal(first.watching,d.id);
  assert.equal(first.selfId,a.id);
  assert.equal(m.watch(a,watch(a.id)),false);
  assert.equal(m.watch(a,watch(999)),false);
  assert.equal(m.watch(a,watch(b.id)),true);
  const view=nearby(m.snapshot(),a);
  assert.equal(view.record.rank,4);
  assert.deepEqual(view.players.map(p=>p.id), [b.id,c.id]);
  assert.deepEqual(view.targets,[2,3,4]);
  assert.equal(m.choose(a,choose('evade')),'out');
  assert.equal(b.mode,'attack');
  Object.assign(b,{x:c.x,hp:1});
  c.ready=0;
  step(m,1+RULES.windup);
  const next = room.view(m.snapshot(),member);
  assert.equal(next.watching,c.id);
  assert.ok(next.players.some(p=>p.id===c.id && p.hp));
  assert.deepEqual(next.record, first.record);
  assert.equal(m.watch(a,watch(b.id)),false);
  assert.equal(m.watch(a,watch(d.id)),true);
  assert.equal(nearby(m.snapshot(),a).record.rank,4);
  assert.equal(nearby(m.snapshot(),b).record.rank,3);
});

test('four phones, observer reconnect, target loss, result and a clean local-only rematch', async t => {
  const match = new Match();
  const game = await serve({port:0,screenPort:0,match});
  t.after(game.close);
  const wall = peer(game.screen);
  const {key, qr} = await wall.ready;
  const old = game.url;
  const cookie = await ticket(old);
  const phones=[];
  for (let i=0; i<4; i++) {
    const phone = peer(old, i ? await ticket(old) : cookie, globalThis.battleFrame.protocol);
    await phone.ready;
    assert.equal(await phone.profile('현자'+(i+1),'승리 대사 '+(i+1)), 'saved');
    phones.push(phone);
  }
  const [a,b,c,d] = phones;
  await wall.start();
  for (const p of match.players) Object.assign(p,{augment:'hwasan',cards:['H02','H05','H08','H11','H15','HU2'],jobs:[]});
  assert.equal(await game.restart(),false);
  const request = async (peer, target) => {
    const reply=peer.until(m=>m.type==='watchAck');
    peer.ws.send(JSON.stringify(watch(target)));
    return (await reply).accepted;
  };
  const inspect = async (peer,target) => {
    const reply = peer.until(m=>m.type==='inspection' && m.seq===1);
    peer.ws.send(JSON.stringify({type:'inspect',target,seq:1}));
    return (await reply).cards;
  };
  assert.equal(await inspect(a,2),null);
  assert.equal(await request(a,2),false);
  function eliminate(index) {
    const attacker = match.players[2];
    attacker.ready = 0;
    attacker.target = match.players[index];
    Object.assign(match.players[index],{x:attacker.x,y:attacker.y,hp:1});
  }
  // Only observers get the live ranking, never a survivor.
  let leaked=false;
  const survived=c.until(m=>{
    leaked ||= Boolean(m.ranking);
    return m.phase==='finished';
  },30000);
  const ranked=a.until(m=>m.ranking?.kills.length);
  eliminate(0);
  const view=await a.until(m=>m.record?.rank===4);
  assert.deepEqual(view.targets,[2,3,4]);
  // A reconnect receives the live ranking again.
  assert.deepEqual((await ranked).ranking.kills,[{id:3,value:1}]);
  assert.ok(view.players.some(p=>p.id===view.watching && p.hp));
  assert.equal((await inspect(a,view.watching)).length,6);
  assert.equal(await request(a,2),true);
  assert.equal((await a.send(choose('evade'))).status,'out');
  assert.equal(match.players[1].mode,'attack');
  await a.close();
  const back = peer(old,cookie,globalThis.battleFrame.protocol);
  const again = back.until(m=>m.ranking);
  await back.ready;
  assert.equal((await back.until(m=>m.type==='state')).watching,2);
  assert.equal((await back.send(choose('guard'))).status,'out');
  assert.deepEqual((await again).ranking.kills,[{id:3,value:1}]);
  // A page from before the ranking must never receive its bytes.
  const late = peer(old,await ticket(old),'arena-scent-v2');
  const older = late.until(m=>{
    leaked ||= Boolean(m.ranking);
    return m.phase==='finished';
  },30000);
  assert.equal((await late.ready).id,0);
  const initial = await late.until(m=>m.type==='state');
  assert.ok(initial.players.some(p=>p.id===initial.watching && p.hp));
  assert.equal((await inspect(late,initial.watching)).length,6);
  assert.equal(await request(late,2),true);
  assert.equal((await late.send(choose('guard'))).status,'invalid');
  assert.equal(await late.profile('지각'), 'closed');
  assert.equal((await late.until(m=>m.type==='state')).record,null);
  eliminate(1);
  const switched = await Promise.all([back,late].map(p=>p.until(m=>m.type==='state' && m.alive===2)));
  for (const frame of switched) {
    assert.ok(frame.players.some(p=>p.id===frame.watching && p.hp));
    assert.notEqual(frame.watching,2);
  }
  assert.equal(switched[0].watching,switched[1].watching);
  assert.deepEqual(switched[0].record,view.record);
  assert.equal(switched[1].record,null);
  assert.equal(await request(late,3),true);
  assert.equal(await request(back,2),false);
  assert.equal(await request(back,3),true);
  assert.equal((await back.send({type:'next',key})).status,'invalid');
  const closed=once(back.ws,'close');
  Object.assign(match.players[2],{x:480,y:300,hp:4,ready:0});
  Object.assign(match.players[3],{x:480,y:300,hp:3,ready:0});
  const end = await Promise.all([wall,back,b,c,d,late].map(p=>p.until(m=>m.phase==='finished')));
  await Promise.all([survived,older]);
  assert.equal(leaked,false);
  for (const frame of end) {
    assert.deepEqual(frame.result,end[0].result);
    assert.equal(frame.result.winner,3);
    assert.equal(frame.result.nickname,'현자3');
    assert.equal(frame.result.sect,'hwasan');
    assert.equal(frame.result.topDamage.sect,'hwasan');
    assert.equal(frame.result.victoryLine,'승리 대사 3');
    assert.equal(frame.result.reason,'health');
    assert.deepEqual(frame.result.topKills,{nickname:'현자3',value:3,sect:'hwasan'});
    assert.deepEqual(frame.result.ranking.kills[0],{id:3,nickname:'현자3',value:3});
    assert.equal(frame.result.ranking.damage[0].value,frame.result.topDamage.value);
    assert.equal(frame.result.topDamage.value,Math.max(...match.players.map(p => p.dealt)));
  }
  assert.equal(end[3].kills,3); // Two early eliminations and the simultaneous final blow.
  assert.equal(end[1].record.rank,4);
  assert.equal(end[1].watching,0);
  assert.ok(end.slice(1).every(frame=>frame.canReturn));
  assert.equal((await closed)[0],4007);
  const recap=await fetch(old,{headers:{Cookie:cookie}});
  const saved = JSON.parse(decodeURIComponent((await recap.text()).match(/data-recap="([^"]+)"/)[1]));
  assert.deepEqual(saved.result,end[0].result);
  const lobby=game.local+'/room/'+(await back.ready).lobbyId;
  assert.equal((await fetch(lobby)).url,game.url);
  assert.notEqual(game.url,old);
  const redirect = await fetch(old,{redirect:'manual'});
  assert.equal(redirect.status,302);
  assert.equal(redirect.headers.get('location'),new URL(game.url).pathname);
  assert.equal(redirect.headers.get('set-cookie'),null);
  assert.equal((await fetch(old)).url,game.url);
  const next=peer(game.url,await ticket(game.url));
  await next.ready;
  const fresh=await next.until(m=>m.type==='state');
  assert.equal(fresh.phase,'waiting');
  assert.deepEqual([fresh.tick,fresh.count,fresh.watching,fresh.result,fresh.record],[0,0,0,null,null]);
  assert.deepEqual(fresh.hits,[]);
  assert.equal(fresh.registered,false);
  assert.equal((await next.ready).victoryLine,'');
  assert.deepEqual(fresh.players,[]);
  assert.equal(await next.profile('현자1'),'saved');
  assert.equal((await next.send({type:'next',key})).status,'invalid');
  assert.ok((await wall.until(m=>m.result)).result);
  const wallClosed=once(wall.ws,'close');
  wall.ws.send(JSON.stringify({type:'next',key}));
  assert.equal((await wallClosed)[0],4004);
  const wall2=peer(game.screen);
  assert.notEqual((await wall2.ready).qr,qr);
  const roster=await wall2.until(m=>m.phase==='waiting');
  assert.deepEqual(roster.roster.map(m=>m.nickname),['현자1']);
  assert.equal(await game.restart(),false);
});
