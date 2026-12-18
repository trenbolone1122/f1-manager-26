// Original, static watercraft. Unit length, +Z bow, +Y up, origin on the
// waterline. Build each topology once, then tint and stamp it into the existing
// spatial/material batches. No per-boat meshes, animation hooks or textures.
import { Buf, addBox } from './batch.js';

const masters = new Map();
const tau = 2 * Math.PI;
const mix = (a, b, t) => a + (b - a) * t;
const lerp = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const sub = (a, b) => a.map((v, i) => v - b[i]);
const unit = a => { const l = Math.hypot(...a); return a.map(v => v / l); };
const up = [0, 1, 0];

// Check both the coast mask and the actual terrain, including the extremities
// of the rotated hull. Conservative across beam to leave space for the rail.
export function fitsWater(terrain, scn, x, z, rot, len) {
  const t = {}, sn = Math.sin(rot), cs = Math.cos(rot);
  for (const [u,v] of [[0,0],[0,.51],[0,-.51],[-.15,0],[.15,0],[-.1,-.45],[.1,-.45],[-.09,.28],[.09,.28]]) {
    const px = x+len*(cs*u+sn*v), pz = z+len*(cs*v-sn*u);
    terrain.sample(px,pz,t);
    if (t.y >= scn.waterY-.08 || scn.water(px,pz,t.dist) < .5) return false;
  }
  return true;
}

// Separating axes of two rotated hull envelopes. A radius test alone rejects
// neighbouring parallel slips and misses intersecting bows on opposite quays.
export function clearBerth(fleet, x, z, rot, len) {
  if (!fleet) return true;
  for (const b of fleet) {
    const dx = x-b.x, dz = z-b.z;
    if (dx*dx+dz*dz > (.56*(len+b.len)+.5)**2) continue;
    const s = Math.abs(Math.sin(rot-b.rot)), c = Math.abs(Math.cos(rot-b.rot));
    const separate = (a,l,m) =>
      Math.abs(dx*Math.cos(a)-dz*Math.sin(a)) > .105*l+(.105*c+.51*s)*m+.25 ||
      Math.abs(dx*Math.sin(a)+dz*Math.cos(a)) > .51*l+(.51*c+.105*s)*m+.25;
    if (!separate(rot,len,b.len) && !separate(b.rot,b.len,len)) return false;
  }
  return true;
}

function master(sail, decks, quality) {
  const key = [sail, decks, quality].join(':');
  if (masters.has(key)) return masters.get(key);
  const parts = new Map();
  const low = quality === 'low', high = quality === 'high';
  const part = name => {
    if (!parts.has(name)) parts.set(name, new Buf({}));
    return parts.get(name);
  };
  const vertex = (b, p, n) => b.v(...p, ...n);
  function face(name, a, b, c, d, out) {
    const normal = unit(cross(sub(b, a), sub(c, a)));
    const n = out && normal.some((v, i) => v * out[i] < -0.00001) ? normal.map(v => -v) : normal;
    const g = part(name);
    g.quad(vertex(g, a, n), vertex(g, b, n), vertex(g, c, n), vertex(g, d, n));
  }
  const box = (name, x, y, z, w, h, d) => addBox(part(name), x, y, z, w/2, h/2, d/2, 0);
  function tube(a, b, r, name = 'steel', sides = high ? 6 : 4) {
    const axis = unit(sub(b, a));
    const u = unit(cross(axis, Math.abs(axis[1]) > 0.9 ? [1,0,0] : up)), v = cross(axis, u);
    const g = part(name), start = g.count;
    for (let i = 0; i < sides; i++) {
      const t = tau*i/sides, n = u.map((e, k) => e*Math.cos(t) + v[k]*Math.sin(t));
      for (const p of [a, b]) vertex(g, p.map((e, k) => e + n[k]*r), n);
    }
    for (let i = 0; i < sides; i++) {
      const a = start + i*2, b = start + ((i+1)%sides)*2;
      g.quad(a, b, b+1, a+1);
    }
  }
  // Raked, rounded glass/roof belt. Narrower and swept aft at the top.
  function belt(name, z, y, w, d, h, rake, cap) {
    const ring = (y, z, w, d) => {
      const r = Math.min(w*.36, d*.24), pts = [], steps = high ? 3 : 1;
      for (let i = 0; i < 4; i++) {
        const sx = i === 0 || i === 3 ? 1 : -1, sz = i < 2 ? 1 : -1;
        for (let j = 0; j <= steps; j++) {
          const a = (i+j/steps)*Math.PI/2;
          pts.push([sx*(w-r)+r*Math.cos(a), y, z+sz*(d-r)+r*Math.sin(a)]);
        }
      }
      return pts;
    };
    const base = ring(y,z,w,d), top = ring(y+h,z-rake*.5,w-rake*.17,d-rake*.5);
    for (let i = 0; i < base.length; i++) {
      const j = (i+1)%base.length;
      face(name, base[i], top[i], top[j], base[j]);
    }
    if (cap) {
      const g = part(name), row = top.map(p => vertex(g, p, up));
      for (let i = 1; i < row.length-1; i++) g.tri(row[0], row[i+1], row[i]);
    }
  }

  // V-bottom, narrow boot stripe, flared freeboard, rising sheer and deck.
  // Portlights are inset panels in the same loft, not boxes through the hull.
  const B = sail ? .155 : .105, H = sail ? .083 : decks === 1 ? .079 : .068;
  const n = low ? 5 : high ? 22 : 12;
  const station = i => {
    const t = i/n, z = -.46 + .97*t;
    const beam = B*(1 - .982*Math.pow(t, 3.45) - (sail ? .4 : .16)*Math.pow(1-t, 3));
    const h = H*(1 + .18*Math.pow(t, 5));
    return { z, beam, h };
  };
  const railH = sail ? .055 : .025;
  const rows = [];
  for (let i = 0; i <= n; i++) {
    const { z, beam: w, h } = station(i);
    const column = [[.12, -.014], [.78, .001], [.88, .13*h], [.945, .44*h], [.97, .63*h], [1,h]];
    const profile = low ? [column[0],column[2],column[5]] : column;
    rows.push(profile.map(([r,y]) => [w*r,y,z]));
  }
  for (const s of [-1,1]) {
    const side = p => [p[0]*s,p[1],p[2]];
    for (let i = 0; i < n; i++) {
      const a = rows[i], b = rows[i+1];
      for (let k = 0; k < a.length-1; k++) {
        const window = !sail && k === 3 && i/n > .12 && i/n < .72 && i%4 !== 0;
        const paint = k === 0 ? 'keel' : !low && k === 1 ? 'stripe' : window ? 'glass' : 'hull';
        face(paint,side(a[k]),side(a[k+1]),side(b[k+1]),side(b[k]),[s,0,0]);
      }
    }
    if (!low) {
      // Rail follows the curved sheer, with stanchions and a forward pulpit.
      let prev;
      for (let i = 0; i <= n; i += 2) {
        const p = side(rows[i].at(-1)), q = [p[0]*.985,p[1]+railH,p[2]];
        tube(p,q,.00135);
        if (prev) tube(prev,q,.00145);
        prev = q;
      }
    }
  }
  const across = p => [-p[0],p[1],p[2]];
  for (let i = 0; i < n; i++) {
    const a = rows[i], b = rows[i+1];
    face('teak',a.at(-1),across(a.at(-1)),across(b.at(-1)),b.at(-1), up);
    face('keel',a[0],b[0],across(b[0]),across(a[0]),[0,-1,0]);
  }
  for (const i of [0,n]) {
    const end = rows[i];
    for (let j = 0; j < end.length-1; j++)
      face(j ? 'hull' : 'keel',end[j],end[j+1],across(end[j+1]),across(end[j]),[0,0,i ? 1 : -1]);
  }
  let top = H;
  if (sail) {
    belt('white',-.014,H-.003,.09,.204,.023,.025,false);
    belt('glass',-.026,H+.020,.081,.191,.022,.034,false);
    belt('white',-.043,H+.042,.082,.18,.009,.003,true);
    const tack = [0,.208,.055], head = [0,1.305,.042], clew = [.055,.218,-.389];
    tube([0,H,.057],[0,1.36,.041],.0065,'steel',low ? 4 : 10);
    tube(tack,clew,.006);
    // Two-sided broadseamed cloth, with a curved leech, varying draft and
    // twist, reinforced foot and contrasting head panels. Share grid vertices
    // within each colour panel so sunlight rolls along the cloth.
    function sailPanel(tack, head, clew, main) {
      const m = low ? 3 : high ? 12 : 7, w = low ? 2 : high ? 7 : 5;
      const point = (u,v) => {
        const p = lerp(lerp(tack,clew,u),head,v);
        p[0] += (1-v)*((main ? .083 : .056)*Math.sin(Math.PI*u) + .105*u*v);
        p[2] -= (main ? .055 : .014)*Math.sin(Math.PI*v)*u;
        return p;
      };
      for (let j = 0; j < m; j++) {
        const g = part(j === 0 || (main && j === m-2) ? 'accent' : main ? 'cloth' : 'white');
        for (const sign of [-1,1]) {
          const row = (v) => Array.from({length:w+1}, (_, i) => {
            const u = i/w, t = Math.min(.999,v);
            const du = sub(point(u+.001,t),point(u-.001,t)), dv = sub(point(u,t+.001),point(u,t-.001));
            const normal = unit(cross(du,dv)).map(x => x*sign);
            return vertex(g,point(u,v),normal);
          });
          const a = row(j/m), b = row((j+1)/m);
          for (let i = 0; i < w; i++) {
            if (j < m-1) g.quad(a[i],a[i+1],b[i+1],b[i]);
            else if (sign > 0) g.tri(a[i],a[i+1],b[i]);
            else g.tri(a[i+1],a[i],b[i]);
          }
        }
      }
    }
    sailPanel(tack,head,clew,true);
    sailPanel([0,.128,.46],[0,1.113,.046],[.05,.19,.087],false);
    if (!low) {
      tube([0,H,.46],[0,1.113,.046],.0018);
      tube([0,H,-.45],[0,1.36,.041],.0018);
      for (const s of [-1,1]) {
        tube([s*.128,H,.01],[s*.091,.76,.049],.0018);
        tube([s*.091,.76,.049],[0,1.26,.043],.0018);
        tube([0,.76,.049],[s*.091,.76,.049],.003);
        box('white',s*.067,H+.017,-.322,.042,.034,.158);
        box('seat',s*.067,H+.038,-.322,.044,.012,.146);
      }
      box('glass',0,H+.055,-.05,.076,.009,.085);
      tube([0,H,-.34],[0,H+.078,-.34],.008,'white');
      if (high) {
        // Raised helm, spokes, coaming handrails, two little deck winches.
        const wheel = i => [.035*Math.cos(tau*i/14),H+.079+.035*Math.sin(tau*i/14),-.35];
        for (let i = 0; i < 14; i++) {
          tube(wheel(i),wheel(i+1),.002);
          if (i%4 === 0) tube([0,H+.079,-.34],wheel(i),.0016);
        }
        for (const s of [-1,1]) {
          tube([s*.092,H,-.26],[s*.092,H+.053,-.26],.009);
          tube([s*.068,H+.061,-.16],[s*.068,H+.061,.076],.0035);
        }
      }
    }
    top = 1.36;
  } else {
    // Low swim step and inset stairs; deck edges overhang raked glazing.
    box('teak',0,.013,-.48,.138,.011,.055);
    if (!low) {
      for (const s of [-1,1]) for (let i = 0; i < (high ? 5 : 3); i++) {
        const f = (i+1)/(high ? 5 : 3);
        const h = .016+f*(H-.016);
        box(i%2 ? 'teak' : 'white',s*.057,h*.5,-.49+.03*f,.029,h,high ? .007 : .011);
      }
      box('seat',0,H+.01,.296,.086,.017,.093);
      box('seat',0,H+.013,-.41,.069,.024,.046);
    }
    for (let k = 0; k < decks; k++) {
      const w = B*(.79-k*.13), d = .261-k*.06, z = -.06-k*.025;
      const h = decks === 1 ? .075 : decks === 2 ? .057 : .044-k*.003;
      const rake = .042-k*.005;
      if (!low) belt('white',z,top-.001,w,d,.011,.002,false);
      const sill = top + (low ? -.001 : .01);
      belt('glass',z,sill,w*.97,d,h+top-sill,rake,false);
      if (!low) {
        for (const s of [-1,1]) for (const f of high ? [-.7,-.36,0,.36,.65] : [-.57,0,.57]) {
          const x = s*w*.976, zz = z+d*f;
          tube([x,sill,zz],[x-s*rake*.17,top+h,zz-.016],.0027,'white',4);
        }
      }
      belt('white',z-rake*.5,top+h,w+.005,d+.005,.009,.004,true);
      top += h+.009;
    }
    if (!low) {
      // Angled radar gantry, aerial, twin rounded satellite terminals.
      const z = -.113, y = top+.051;
      for (const s of [-1,1]) {
        tube([s*.045,top,z+.032],[s*.027,y,z],.0065,'white');
        const sides = high ? 12 : 7, rings = high ? 5 : 3, g = part('white');
        let prev;
        for (let j = 0; j < rings; j++) {
          const ph = Math.PI*.5*j/rings, row = [];
          for (let i = 0; i < sides; i++) {
            const a = tau*i/sides, n = [Math.cos(ph)*Math.cos(a),Math.sin(ph),Math.cos(ph)*Math.sin(a)];
            row.push(vertex(g,[s*.027+n[0]*.013,y+.004+n[1]*.015,z+n[2]*.013],n));
          }
          if (prev) for (let i = 0; i < sides; i++) {
            const j = (i+1)%sides;
            g.quad(prev[i],prev[j],row[j],row[i]);
          }
          prev = row;
        }
        const pole = vertex(g,[s*.027,y+.019,z],up);
        for (let i = 0; i < sides; i++) g.tri(prev[i],pole,prev[(i+1)%sides]);
      }
      box('white',0,y,z,.079,.009,.026);
      tube([0,y,z],[0,y+.063,z-.016],.0026);
      box('lamp',0,y+.062,z-.016,.007,.008,.007);
      if (high) {
        tube([-.035,y+.031,z-.008],[.035,y+.031,z-.008],.003,'white');
        for (const s of [-1,1]) {
          // Aft mooring cleats and tender davits.
          tube([s*.071,H,-.403],[s*.071,H+.014,-.403],.0035);
          tube([s*.071,H+.014,-.416],[s*.071,H+.014,-.39],.0035);
        }
      }
    }
  }
  const model = { parts, top };
  masters.set(key,model);
  return model;
}

// Material names here are pre-existing track batch keys. The water system can
// combine the small fittings into 'prop' without opening a new bucket per cell.
export function addWatercraft(batch, stats, {
  x, y, z, len, rot, quality, sail = false, mirror = false, night = false,
  hull, stripe, accent, cloth, pbr = false, dry = false, localWater = false, brightness = 1,
}) {
  const decks = sail ? 0 : len >= 49 ? 3 : len >= 26 ? 2 : 1;
  const model = master(sail,decks,quality);
  const cs = Math.cos(rot), sn = Math.sin(rot), s = mirror ? -1 : 1;
  const c = {
    white:[.92,.93,.94], hull, stripe, cloth, accent,
    glass:night ? [.96,.69,.35] : [.043,.104,.161], steel:[.58,.64,.69],
    lamp:[1,.85,.57], seat:[.85,.81,.70], teak:[.50,.32,.17], keel:[.022,.043,.075],
  };
  let tris = 0;
  for (const [name, g] of model.parts) {
    const glow = night && (name === 'lamp' || name === 'glass');
    const mat = glow ? 'emis' : pbr && name === 'glass' ? 'pk_glass' : pbr && name === 'steel' ? 'pk_metal' : 'prop';
    const buf = batch.get(mat,x,z), base = buf.count, p = g.pos, n = g.nor;
    const [r,green,b] = c[name].map(v => glow ? v : v*brightness);
    for (let i = 0; i < p.length; i += 3) {
      buf.v(x+len*(cs*s*p[i]+sn*p[i+2]), y+len*p[i+1], z+len*(cs*p[i+2]-sn*s*p[i]),
        cs*s*n[i]+sn*n[i+2], n[i+1], cs*n[i+2]-sn*s*n[i], 0,0,r,green,b);
    }
    for (let i = 0; i < g.idx.length; i += 3) {
      buf.tri(base+g.idx[i],base+g.idx[i+(mirror ? 2 : 1)],base+g.idx[i+(mirror ? 1 : 2)]);
    }
    tris += g.idx.length/3;
  }
  (stats.watercraft ??= []).push({ x,y,z,len,rot,sail,dry,localWater,quality,tris,hull,cloth });
  return { y, top:y+len*model.top };
}
