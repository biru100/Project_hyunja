// Binary battle frame for phones. Node imports this file and the page loads it as a plain script,
// so both ends always share one layout. Names travel as positions in these lists.
// Shaolin aim uses 0 (none) or 1..360. Hwasan never aims a punch, so
// codes 361..392 carry duration (1..8 ticks), facing and age (0..1).
const cutBase = 361;
// T03 never aims a punch. Codes 393..408 (moving) and 409..424 (coil only)
// identify a visible player using a compact row. Only these poses use Y bits 11..15.
const scentBase = cutBase + 32;
// T04 uses 425 without pursuit, 426..457 with the same 32 pursuit poses.
const fivePoisonsBase = scentBase + 32;
const frameModes = ['attack', 'guard', 'evade'];

// Source zero is reserved for environmental hits. Only those rows use
// the top two damage bits to distinguish rocks and arrows.
const hazardKinds = [null,'rock','arrow'];

// A single swing can produce many hits. Recent hit count needs two bytes even
// in a 16-player room. Each fighter may have both a previous blade and a new warning.
// Low 10 bits cover 300 recent hits, bits 10..14 hold 0..20 mode ticks. Bit 15 announces a player
// bitmap. Each selected row has remaining ticks and an optional break mask.
const mountainFlag = 0x8000;
const headerBytes = 19, playerBytes = 16, hitBytes = 13, swingBytes = 13, cueBytes = 12, spotBytes = 4;
const cueKinds = ['HU1','HU2','HU3','SU1','SU2','SU3','TU1','TU2','TU3','SU1Finish','TU3Burst','rebound'];
const reboundCode = cueKinds.indexOf('rebound'), reboundImpact = 5;
// Body effects share S07's row format. Ages below 32 remain reserved for S07/S07Hit.
// In 0x60, 32..71 = anchor, 72..111 = eye and 112..127 = flank.
// Both tags reserve 128..255 for two shield levels each (six age bits).
const bodyCues = {S09:[32,40],S09Eye:[72,40],H08:[112,16],S12:[128,60]};
const feedbackBytes = 9, gaugeBytes = 4;
const frameFeedbackKinds = [
  ...['H','S','T'].flatMap(sect => [
    ...Array.from({length:15}, (_, i) => sect + String(i+1).padStart(2,'0')),
    sect+'U1', sect+'U2', sect+'U3'
  ]),
  'hit','kill','stack','poison','guard','charge','mark','counter','heal','evade'
];
const frameFeedbackCodes = new Map(frameFeedbackKinds.map((kind,i) => [kind,i]));

// Motion v2 keeps the last delivered 14 payload bytes for each 16-bit fighter ID.
// WebSockets are ordered. A skipped broadcast never enters this codec, and a
// reconnect gets a new history. Keep rows by ID even when they leave the camera.
function frameHistory(key) {
  return key === protocol || key === motionV2 ? {rows:new Map(), hazards:[]} : null;
}

// Warning geometry is immutable for an event ID. Double precision keeps both
// the arrow flight and off-grid rock positions identical to the public view.
// IDs and start ticks use uint32. A batch has at most 150 members, a warning
// lasts 20 or 30 ticks, and the arrow tag shares the high bit of that delay.
const rockBytes = 27, arrowBytes = rockBytes + 24;
function writeWarnings(view, at, hazards) {
  view.setUint16(at,hazards ? hazards.length+1 : 0);
  at+=2;
  if (!hazards) return at;
  for (const h of hazards) {
    const arrow = h.kind==='arrow', delay=h.due-h.start, offset=h.id-h.batch;
    if ((!arrow && h.kind!=='rock') || h.id!==(h.id>>>0) || h.start!==(h.start>>>0) ||
        offset<0 || offset>255 || delay<0 || delay>127 || h.radius<0 || h.radius>255)
      throw new RangeError('Invalid phone warning');
    view.setUint32(at,h.id);
    view.setUint32(at+4,h.start);
    view.setUint8(at+8,offset);
    view.setUint8(at+9,delay | (arrow ? 128 : 0));
    view.setUint8(at+10,h.radius);
    view.setFloat64(at+11,h.x);
    view.setFloat64(at+19,h.y);
    if (arrow) {
      view.setFloat64(at+27,h.endX);
      view.setFloat64(at+35,h.endY);
      view.setFloat64(at+43,h.travel);
    }
    at+=arrow ? arrowBytes : rockBytes;
  }
  return at;
}

function readWarnings(view, at, history) {
  const count=view.getUint16(at);
  at+=2;
  if (!count) return at;
  history.hazards=[];
  for (let i=1;i<count;i++) {
    const id=view.getUint32(at), start=view.getUint32(at+4), tag=view.getUint8(at+9);
    const h={id,batch:id-view.getUint8(at+8),start,due:start+(tag&127),
      kind:tag&128 ? 'arrow' : 'rock',radius:view.getUint8(at+10),
      x:view.getFloat64(at+11),y:view.getFloat64(at+19)};
    if (tag&128) {
      h.endX=view.getFloat64(at+27);
      h.endY=view.getFloat64(at+35);
      h.travel=view.getFloat64(at+43);
    }
    history.hazards.push(h);
    at+=tag&128 ? arrowBytes : rockBytes;
  }
  return at;
}

// Most lobby IDs fit in one byte. 255 escapes to a complete uint16.
function packRows(view, start, history, targets, hazards = []) {
  const bytes = new Uint8Array(view.buffer);
  const count = bytes[11];
  const changed = targets && (!history.targets || targets.length !== history.targets.length ||
    targets.some((id,i) => id !== history.targets[i]));
  if (targets?.length > 150) throw new RangeError('Invalid spectator list');
  // Worst case per row: escaped ID, 14-bit change mask, all 14 bytes.
  const warnings = hazards.length!==history.hazards.length ||
    hazards.some((h,i)=>h.id!==history.hazards[i].id) ? hazards : null;
  if (hazards.length>=65535) throw new RangeError('Too many phone warnings');
  let size = bytes.length + count*3 + 3 + (changed ? targets.length*3 : 0);
  if (warnings) for (const h of warnings) size += h.kind==='arrow' ? arrowBytes : rockBytes;
  const out = new Uint8Array(size);
  out.set(bytes.subarray(0,start));
  let at = writeWarnings(new DataView(out.buffer),start,warnings);
  if (warnings) history.hazards = warnings;
  function putId(id) {
    if (!Number.isInteger(id) || id<0 || id>65535) throw new RangeError('Invalid phone ID');
    if (id>=255) { out[at++]=255; out[at++]=id>>8; }
    out[at++]=id;
  }
  // 0 = no list in this phase, 255 = unchanged, otherwise count + 1.
  out[at++] = !targets ? 0 : changed ? targets.length+1 : 255;
  if (changed) {
    for (const id of targets) putId(id);
    history.targets = targets.slice();
  }
  let row = start;
  for (let i=0;i<count;i++,row+=playerBytes) {
    const id = view.getUint16(row);
    putId(id);
    const previous = history.rows.get(id);
    if (!previous) {
      const first = bytes.slice(row+2,row+playerBytes);
      history.rows.set(id,first);
      out.set(first,at);
      at += first.length;
      continue;
    }
    const tag = at;
    at += 2;
    let mask = 0;
    for (let j=0;j<playerBytes-2;j++) {
      const value = bytes[row+2+j];
      if (previous[j] === value) continue;
      mask |= 1<<j;
      out[at++] = previous[j] = value;
    }
    out[tag] = mask>>8;
    out[tag+1] = mask;
  }
  out.set(bytes.subarray(row),at);
  return out.subarray(0,at+bytes.length-row);
}

// Restore fixed offsets before reading forward references or the escaped row
// indices at the end. An unchanged one-byte ID row expands from 3 to 16 bytes.
function unpackRows(view, start, count, history) {
  let at = readWarnings(view,start,history);
  function readId() {
    const id = view.getUint8(at++);
    if (id!==255) return id;
    at+=2;
    return view.getUint16(at-2);
  }
  const list = view.getUint8(at++);
  if (list===255 ? !history.targets : list>151)
    throw new RangeError('Invalid spectator list');
  if (list && list!==255) history.targets = Array.from({length:list-1},readId);
  const input = new Uint8Array(view.buffer,view.byteOffset,view.byteLength);
  const bytes = new Uint8Array(view.byteLength + count*13);
  bytes.set(input.subarray(0,start));
  let row = start;
  for (let i=0;i<count;i++) {
    const id = readId();
    bytes[row++] = id>>8;
    bytes[row++] = id;
    let previous = history.rows.get(id);
    if (previous) {
      const mask = view.getUint16(at);
      at+=2;
      if (mask>>14) throw new RangeError('Invalid phone row mask');
      for (let j=0;j<playerBytes-2;j++) if (mask & (1<<j)) previous[j]=view.getUint8(at++);
    } else {
      previous = new Uint8Array(playerBytes-2);
      for (let j=0;j<previous.length;j++) previous[j]=view.getUint8(at++);
      history.rows.set(id,previous);
    }
    bytes.set(previous,row);
    row+=previous.length;
  }
  bytes.set(input.subarray(at),row);
  return {view:new DataView(bytes.buffer,0,row+input.length-at), targets:list ? history.targets : undefined};
}

// Card effects change reach and width in tenths of a world unit. Both stay below 2048 tenths.
// Zero means the fighter has no cards and the page falls back to the sect defaults.
const tenths = value => Math.round((value ?? 0) * 10);

function encodeFrame({tick, alive, players, healthEvents, hits, swings, cues = [], walls = [], images = [], feedback = [], gauge, skillCasts = [], ranking, camera, history, targets, hazards, legacy=false}, self, rules, withPoison = true, withScent = withPoison, withStrong = withScent, withPalette = withStrong, withMotion = rules.augments.length <= 3) {
  // Stealth and Whirlwind are mutually exclusive. Reuse the same private byte.
  const evadeLeft = Math.max(0, (self.stealthReady ?? self.whirlReady ?? 0) - tick);
  // Already open clients cannot skip an unfamiliar variable-length record.
  if(legacy)cues=cues.filter(c=>c.kind!=='H03'&&c.kind!=='H06'&&c.kind!=='H08'&&
    !(c.kind==='S09Eye'&&tick-c.start>=24));
  // Up to 16 fighters, preserve every bit of the old format. In larger views
  // a 4-bit row of 15 escapes to one byte read from the end of the frame.
  // This keeps player rows fixed-width and costs nothing without high references.
  const expanded = players.length > 16;
  let rowsById;
  function rowOf(id) {
    if (!expanded) return players.findIndex(p=>p.id===id);
    if (!rowsById) {
      rowsById = new Map();
      for (let i=0; i<players.length; i++) rowsById.set(players[i].id,i);
      if (rowsById.size !== players.length) throw new RangeError('Duplicate phone player ID');
    }
    return rowsById.get(id) ?? -1;
  }
  const landing = w => withMotion && w.until-tick>=79 && w.owner;
  let extraRows = 0, cueSize = 0;
  for (const c of cues) {
    if (c.kind==='H03'||c.kind==='H06') cueSize += 6;
    else if (c.kind==='S15'||c.kind==='S11'||c.kind==='wallImpact'||c.kind==='S13') cueSize += 5;
    else if (bodyCues[c.kind] || c.kind==='rebound' || c.kind==='H07' || c.kind==='H07Parry' ||
        c.kind==='H12' || c.kind==='H12Hit' || c.kind==='H14' || c.kind==='S07' || c.kind==='S07Hit') {
      if (expanded && rowOf(c.owner)>=15) extraRows++;
      cueSize += c.kind==='H12Hit' ? 3 : c.kind==='H07Parry' ? 4 :
        c.kind==='rebound' && tick-c.start>=reboundImpact ? 5 : 2;
    } else cueSize += c.cuts ? c.cuts.reduce((n,p)=>n+(p.target==null?3:4),6) : cueBytes;
  }
  const cueCountBytes=cues.length>=255?2:0;
  if (cues.length > 65535) throw new RangeError('Too many cues in phone frame');
  // The one-byte count escapes to a full count during overlapping H15 casts.
  const imageCountBytes = images.length >= 255 ? 2 : 0;
  // The swing count's high bit marks an optional list after images. Tick identifies
  // the batch. Each byte holds up to four activations in execution order.
  // The next bit marks the live ranking, sent only to observers when it changes.
  if (swings.length > 0x1fff || skillCasts.length > 255) throw new RangeError('Phone frame count overflow');
  const castBytes = skillCasts.length ? 1 + Math.ceil(skillCasts.length / 4) : 0;
  // Row counts share one byte, then this phone's two places and up to five rows each.
  const rankingBytes = ranking ? 3 + ranking.damage.length * 4 + ranking.kills.length * 3 : 0;
  // Negotiated spectator frames only. Use a row index, never truncate lobby IDs to a byte.
  if (camera && rowOf(camera.target)<0) throw new RangeError('Invalid spectator target');
  if (expanded) {
    if (camera && rowOf(camera.target)>=15) extraRows++;
    for (const w of walls) if (landing(w) && rowOf(w.owner)>=15) extraRows++;
  }
  const board = camera?.board;
  // Three school counts, 16-bit ID + one kill byte per leader, four sects per byte.
  const entries=board?.leaders.length ?? 0;
  if (entries>8) throw new RangeError('Invalid broadcast standings');
  const boardBytes=board ? 4 + entries*3 + Math.ceil(entries/4) : 0;
  // Keep the kills and stealth bytes before the optional feedback extension.
  const extension = feedback.length * feedbackBytes + (gauge ? gaugeBytes : 0);
  const personalBytes = evadeLeft || extension ? 2 : self.kills ? 1 : 0;
  const modeLeft = Math.max(0, (self.modeReady ?? 0) - tick);
  if (modeLeft > 31 || hits.length >= 1024 || players.length > 255) throw new RangeError('Phone frame count overflow');
  let mountainRows = 0;
  for (const p of players) {
    if (expanded && withScent && p.scentTarget && rowOf(p.scentTarget)>=15) extraRows++;
    if (p.mountainMark || p.mountainBreaks) mountainRows += p.mountainBreaks ? 2 : 1;
  }
  const mountainBytes = mountainRows ? Math.ceil(players.length / 8) + mountainRows : 0;
  const view = new DataView(new ArrayBuffer(headerBytes + extraRows + mountainBytes + players.length * playerBytes +
    hits.length * hitBytes + swings.length * swingBytes + cueSize +
    (walls.length + images.length) * spotBytes + imageCountBytes + cueCountBytes + castBytes + rankingBytes + (camera ? 1+boardBytes : 0) + personalBytes + extension));
  let end = view.byteLength;
  function compactRow(id) {
    const row = rowOf(id);
    if (!expanded || row<15) return row;
    view.setUint8(--end,row);
    return 15;
  }
  view.setUint32(0, tick);
  view.setUint8(4, alive);
  view.setUint16(5, self.id);
  view.setUint32(7, self.seq);
  view.setUint8(11, players.length);
  view.setUint16(12, hits.length | (modeLeft << 10) | (mountainRows ? mountainFlag : 0));
  view.setUint16(14, swings.length | (healthEvents ? 0x2000 : 0) | (castBytes ? 0x8000 : 0) | (ranking ? 0x4000 : 0));
  view.setUint8(16, Math.min(255,cues.length));
  view.setUint8(17, walls.length);
  view.setUint8(18, Math.min(255,images.length));
  if (imageCountBytes) view.setUint16(headerBytes,images.length);
  let at = headerBytes + imageCountBytes;
  if(cueCountBytes){view.setUint16(at,cues.length);at+=2;}
  const rowStart = at;
  if (withMotion && rules.augments.length > 3) throw new RangeError('Motion frame supports three sects');
  for (const p of players) {
    // Ids count lobby visitors, so they can pass 255 even with 150 fighters.
    view.setUint16(at, p.id);
    // The arena is 1440 wide. Legacy decoders read all 16 bits as X.
    const stage = withPoison ? (p.poisonStage ?? 0) : 0;
    if (p.x < 0 || p.x > 8191 || !Number.isInteger(stage) || stage < 0 || stage > 5)
      throw new RangeError('Invalid player X or poison stage');
    view.setUint16(at + 2, p.x | stage << 13);
    // v2 uses the top three HP bits (HP 0..8191, Y reserved for scent) for the strong crest (1) or burst tick (1..6).
    const strong = withStrong && stage && p.poisonStrong;
    const age = strong && stage === 5 ? p.poisonAge : 0;
    const phase = strong ? age + 1 : 0;
    if (p.hp < 0 || p.hp > 8191 || !Number.isInteger(age) || age < 0 || age > 5)
      throw new RangeError('Invalid player HP or poison phase');
    view.setUint16(at + 4, p.y);
    // Health protocol: HP 0..511 (currently 300), then two pairs of heavy/heal flags.
    const events = healthEvents?.get(p.id) ?? 0;
    if (healthEvents && (p.hp > 511 || !Number.isInteger(events) || events < 0 || events > 15))
      throw new RangeError('Invalid health event or HP');
    view.setUint16(at + 6, p.hp | events << 9 | phase << 13);
    // bits: 0-1 strategy, 2 online, 3 hair high bit, 4-6 walk frame, 7 hair low bit, 8-11 augment (0 = none), 12-13 current/previous spray or counter, 14-15 held H09 stacks
    // Motion v1 uses 8..9 for none or one of three sects and 10..11
    // for current/previous displacement. Legacy readers need all four sect bits.
    const knockback = withMotion ? p.knockback ?? 0 : 0;
    if (!Number.isInteger(knockback) || knockback<0 || knockback>3) throw new RangeError('Invalid knockback history');
    if (rules.augments.length > 15 || (p.actionMask ?? 0) >>> 2) throw new RangeError('Player action overflow');
    view.setUint16(at + 8, frameModes.indexOf(p.mode) | p.online << 2 | (p.hair & 2) << 2 | (p.hair & 1) << 7 | p.walkFrame << 4 |
      rules.augments.findIndex(option => option.id === p.augment) + 1 << 8 | knockback << 10 | p.actionMask << 12 | p.force << 14);
    // Aim fits in 9 bits, followed by poison and up to 63 remaining stun ticks.
    const stun = p.stunUntil > tick ? p.stunUntil-tick : 0;
    let aim = (p.aim ?? -1) + 1;
    if (p.cut) {
      const age = tick - p.cut.tick, duration = p.cut.ticks;
      if (p.augment !== 'hwasan' || aim || !Number.isInteger(age) || age < 0 || age > 1 ||
          !Number.isInteger(duration) || duration < 1 || duration > 8) throw new RangeError('Invalid sword pose');
      aim = cutBase + (duration-1)*4 + (p.cut.right ? 2 : 0) + age;
    }
    if (withScent && p.scentTarget) {
      const index = compactRow(p.scentTarget);
      if (index >= 0) {
        if (aim || p.augment!=='tang' || p.y<0 || p.y>2047 ||
            !Number.isInteger(p.scentAge) || p.scentAge<0 || p.scentAge>18)
          throw new RangeError('Invalid scent pose');
        aim = scentBase + index + (p.scentMoving ? 0 : 16);
        view.setUint16(at + 4, p.y | p.scentAge << 11);
      }
    }
    if (withPalette && p.fivePoisons) {
      if (p.augment !== 'tang' || (aim && aim < scentBase)) throw new RangeError('Invalid T04 pose');
      aim = fivePoisonsBase + (aim ? aim-scentBase+1 : 0);
    }
    view.setUint16(at + 10, aim | p.spraying << 9 | stun << 10);
    // The bits above reach and width carry the hidden flag and a shield of up to 31.
    // Bits 12..15 hold two ticks of feedback (0 none, 1 shield, 2 damage).
    view.setUint16(at + 12, tenths(p.reach) | (p.hidden ? 1 : 0) << 11 | (p.impact & 15) << 12);
    view.setUint16(at + 14, tenths(p.width) | (p.shield ?? 0) << 11);
    at += playerBytes;
  }
  if (mountainRows) {
    const bitmap = at;
    at += Math.ceil(players.length / 8);
    for (const [i,p] of players.entries()) {
      if (!p.mountainMark && !p.mountainBreaks) continue;
      const byte = bitmap + (i >> 3);
      view.setUint8(byte, view.getUint8(byte) | 1 << (i & 7));
      view.setUint8(at++, (p.mountainMark || 0) | (p.mountainBreaks ? 128 : 0));
      if (p.mountainBreaks) view.setUint8(at++, p.mountainBreaks);
    }
  }
  for (const h of hits) {
    view.setUint32(at, h.id);
    // History spans at most 60 ticks. Bit 7 marks immunity without changing HP
    // or damage for older readers, which ignore it as an old zero-damage hit.
    view.setUint8(at + 4, (tick - h.tick) | (h.miss ? 128 : 0));
    view.setUint16(at + 5, h.from);
    view.setUint16(at + 7, h.to);
    view.setUint16(at + 9, h.from ? h.damage : h.damage | hazardKinds.indexOf(h.kind) << 14);
    view.setUint16(at + 11, h.hp);
    at += hitBytes;
  }
  for (const s of swings) {
    view.setUint16(at, s.from);
    view.setInt8(at + 2, s.tick - tick); // positive during windup
    // The lower 15 bits hold x (0–32767). The high bit marks a released thrust.
    view.setUint16(at + 3, s.x | (s.thrust ? 0x8000 : 0));
    // Y uses 14 bits (0..16383). The top two bits select the blade and suppress repeated body motion.
    view.setUint16(at + 5, s.y | (s.strong ? 0x8000 : 0) | (s.followUp ? 0x4000 : 0));
    view.setInt16(at + 7, Math.round(s.angle * 100));
    // A punch reaches at most 151.2. Store the pull endpoint in five-unit steps (0 = no pull).
    const reach = tenths(s.reach), pull = (s.pull ?? 0) / 5;
    if (reach > 2047 || !Number.isInteger(pull) || pull < 0 || pull > 31)
      throw new RangeError('Swing reach or pull overflow');
    view.setUint16(at + 9, reach | pull << 11);
    // The top two width bits belong to this release, independent of the owner's current stacks.
    // Punches reserve bit 12 and use bit 13 for S01 (width <= 108). Blades retain all 14 width bits.
    const width = tenths(s.width);
    if (s.thrust && width > 4095) throw new RangeError('Punch width overflow');
    view.setUint16(at + 11, width | (s.thrust && s.quick ? 0x2000 : 0) | s.force << 14);
    at += swingBytes;
  }
  for (const c of cues) {
    if(c.kind==='H03'||c.kind==='H06'){
      // Code 12: 11 X, 10 Y, 9 degrees, 2 age. Last byte: fixed 4-unit
      // ray (0), or 1..5 converging blades in 30 five-pixel length steps.
      const {x,y,angle,radius,guards}=c, age=tick-c.start;
      if(![x,y,angle,radius,guards,age].every(Number.isInteger)||
        x<0||x>2047||y<0||y>1023||angle< -180||angle>180||age<0||age>3||
        (c.kind==='H03' ? guards<1||guards>5||radius<0||radius>145||radius%5 : guards!==0||radius!==144))
        throw new RangeError('Invalid sword line');
      view.setUint8(at++,12);
      view.setUint32(at,x<<21 | y<<11 | (angle+180)<<2 | age);
      at+=4;
      view.setUint8(at++,guards?1+(guards-1)*30+radius/5:0);
      continue;
    }
    if(bodyCues[c.kind]){
      const row=compactRow(c.owner), age=tick-c.start;
      const [base,limit]=bodyCues[c.kind];
      const level=c.kind==='S12'?c.guards-1:0;
      if(row<0||!Number.isInteger(age)||age<0||age>=limit||
        !Number.isInteger(level)||level<0||level>3)throw new RangeError('Invalid body effect');
      view.setUint8(at++,0x60 | (level>>1)<<4 | row);
      view.setUint8(at++,base+(level&1)*64+age);
      continue;
    }
    if(c.kind==='S11'||c.kind==='wallImpact'||c.kind==='S13'||c.kind==='S15'){
      const x=Math.round(c.x), y=Math.round(c.y), age=tick-c.start;
      const step=c.kind==='S15', normal=c.kind==='wallImpact', palm=c.kind==='S11'||normal;
      const variant=step ? (c.pose | (c.right?32:0)) : palm ? c.angle+1 : 0;
      if(!(x>=0&&x<2048&&y>=0&&y<1024)||!Number.isInteger(age)||age<0||age>=(step?14:normal?9:palm?18:23)||
        (step&&(!Number.isInteger(c.pose)||c.pose<0||c.pose>17))||
        (palm&&(!Number.isInteger(variant)||variant<0||variant>2)))throw new RangeError('Invalid Shaolin point');
      view.setUint8(at++,step?15:palm?14:13);
      // Code 14 uses slopes 0..2 for S11 and 3..5 for ordinary counter impacts.
      view.setUint32(at,(variant+(normal?3:0))<<26 | age<<21 | x<<10 | y);
      at+=4;
      continue;
    }
    if (c.kind==='rebound') {
      // Before impact the center is already in the fighter row. Afterwards it stays fixed.
      const row=compactRow(c.owner), age=tick-c.start;
      if(row<0 || !Number.isInteger(age) || age<0 || age>12)
        throw new RangeError('Invalid rebound owner or age');
      view.setUint8(at++,reboundCode);
      view.setUint8(at++,row << 4 | age);
      if(age>=reboundImpact){
        const x=Math.round(c.x), y=Math.round(c.y);
        if(!(x>=0 && x<=2047 && y>=0 && y<=1023))throw new RangeError('Invalid rebound position');
        view.setUint8(at++,x >> 6);
        view.setUint16(at,(x & 63) << 10 | y);
        at+=2;
      }
      continue;
    }
    if (c.cuts) {
      // 0001 + 4-bit cast age, uint16 owner. Each point uses 11 bits X, 10 Y
      // (arena 1440 x 900) and 3 for the cut count or original strike slot.
      const age=tick-c.start;
      if (age<0 || age>15 || c.cuts.length>4) throw new RangeError('Invalid Plum Blink');
      view.setUint8(at++, 0x10 | age);
      view.setUint16(at,c.owner);
      at+=2;
      for (let i=-1;i<c.cuts.length;i++) {
        const point=i<0?c:c.cuts[i], x=Math.round(point.x), y=Math.round(point.y);
        if (x<0 || x>2047 || y<0 || y>1023) throw new RangeError('Invalid Plum Blink position');
        // The spare high bit on a cut signals a visible target's row for packed layouts.
        const row=i<0 || point.target==null ? -1 : rowOf(point.target);
        if (i>=0 && point.target!=null && row<0) throw new RangeError('Missing Plum Blink target');
        const bits=(i<0?c.cuts.length:point.id)<<21 | x<<10 | y | (row<0?0:0x800000);
        view.setUint8(at++,bits>>>16);
        view.setUint16(at,bits & 65535);
        at+=2;
        if (row>=0) view.setUint8(at++,row);
      }
      continue;
    }
    if (c.kind==='H12' || c.kind==='H12Hit') {
      const index = compactRow(c.owner);
      const age = tick - c.start;
      if (index<0) throw new RangeError('Missing Qi Guard owner in phone view');
      if (c.kind==='H12') {
        // 001, 4-bit owner, 3-bit blossom count minus one, 6-bit age including fade.
        if (age<0 || age>63 || c.guards<1 || c.guards>8) throw new RangeError('Invalid Qi Guard');
        view.setUint16(at, 0x2000 | index << 9 | (c.guards-1) << 6 | age);
        at += 2;
      } else {
        // 0100, 4-bit owner, 4-bit age, 3-bit remaining shield (0 = break), 9-bit direction.
        if (age<0 || age>15 || c.guards<0 || c.guards>7 || Math.abs(c.angle)>180)
          throw new RangeError('Invalid Qi Guard hit');
        view.setUint8(at++, 0x40 | index);
        view.setUint16(at, age << 12 | c.guards << 9 | (c.angle+180));
        at += 2;
      }
      continue;
    }
    if (c.kind==='H14' || c.kind==='S07' || c.kind==='S07Hit') {
      // High nibble selects the effect, low nibble indexes the visible fighter array (0..15).
      const tag = c.kind==='H14' ? 0x50 : c.kind==='S07' ? 0x60 : 0x70;
      const index = compactRow(c.owner);
      const age = tick-c.start;
      if (index<0 || !Number.isInteger(age) || age<0 || age>(c.kind==='H14'?255:31))
        throw new RangeError('Invalid fighter effect');
      view.setUint8(at++, tag | index);
      view.setUint8(at++, age);
      continue;
    }
    if (c.kind==='H07' || c.kind==='H07Parry') {
      // 1 bit compact cue, 1 parry, 2 guards remaining, 4 player index (0..15).
      const index = compactRow(c.owner);
      if (index<0) throw new RangeError('Missing veil owner in phone view');
      const parry = c.kind==='H07Parry';
      view.setUint8(at++, 0x80 | (parry ? 0x40 : 0) | c.guards << 4 | index);
      view.setUint8(at++, tick - c.start);
      if (parry) { view.setInt16(at, Math.round(c.angle * 100)); at += 2; }
      continue;
    }
    view.setUint8(at, cueKinds.indexOf(c.kind));
    view.setUint8(at + 1, tick - c.start);
    view.setUint16(at + 2, Math.round(c.x));
    view.setUint16(at + 4, Math.round(c.y));
    view.setUint16(at + 6, c.owner);
    view.setUint16(at + 8, c.target);
    view.setInt16(at + 10, Math.round(c.angle * 100));
    at += cueBytes;
  }
  // The first two ticks of SU3 identify the teleporting actor, even in a pile.
  // 7 lifetime, 4 visible index, 11 X and 10 Y. Codes 81/82 carry a
  // visible owner on landing (79/80 ticks left), avoiding an extra flag byte.
  for (const w of walls) {
    const x=Math.round(w.x), y=Math.round(w.y), left=w.until-tick;
    const owner=landing(w) ? compactRow(w.owner) : -1;
    if(!(x>=0&&x<=2047&&y>=0&&y<=1023&&Number.isInteger(left)&&left>=1&&left<=80))
      throw new RangeError('Invalid wall');
    if(legacy){
      const spot=owner<0 ? x<<13 | y : 1<<25 | owner<<21 | x<<10 | y;
      // Keep the landing and fade in sync on the original 60-tick sheet.
      view.setUint32(at,(left>=79?left-20:Math.min(left,58))<<26 | spot);
      at+=spotBytes;
      continue;
    }
    const time=owner<0?left:left+2;
    view.setUint32(at,time<<25 | Math.max(0,owner)<<21 | x<<10 | y);
    at += spotBytes;
  }
  for (const image of images) {
    // 1440 x 900 arena. x:11, y:10, hair:2, walk:3, side:1, age:5.
    const age = tick + 16 - image.until;
    view.setUint32(at, image.x | image.y << 11 | image.hair << 21 |
      image.walkFrame << 23 | image.right << 26 | age << 27);
    at += spotBytes;
  }
  if (castBytes) {
    view.setUint8(at++, skillCasts.length);
    for (let i = 0; i < skillCasts.length; i += 4) {
      let packed = 0;
      for (let j = 0; j < 4 && i+j < skillCasts.length; j++) {
        const slot = skillCasts[i+j];
        if (!Number.isInteger(slot) || slot < 0 || slot > 3) throw new RangeError('Invalid skill slot');
        packed |= slot << (2*j);
      }
      view.setUint8(at++, packed);
    }
  }
  if (ranking) {
    view.setUint8(at++, ranking.damage.length << 4 | ranking.kills.length);
    view.setUint8(at++, ranking.mine.damage);
    view.setUint8(at++, ranking.mine.kills);
    for (const row of ranking.damage) {
      view.setUint16(at, row.id);
      view.setUint16(at + 2, Math.min(65535, row.value));
      at += 4;
    }
    for (const row of ranking.kills) {
      view.setUint16(at, row.id);
      view.setUint8(at + 2, row.value);
      at += 3;
    }
  }
  if (camera) view.setUint8(at++, compactRow(camera.target) | (camera.manual ? 16 : 0) | (board ? 32 : 0));
  if (board) {
    view.setUint8(at++,entries);
    for (const count of [board.counts.hwasan,board.counts.shaolin,board.counts.tang]) {
      if (!Number.isInteger(count) || count<0 || count>150) throw new RangeError('Invalid school count');
      view.setUint8(at++,count);
    }
    const sects=at;
    at+=Math.ceil(entries/4);
    for (const [i,[id,kills,sect]] of board.leaders.entries()) {
      if (!(id>0 && id<=65535 && kills>=0 && kills<150)) throw new RangeError('Invalid leader');
      const index=sects+(i>>2), code=rules.augments.findIndex(a=>a.id===sect)+1;
      view.setUint8(index,view.getUint8(index) | code<<((i%4)*2));
      view.setUint16(at,id);
      view.setUint8(at+2,kills);
      at+=3;
    }
  }
  // Only the owner sees this counter. One optional byte covers all 149 opponents.
  if (personalBytes) view.setUint8(at++, self.kills ?? 0);
  if (personalBytes === 2) view.setUint8(at++, evadeLeft);
  if (gauge) {
    // 5 bits of power, 6 bits of time, 5 flags, and the full target ID.
    view.setUint16(at, gauge.power | gauge.timer << 5 | gauge.flags << 11);
    view.setUint16(at + 2, gauge.target);
    at += gaugeBytes;
  }
  for (const e of feedback) {
    const code = frameFeedbackCodes.get(e.kind);
    const age = tick - e.tick;
    if (code === undefined || age < 0 || age > 1) throw new RangeError('Invalid phone feedback event');
    // IDs use 16 bits each. The next word holds 6 kind bits, 1 tick of age, 9 value bits.
    view.setUint16(at, e.owner);
    view.setUint16(at + 2, e.target);
    view.setUint16(at + 4, code << 10 | age << 9 | e.value);
    // The 1440 x 900 arena fits in two 12-bit coordinates (0..4095).
    view.setUint16(at + 6, e.x << 4 | e.y >> 8);
    view.setUint8(at + 8, e.y);
    at += feedbackBytes;
  }
  if (at!==end) throw new RangeError('Phone frame size mismatch');
  return history ? packRows(view,rowStart,history,targets,hazards) : view.buffer;
}

// Rebuilds the full state from a frame and the latest info and names messages.
function decodeFrame(data, rules, info, names, withMotion = rules.augments.length <= 3, history, legacy=false) {
  // The browser delivers an ArrayBuffer, Node a Buffer that views a larger one.
  let view = new DataView(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength);
  const tick = view.getUint32(0), self = view.getUint16(5);
  const players = [], hits = [], swings = [];
  let at = headerBytes;
  let cueCount=view.getUint8(16);
  let imageCount = view.getUint8(18);
  if (imageCount === 255) { imageCount = view.getUint16(at); at += 2; }
  if(cueCount===255){cueCount=view.getUint16(at);at+=2;}
  const swingFlags = view.getUint16(14);
  const withHealth = swingFlags & 0x2000;
  const rows = at, count = view.getUint8(11);
  if (history) {
    const unpacked = unpackRows(view,at,count,history);
    view = unpacked.view;
    info = {...info, hazards:history.hazards, ...(unpacked.targets && {targets:unpacked.targets})};
  }
  let end = view.byteLength;
  function readRow(tag) {
    const row = count>16 && tag===15 ? view.getUint8(--end) : tag;
    if (row>=count) throw new RangeError('Invalid phone row');
    return row;
  }
  for (let i = count; i > 0; i--, at += playerBytes) {
    const id = view.getUint16(at), bits = view.getUint16(at + 8);
    const cue = view.getUint16(at+10);
    const packedX = view.getUint16(at + 2), packedHp = view.getUint16(at + 6);
    const stage = packedX >> 13, phase = packedHp >> 13;
    const player = {
      ...(stage && {poisonStage:stage}),
      ...(phase && {poisonStrong:true}),
      ...(phase && stage === 5 && {poisonAge:phase-1}),
      stunUntil:cue>>10 ? tick+(cue>>10) : 0, aim:(cue & 511)-1, spraying:Boolean(cue & 512), id, nickname:names[id], x:packedX & 8191, y:view.getUint16(at + 4),
      ...(withHealth && {healthEvents:packedHp >> 9 & 15}),
      hp:packedHp & (withHealth ? 511 : 8191), mode:frameModes[bits & 3], online:Boolean(bits & 4), hair:(bits >> 2 & 2) | (bits >> 7 & 1),
      walkFrame:bits >> 4 & 7, augment:rules.augments[(bits >> 8 & (withMotion ? 3 : 15)) - 1]?.id ?? ''};
    if (withMotion && (bits & 0xc00)) player.knockback = bits >> 10 & 3;
    let aimCode = cue & 511;
    if (aimCode >= fivePoisonsBase) {
      player.fivePoisons = true;
      player.aim = -1;
      aimCode = aimCode === fivePoisonsBase ? 0 : scentBase + aimCode-fivePoisonsBase-1;
    }
    const cut = aimCode - cutBase;
    if (aimCode >= scentBase) {
      const pose = aimCode-scentBase;
      player.aim = -1;
      player.scentTarget = view.getUint16(rows + readRow(pose & 15)*playerBytes);
      player.scentMoving = pose < 16;
      player.scentAge = player.y >> 11;
      player.y &= 2047;
    } else if (cut >= 0) {
      player.aim = -1;
      player.cut = {tick:tick-(cut & 1), ticks:1+(cut >> 2), right:!!(cut & 2)};
    }
    if (bits & 0x3000) player.actionMask = bits >> 12 & 3;
    if (bits >> 14) player.force = bits >> 14;
    // Only the owner needs a confirmed request number.
    if (id === self) player.seq = view.getUint32(7);
    const reach = view.getUint16(at + 12), width = view.getUint16(at + 14);
    player.impact = reach >> 12;
    if (reach & 2047) Object.assign(player, {reach:(reach & 2047) / 10, width:(width & 2047) / 10,
      shield:width >> 11, hidden:Boolean(reach & 2048)});
    players.push(player);
  }
  const hitFlags = view.getUint16(12);
  if (hitFlags & mountainFlag) {
    const bitmap = at;
    at += Math.ceil(players.length / 8);
    for (const [i,p] of players.entries()) {
      if (!(view.getUint8(bitmap + (i >> 3)) & (1 << (i & 7)))) continue;
      const bits = view.getUint8(at++);
      if (bits & 127) p.mountainMark = bits & 127;
      if (bits & 128) p.mountainBreaks = view.getUint8(at++);
    }
  }
  for (let i = hitFlags & 1023; i > 0; i--, at += hitBytes) {
    const from = view.getUint16(at+5), raw = view.getUint16(at+9);
    const kind = from ? null : hazardKinds[raw>>14];
    const age = view.getUint8(at + 4);
    hits.push({id:view.getUint32(at), tick:tick - (age & 127), from,
      to:view.getUint16(at + 7), damage:kind ? raw & 0x3fff : raw, hp:view.getUint16(at + 11),
      ...(age & 128 && {miss:true}),
      ...(kind && {kind})});
  }
  for (let i = swingFlags & 0x1fff; i > 0; i--, at += swingBytes) {
    const x = view.getUint16(at + 3), y = view.getUint16(at + 5), packed = view.getUint16(at + 9);
    const reach = packed & 2047, pull = (packed >> 11) * 5;
    const width = view.getUint16(at + 11);
    swings.push({...(width >> 14 && {force:width >> 14}), ...(x & 0x8000 ? {thrust:true} : {}), from:view.getUint16(at), tick:tick + view.getInt8(at + 2),
      ...(y & 0x8000 ? {strong:true} : {}), ...(y & 0x4000 ? {followUp:true} : {}),
      x:x & 0x7fff, y:y & 0x3fff, angle:view.getInt16(at + 7) / 100,
      ...(pull && {pull}), ...(x & 0x8000 && width & 0x2000 && {quick:true}),
      ...(reach && {reach:reach / 10, width:(width & (x & 0x8000 ? 0xfff : 0x3fff)) / 10})});
  }
  const cues = [], walls = [], images = [];
  for (let i = cueCount; i > 0; i--) {
    const code = view.getUint8(at);
    if(code===12){
      const bits=view.getUint32(at+1), bundle=view.getUint8(at+5)-1;
      cues.push({kind:bundle<0?'H06':'H03',start:tick-(bits&3),
        x:bits>>>21,y:bits>>11&1023,angle:(bits>>2&511)-180,
        guards:bundle<0?0:1+Math.floor(bundle/30),radius:bundle<0?144:bundle%30*5});
      at+=6;
      continue;
    }
    if(code>=13&&code<=15){
      const bits=view.getUint32(at+1), variant=bits>>>26;
      const point={x:bits>>10&2047,y:bits&1023,start:tick-(bits>>21&31)};
      cues.push(code===15 ? {...point,kind:'S15',pose:variant&31,right:!!(variant&32)} :
        code===14 ? {...point,kind:variant>=3?'wallImpact':'S11',angle:variant%3-1} : {...point,kind:'S13'});
      at+=5;
      continue;
    }
    if (code===reboundCode) {
      const bits=view.getUint8(at+1), age=bits & 15, owner=players[readRow(bits >> 4)];
      at+=2;
      let {x,y}=owner;
      if(age>=reboundImpact){
        const point=view.getUint8(at)<<16 | view.getUint16(at+1);
        x=point>>10; y=point & 1023;
        at+=3;
      }
      cues.push({kind:'rebound',owner:owner.id,start:tick-age,x,y});
      continue;
    }
    if ((code & 0xf0) === 0x10) {
      const age=code & 15, owner=view.getUint16(at+1), cuts=[];
      at+=3;
      const center=view.getUint8(at)<<16 | view.getUint16(at+1);
      at+=3;
      for (let n=center>>>21;n>0;n--) {
        const bits=view.getUint8(at)<<16 | view.getUint16(at+1);
        const cut={id:bits>>21 & 3,x:bits>>10 & 2047,y:bits & 1023};
        at+=3;
        if (bits & 0x800000) cut.target=players[view.getUint8(at++)].id;
        cuts.push(cut);
      }
      cues.push({kind:age<12?'HU3':'HU3Bloom',owner,start:tick-age,
        x:center>>10 & 2047,y:center & 1023,cuts});
      continue;
    }
    if ((code & 0xe0) === 0x20) {
      const bits = view.getUint16(at);
      cues.push({kind:'H12', owner:players[readRow(bits >> 9 & 15)].id,
        guards:(bits >> 6 & 7)+1, start:tick-(bits & 63)});
      at += 2;
      continue;
    }
    if ((code & 0xf0) === 0x40) {
      const bits = view.getUint16(at+1);
      cues.push({kind:'H12Hit', owner:players[readRow(code & 15)].id, guards:bits >> 9 & 7,
        start:tick-(bits >> 12), angle:(bits & 511)-180});
      at += 3;
      continue;
    }
    if (code >= 0x50 && code < 0x80) {
      const owner=players[readRow(code&15)].id, age=view.getUint8(at+1);
      if(code>=0x60 && age>=128){
        cues.push({kind:'S12',owner,guards:1+((code>>4&1)*2)+(age>>6&1),start:tick-(age&63)});
      }else if(code>=0x60 && age>=32){
        if(legacy&&age>=96){at+=2;continue;} // Retired S15 charge.
        const kind=age<72?'S09':age<112?'S09Eye':'H08';
        cues.push({kind,owner,start:tick-age+bodyCues[kind][0]});
      }else{
        const kind = code < 0x60 ? 'H14' : code < 0x70 ? 'S07' : 'S07Hit';
        cues.push({kind,owner,start:tick-age});
      }
      at += 2;
      continue;
    }
    if (code & 0x80) {
      const parry = code & 0x40;
      const cue = {kind:parry?'H07Parry':'H07', owner:players[readRow(code & 15)].id,
        guards:code >> 4 & 3, start:tick - view.getUint8(at + 1)};
      at += 2;
      if (parry) { cue.angle = view.getInt16(at) / 100; at += 2; }
      cues.push(cue);
      continue;
    }
    cues.push({kind:cueKinds[code], start:tick - view.getUint8(at + 1),
      x:view.getUint16(at + 2), y:view.getUint16(at + 4), owner:view.getUint16(at + 6),
      target:view.getUint16(at + 8), angle:view.getInt16(at + 10) / 100});
    at += cueBytes;
  }
  for (let count = view.getUint8(17); count > 0; count--, at += spotBytes) {
    const packed = view.getUint32(at);
    if(legacy){
      const until=tick+(packed>>>26);
      walls.push(withMotion&&(packed&1<<25)
        ? {x:packed>>>10&2047,y:packed&1023,until,owner:players[readRow(packed>>>21&15)].id}
        : {x:packed>>>13&8191,y:packed&8191,until});
      continue;
    }
    const time=packed>>>25, landing=time>80;
    walls.push({x:packed>>>10&2047,y:packed&1023,until:tick+time-(landing?2:0),
      ...(landing&&{owner:players[readRow(packed>>>21&15)].id})});
  }
  for (let i = 0; i < imageCount; i++, at += spotBytes) {
    const bits = view.getUint32(at);
    images.push({x:bits & 2047, y:bits >>> 11 & 1023, hair:bits >>> 21 & 3,
      walkFrame:bits >>> 23 & 7, right:!!(bits & (1 << 26)), until:tick + 16 - (bits >>> 27)});
  }
  const skillCasts = [];
  if (swingFlags & 0x8000) {
    const count = view.getUint8(at++);
    for (let i = 0; i < count; i++)
      skillCasts.push(view.getUint8(at + (i >> 2)) >> (2*(i & 3)) & 3);
    at += Math.ceil(count/4);
  }
  let ranking;
  if (swingFlags & 0x4000) {
    const counts = view.getUint8(at);
    ranking = {damage:[], kills:[], mine:{damage:view.getUint8(at + 1), kills:view.getUint8(at + 2)}};
    at += 3;
    for (let i = counts >> 4; i > 0; i--, at += 4)
      ranking.damage.push({id:view.getUint16(at), value:view.getUint16(at + 2)});
    for (let i = counts & 15; i > 0; i--, at += 3)
      ranking.kills.push({id:view.getUint16(at), value:view.getUint8(at + 2)});
  }
  // The info message changes once on entering/leaving spectating. Moving the
  // camera costs one byte plus an optional escaped row.
  let camera;
  if (info.spectating) {
    const flags = view.getUint8(at++);
    const target = players[readRow(flags & 15)];
    if (!target || flags > 63) throw new RangeError('Invalid spectator row');
    camera = {watching:target.id, manual:!!(flags & 16)};
    if (flags & 32) {
      const entries=view.getUint8(at++), leaders=[];
      if (entries>8) throw new RangeError('Invalid broadcast standings');
      const counts={hwasan:view.getUint8(at++),shaolin:view.getUint8(at++),tang:view.getUint8(at++)};
      const sects=at;
      at+=Math.ceil(entries/4);
      for (let i=0;i<entries;i++,at+=3) {
        const code=view.getUint8(sects+(i>>2))>>((i%4)*2)&3;
        leaders.push([view.getUint16(at),view.getUint8(at+2),rules.augments[code-1]?.id ?? '']);
      }
      camera.board={counts,leaders};
    }
  }
  const kills = at < end ? view.getUint8(at++) : 0;
  const evadeLeft = at < end ? view.getUint8(at++) : 0;
  const whirl=info.cards?.[4]==='H14';
  // A 4-byte gauge precedes the 9-byte rows. The remainder gives its presence without a count byte.
  let gauge;
  if ((end - at) % feedbackBytes === gaugeBytes) {
    const packed = view.getUint16(at);
    gauge = {power:packed & 31, timer:packed >> 5 & 63, flags:packed >> 11, target:view.getUint16(at + 2)};
    at += gaugeBytes;
  }
  const feedback = [];
  for (; at < end; at += feedbackBytes) {
    const packed = view.getUint16(at + 4), xy = view.getUint16(at + 6);
    feedback.push({tick:tick - (packed >> 9 & 1), kind:frameFeedbackKinds[packed >> 10], value:packed & 511,
      owner:view.getUint16(at), target:view.getUint16(at + 2), x:xy >> 4, y:(xy & 15) << 8 | view.getUint8(at + 8)});
  }
  return {...info, ...camera, type:'state', kills, stealthLeft:whirl?0:evadeLeft, ...(whirl&&{whirlLeft:evadeLeft}), modeLeft:(hitFlags >> 10) & 31, feedback, gauge, skillCasts, ranking, targetNames:info.targets?.map(id => names[id]),
    tick, alive:view.getUint8(4), players, hits, swings, cues, walls, images};
}

// Older servers echo the first offer. Camera and motion also shipped independently.
const protocol = 'arena-studio-motion-v3', motionV2 = 'arena-studio-motion-v2', motionV1 = 'arena-studio-motion-v1', healthProtocol = 'arena-health-v1';
const hasViewport = key => key === protocol || key === motionV2 || key === motionV1;
const hasStudio = key => hasViewport(key) || key === 'arena-studio-v1';
const hasMotion = key => hasViewport(key) || key === 'arena-motion-v1';
globalThis.battleFrame = {encodeFrame, decodeFrame, frameHistory, protocol, healthProtocol,
  hasViewport, hasStudio, hasMotion, protocols:[healthProtocol,motionV1,motionV2,protocol]};
