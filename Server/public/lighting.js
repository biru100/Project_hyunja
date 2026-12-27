'use strict';

// Values are relative to the displayed 32 px cell, not the camera zoom.
const daylight = {
  shade: 0.17, contact: 0.62, cast: 0.34, length: 3, reflection: 0.62,
  colours: [[255,135,61], [255,207,88], [95,229,187]]
};
const fire = 0, gold = 1, mint = 2;
const bodyPixels = 32, cell = bodyPixels + 2, strip = 6 * cell;
const directions = 8, levels = 6, columns = 5;
const tau = Math.PI * 2;
const litVariants = 1 + daylight.colours.length * directions * levels;
// Compact phone snapshots carry a cue's start but omit its end. Use the
// server's durations in ticks, and always respect an earlier removal.
const cueTicks = {HU1:8,HU2:24,HU3:12,SU1:60,SU2:80,SU3:80,TU1:24,TU2:60,TU3:12};
const cueEnd = cue => cue.until ?? cue.start + cueTicks[cue.kind];

function surface(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function footShadow() {
  // Sample pixel centres like ArenaSage's Footprint pass. The two tones never stack.
  // Leave transparent rows around the silhouette for fractional canvas scales.
  const canvas = surface(bodyPixels, 12);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#211b2b';
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const dx = x + 0.5 - 17, dy = y + 0.5 - 6;
      const heel = (dx/7)**2 + (dy/2)**2;
      const cast = ((dx-daylight.length)/11)**2 + ((dy-1)/3)**2;
      if (heel > 1 && cast > 1) continue;
      ctx.globalAlpha = heel <= 1 ? daylight.contact : daylight.cast;
      ctx.fillRect(x,y,1,1);
    }
  }
  return canvas;
}

// Each baked row includes a 1px border. Quantized light directions
// and strengths keep each fighter to one draw, including while translucent.
function lightSheet(characters, row) {
  // Shield, damage and Diamond Body flashes share the composited hair/body alpha.
  const flashes = [[141,229,255], [255,255,255], [255,220,83]];
  const variants = litVariants + flashes.length;
  const source = surface(strip,cell).getContext('2d',{willReadFrequently:true});
  source.drawImage(characters,0,row*cell,strip,cell,0,0,strip,cell);
  const pixels = source.getImageData(0,0,strip,cell).data;
  const canvas = surface(columns * strip, Math.ceil(variants/columns) * cell);
  const ctx = canvas.getContext('2d');
  const atlas = ctx.createImageData(canvas.width,canvas.height);
  const out = atlas.data;
  const vectors = Array.from({length:directions}, (_,i) => [Math.cos(i*tau/directions), Math.sin(i*tau/directions)]);
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i+3]) continue;
    const x = (i/4) % strip, y = Math.floor(i/4/strip);
    const nx = (x % cell - 17.5)/9, ny = (y - 17)/13;
    // Upper left skylight, slightly cooler on the shaded side. Keep the eyes black.
    const shade = Math.max(0, Math.min(1, 0.39 + nx*0.48 + ny*0.4)) * daylight.shade;
    const r = pixels[i]   * (1.03 - shade*1.30);
    const g = pixels[i+1] * (1.02 - shade*1.06);
    const b = pixels[i+2] * (1.01 - shade*0.57);
    const base = 4*(y*canvas.width+x);
    out[base] = r;
    out[base+1] = g;
    out[base+2] = b;
    out[base+3] = pixels[i+3];
    const weight = daylight.reflection * Math.min(1, (r+g+b)/340);
    for (let d = 0; d < directions; d++) {
      const [vx,vy] = vectors[d];
      const facing = Math.min(1, Math.max(0, 0.42 + nx*vx*0.73 + ny*vy*0.65));
      for (let c = 0; c < daylight.colours.length; c++) {
        const rgb = daylight.colours[c];
        for (let level = 1; level <= levels; level++) {
          const n = (c*directions+d)*levels+level;
          const k = base + 4*((n%columns)*strip + Math.floor(n/columns)*cell*canvas.width);
          const t = weight*facing*level/levels;
          out[k] = r + (rgb[0]*1.17-r)*t;
          out[k+1] = g + (rgb[1]*1.17-g)*t;
          out[k+2] = b + (rgb[2]*1.17-b)*t;
          out[k+3] = pixels[i+3];
        }
      }
    }
  }
  // Keep the 1px ink baked by bake-characters.js, even against a white blade.
  for (let i=0; i<pixels.length; i+=4) {
    if (!pixels[i+3]) continue;
    const outline = pixels[i]===33 && pixels[i+1]===27 && pixels[i+2]===43;
    const x=i/4%strip, y=Math.floor(i/4/strip);
    for (let k=0; k<flashes.length; k++) {
      const n = litVariants+k;
      const at = 4*((n%columns)*strip+x+(Math.floor(n/columns)*cell+y)*canvas.width);
      out[at] = outline ? 33 : flashes[k][0];
      out[at+1] = outline ? 27 : flashes[k][1];
      out[at+2] = outline ? 43 : flashes[k][2];
      out[at+3] = 255;
    }
  }
  ctx.putImageData(atlas,0,0);
  return canvas;
}

class ArenaLighting {
  constructor(characters) {
    this.characters = characters;
    this.shadow = footShadow();
    this.sheets = new Map();
    this.frames = new Set();
    this.lights = [];
    this.finish = [];
  }

  reset() {
    this.finish.length = this.lights.length = 0;
  }

  snapshot(previous, state) {
    if (state.phase !== 'battle') {
      this.reset();
      return;
    }
    if (!previous || previous.phase !== 'battle' || previous.tick >= state.tick ||
        previous.watching !== state.watching || previous.selfId !== state.selfId) return;
    this.finish = this.finish.filter(c => state.tick < c.until+3);
    // HU1 and TU3 resolve on the tick when their warning disappears. Remember
    // the last warning position, never the new position of a hidden caster.
    for (const cue of previous.cues || []) {
      if (cue.kind !== 'HU1' && cue.kind !== 'TU3') continue;
      const until = cueEnd(cue);
      if (previous.tick >= until || state.tick < until || state.tick >= until+3) continue;
      const owner = cue.kind === 'TU3' && previous.players.find(p => p.id === cue.owner);
      this.finish.push({...cue,until,x:owner ? owner.x : cue.x,y:owner ? owner.y : cue.y});
    }
  }

  ground(ctx, players, positions, baseRadius) {
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    for (const p of players) {
      const {x,y,radius:r=baseRadius} = positions.get(p.id);
      const size = Math.round(2*r), pixel = size/bodyPixels;
      ctx.globalAlpha = (p.hidden ?? (p.mode === 'evade')) ? 0.45 : 1;
      // Use the same rounded origin as the body. The feet sit at row 30.
      ctx.drawImage(this.shadow, Math.round(x-r), Math.round(y-r) + 24*pixel, size, this.shadow.height*pixel);
    }
    ctx.restore();
  }

  // Lights use arena units. Keep the strongest contribution per sprite so a
  // pile-up cannot turn the fighters white or imitate a hit flash.
  add(colour,x,y,radius,power) {
    if (power > 0.05 && radius > 0)
      this.lights.push({colour,x,y,inv:1/(radius*radius),power});
  }

  ultimate(cue, world, tick, finished = false) {
    const {kind,start} = cue;
    const until = cueEnd(cue);
    const t = (tick-start)/(until-start);
    if (t < 0) return;
    const {x,y} = (!finished && world.get(cue.owner)) || cue;
    if (kind === 'HU1' || kind === 'TU3') {
      const peak = tick - until;
      if (peak >= 3) return;
      const power = peak < 0 ? 0.12 + 0.25*t : 1 - peak/3;
      if (kind === 'TU3') {
        this.add(mint,x,y,144,power);
      } else {
        const a = cue.angle*Math.PI/180;
        const length = peak < 0 ? t*162 : 162;
        for (let k=0; k<=3; k++) {
          const d=length*k/3;
          this.add(fire,cue.x+Math.cos(a)*d,cue.y+Math.sin(a)*d,52,power);
        }
      }
      return;
    }
    if (t >= 1) return;
    const glow = (0.44 + 0.56*(1-t)**6)*Math.min(1,(until-tick)/3);
    switch (kind) {
      case 'HU2': {
        const target = world.get(cue.target);
        if (target) this.add(fire,target.x+18*Math.cos(t*tau*3),target.y+18*Math.sin(t*tau*3),61,0.92);
        break;
      }
      case 'HU3': this.add(fire,x,y,108,0.96*(1-t*t)); break;
      case 'SU1': this.add(gold,x,y,48,glow); break;
      case 'SU2': this.add(gold,x,y,44,glow*(0.86+0.14*Math.cos(t*tau*3))); break;
      case 'TU1': this.add(mint,x,y,144-90*t,0.85*(1-t**4)); break;
      case 'TU2': this.add(mint,x,y,172.8,glow*0.86); break;
      // SU3 follows its actual wall, which may disappear before the cue ends.
    }
  }

  prepare(state,world,tick) {
    this.lights.length = 0;
    if (state.phase !== 'battle') return;
    for (const c of state.cues || []) this.ultimate(c,world,tick);
    for (const c of this.finish) this.ultimate(c,world,tick,true);
    for (const w of state.walls || []) {
      // A compact wall has only its position and is removed by the next snapshot.
      const remaining = w.until == null ? 3 : w.until - tick;
      if (remaining <= 0) continue;
      for (let i=0; i<8; i++) {
        const a = tau*i/8;
        this.add(gold,w.x+Math.cos(a)*72,w.y+Math.sin(a)*72,50,0.74*Math.min(1,remaining/3));
      }
    }
  }

  // Do this in the lobby when possible. A late join can draw immediately
  // through the same cache, even before the browser runs its idle callbacks.
  warm(row) {
    if (this.sheets.has(row)) return;
    const build = () => this.sheet(row);
    if (window.requestIdleCallback) window.requestIdleCallback(build,{timeout:1200});
    else setTimeout(build,0);
  }

  sheet(row) {
    let sheet = this.sheets.get(row);
    if (!sheet) {
      sheet = lightSheet(this.characters,row);
      this.sheets.set(row,sheet);
      this.frames.add(sheet);
    }
    return sheet;
  }

  sprite(ctx,row,pose,at,x,y,size,flash,flip) {
    const sheet = this.sheet(row);
    let strength = 0, best;
    if (!flash) for (const light of this.lights) {
      const dx = light.x - at.x, dy = light.y - at.y;
      const power = light.power * (1-(dx*dx+dy*dy)*light.inv);
      if (power > strength) { strength = power; best = light; }
    }
    const level = Math.round(strength*levels);
    let n = flash ? litVariants + flash - 1 : 0;
    if (level) {
      const angle = Math.atan2(best.y-at.y,flip ? at.x-best.x : best.x-at.x);
      const d = (directions+Math.round(angle*directions/tau))%directions;
      n = (best.colour*directions+d)*levels+level;
    }
    const pad = size / bodyPixels;
    ctx.drawImage(sheet,(n%columns)*strip+pose*cell,Math.floor(n/columns)*cell,cell,cell,
      x-pad,y-pad,size+2*pad,size+2*pad);
  }
}
