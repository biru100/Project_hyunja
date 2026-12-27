import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Match, RULES, nearby } from '../src/match.js';
import { choices } from '../src/cards.js';
import { Room } from '../src/room.js';
import { serve } from '../src/server.js';
import { peer, ticket } from '../tools/peer.js';

function step(m,n) { for(let i=0; i<n; i++) m.step(); }

test('random start fills only missing seats at the deadline and preserves human choices', () => {
  const match = new Match({random:()=>0.9});
  match.required = 3;
  const room = new Room(match);
  const first = room.enter('first'), second = room.enter('second');
  room.save(first,{nickname:'첫째',victoryLine:''},0);
  room.pick(first,{type:'augment',choice:'shaolin'},0);
  assert.equal(room.start(0),false);
  assert.ok(room.startWithBots(0));
  assert.equal(room.startWithBots(1),false);
  assert.equal(room.snapshot(1).bots,2);
  room.save(second,{nickname:'둘째',victoryLine:''},4999);
  assert.equal(room.snapshot(4999).bots,1);
  room.step(5000);
  assert.equal(first.player.augment,'shaolin');
  assert.equal(match.players.length,3);
  const bot = match.players[2];
  assert.ok(bot.bot);
  assert.equal(bot.augment,RULES.augments.at(-1).id);
  assert.equal(bot.mode,'evade');
  room.step(75000);
  assert.equal(room.snapshot(75000).phase,'battle');
  assert.equal(bot.cards.length,6);
  step(match,60);
  assert.equal(bot.mode,'attack');
});

test('bot targets apply to this battle independently of the lobby minimum', () => {
  for (const target of [2,10,50,100,150]) {
    const match = new Match({fullRoster:true});
    const room = new Room(match);
    for (const invalid of [1,3,151,'10',null]) assert.equal(room.startWithBots(0,invalid),false);
    assert.ok(room.startWithBots(0,target));
    assert.equal(room.snapshot(1).bots,target);
    room.step(5000);
    assert.equal(room.snapshot(5000).phase,'battle');
    assert.equal(match.players.length,target);
    match.step();
    assert.equal(match.tick,1);
    assert.equal(match.required,150);
  }
});

test('empty room can launch a two-bot battle, only a capacity crowd blocks bot start', () => {
  const room = new Room(new Match());
  assert.ok(room.startWithBots(0));
  room.step(5000);
  assert.equal(room.snapshot(5000).phase,'battle');
  assert.equal(room.match.bots,2);
  const full = new Room(new Match());
  for (const nickname of ['A','B']) full.save(full.enter(nickname),{nickname,victoryLine:''},0);
  for (let i=2; i<RULES.capacity; i++) full.save(full.enter(i),{nickname:String(i),victoryLine:''},0);
  assert.equal(full.startWithBots(0),false);
  assert.ok(full.start(0));
});

test('meeting the minimum still allows bots without changing the next round minimum', () => {
  const room = new Room(new Match());
  const people = ['A','B','C'].map(name=>room.enter(name));
  const save = i=>room.save(people[i],{nickname:String(i),victoryLine:''},100);
  save(0);
  save(1);
  assert.equal(room.startWithBots(100,2),false);
  assert.ok(room.startWithBots(100,RULES.capacity));
  assert.equal(room.snapshot(101).bots,RULES.capacity-2);
  save(2);
  room.step(5100);
  assert.equal(room.match.required,2);
  assert.equal(room.match.players.length,RULES.capacity);
  assert.equal(room.match.bots,RULES.capacity-3);
  assert.ok(people.every(m=>m.player && !m.player.bot));
  assert.equal(room.snapshot(5100).selecting,3);
});

test('only the local host can start a short room with random bots', async t => {
  const game = await serve({port:0,screenPort:0});
  t.after(game.close);
  const wall = peer(game.screen);
  const {key} = await wall.ready;
  const phone = peer(game.url,await ticket(game.url));
  await phone.ready;
  assert.equal((await phone.send({type:'startWithBots',key})).status,'invalid');
  wall.ws.send(JSON.stringify({type:'startWithBots',key:'wrong'}));
  assert.equal((await wall.until(m=>m.type==='state')).phase,'waiting');
  wall.ws.send(JSON.stringify({type:'startWithBots',key}));
  assert.equal((await wall.until(m=>m.phase==='countdown')).bots,2);
});

test('149 wait, 150 still need the host, then one countdown and distinct spawn positions', () => {
  const m = new Match({fullRoster:true});
  const room = new Room(m);
  function join(i) {
    const member = room.enter('phone'+i);
    assert.equal(room.save(member,{nickname:'현자'+i,victoryLine:''},0),'saved');
    return member;
  }
  for(let i=1; i<=149; i++) join(i);
  const initial = room.snapshot(0);
  assert.equal(initial.phase,'waiting');
  assert.equal(room.start(0),false);
  room.step(105000);
  assert.deepEqual(room.snapshot(105000),initial);
  const last = join(150);
  room.step(120000);
  assert.equal(room.snapshot(120000).phase,'waiting');
  assert.equal(room.start(120000),true);
  assert.equal(room.snapshot(120000).remaining,5);
  assert.equal(room.save(last,{nickname:'',victoryLine:''},124000),'saved');
  room.step(125000);
  assert.equal(room.snapshot(125000).phase,'waiting');
  assert.equal(m.players.length,0);
  assert.equal(room.save(last,{nickname:'마지막',victoryLine:''},125000),'saved');
  assert.equal(room.start(125000),true);
  const ready=room.snapshot(125000);
  assert.equal(ready.phase,'countdown');
  assert.equal(ready.canJoin,false);
  room.step(129999);
  assert.equal(room.snapshot(129999).remaining,1);
  assert.equal(m.tick,0);
  assert.equal(m.players.length,0);
  room.step(130000);
  assert.equal(room.snapshot(130000).phase,'selection');
  room.step(220000);
  const first = room.snapshot(220000);
  for (const option of RULES.augments) assert.equal(first.players.filter(p=>p.augment===option.id).length,50);
  assert.equal(first.phase,'battle');
  assert.equal(m.join(),null);
  assert.equal(new Set(first.players.map(p=>p.x+','+p.y)).size,150);
  assert.ok(first.players.every(p=>p.hp===RULES.maxHp));
  room.step(220050);
  assert.equal(m.tick,1);
  assert.ok(m.players.every(p=>p.joined===0));
});

test('reserved local bots never take a registered phone ID or prevent a last-second name', () => {
  const room = new Room(new Match({fullRoster:true}));
  const pending = room.enter('typing');
  const registered = room.enter('ready');
  room.enter('empty');
  room.save(registered,{nickname:'하나',victoryLine:''},0);
  room.fillWithBots();
  assert.equal(room.snapshot(0).bots,149);
  assert.equal(room.start(0),true);
  assert.equal(room.save(pending,{nickname:'둘',victoryLine:''},4999),'saved');
  room.step(5000);
  room.step(15000);
  const state = room.snapshot(15000);
  assert.equal(state.bots,148);
  assert.equal(new Set(state.players.map(p=>p.id)).size,150);
  assert.ok(state.players.every(p=>p.nickname && (!p.bot || p.augment)));
  assert.ok(!state.players.some(p=>p.id===3));
});

test('a standalone 150-fighter simulation can still fill after a sparse human ID', () => {
  const match = new Match({fullRoster:true});
  match.join({id:5});
  match.fillWithBots();
  assert.equal(match.bots,149);
  assert.equal(new Set(match.players.map(p=>p.id)).size,150);
  assert.ok(match.players.every(p=>Number.isInteger(p.id)));
});

test('personal views keep the focus amid a crowded arena, without limiting combat or spectator selection', () => {
  const m = new Match({fullRoster:true});
  while(m.canJoin) Object.assign(m.join(),{x:480,y:300});
  const a=m.players[0], b=m.players[100];
  const state=m.snapshot();
  assert.equal(state.players.length,150);
  const first=nearby(state,b);
  assert.equal(first.players.length,13);
  assert.equal(first.players.at(-1).id,b.id);
  a.hp=1;
  // Keep survivors available for the spectator transition after the area hit.
  for (const p of m.players) Object.assign(p,{augment:'hwasan',mode:p===b ? 'attack' : 'guard'});
  step(m,1+RULES.windup);
  assert.equal(m.hits.length,149);
  assert.equal(m.players[149].hp,RULES.maxHp-2);
  assert.equal(a.hp,0);
  assert.equal(nearby(m.snapshot(),a).targets.length,149);
  assert.equal(m.watch(a,{type:'watch',target:b.id}),true);
  assert.equal(nearby(m.snapshot(),a).players.at(-1).id,b.id);
});

test('local fill is wall-only, preserves people, finishes once and resets to a fresh 150 lobby', async t => {
  const match=new Match({fullRoster:true});
  const game=await serve({port:0,screenPort:0,match});
  t.after(game.close);
  const wall=peer(game.screen);
  const {key,allowBots}=await wall.ready;
  assert.equal(allowBots,true);
  const a=peer(game.url,await ticket(game.url));
  await a.ready;
  assert.equal(await a.profile('주인공'),'saved');
  assert.equal((await a.send({type:'choose',mode:'guard',seq:1})).status,'applied');
  assert.equal((await a.send({type:'fill',key})).status,'invalid');
  wall.ws.send(JSON.stringify({type:'fill',key:'wrong'}));
  await wall.until(m=>m.count===1);
  assert.equal(match.bots,0);
  wall.ws.send(JSON.stringify({type:'fill',key}));
  wall.ws.send(JSON.stringify({type:'fill',key}));
  const ready=await wall.until(m=>m.phase==='waiting' && m.bots===149);
  assert.equal(ready.count,150);
  assert.equal(ready.bots,149);
  assert.equal(match.players.length,0);
  await wall.start();
  assert.ok(!match.players[0].bot);
  assert.equal(match.players[0].mode,'guard');
  assert.equal(match.bots,149);
  step(match,2100);
  // Distant guards can hold position indefinitely. Resume pursuit to finish the round.
  for (const p of match.players) if (p.hp) p.mode = 'attack';
  step(match,10000);
  const result=await a.until(m=>m.result);
  assert.ok(result.record.rank>=1);
  assert.ok(match.players.every(p=>p.rank>=1 && p.rank<=150));
  assert.ok(await game.restart());
  const next=peer(game.screen);
  await next.ready;
  const state=await next.until(m=>m.phase==='waiting');
  assert.deepEqual([state.required,state.count,state.bots,state.tick],[150,0,0,0]);
});

test('an internet-configured match never offers or accepts local bot fill', async t => {
  const match=new Match({fullRoster:true});
  const game=await serve({port:0,screenPort:0,match,publicOrigin:'https://example.invalid'});
  t.after(game.close);
  const wall=peer(game.screen);
  const {key,allowBots}=await wall.ready;
  assert.equal(allowBots,false);
  wall.ws.send(JSON.stringify({type:'fill',key}));
  await wall.until(m=>m.type==='state');
  assert.equal((await wall.until(m=>m.type==='state')).bots,0);
  assert.equal(match.players.length,0);
});

const preset = {count:10, cards:['H02',null,null,null,null,'HU3']};

test('bot-only countdown resolves all six picks at 5 seconds, including partial and full presets', () => {
  for (const plan of [undefined, {hwasan:preset, shaolin:{count:50,cards:['S03',null,null,null,null,null]}}]) {
    const match = new Match({fullRoster:true, random:() => 0});
    const room = new Room(match);
    room.enter('spectator');
    room.fillWithBots();
    assert.ok(room.start(0, plan));
    room.step(4999);
    assert.equal(match.players.length,0);
    room.step(5000);
    assert.equal(room.snapshot(5000).phase,'battle');
    assert.equal(match.tick,0);
    assert.equal(match.bots,150);
    for (const {id} of RULES.augments) {
      const group = match.players.filter(p => p.augment === id);
      assert.equal(group.length,50);
      for (const p of group) {
        assert.equal(p.cards.length,6);
        if (id === 'shaolin') assert.ok([0,1,2].includes(p.hair));
        p.cards.forEach((card,i) => assert.ok(choices(p,i+1).some(c => c.id === card)));
      }
      if (plan && id === 'shaolin') assert.ok(group.every(p => p.cards[0] === 'S03'));
      if (id === 'hwasan') {
        const n = plan ? 10 : 0;
        assert.ok(group.slice(0,n).every(p => p.cards[0] === 'H02' && p.cards[5] === 'HU3'));
        assert.ok(group.slice(n).every(p => p.cards[0] === 'H01' && p.cards[5] === 'HU1'));
        assert.ok(group.every(p => p.cards[1] === 'H04'));
      }
    }
    room.step(5050);
    assert.equal(match.tick,1);
  }
});

test('a last-second registration keeps normal timing even after disconnect', () => {
  const room = new Room(new Match({fullRoster:true}));
  const person = room.enter('late');
  room.fillWithBots();
  room.start(0,{hwasan:preset});
  room.save(person,{nickname:'사람',victoryLine:''},4999);
  room.leave(person);
  room.step(5000);
  assert.equal(room.snapshot(5000).phase,'selection');
  assert.equal(room.match.bots,149);
  room.step(64999);
  assert.equal(room.snapshot(64999).remaining,1);
  assert.equal(room.snapshot(64999).selecting,0);
  room.step(75000);
  assert.equal(room.snapshot(75000).phase,'battle');
});

test('bad bot count, sect, card or round cannot start a countdown', () => {
  const room = new Room(new Match({fullRoster:true}));
  room.fillWithBots();
  for (const plan of [null,{unknown:preset},{hwasan:{...preset,count:51}},
    {hwasan:{...preset,count:0}}, {shaolin:preset},
    {hwasan:{count:1,cards:['H04',null,null,null,null,null]}}]) {
    assert.equal(room.start(0,plan),false);
    assert.ok(room.waiting && room.notice);
  }
});
