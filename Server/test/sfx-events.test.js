import test from 'node:test';
import assert from 'node:assert/strict';
import { Room } from '../src/room.js';
import { Match, RULES, nearby } from '../src/match.js';
import { ultimate, privateState } from '../src/effects.js';
import '../public/frame.js';
import '../public/sfx-events.js';

function listen(wall = true) {
  const sounds = [];
  const events = globalThis.createSfxEvents(key => sounds.push(key));
  return {
    reset:events.reset,
    send(frame) {
      events.update(frame, wall, frame.selfId);
      return sounds.splice(0);
    }
  };
}

function fighter(id, more = {}) {
  return {id, x:420, y:300, mode:'attack', hp:300, walkFrame:0, impact:0, ...more};
}

function state(tick, changes = {}) {
  return {phase:'battle', tick, selfId:1, watching:0, alive:2, players:[fighter(1),fighter(2)],
    hits:[], swings:[], hazards:[], cues:[], walls:[], kills:0, ...changes};
}

// Exercise the actual filter and binary frame seen on a phone.
function personal(snapshot, player) {
  const view = nearby(snapshot, player);
  const {encodeFrame, decodeFrame} = globalThis.battleFrame;
  return decodeFrame(encodeFrame(view, player, RULES), RULES,
    {phase:view.phase, watching:view.watching, selfId:player.id, result:view.result,
      cards:player.cards, ...privateState(player)}, {});
}

function duel() {
  const match = new Match();
  const [a,b] = [match.join(),match.join()];
  match.tick = 20;
  for (const p of [a,b]) Object.assign(p, {augment:'hwasan', x:400, y:300, now:20, ready:999,
    walls:match.walls, cards:['H02','H04','H09','H10','H15','HU1']});
  b.x = 480;
  b.root = 999;
  return {match,a,b};
}

test('wall phases fire once, even with a frozen clock, and never leak to phones', () => {
  const wall = listen(), phone = listen(false);
  const sequence = [
    ['waiting',{},[]],
    ['countdown',{remaining:5},['count']],
    ['countdown',{remaining:4},['count']],
    ['selection',{round:1},['pick']],
    ['selection',{round:2},[]],
    ['zone',{},['zone']],
    ['battle',{},['battle']],
    ['finished',{result:{winner:1}},['victory']]
  ];
  for (const [phase,data,expected] of sequence) {
    const frame = state(phase === 'finished' ? 2 : 0,{phase,...data});
    assert.deepEqual(wall.send(frame), expected);
    assert.deepEqual(wall.send(frame), []);
    assert.deepEqual(phone.send(frame), []);
  }
  wall.reset();
  wall.send(state(20));
  assert.deepEqual(wall.send(state(22,{phase:'finished',result:{winner:0,reason:'draw'}})), ['result']);
});

test('HU1 rejection, warning and release use server timing, hit sound requires real damage', () => {
  for (const hit of [false,true]) {
    const {match,a,b} = duel();
    const wall = listen(), caster = listen(false), victim = listen(false);
    const read = () => {
      const frame = match.snapshot();
      return [wall.send(frame),caster.send(personal(frame,a)),victim.send(personal(frame,b))];
    };
    const advance = () => { match.step(); match.step(); return read(); };
    read();
    a.stunUntil = 21;
    assert.equal(ultimate(a,match.tick,match.players),'invalid');
    assert.deepEqual(advance(), [[],[],[]]);
    assert.equal(ultimate(a,match.tick,match.players),'applied');
    if (!hit) b.y += 28; // outside the blade's half-width, without a separate dash
    assert.deepEqual(advance(), [['HU1'],['HU1'],[]]);
    for (let i=0; i<3; i++) assert.deepEqual(advance(), [[],[],[]]);
    assert.deepEqual(advance(), hit ? [['slash','heavy'],['slash','landHeavy'],['heavy']] : [['slash'],['slash'],[]]);
    assert.deepEqual(read(), [[],[],[]]);
  }
});

test('a positive loss confirms once for the attacker, never for stack, mark, area or stale rows', () => {
  const phone = listen(false), wall = listen();
  const cue = (kind, value, target = 2) => ({tick:12, owner:1, target, kind, value});
  const start = state(10);
  phone.send(start); wall.send(start);
  const misses = state(12, {feedback:[
    cue('hit', 3, 0), cue('H14', 72, 0), cue('hit', 0), cue('T04', 0),
    cue('stack', 4), cue('T06', 1), cue('mark', 1), cue('charge', 3),
    {...cue('H04', 13), owner:2, target:3}
  ]});
  assert.deepEqual(phone.send(misses), []);
  const frame = state(14, {
    hits:[{id:1,tick:13,from:1,to:2,damage:6}],
    feedback:['hit','H10','H04'].map(kind => ({...cue(kind,6),tick:13}))
  });
  assert.deepEqual(phone.send(frame), ['landHeavy']);
  assert.deepEqual(wall.send(frame), ['hit']);
  assert.deepEqual(phone.send(frame), []);
  assert.deepEqual(phone.send({...frame,tick:16}), []);
  assert.deepEqual(phone.send(state(18,{feedback:[{...cue('hit',6),tick:17}]})), ['land']);
  assert.deepEqual(phone.send(state(20,{feedback:[{...cue('H01',6),tick:19}],kills:1})), ['kill']);
  const watch = state(22,{watching:2,feedback:[{...cue('hit',6),tick:21}]});
  assert.deepEqual(phone.send(watch), []);
  assert.deepEqual(phone.send({...watch,tick:24,feedback:[{...cue('hit',6),tick:23}]}), []);
  phone.reset();
  assert.deepEqual(phone.send(frame), []);
});

test('a truncated phone record can fall back to actual damage, never an empty counter', () => {
  const phone = listen(false);
  phone.send(state(10));
  const hit = {id:1,tick:12,from:1,to:2,damage:5};
  const frame = state(12,{feedback:[],hits:[hit],cards:['S01','S04','S08'],guardReady:170});
  assert.deepEqual(phone.send(frame), ['land']);
  assert.deepEqual(phone.send({...frame,tick:14,hits:[{...hit,id:2,tick:14,damage:0}]}), []);
});

test('poison explosion, healing under fire and confirmed defenses use distinct families', () => {
  const phone = listen(false);
  const row = (tick,kind,value=1) => ({tick,kind,owner:1,target:2,value});
  phone.send(state(10));
  const exchange = state(12,{
    hits:[{id:1,tick:12,from:2,to:1,damage:6}],
    players:[fighter(1,{hp:297,impact:2}),fighter(2)],
    feedback:[row(12,'T04',72),row(12,'poison',36),row(12,'T12',3),row(12,'heal',3)]
  });
  assert.deepEqual(phone.send(exchange), ['hit','rupture','heal']);
  const guard = (tick,kind) => state(tick,{players:exchange.players.map(p=>({...p,impact:0})),
    feedback:[row(tick,kind)]});
  assert.deepEqual(phone.send(guard(14,'S07')), ['parry']);
  assert.deepEqual(phone.send(guard(18,'guard')), ['guard']);
  assert.deepEqual(phone.send(guard(22,'T14')), ['dodge']);
  assert.deepEqual(phone.send(guard(26,'counter')), ['counter']);
  assert.deepEqual(phone.send(guard(30,'S10')), ['heal']);
  assert.deepEqual(phone.send(guard(42,'SU2')), ['heal']);
});

test('H07 plays only at a confirmed parry and S05 never emits a second punch', () => {
  const phone = listen(false), wall = listen();
  for (const listener of [phone,wall]) {
    listener.send(state(10));
    const parry = state(12,{cues:[{kind:'H07',owner:1,start:11}]});
    assert.deepEqual(listener.send(parry), []);
    const block = state(14,{cues:[{kind:'H07Parry',start:13,owner:1},{kind:'H07Parry',start:14,owner:1}]});
    assert.deepEqual(listener.send(block), ['parry']);
    assert.deepEqual(listener.send({...block,tick:16}), []);
    assert.deepEqual(listener.send(state(18,{swings:[{tick:17,from:1,thrust:true}]})), ['fist']);
    const strike = {tick:20,owner:1,target:2,kind:'S05',value:12};
    assert.deepEqual(listener.send(state(20,{feedback:[strike]})),[]);
    assert.deepEqual(listener.send(state(21,{feedback:[{...strike,tick:21,kind:'H06',value:5}]})),listener===phone ? ['land']:[]);
    assert.deepEqual(listener.send(state(22,{feedback:[{...strike,tick:22,value:0}]})), []);
  }
  const crowd = listen();
  crowd.send(state(10,{alive:150}));
  const feedback = Array.from({length:150},(_,i)=>({tick:12,owner:i+1,target:2,kind:'S05',value:12}));
  assert.deepEqual(crowd.send(state(12,{alive:150,feedback})), []);
});

test('public cut survives caster elimination but personal combat stops', () => {
  const wall = listen(), phone = listen(false);
  const warning = {kind:'HU1',owner:1,start:19};
  const out = {alive:2,players:[fighter(1,{hp:0}),fighter(2),fighter(3)]};
  const start = state(22,{alive:3,cues:[warning]});
  wall.send(start); phone.send(start);
  const end = state(24,{...out,cues:[warning]});
  assert.deepEqual(wall.send(end), ['duel']);
  assert.deepEqual(phone.send(end), ['defeat']);
  const last = state(26,{...out,cues:[warning]});
  wall.send(last); phone.send(last);
  assert.deepEqual(wall.send(state(28,out)), ['slash']);
  assert.deepEqual(phone.send(state(28,out)), []);
});

test('all nine cast cues and two distinct finishing events fire once for the right audience', () => {
  for (const kind of ['HU1','HU2','HU3','SU1','SU2','SU3','TU1','TU2','TU3','SU1Finish','TU3Burst']) {
    const key = {SU1Finish:'finish',TU3Burst:'burst'}[kind] ?? kind;
    const {a,b} = duel();
    const wall = listen(), caster = listen(false), other = listen(false);
    const start = state(20);
    wall.send(start); caster.send(personal(start,a)); other.send(personal(start,b));
    const cue = {kind,start:21,owner:1,target:2,x:420,y:300,angle:0};
    const frame = state(22,{cues:[cue]});
    assert.deepEqual(wall.send(frame), [key]);
    assert.deepEqual(caster.send(personal(frame,a)), kind === 'SU3' ? [] : [key]);
    assert.deepEqual(other.send(personal(frame,b)), []);
    assert.deepEqual(wall.send({...frame,tick:24}), []);
    assert.deepEqual(caster.send(personal({...frame,tick:24},a)), []);
  }
});

test('SU3 is not inferred from anonymous wall coordinates or the caster movement on a phone', () => {
  const {match,a} = duel();
  a.augment = 'shaolin';
  a.cards = ['S01','S06','S08','S11','S15','SU3'];
  const wall = listen(), phone = listen(false);
  wall.send(match.snapshot()); phone.send(personal(match.snapshot(),a));
  assert.equal(ultimate(a,match.tick,match.players),'applied');
  match.step(); match.step();
  assert.deepEqual(wall.send(match.snapshot()), ['SU3']);
  assert.deepEqual(phone.send(personal(match.snapshot(),a)), []);
  match.walls = [];
  match.step();
  assert.deepEqual(wall.send(match.snapshot()), ['wallEnd']);
  assert.deepEqual(phone.send(personal(match.snapshot(),a)), []);
});

test('plum blades sound on the release tick, including strong follow-ups but not extra damage or cancelled cuts', () => {
  for (const cancelled of [false,true]) {
    const match = new Match({random:()=>.5});
    const a = Object.assign(match.join(), {x:440,y:350,augment:'hwasan',count:3,echo:20,
      cards:'H02 H04 H09 H10 H15 HU1'.split(' ')});
    Object.assign(match.join(), {x:490,y:350,augment:'shaolin',ready:100,hp:cancelled?1:300});
    const wall = listen(), phone = listen(false);
    const heard = [];
    for (let tick=0;tick<=6;tick++) {
      if (tick) match.step();
      if (tick % 2) continue; // real broadcast cadence, one tick after each cut
      const frame = match.snapshot();
      const view = personal(frame,a);
      const cuts = frame.swings.filter(s=>s.from === a.id && s.tick === tick-1);
      for (const [listener, snapshot] of [[wall,frame],[phone,view]]) {
        const sounds = listener.send(snapshot).filter(key=>key==='sword');
        assert.equal(sounds.length,cuts.length, 'tick ' + tick);
        assert.deepEqual(listener.send(snapshot),[]);
      }
      for (const cut of cuts) heard.push([cut.tick,!!cut.strong,!!cut.followUp]);
    }
    assert.deepEqual(heard, cancelled ? [[1,false,false]] :
      [[1,false,false],[3,true,true],[5,false,true]]);
  }
});

test('overlapping snapshots, old packets and reconnects cannot repeat swings or hits', () => {
  const wall = listen(), phone = listen(false);
  const start = state(10,{swings:[{from:1,tick:11}]});
  wall.send(start); phone.send(start);
  const frame = state(12,{swings:[{from:1,tick:11},{from:2,tick:12,thrust:true}],
    hits:[{id:1,tick:11,from:1,to:2,damage:5},{id:2,tick:12,from:2,to:1,damage:0}]});
  assert.deepEqual(wall.send(frame), ['hit','sword','fist']);
  assert.deepEqual(phone.send(frame), ['sword']);
  for (const listener of [wall,phone]) {
    assert.deepEqual(listener.send(start), []);
    assert.deepEqual(listener.send(frame), []);
    listener.reset();
    assert.deepEqual(listener.send(frame), []);
    assert.deepEqual(listener.send({...frame,tick:14}), []);
    assert.deepEqual(listener.send(state(50,{hits:[{id:3,tick:20,to:1,damage:30}],
      cues:[{owner:1,kind:'TU2',start:20}]})), []);
  }
});

test('personal impact bits cover truncated hit history and skip repeats after reconnect or spectating', () => {
  const phone = listen(false);
  phone.send(state(10));
  const frame = state(12,{players:[fighter(1,{impact:6}),fighter(2,{spraying:true,shield:8})]});
  assert.deepEqual(phone.send(frame), ['hit','guard']);
  assert.deepEqual(phone.send(state(13,{players:[fighter(1,{impact:8})]})), []);
  for (const [tick,watching] of [[14,2],[16,2],[18,3],[20,0]]) {
    assert.deepEqual(phone.send(state(tick,{watching,players:[fighter(1,{hp:0}),fighter(2,{impact:2})],
      swings:[{from:2,tick}],cues:[{kind:'SU1',owner:2,start:tick}]})), []);
  }
});

test('confirmed personal state changes, not predictions, select feedback', () => {
  const phone = listen(false);
  const start = state(10);
  phone.send(start);
  start.players[0].mode = 'evade'; // app.js mutates its view on acknowledgement
  const send = (tick,more,data) => phone.send(state(tick,{players:[fighter(1,more)],...data}));
  assert.deepEqual(send(12,{mode:'evade'}), ['dodge']);
  assert.deepEqual(send(14,{mode:'evade',hidden:true}), ['stealth']);
  assert.deepEqual(send(16,{shield:8}), ['shield']);
  assert.deepEqual(send(18,{hp:250,stunUntil:36,impact:2}), ['stun','hit']);
  assert.deepEqual(send(20,{hp:260,stunUntil:36},{kills:1}), ['kill','heal']);
  assert.deepEqual(send(22,{mode:'guard'},{kills:1,cards:['S01','S04','S08'],guardReady:180}), ['counter']);
  assert.deepEqual(send(24,{mode:'guard'},{kills:1,cards:['S01','S04','S08'],guardReady:180}), []);
});

test('150-player volleys merge repeated sounds, preserve warnings and separate hazard launches', () => {
  const wall = listen();
  const crowd = more => Array.from({length:150},(_,i) => fighter(i+1,more));
  wall.send(state(20,{alive:150,players:crowd({})}));
  const hazards = [{kind:'rock',id:1,start:21,due:51},{kind:'arrow',id:2,start:21,due:41}];
  const volley = tick => state(tick,{alive:150,hazards,
    players:crowd({walkFrame:1,spraying:tick === 22 || tick === 34}),
    swings:crowd({}).map(p => ({from:p.id,tick,thrust:p.id % 3 === 1})),
    hits:crowd({}).map(p => ({id:tick*150+p.id,tick,to:p.id,damage:7}))});
  assert.deepEqual(wall.send(volley(22)), ['warn','hit','sword','step']);
  assert.deepEqual(wall.send(volley(24)), []);
  assert.deepEqual(wall.send(volley(26)), []);
  assert.deepEqual(wall.send(volley(28)), ['fist']);
  assert.deepEqual(wall.send(volley(30)), ['hit']);
  assert.deepEqual(wall.send(volley(32)), []);
  assert.deepEqual(wall.send(volley(34)), ['poison']);
  assert.deepEqual(wall.send(state(40,{alive:150,hazards})), []);
  assert.deepEqual(wall.send(state(42,{alive:150,hazards:hazards.slice(0,1)})), ['hazard']);
  assert.deepEqual(wall.send(state(52,{alive:150,hazards:hazards.slice(0,1)})), ['hazard']);
});

test('movement uses foot contacts and actual displacement, never a damaging knockback', () => {
  const phone = listen(false);
  const frame = (tick,more) => state(tick,{players:[fighter(1,more)]});
  phone.send(frame(20,{}));
  assert.deepEqual(phone.send(frame(22,{walkFrame:1})), ['step']);
  assert.deepEqual(phone.send(frame(24,{walkFrame:1})), []);
  assert.deepEqual(phone.send(frame(26,{x:456})), ['dash']);
  assert.deepEqual(phone.send(frame(28,{x:456})), []);
  assert.deepEqual(phone.send(frame(30,{x:456})), []);
  assert.deepEqual(phone.send(frame(32,{x:492,impact:2,hp:276})), ['hit']);
});

test('health tiebreaks and draws do not report a personal defeat for the winner or tied finalists', () => {
  for (const winner of [0,1,2]) {
    const phone = listen(false);
    phone.send(state(10));
    const final = state(12,{phase:'finished',alive:0,players:[fighter(1,{hp:0}),fighter(2,{hp:0})],
      result:{winner,reason:winner ? 'health' : 'draw'}});
    assert.deepEqual(phone.send(final), winner === 2 ? ['defeat'] : []);
    assert.deepEqual(phone.send(final), []);
  }
});

test('Room auto-watch announces a newly eliminated owner once through the binary camera', () => {
  const match = new Match({fullRoster:true}), room = new Room(match), phone = listen(false);
  match.fillWithBots();
  match.assignSects();
  const player = match.players[0];
  function send(tick) {
    match.tick = tick;
    const view = room.view(match.snapshot(), {player});
    const {encodeFrame,decodeFrame} = globalThis.battleFrame;
    return phone.send(decodeFrame(encodeFrame(view,player,RULES),RULES,view,{}));
  }
  assert.deepEqual(send(10),[]);
  Object.assign(player,{hp:0,rank:150,ended:11});
  assert.deepEqual(send(12),['defeat']);
  assert.ok(player.watching);
  assert.deepEqual(send(12),[]);
  match.players.find(p=>p.id===player.watching).hp=0;
  assert.deepEqual(send(14),[]);
  phone.reset();
  assert.deepEqual(send(16),[]);
});

test('shared selection has one start and five deadline ticks without a round number', () => {
  const wall = listen();
  wall.send(state(0,{phase:'countdown',remaining:1}));
  for (const remaining of [60,6,5,4,3,2,1,0]) {
    const view=state(0,{phase:'selection',remaining});
    assert.deepEqual(wall.send(view),remaining===60 ? ['pick'] : remaining>0 && remaining<=5 ? ['deadline'] : []);
    assert.deepEqual(wall.send(view),[]);
  }
});

test('danger follows personal geometry and low health only sounds once', () => {
  const phone = listen(false);
  const rock={id:1,kind:'rock',x:435,y:300,radius:10,start:10,due:40};
  const line={id:2,kind:'arrow',x:390,y:300,endX:460,endY:300,radius:5,start:26,due:46};
  const send=(tick,x,hp,h=rock)=>phone.send(state(tick,{hazards:[h],players:[fighter(1,{x,hp})]}));
  send(10,420,100);
  assert.deepEqual(send(12,425,60),['pulse','danger']);
  assert.deepEqual(send(14,430,50),[]);
  assert.deepEqual(send(16,430,100),['heal']);
  assert.deepEqual(send(18,430,40),[]);
  assert.deepEqual(send(26,430,40,line),['danger']);
  assert.deepEqual(send(42,430,40,rock),[]);
});

test('midfield rotates weapons, stages replace down and volleys reserve voice slots', () => {
  const wall = listen();
  wall.send(state(10,{alive:16}));
  for (const [tick,expected] of [[12,['sword']],[14,[]],[16,['fist']]]) {
    assert.deepEqual(wall.send(state(tick,{alive:16,swings:[{tick,from:1},{tick,from:2,thrust:true}]})),expected);
  }
  for (const [tick,alive,key] of [[18,8,'eight'],[20,4,'four'],[22,2,'duel']]) {
    const frame = state(tick,{alive});
    assert.deepEqual(wall.send(frame),[key]);
    assert.deepEqual(wall.send(frame),[]);
  }
  const cues=['HU1','HU2','SU1','TU1','TU3'].map(kind=>({kind,start:23,owner:1}));
  assert.equal(wall.send(state(24,{cues})).length,3);
});

test('martial effects follow confirmed changes without speculative hits', () => {
  const wall=listen();
  const send=(tick,kind,guards)=>wall.send(state(tick,{cues:[{owner:1,kind,start:tick,guards}]}));
  wall.send(state(10));
  assert.deepEqual(send(12,'H07Parry',0),['shatter']);
  assert.deepEqual(send(14,'H14'),['whirl']);
  assert.deepEqual(send(16,'S13'),['roar']);
  assert.deepEqual(send(18,'TU1'),['TU1']);
  wall.send(state(40,{cues:[{owner:1,kind:'TU1',start:18}]}));
  assert.deepEqual(wall.send(state(42)),['mist']);
  assert.deepEqual(wall.send(state(44)),[]);
  for (const [tick,kind] of [[46,'S04'],[48,'S11']]) {
    const f={tick,kind,owner:1,target:2,value:24};
    assert.deepEqual(wall.send(state(tick,{feedback:[f]})),['crush']);
    assert.deepEqual(wall.send(state(tick+1,{feedback:[{...f,tick:tick+1,value:0}]})),[]);
  }
});
