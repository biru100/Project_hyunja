// ArenaGround.png, clockwise in source pixels. The outline follows the inside of the
// railings and closes the stair openings. Flat ends keep fighters clear of posts.
const outline = [
  [104,298], [500,82], [612,82], [1000,298], [590,540], [500,540], [104,330]
];
// Spawn coordinates use the same 960 x 600 reference layout as the shared screen.
const layoutScale = 1.5;
export const arenaWidth = 960 * layoutScale, arenaHeight = 600 * layoutScale;
const scale = arenaWidth / 1080;
const top = (arenaHeight - 600 * scale) / 2;
const vertices = outline.map(([x,y]) => ({x:x*scale, y:top+y*scale}));
const edges = vertices.map(({x,y},i) => {
  const next = vertices[(i+1) % vertices.length];
  const dx = next.x-x, dy = next.y-y;
  return {x,y,dx,dy,length2:dx*dx+dy*dy};
});

// For a convex arena the nearest point lies on a visible edge or its endpoint.
// Project the destination, keeping the component parallel to the railing.
export function constrain(x,y) {
  let best = Infinity, px = x, py = y;
  for (const edge of edges) {
    const ax = x-edge.x, ay = y-edge.y;
    if (edge.dx*ay >= edge.dy*ax) continue;
    const t = Math.max(0,Math.min(1,(ax*edge.dx+ay*edge.dy)/edge.length2));
    const dx = t*edge.dx, dy = t*edge.dy;
    const distance2 = (ax-dx)**2 + (ay-dy)**2;
    if (distance2 < best) {
      best = distance2;
      px = edge.x + dx;
      py = edge.y + dy;
    }
  }
  return [px,py];
}

// Angle of the closest rail, in the three orientations of WallBreakPalm.
export function railSlope(x,y) {
  let best=Infinity, slope=0;
  for(const edge of edges){
    const {dx,dy,length2}=edge;
    const distance=Math.abs(dx*(y-edge.y)-dy*(x-edge.x))/Math.sqrt(length2);
    if(distance<best){best=distance;slope=-Math.sign(dx*dy)||0;}
  }
  return slope;
}

// Signed clearance to the closest rail of the convex arena.
export function clearance(x,y) {
  let depth = Infinity;
  for (const e of edges)
    depth = Math.min(depth, (e.dx*(y-e.y) - e.dy*(x-e.x)) / Math.sqrt(e.length2));
  return depth;
}

export function spawn(index,fullRoster,capacity) {
  if (!fullRoster && index < 2) return [(390+index*180)*layoutScale,arenaHeight/2];
  const angle = index * 2.39996;
  const dx = Math.cos(angle), dy = Math.sin(angle);
  if (!fullRoster) {
    const radius = (60 + (index % 10) * 22) * layoutScale;
    return constrain(Math.round(arenaWidth/2 + radius*dx), Math.round(arenaHeight/2 + radius*dy));
  }
  // Spread the full roster over a diamond rather than piling outer spawns on the rails.
  const radius = Math.sqrt((index+0.5)/capacity) / (Math.abs(dx)+Math.abs(dy));
  return constrain(Math.round((494 + 392*radius*dx)*layoutScale), Math.round((307 + 218*radius*dy)*layoutScale));
}
