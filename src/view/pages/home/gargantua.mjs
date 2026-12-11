// Gargantua: the shared, pure orbital renderer for Home symbols and offline studies.
// Home samples the plain luminance ramp; the studies also use the opaque raster output.
//
// The disc is not drawn by hand. Light paths around a non-spinning black hole are integrated
// once into a table; every terminal sub-pixel is then followed back to where its light left a
// flat disc of orbiting gas. The hump over the top, the smaller arc underneath, the thin photon
// ring and the band across the front are all the SAME flat disc, seen through bent light.
//
// Two things move. The disc is made of rings, and each ring turns at its own orbital speed, inner
// rings fastest; nothing in it drifts inward. Around it, sparks fall freely toward the hole and
// vanish behind the disc or into the shadow. Both repeat exactly: after `loop` seconds every ring
// is back where it began and every spark has the next one in its place, so art(t) and art(t + loop)
// are the same frame and the animation has no first or last one.
//
// Liberties: no spin, a distant camera, hours of orbit squeezed into seconds, and sparks that are
// decoration: painted straight onto the sky, their light not bent, their fall timed to the loop
// rather than to the disc. Glow stands in for camera glare. No film or NASA asset is used or fetched.
const night = { bg: [3, 5, 11], panel: [5, 8, 16], ink: [255, 246, 228], muted: [160, 158, 164], edge: [58, 57, 66], accent: [255, 196, 128], second: [128, 164, 222] };
const black = { bg: [2, 2, 3], panel: [4, 3, 3], ink: [255, 238, 220], muted: [172, 150, 138], edge: [76, 48, 36], accent: [255, 138, 48], second: [255, 204, 128] };
// incl: camera angle from the spin axis (90 = edge-on). roll: camera roll, radians. rIn/rOut: disc edges in units of M.
// kelvin + grade: the colour. grade raises red, green and blue to a power each, so [1, 2, 2.4] runs black, red, orange, yellow as it brightens.
// beaming: 0 = both sides equally bright (the film's choice), 1 = full relativistic Doppler shift.
// period: seconds per orbit at the inner edge. loop: seconds until the frames repeat.
// grain: typical width of a ring, in M. contrast: strength of the streaks along a ring. sparks: how many fall in. fall: how many loops each takes.
// fray: the share of the disc's radius, at the rim, that breaks up into loose streaks; the rest is solid.
// lane: a dark margin beyond the rim, in M. It gives no light and hides the disc's own images behind it, which keeps the band across the
// front apart from the arc beneath it.
// There is no framing to set: each picture is measured and fitted whole inside its card, so nothing is cut off by the edges.
const film = { incl: 85, roll: 0, rIn: 4.4, rOut: 18.5, falloff: 2.3, kelvin: 5200, cooling: 0.6, grade: [1, 1, 1], beaming: 0, exposure: 4.6,
  period: 12, loop: 8, grain: 1.2, contrast: 1, sparks: 1, fall: 1, fray: 0.4, lane: 0, glow: 0.5, glowSize: 0.1, haze: 0.5, veil: 0.22, depth: 0.3 };
const fire = { ...film, incl: 83.5, rIn: 6, rOut: 30, falloff: 0.9, kelvin: 2200, cooling: 0.25, grade: [1, 2, 2.4], beaming: 0.45, exposure: 2.3, glow: 0.3, glowSize: 0.07, haze: 0 };
// Oblique's camera: 10 degrees above the disc and rolled 16, with a rim that stays solid nearly to its edge. Whirlpool keeps the roll and
// the rim, and looks from 8 degrees up along a longer disc.
const oblique = { ...film, incl: 80, roll: 0.28, rOut: 26, fray: 0.14 };
export const THEMES = [
  { ...black, id: 'ember', name: 'Ember', subtitle: 'Rings of gas, circling.', motion: 'Fire on black / rings orbit, sparks fall in', shape: fire },
  { ...night, id: 'gargantua', name: 'Gargantua', subtitle: 'A flat disc, seen through bent light.', motion: 'Film framing / white-hot and even', shape: film },
  { ...black, id: 'infall', name: 'Infall', subtitle: 'Sparks rain in from every side.', motion: 'Wider gap / three times the sparks', accent: [255, 160, 98],
    shape: { ...fire, incl: 84, rIn: 8, kelvin: 2500, exposure: 3.2, loop: 6, sparks: 3 } },
  { ...night, id: 'oblique', name: 'Oblique', subtitle: 'Ten degrees above the disc.', motion: 'Higher, rolled camera / long wings', accent: [255, 214, 160],
    shape: { ...oblique, falloff: 1.9, beaming: 0.25, exposure: 5.4, period: 10, sparks: 0.6 } },
  { ...night, id: 'whirlpool', name: 'Whirlpool', subtitle: 'Every ring at its own speed.', motion: 'Longer wings, in blue / fine rings', accent: [150, 196, 255], second: [214, 232, 255],
    shape: { ...oblique, incl: 82, rIn: 6, rOut: 32, lane: 10, falloff: 1.4, kelvin: 20000, cooling: 0.3, grade: [2.2, 1.5, 1], beaming: 0.4, exposure: 2.4, period: 7, grain: 0.5, contrast: 0.8, fall: 1.25, glow: 0.3, haze: 0.2 } },
  { ...night, id: 'quiet', name: 'Quiet', subtitle: 'Low light for long sessions.', motion: 'Dim and slow', accent: [214, 172, 124], muted: [140, 138, 146],
    shape: { ...film, rOut: 14, falloff: 2.6, kelvin: 4400, exposure: 2.6, period: 20, loop: 16, contrast: 0.7, glow: 0.35, haze: 0.3, sparks: 0.4 } },
];
for (const theme of THEMES) theme.motion += ` / ${theme.shape.loop} s loop`;

const TAU = Math.PI * 2, RH = 2, BC = 3 * Math.sqrt(3); // horizon; critical impact parameter = apparent shadow radius
const SLOW = 0.4;                                       // ambient motion runs at this fraction of full speed
const FINE = process.env.GARGANTUA_GLYPHS !== 'half';   // set GARGANTUA_GLYPHS=half for plain half-blocks only
const clamp = (x, lo = 0, hi = 1) => x < lo ? lo : x > hi ? hi : x;
const smooth = x => { x = clamp(x); return x * x * (3 - 2 * x); };
const lerp = (a, b, n) => a + (b - a) * n;
const hash = (a, b = 0) => { let n = Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263); n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
const decode = v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const ENCODE = Uint8Array.from({ length: 4097 }, (_, i) => { const v = i / 4096; return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)); });
// Seconds until the frames of a theme repeat: art(theme, w, h, t) equals art(theme, w, h, t + loopOf(theme)).
export const loopOf = (theme, vivid = true) => theme.shape.loop / (vivid ? 1 : SLOW);

// --- Light paths -------------------------------------------------------------------------
// With u = M/r and psi the angle swept around the hole, a light ray obeys u'' = 3u^2 - u.
// A ray reaching a distant camera with impact parameter b starts from u = 0, u' = 1/b.
// Rows are spaced logarithmically about the critical b, where rays wind around the hole.
const STEP = Math.PI / 180, TURNS = 650, WIDE = 64, FINEST = 1e-3, INSIDE = 224, OUTSIDE = 544;
const IN_STEP = Math.log1p(BC / FINEST) / (INSIDE - 1), OUT_STEP = Math.log1p((WIDE - BC) / FINEST) / (OUTSIDE - 1);
let rays;
function geodesics() {
  if (rays) return;
  rays = new Float32Array((INSIDE + OUTSIDE) * (TURNS + 1));
  const bend = u => 3 * u * u - u;
  for (let row = 0; row < INSIDE + OUTSIDE; row++) {
    const b = Math.max(1e-6, row < INSIDE ? BC - FINEST * Math.expm1(row * IN_STEP) : BC + FINEST * Math.expm1((row - INSIDE) * OUT_STEP));
    let u = 0, v = 1 / b;
    for (let i = 0, o = row * (TURNS + 1); i <= TURNS; i++) {
      rays[o + i] = u;
      const a1 = bend(u), u2 = u + STEP / 2 * v, a2 = bend(u2), u3 = u + STEP / 2 * (v + STEP / 2 * a1), a3 = bend(u3), u4 = u + STEP * (v + STEP / 2 * a2), a4 = bend(u4);
      u += STEP * (v + STEP / 6 * (a1 + a2 + a3)); v += STEP / 6 * (a1 + 2 * a2 + 2 * a3 + a4);
      if (u >= 0.5 || u <= 0) { rays.fill(u > 0 ? 0.5 : 0, o + i + 1, o + TURNS + 1); break; } // swallowed, or escaped
    }
  }
}
// u = M/r where a ray of impact parameter b has swept the angle psi: 0 once escaped, 0.5 once swallowed.
function rayU(b, psi) {
  const x = psi / STEP;
  if (b >= WIDE) return x < 180 ? Math.sin(psi) / b : 0;
  if (x >= TURNS) return b > BC ? 0 : 0.5;
  const outer = b >= BC, s = Math.log1p(Math.abs(b - BC) / FINEST) / (outer ? OUT_STEP : IN_STEP);
  const i = Math.min(Math.floor(s), (outer ? OUTSIDE : INSIDE) - 2), j = Math.floor(x), fx = x - j;
  const o = ((outer ? INSIDE : 0) + i) * (TURNS + 1) + j, p = o + TURNS + 1;
  const near = rays[o] + (rays[o + 1] - rays[o]) * fx, far = rays[p] + (rays[p + 1] - rays[p]) * fx;
  return near + (far - near) * (s - i);
}

// --- Colour ------------------------------------------------------------------------------
// Black-body colour: Planck's law through the CIE 1931 fits of Wyman, Sloan & Shirley (2013),
// as linear sRGB with the strongest channel at 1.
const lobe = (x, mean, low, high) => Math.exp(-0.5 * ((x - mean) / (x < mean ? low : high)) ** 2);
const KELVIN = Array.from({ length: 96 }, (_, i) => {
  const T = 800 * 40 ** (i / 95); let X = 0, Y = 0, Z = 0;
  for (let nm = 380; nm <= 780; nm += 5) {
    const power = 1e15 / (nm ** 5 * Math.expm1(1.4388e7 / (nm * T)));
    X += power * (1.056 * lobe(nm, 599.8, 37.9, 31.0) + 0.362 * lobe(nm, 442.0, 16.0, 26.7) - 0.065 * lobe(nm, 501.1, 20.4, 26.2));
    Y += power * (0.821 * lobe(nm, 568.8, 46.9, 40.5) + 0.286 * lobe(nm, 530.9, 16.3, 31.1));
    Z += power * (1.217 * lobe(nm, 437.0, 11.8, 36.0) + 0.681 * lobe(nm, 459.0, 26.0, 13.8));
  }
  const rgb = [3.2406 * X - 1.5372 * Y - 0.4986 * Z, -0.9689 * X + 1.8758 * Y + 0.0415 * Z, 0.0557 * X - 0.2040 * Y + 1.0570 * Z].map(c => Math.max(0, c));
  return rgb.map(c => c / Math.max(...rgb));
});
function glowOf(kelvin, power, out, o) {
  const x = clamp(Math.log(kelvin / 800) / Math.log(40), 0, 0.9999) * 95, i = Math.floor(x), a = KELVIN[i], b = KELVIN[i + 1];
  for (let c = 0; c < 3; c++) out[o + c] = (a[c] + (b[c] - a[c]) * (x - i)) * power;
}

// --- The rings, and the streaks they carry -----------------------------------------------
// The disc is cut into rings. Each turns as a whole, so its streaks circle the hole and none of
// them moves inward; inner rings lap outer ones at close to Kepler's rate. For the loop to close,
// a ring has to land on itself after `loop` seconds. So each ring's streaks repeat q times round
// it, and it turns exactly p of those repeats per loop, with p/q the simplest fraction within 8%
// of its Kepler rate. A ring due 0.26 of a turn per loop gets a pattern that repeats four times
// and turns a quarter. No ring turns less than a twelfth, so the slowest outer ones run fast.
const AROUND = 2048, RADII = 2048; // columns round a ring; radius steps across the disc
const scenes = new Map();
function sceneOf(theme) {
  if (scenes.has(theme.id)) return scenes.get(theme.id);
  const S = theme.shape, edges = [S.rIn];
  for (let k = 0; edges[k] < S.rOut; k++) edges.push(edges[k] + S.grain * (0.5 + 1.2 * hash(k, 31) ** 1.5));
  const K = edges.length - 1, turns = new Float32Array(K), lit = new Float32Array(K * AROUND);
  // Noise round a ring, -0.5 to 0.5: `count` cells to a repeat, `repeats` repeats to a turn.
  const wave = (p, count, repeats, seed) => { const x = p * count * repeats, i = Math.floor(x); return lerp(hash(i % count, seed), hash((i + 1) % count, seed), smooth(x - i)) - 0.5; };
  let total = 0;
  for (let k = 0; k < K; k++) {
    const r = (edges[k] + edges[k + 1]) / 2, kepler = S.loop / S.period * (S.rIn / r) ** 1.5;
    let q = 1; while (q < 12 && (Math.round(kepler * q) < 1 || Math.abs(Math.round(kepler * q) / q - kepler) > 0.08 * kepler)) q++;
    turns[k] = Math.max(1, Math.round(kepler * q)) / q;
    // Streaks are sized by angle, 12, 4 and 2 degrees: the lens stretches the far side of every ring about eightfold round the hump, and there they must still be short enough to follow.
    const long = Math.max(2, Math.round(30 / q)), mid = Math.max(2, Math.round(90 / q)), short = Math.max(3, Math.round(180 / q));
    for (let j = 0, seed = 100 + k * 4; j < AROUND; j++) {
      const p = j / AROUND, n = 0.34 * wave(p, long, q, seed) + 0.4 * wave(p, mid, q, seed + 1) + 0.26 * wave(p, short, q, seed + 2);
      total += lit[k * AROUND + j] = 0.3 + 2.4 * smooth((n - 0.04) / 0.22 + 0.5) ** 2; // a dim ring with bright streaks along it
    }
    // The shutter: smear each ring along its path by as far as it turns in one frame, a twentieth of a second. The lens whips the
    // inner rings over the hump at several pixels a frame; smeared, they read as streaks in flight, and unsmeared as flicker.
    const reach = Math.round(turns[k] * AROUND / (S.loop * 20) / 2), sharp = lit.slice(k * AROUND, (k + 1) * AROUND);
    if (reach) for (let j = 0; j < AROUND; j++) { let sum = 0; for (let d = -reach; d <= reach; d++) sum += sharp[(j + d) & (AROUND - 1)]; lit[k * AROUND + j] = sum / (2 * reach + 1); }
  }
  for (let i = 0, mean = total / lit.length; i < lit.length; i++) lit[i] = Math.max(0, 1 + (lit[i] / mean - 1) * S.contrast); // 1 = the mean
  // Which ring each radius belongs to, and how bright that ring is there: every ring has its own strength, a bright middle and dim edges.
  const ring = new Uint16Array(RADII), glow = new Float32Array(RADII); total = 0;
  for (let i = 0, k = 0; i < RADII; i++) {
    const r = S.rIn + (S.rOut - S.rIn) * i / (RADII - 1); while (k < K - 1 && edges[k + 1] <= r) k++;
    ring[i] = k; total += glow[i] = (0.45 + 1.1 * hash(k, 33)) * (1 + 0.8 * wave(r / 256, 64, 1, 41)) * (0.25 + 0.75 * Math.sin(Math.PI * (r - edges[k]) / (edges[k + 1] - edges[k])) ** 2);
  }
  for (let i = 0; i < RADII; i++) glow[i] *= RADII / total;
  const above = Float32Array.from({ length: 81 }, (_, i) => { let sum = 0, n = 0; for (let k = 0; k < lit.length; k += 7, n++) sum += Math.max(0, lit[k] - i / 20); return sum / n; });
  const scene = { K, turns, lit, ring, glow, rows: new Float32Array(K * AROUND), mean: cut => above[Math.min(80, Math.round(cut * 20))] }; // mean: average light left once `cut` is taken off
  scenes.set(theme.id, scene); return scene;
}
// The light along every ring at one moment of the loop (phase 0 to 1), into scene.rows: each ring's pattern, turned as far as it has got.
function paint(scene, phase) {
  const { K, turns, lit, rows } = scene, wrap = AROUND - 1;
  for (let k = 0, o = 0; k < K; k++, o += AROUND) {
    const turned = turns[k] * phase * AROUND, whole = Math.floor(turned), part = turned - whole;
    for (let c = 0; c < AROUND; c++) rows[o + c] = lit[o + ((c - whole) & wrap)] * (1 - part) + lit[o + ((c - whole - 1) & wrap)] * part;
  }
}

// --- The lens map ------------------------------------------------------------------------
// Sub-cell precision: each cell is sampled 4 x 8 and drawn with whichever two-colour block glyph
// best fits what the lens puts there. Glyphs are fixed per size; only colours animate.
const SX = 4, SY = 8, SUBS = SX * SY;
const SPLITS = (() => {
  const list = [], add = (glyph, lit) => list.push({ glyph, mask: Uint8Array.from({ length: SUBS }, (_, i) => +lit(i % SX, Math.floor(i / SX))) });
  add('▄', (x, y) => y >= 4); // default: two square pixels, as in the other studies
  for (const k of [1, 2, 3, 5, 6, 7]) add(String.fromCharCode(0x2580 + k), (x, y) => y >= SY - k);
  add('▎', x => x < 1); add('▌', x => x < 2); add('▊', x => x < 3);
  add('▘', (x, y) => x < 2 && y < 4); add('▝', (x, y) => x >= 2 && y < 4); add('▖', (x, y) => x < 2 && y >= 4); add('▗', (x, y) => x >= 2 && y >= 4); add('▚', (x, y) => (x < 2) === (y < 4));
  return FINE ? list : list.slice(0, 1);
})();
function blur(src, W, H, sigma, out = new Float32Array(src.length), tmp = new Float32Array(src.length)) {
  const reach = Math.max(1, Math.ceil(sigma * 2.6)), kernel = Float32Array.from({ length: reach * 2 + 1 }, (_, i) => Math.exp(-(((i - reach) / sigma) ** 2) / 2));
  const total = kernel.reduce((a, b) => a + b, 0); for (let i = 0; i < kernel.length; i++) kernel[i] /= total;
  for (let pass = 0; pass < 2; pass++) {
    const from = pass ? tmp : src, to = pass ? out : tmp, step = pass ? W : 1, size = pass ? H : W;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const at = pass ? y : x, o = (y * W + x) * 3; let r = 0, g = 0, b = 0;
      for (let k = Math.max(-reach, -at), end = Math.min(reach, size - 1 - at); k <= end; k++) { const w = kernel[k + reach], i = o + k * step * 3; r += from[i] * w; g += from[i + 1] * w; b += from[i + 2] * w; }
      to[o] = r; to[o + 1] = g; to[o + 2] = b;
    }
  }
  return out;
}
// How far a theme's picture reaches from the hole, in shadow radii: [left, right, top, bottom]. Found by looking: a coarse grid of
// rays, noting which of them meet the disc on any of their three passes. The shadow itself always counts.
const extents = new Map();
function extentOf(theme) {
  if (extents.has(theme.id)) return extents.get(theme.id);
  geodesics();
  const S = theme.shape, tilt = S.incl * Math.PI / 180, sin0 = Math.sin(tilt), cos0 = Math.cos(tilt), cosR = Math.cos(S.roll), sinR = Math.sin(S.roll);
  const reach = S.rOut * 1.15 / BC + 0.3, step = 0.04; let left = -1, right = 1, top = 1, bottom = -1;
  for (let y = -reach; y <= reach; y += step) for (let x = -reach; x <= reach; x += step) {
    if (x >= left && x <= right && y >= bottom && y <= top) continue;
    const X = (x * cosR + y * sinR) * BC, Y = (y * cosR - x * sinR) * BC, b = Math.hypot(X, Y), first = Math.atan2(cos0, -Y / b * sin0);
    for (let k = 0; k < 3; k++) {
      const u = rayU(b, first + k * Math.PI); if (u <= 0 || u >= 0.5) break;
      if (1 / u > S.rIn && 1 / u < S.rOut) { left = Math.min(left, x); right = Math.max(right, x); top = Math.max(top, y); bottom = Math.min(bottom, y); break; }
    }
  }
  const extent = [left - step, right + step, top + step, bottom - step];
  extents.set(theme.id, extent); return extent;
}
const PAD = 0.15; // room left round the picture for its glow, in shadow radii
const maps = new Map();
function lens(theme, W, rows) {
  const key = `${theme.id}:${W}:${rows}`; let map = maps.get(key);
  if (map) maps.delete(key); else map = build(theme, W, rows);
  maps.set(key, map); if (maps.size > 12) maps.delete(maps.keys().next().value);
  return map;
}
function build(theme, W, rows) {
  geodesics();
  const S = theme.shape, scene = sceneOf(theme), H = rows * 2, cells = W * rows, tilt = S.incl * Math.PI / 180, sin0 = Math.sin(tilt), cos0 = Math.cos(tilt), cosR = Math.cos(S.roll), sinR = Math.sin(S.roll);
  // Fit the whole picture inside the card and centre it there. Rs: shadow radius in pixels (two per cell, vertically). Round the picture
  // goes a pixel of clear sky and, inside that, room for its glow: PAD shadow radii, or `least` pixels where that comes to less.
  const [left, right, top, bottom] = extentOf(theme), fit = (room, size, least) => Math.min((room - 2) / (size + 2 * PAD), (room - 2 - 2 * least) / size);
  // An unrolled camera also rests the front band's sharp inner edge on a cell boundary, so that a hairline stays a hairline. That moves
  // the picture up or down by `shift`, a pixel at most, and the second pass makes the room for it.
  let band = 0, shift = 0, Rs, cy;
  if (!S.roll && S.rIn * cos0 < BC) { let hi = BC - 0.01; band = 0.01; for (let i = 0; i < 40; i++) { const mid = (band + hi) / 2; if (rayU(mid, Math.PI / 2 - tilt) * S.rIn * 1.05 > 1) band = mid; else hi = mid; } }
  for (let pass = 0; pass < 2; pass++) {
    Rs = Math.max(0.6, Math.min(fit(W, right - left, 1), fit(H, top - bottom, 1 + (pass && Math.abs(shift) + 0.1))));
    cy = H / 2 + (top + bottom) / 2 * Rs;
    if (!band) break;
    const edge = cy + band * Rs / BC; shift = Math.round(edge / 2) * 2 - edge;
  }
  cy += shift;
  const scale = Rs / BC, cx = W / 2 - (left + right) / 2 * Rs;
  const ramp = r => smooth((r - S.rIn) / (0.12 * S.rIn)), fray = Math.max(0.05, S.fray) * S.rOut; // fray: the depth of the loose rim, in M
  // What a streak must exceed to show at all: nothing in the body of the disc, more toward the rim, so only the brightest straggle off it.
  const cut = r => 1.4 * smooth((r - S.rOut + fray) / (0.95 * fray));
  const shade = (r, X, out, o) => { // light leaving the disc at radius r toward screen column X
    let power = (r / S.rIn) ** -S.falloff * ramp(r) * smooth((S.rOut - r) / (0.25 * fray)), kelvin = S.kelvin * (r / S.rIn) ** -S.cooling;
    if (S.beaming > 0) { // gas approaching on the left is brighter and bluer; receding on the right, dimmer and redder
      const g = clamp(Math.sqrt(1 - 3 / r) / (1 + r ** -1.5 * X * sin0), 0.2, 1.7) ** S.beaming;
      power *= g ** 4; kelvin *= g;
    }
    glowOf(kelvin, power, out, o);
  };
  const opacity = r => ramp(r) * smooth((0.95 * S.rOut - r) / (0.75 * fray));
  // Every place a camera ray meets the disc becomes one sample: which ring and where round it, how much of it shows, and in what colour.
  let count = 0, room = cells * SUBS * 2 + 4096, hSub = new Int32Array(room), hAt = new Int32Array(room), hCut = new Float32Array(room), hCol = new Float32Array(room * 3);
  const grow = list => { const next = new list.constructor(list.length * 2); next.set(list); return next; };
  const seen = new Float32Array(cells * SUBS * 3), open = new Float32Array(cells * SUBS), dark = new Float32Array(cells * SUBS);
  const trace = (X, Y, weight, sub) => { // follow one camera ray back through up to three crossings of the disc plane
    const b = Math.hypot(X, Y) || 1e-9, sinA = Y / b, cosA = X / b, first = Math.atan2(cos0, -sinA * sin0);
    let through = weight, behind = weight; // how much still shows of the sky, and of the disc's own further images
    for (let k = 0; k < 3 && through > weight * 0.02; k++) {
      const psi = first + k * Math.PI, u = rayU(b, psi);
      if (u <= 0 || u >= 0.5) break;
      const r = 1 / u; if (r <= S.rIn) continue;
      if (r >= S.rOut) { if (r < S.rOut + S.lane) behind = 0; continue; } // the lane: it gives no light, and none of the disc shows from behind it
      // The loose rim lets the sky through between its streaks. In a theme with a lane it hides the disc's own further images all the same.
      const hides = opacity(r), shows = behind; through *= 1 - hides; behind *= 1 - (S.lane ? ramp(r) : hides);
      if (shows <= weight * 0.02) continue;
      const sp = Math.sin(psi), cp = Math.cos(psi), turn = Math.atan2(sp * sinA * cos0 - cp * sin0, sp * cosA) / TAU;
      const i = Math.round((r - S.rIn) / (S.rOut - S.rIn) * (RADII - 1));
      if (count === room) { room *= 2; hSub = grow(hSub); hAt = grow(hAt); hCut = grow(hCut); hCol = grow(hCol); }
      hSub[count] = sub; hAt[count] = scene.ring[i] * AROUND + Math.floor((turn - Math.floor(turn)) * AROUND) % AROUND; hCut[count] = cut(r);
      shade(r, X, hCol, count * 3);
      for (let c = 0, mean = scene.mean(hCut[count]); c < 3; c++) { hCol[count * 3 + c] *= shows * scene.glow[i]; seen[sub * 3 + c] += hCol[count * 3 + c] * mean; }
      count++;
    }
    if (b > BC) open[sub] += through; else dark[sub] += through;
  };
  for (let row = 0; row < rows; row++) for (let colm = 0; colm < W; colm++) for (let i = 0; i < SUBS; i++) {
    const x = (colm + (i % SX + 0.5) / SX - cx) / scale, y = (cy - (row + (Math.floor(i / SX) + 0.5) / SY) * 2) / scale;
    const X = x * cosR + y * sinR, Y = y * cosR - x * sinR, b = Math.hypot(X, Y), sub = (row * W + colm) * SUBS + i;
    const extra = b > BC - 0.2 && b < BC + 1 ? 5 : 1; // the photon ring is far thinner than a sub-sample: sample it radially
    for (let q = 0; q < extra; q++) { const f = 1 + ((q + 0.5) / extra - 0.5) * 0.25 / scale / Math.max(b, 1e-6); trace(X * f, Y * f, 1 / extra, sub); }
  }
  // Choose each cell's glyph from the still picture, judged as the eye sees it (after exposure).
  const panel = theme.panel.map(decode), base = 0.2126 * panel[0] + 0.7152 * panel[1] + 0.0722 * panel[2];
  const expose = v => 1 - Math.exp(-v * S.exposure), light = new Float32Array(SUBS);
  const glyph = new Uint8Array(cells), size = new Float32Array(cells * 2), sight = new Float32Array(cells * 2), shade0 = new Float32Array(cells * 2);
  for (let cell = 0; cell < cells; cell++) {
    let low = 1, high = 0, total = 0;
    for (let i = 0; i < SUBS; i++) {
      const s = cell * SUBS + i, floor = base * (open[s] + dark[s] * S.depth);
      const v = Math.sqrt(floor + (1 - floor) * (0.2126 * expose(seen[s * 3]) + 0.7152 * expose(seen[s * 3 + 1]) + 0.0722 * expose(seen[s * 3 + 2])));
      light[i] = v; total += v; if (v < low) low = v; if (v > high) high = v;
    }
    let best = 0, top = 0, plain = 0;
    if (high - low > 0.03) for (let k = 0; k < SPLITS.length; k++) {
      const mask = SPLITS[k].mask; let lit = 0, n = 0;
      for (let i = 0; i < SUBS; i++) if (mask[i]) { lit += light[i]; n++; }
      const fit = lit * lit / n + (total - lit) ** 2 / (SUBS - n);
      if (k === 0) plain = top = fit; else if (fit > top) { top = fit; best = k; }
    }
    if (top - plain < 0.05) best = 0;
    glyph[cell] = best;
    for (let i = 0; i < SUBS; i++) { const region = cell * 2 + SPLITS[best].mask[i], s = cell * SUBS + i; size[region]++; sight[region] += open[s]; shade0[region] += open[s] + dark[s] * S.depth; }
  }
  for (let region = 0; region < cells * 2; region++) { sight[region] /= size[region]; shade0[region] /= size[region]; }
  // Tie each sample to the half of its cell that it lights.
  const hReg = new Int32Array(count), hPix = new Int32Array(count), hShare = new Float32Array(count), still = new Float32Array(W * H * 3);
  for (let h = 0; h < count; h++) {
    const sub = hSub[h], cell = Math.floor(sub / SUBS), i = sub % SUBS, region = cell * 2 + SPLITS[glyph[cell]].mask[i];
    const pixel = (Math.floor(cell / W) * 2 + (i >= SUBS / 2 ? 1 : 0)) * W + cell % W, mean = scene.mean(hCut[h]);
    hReg[h] = region; hPix[h] = pixel; hShare[h] = size[region] / (SUBS / 2);
    for (let c = 0; c < 3; c++) { still[pixel * 3 + c] += hCol[h * 3 + c] * mean / (SUBS / 2); hCol[h * 3 + c] /= size[region]; }
  }
  // Where each region samples the glow, and the still, wide haze of the whole scene.
  const where = new Int32Array(cells * 2), far = blur(still, W, H, Math.max(1, 0.45 * Rs)), wide = blur(still, W, H, Math.max(1.5, 1.4 * Rs)), haze = new Float32Array(cells * 6), floor = new Float32Array(cells * 6);
  const tint = [0.62, 0.78, 1];
  for (let cell = 0; cell < cells; cell++) for (let side = 0; side < 2; side++) {
    const mask = SPLITS[glyph[cell]].mask, region = cell * 2 + side; let sy = 0, n = 0;
    for (let i = 0; i < SUBS; i++) if (mask[i] === side) { sy += Math.floor(i / SX); n++; }
    const py = Math.floor(cell / W) * 2 + (n && sy / n >= SY / 2 - 0.5 ? 1 : 0), px = cell % W, pixel = py * W + px;
    // The haze thins behind the disc and the hole. It also dies away toward the edges of the card, to nothing on the ellipse that
    // just fits inside it: the haze is far wider than the room left round the picture, and would otherwise be cut off square.
    const veil = lerp(S.veil, 1, sight[region]) * smooth(1 - ((px + 0.5) / (W / 2) - 1) ** 2 - ((py + 0.5) / (H / 2) - 1) ** 2);
    where[region] = pixel;
    for (let c = 0; c < 3; c++) {
      haze[region * 3 + c] = S.haze * (0.5 * far[pixel * 3 + c] + 0.5 * wide[pixel * 3 + c]) * tint[c] * veil;
      floor[region * 3 + c] = panel[c] * shade0[region];
    }
  }
  // Sparks. Each starts beyond the corners of the picture and falls straight at the hole on the timetable of free fall, slow far out
  // and fast at the end, taking `fall` loops. Another sets off down the same path every loop, which is what makes the frames repeat.
  // x, y: where the path starts, in pixels from the hole. until: how far through its fall a spark first goes behind the disc or into the
  // shadow, after which it is not seen again. regionAt: the half-cell that each pixel lights.
  const regionAt = Int32Array.from({ length: W * H }, (_, p) => { const cell = Math.floor(p / W / 2) * W + p % W; return cell * 2 + SPLITS[glyph[cell]].mask[(Math.floor(p / W) % 2 ? 6 : 2) * SX + 2]; });
  const sparks = [], corner = Math.hypot(W / 2 + Math.abs(cx - W / 2), H / 2 + Math.abs(cy - H / 2));
  for (let i = 0, n = Math.round(W * H / 45 * S.sparks / S.fall); i < n; i++) {
    const angle = hash(i, 71) * TAU, from = corner * (1.05 + 0.45 * hash(i, 72));
    const spark = { x: Math.cos(angle) * from, y: Math.sin(angle) * from, offset: hash(i, 73), power: 0.35 + 1.8 * hash(i, 74) ** 4, until: 1, tint: [0, 0, 0] };
    for (let t = 0; t < 1; t += 1 / 512) {
      const left = (1 - t) ** (2 / 3), x = Math.floor(cx + spark.x * left), y = Math.floor(cy - spark.y * left);
      if (x >= 0 && y >= 0 && x < W && y < H && sight[regionAt[y * W + x]] < 0.04) { spark.until = t; break; }
    }
    glowOf(S.kelvin * (1 + 0.4 * hash(i, 75)), 1, spark.tint, 0); // as hot as the inner edge of the disc, or a little hotter
    sparks.push(spark);
  }
  return { W, H, rows, cells, Rs, cx, cy, scene, count, hAt: hAt.slice(0, count), hCut: hCut.slice(0, count), hCol: hCol.slice(0, count * 3), hReg, hPix, hShare, glyph, where, haze, floor, sight, regionAt, sparks,
    light: new Float32Array(cells * 6), pix: new Float32Array(W * H * 3), soft: new Float32Array(W * H * 3), tmp: new Float32Array(W * H * 3) };
}

// --- A frame -----------------------------------------------------------------------------
const TAIL = [1, 0.45, 0.18], TAIL_STEP = 0.012; // a spark drags two fainter copies of itself, each this fraction of a loop behind
export function art(theme, width, rows, time = 2, vivid = true, plain = false) {
  if (width < 1 || rows < 1) return [];
  const map = lens(theme, width, rows), S = theme.shape, { W, H, hAt, hCut, hCol, hReg, hPix, hShare, light, pix, sight, regionAt } = map, ringLight = map.scene.rows;
  // Where we are in the loop, in 8192 steps so that t and t + loop land on the very same frame.
  const turns = time * (vivid ? 1 : SLOW) / S.loop, phase = Math.round((turns - Math.floor(turns)) * 8192) % 8192 / 8192, exposure = S.exposure * (vivid ? 1 : 0.7);
  paint(map.scene, phase);
  light.fill(0); pix.fill(0);
  for (let h = 0; h < map.count; h++) {
    const e = ringLight[hAt[h]] - hCut[h];
    if (e <= 0) continue;
    const o = h * 3, r = hCol[o] * e, g = hCol[o + 1] * e, b = hCol[o + 2] * e, l = hReg[h] * 3, p = hPix[h] * 3, share = hShare[h];
    light[l] += r; light[l + 1] += g; light[l + 2] += b; pix[p] += r * share; pix[p + 1] += g * share; pix[p + 2] += b * share;
  }
  const soft = blur(pix, W, H, Math.max(0.6, S.glowSize * map.Rs), map.soft, map.tmp);
  for (const spark of map.sparks) {
    let fallen = phase + spark.offset; fallen -= Math.floor(fallen);
    for (let loops = fallen; loops < S.fall; loops++) for (let j = 0; j < TAIL.length; j++) { // loops: how long ago this one set off; a slow fall has more than one on the path
      const t = (loops - j * TAIL_STEP) / S.fall; if (t <= 0) break; if (t >= spark.until) continue;
      const left = (1 - t) ** (2 / 3), gx = map.cx + spark.x * left - 0.5, gy = map.cy - spark.y * left - 0.5, x0 = Math.floor(gx), y0 = Math.floor(gy);
      const fx = clamp((gx - x0 - 0.5) * 2.5 + 0.5), fy = clamp((gy - y0 - 0.5) * 2.5 + 0.5); // mostly in one pixel, so it stays a point, and handed to the next one gradually, so it glides rather than hops
      const power = spark.power * TAIL[j] * smooth(t / 0.06) / exposure;
      for (let q = 0; q < 4; q++) {
        const x = x0 + (q & 1), y = y0 + (q >> 1); if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const region = regionAt[y * W + x], l = region * 3, v = power * (q & 1 ? fx : 1 - fx) * (q >> 1 ? fy : 1 - fy) * sight[region]; // sight: hidden where the disc or the hole is in the way
        light[l] += v * spark.tint[0]; light[l + 1] += v * spark.tint[1]; light[l + 2] += v * spark.tint[2];
      }
    }
  }
  const panel = theme.panel, sky = panel.map(decode);
  const range = Math.max(1, 0.2126 * (theme.ink[0] - panel[0]) + 0.7152 * (theme.ink[1] - panel[1]) + 0.0722 * (theme.ink[2] - panel[2]));
  const colour = new Uint8Array(6), lines = [];
  for (let row = 0; row < rows; row++) {
    let text = '', lastFg = -1, lastBg = -1;
    for (let x = 0; x < W; x++) {
      const cell = row * W + x;
      for (let side = 0; side < 2; side++) {
        const region = cell * 2 + side, o = region * 3, p = map.where[region] * 3; let lit = false;
        for (let c = 0; c < 3; c++) {
          let v = (light[o + c] + S.glow * soft[p + c] + map.haze[o + c]) * exposure; if (S.grade[c] !== 1) v **= S.grade[c];
          const floor = map.floor[o + c], linear = floor + (1 - floor) * (1 - Math.exp(-v));
          if (v > 4e-4 || floor < 0.999 * sky[c]) lit = true;
          colour[side * 3 + c] = Math.min(255, Math.round(ENCODE[Math.round(clamp(linear) * 4096)] / 4) * 4);
        }
        if (!lit) colour.set(panel, side * 3);
      }
      if (plain) {
        const lum = s => 0.2126 * colour[s] + 0.7152 * colour[s + 1] + 0.0722 * colour[s + 2], base = 0.2126 * panel[0] + 0.7152 * panel[1] + 0.0722 * panel[2];
        text += ' .:-=+*#%@'[clamp(Math.floor((Math.max(lum(0), lum(3)) - base) / range * 10), 0, 9)];
        continue;
      }
      const bg = colour[0] << 16 | colour[1] << 8 | colour[2], fg = colour[3] << 16 | colour[4] << 8 | colour[5];
      if (bg !== lastBg) { text += `\x1b[48;2;${colour[0]};${colour[1]};${colour[2]}m`; lastBg = bg; }
      if (fg === bg) { text += ' '; continue; }
      if (fg !== lastFg) { text += `\x1b[38;2;${colour[3]};${colour[4]};${colour[5]}m`; lastFg = fg; }
      text += SPLITS[map.glyph[cell]].glyph;
    }
    lines.push(text + '\x1b[0m');
  }
  return lines;
}

/** Release retained ray/lens geometry when the owning view is disposed. No terminal or IO ownership. */
export function releaseArt() { maps.clear(); scenes.clear(); extents.clear(); rays = undefined; }
