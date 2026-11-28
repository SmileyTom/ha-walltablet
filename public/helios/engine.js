const k = Math.PI / 180, qe = 200, Ze = 0, Le = 250, Je = 0.5, Qe = 0, Dt = 0, Ft = 65, tn = 50, Ot = 40, vt = 96, en = 0.25, gt = -0.833, nn = 4, Kt = 5e3, sn = 0.32, rn = 5, on = 3, an = 45 * 6e4, rt = 3, Vt = [5 * 6e4, 15 * 6e4, 60 * 6e4], qt = [1 * 6e4, 5 * 6e4, 15 * 6e4, 60 * 6e4], Ie = 6, cn = 50, hn = 10, Ce = 100, ln = 3, un = 10, fn = 25, dn = 6, pn = 5, gn = 4, Te = 30 * 864e5, _n = "https://tiles.openfreemap.org/planet", Pe = 14, mn = 1e4, yn = 5 * 6e4, wn = 30 * 6e4, ke = "helios-weather-cache:", Rt = 180, At = 50, $t = 0.15, Z = 1200, it = 256, xn = 5, De = 19, Sn = 40075016686e-3, G = 111320, bn = "http://www.w3.org/2000/svg", Mn = 0.58, Fe = 10, En = 50, vn = 500, Rn = 220, An = 300;
class Ln {
  constructor() {
    this.bearingDeg = Rt, this.tiltDeg = At, this.pxPerMetre = 1, this.centreX = 0, this.centreY = 0, this.hasViewport = !1, this._cosB = Math.cos(Rt * k), this._sinB = Math.sin(Rt * k), this._cosT = Math.cos(At * k), this._sinT = Math.sin(At * k);
  }
  //Set the camera pose. Tilt is clamped to [CAMERA_PITCH_MIN_DEG, CAMERA_PITCH_MAX_DEG]; bearing is free (0..360 by convention).
  setPose(t, e) {
    this.bearingDeg = t, this.tiltDeg = Math.min(Ft, Math.max(Dt, e));
  }
  //Recompute the centre + trig basis for one frame. The camera aims at the home origin, so the home
  //anchors at the exact centre of the viewport.
  setViewport(t, e) {
    const n = this.tiltDeg * k, i = this.bearingDeg * k;
    this.centreX = t / 2, this.centreY = e / 2, this.hasViewport = !0, this._cosB = Math.cos(i), this._sinB = Math.sin(i), this._cosT = Math.cos(n), this._sinT = Math.sin(n);
  }
  //Project a local-metric point (east, north, up) to screen px. `depth` is the camera-space Z.
  project3(t, e, n) {
    const i = t * this.pxPerMetre, r = -e * this.pxPerMetre, o = n * this.pxPerMetre, a = i * this._cosB - r * this._sinB, c = i * this._sinB + r * this._cosB, l = c * this._sinT + o * this._cosT, g = Z / Math.max(Z - l, Z * $t);
    return {
      x: this.centreX + a * g,
      y: this.centreY + (c * this._cosT - o * this._sinT) * g,
      depth: l
    };
  }
  //Project to a bare [x, y] tuple (the common case for SVG point lists).
  project(t, e, n) {
    const i = this.project3(t, e, n);
    return [i.x, i.y];
  }
  //CSS transform for the basemap tile canvas, given the home's pixel position within that canvas. Turned
  //(rotateZ = bearing) then tilted (rotateX = pitch) about the home, projected by a self-contained
  //perspective() FUNCTION, then translated so the home lands on the screen-space centre.
  //
  //The perspective is a transform FUNCTION here, not a CSS `perspective` PROPERTY on the container. The two are
  //NOT equivalent in practice: the property version projects the ground on a slightly different footing than
  //project3 (the SVG overlays' pinhole projection), so the painted buildings/shadows drifted off the basemap
  //under tilt. Reading `translate P rotateX rotateZ` right-to-left (rotateZ, rotateX, perspective, translate)
  //reproduces project3 exactly for a ground point: rx*p and ry*cosT*p about the home, p = P/(P - ry*sinT).
  //It also means no element carries a `perspective` property, so the flat scene SVG never joins a 3D layer.
  groundTransform(t, e) {
    return {
      transformOrigin: `${t}px ${e}px`,
      transform: `translate(${(this.centreX - t).toFixed(2)}px, ${(this.centreY - e).toFixed(2)}px) perspective(${Z}px) rotateX(${this.tiltDeg}deg) rotateZ(${this.bearingDeg}deg)`
    };
  }
}
function Oe(s, t = De) {
  return it * 2 ** t / (Sn * Math.cos(s * k));
}
function Zt(s, t, e) {
  const n = 2 ** e, i = t * k, r = (1 - Math.log(Math.tan(i) + 1 / Math.cos(i)) / Math.PI) / 2;
  return [(s + 180) / 360 * n, r * n];
}
function ut(s) {
  return s % 2 === 0 ? s / 2 : -(s + 1) / 2;
}
class In {
  constructor(t) {
    this.buf = t, this.pos = 0;
  }
  get end() {
    return this.buf.length;
  }
  //Unsigned base-128 varint. JS numbers stay exact to 2^53, well above any tag/coordinate value in a tile.
  varint() {
    let t = 0, e = 0;
    for (; ; ) {
      const n = this.buf[this.pos++];
      if (t += n % 128 * 2 ** e, n < 128)
        return t;
      e += 7;
    }
  }
  bytes() {
    const t = this.varint(), e = this.buf.subarray(this.pos, this.pos + t);
    return this.pos += t, e;
  }
  string() {
    return new TextDecoder().decode(this.bytes());
  }
  //IEEE-754 little-endian, for MVT Value float/double columns.
  float() {
    const t = new DataView(this.buf.buffer, this.buf.byteOffset + this.pos, 4).getFloat32(0, !0);
    return this.pos += 4, t;
  }
  double() {
    const t = new DataView(this.buf.buffer, this.buf.byteOffset + this.pos, 8).getFloat64(0, !0);
    return this.pos += 8, t;
  }
  //Skip a field's payload given its wire type, so unknown fields never derail the walk.
  skip(t) {
    switch (t) {
      case 0:
        this.varint();
        break;
      case 1:
        this.pos += 8;
        break;
      case 2: {
        const e = this.varint();
        this.pos += e;
        break;
      }
      case 5:
        this.pos += 4;
        break;
      default:
        throw new Error(`mvt: unknown wire type ${t} at pos ${this.pos}`);
    }
  }
}
function Cn(s) {
  const t = s.varint(), e = s.pos + t;
  let n = "";
  for (; s.pos < e; ) {
    const i = s.varint();
    switch (Math.floor(i / 8)) {
      case 1:
        n = s.string();
        break;
      case 2:
        n = s.float();
        break;
      case 3:
        n = s.double();
        break;
      case 4:
        n = s.varint();
        break;
      case 5:
        n = s.varint();
        break;
      case 6: {
        n = ut(s.varint());
        break;
      }
      case 7:
        n = s.varint() ? 1 : 0;
        break;
      default:
        s.skip(i % 8);
        break;
    }
  }
  return n;
}
function Tn(s) {
  const t = [];
  let e = [], n = 0, i = 0, r = 0;
  for (; r < s.length; ) {
    const o = s[r++], a = o % 8, c = Math.floor(o / 8);
    if (a === 1) {
      e.length && t.push(e), e = [];
      for (let l = 0; l < c; l++)
        n += ut(s[r]), r++, i += ut(s[r]), r++, e.push([n, i]);
    } else if (a === 2)
      for (let l = 0; l < c; l++)
        n += ut(s[r]), r++, i += ut(s[r]), r++, e.push([n, i]);
  }
  return e.length && t.push(e), t;
}
function Pn(s, t, e) {
  const n = s.varint(), i = s.pos + n;
  let r = 0, o = [], a = [];
  for (; s.pos < i; ) {
    const l = s.varint(), g = Math.floor(l / 8), f = l % 8;
    g === 3 ? r = s.varint() : g === 2 ? o = Jt(s) : g === 4 ? a = Jt(s) : s.skip(f);
  }
  const c = {};
  for (let l = 0; l + 1 < o.length; l += 2) {
    const g = t[o[l]], f = e[o[l + 1]];
    g !== void 0 && f !== void 0 && (c[g] = f);
  }
  return { type: r, rings: Tn(a), tags: c };
}
function Jt(s) {
  const t = s.varint(), e = s.pos + t, n = [];
  for (; s.pos < e; )
    n.push(s.varint());
  return n;
}
function kn(s) {
  const t = s.varint(), e = s.pos + t;
  let n = "", i = 4096;
  const r = [], o = [], a = [];
  for (; s.pos < e; ) {
    const l = s.varint(), g = Math.floor(l / 8), f = l % 8;
    switch (g) {
      case 1:
        n = s.string();
        break;
      case 2:
        a.push({ pos: s.pos }), s.skip(f);
        break;
      case 3:
        r.push(s.string());
        break;
      case 4:
        o.push(Cn(s));
        break;
      case 5:
        i = s.varint();
        break;
      default:
        s.skip(f);
        break;
    }
  }
  const c = [];
  for (const l of a)
    s.pos = l.pos, c.push(Pn(s, r, o));
  return s.pos = e, { name: n, extent: i, features: c };
}
function He(s) {
  const t = new In(s), e = [];
  for (; t.pos < t.end; ) {
    const n = t.varint(), i = Math.floor(n / 8), r = n % 8;
    i === 3 ? e.push(kn(t)) : t.skip(r);
  }
  return e;
}
let Lt = "", Qt = 0;
async function Bt(s, t) {
  const e = new AbortController(), n = () => e.abort();
  t?.aborted && e.abort(), t?.addEventListener("abort", n);
  const i = setTimeout(() => e.abort(), mn);
  try {
    return await fetch(s, { referrerPolicy: "no-referrer", signal: e.signal });
  } finally {
    clearTimeout(i), t?.removeEventListener("abort", n);
  }
}
async function Ne(s) {
  if (Lt && Date.now() - Qt < Te)
    return Lt;
  const t = await Bt(_n, s);
  if (!t.ok)
    return null;
  const e = await t.json(), n = Array.isArray(e.tiles) ? e.tiles[0] : void 0;
  return typeof n == "string" && n.includes("{z}") ? (Lt = n, Qt = Date.now(), n) : null;
}
function wt(s, t, e) {
  const n = 2 ** e, i = (s + 180) / 360 * n, r = t * k, o = (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n;
  return { x: i, y: o };
}
function $e(s, t, e, n, i, r) {
  const o = 2 ** r, a = s + e / i, c = t + n / i;
  return {
    lon: a / o * 360 - 180,
    lat: Math.atan(Math.sinh(Math.PI * (1 - 2 * c / o))) * 180 / Math.PI
  };
}
function Dn(s) {
  const t = s.render_height;
  return typeof t == "number" && Number.isFinite(t) && t > 0 ? t : null;
}
function Fn(s, t) {
  let e = 0, n = 0;
  for (const [i, r] of s)
    e += i, n += r;
  return e /= s.length, n /= s.length, e >= 0 && e < t && n >= 0 && n < t;
}
function On(s) {
  let t = 0;
  for (let e = 0; e < s.length; e++) {
    const n = (e + 1) % s.length;
    t += s[e][0] * s[n][1] - s[n][0] * s[e][1];
  }
  return t;
}
async function Hn(s, t, e, n) {
  const i = await Ne(n);
  if (!i)
    return null;
  const r = Pe, o = G * Math.cos(s * k), a = e / G, c = e / o, l = wt(t - c, s + a, r), g = wt(t + c, s - a, r), f = Math.floor(l.x), d = Math.floor(g.x), m = Math.floor(l.y), p = Math.floor(g.y), x = [];
  let w = !1;
  for (let h = f; h <= d; h++)
    for (let u = m; u <= p; u++) {
      const _ = i.replace("{z}", String(r)).replace("{x}", String(h)).replace("{y}", String(u));
      try {
        const y = await Bt(_, n);
        if (!y.ok)
          throw new Error(String(y.status));
        const S = new Uint8Array(await y.arrayBuffer()), M = He(S).find((b) => b.name === "building");
        if (w = !0, M)
          for (const b of M.features) {
            const E = Dn(b.tags);
            for (const v of b.rings)
              v.length < 3 || On(v) <= 0 || Fn(v, M.extent) && x.push({
                lonLat: v.map(([R, A]) => {
                  const L = $e(h, u, R, A, M.extent, r);
                  return [L.lon, L.lat];
                }),
                heightM: E
              });
          }
      } catch (y) {
        if (y?.name === "AbortError" && n?.aborted)
          throw y;
      }
    }
  return w ? x : null;
}
const Nn = /* @__PURE__ */ new Set([
  "water",
  "waterway",
  "landcover",
  "landuse",
  "park",
  "transportation",
  "aeroway",
  "boundary",
  "building"
]);
async function $n(s, t, e, n) {
  const i = await Ne(n);
  if (!i)
    return null;
  const r = Pe, o = G * Math.cos(s * k), a = e / G, c = e / o, l = wt(t - c, s + a, r), g = wt(t + c, s - a, r), f = Math.floor(l.x), d = Math.floor(g.x), m = Math.floor(l.y), p = Math.floor(g.y), x = [];
  let w = !1;
  for (let h = f; h <= d; h++)
    for (let u = m; u <= p; u++) {
      const _ = i.replace("{z}", String(r)).replace("{x}", String(h)).replace("{y}", String(u));
      try {
        const y = await Bt(_, n);
        if (!y.ok)
          throw new Error(String(y.status));
        const S = new Uint8Array(await y.arrayBuffer());
        w = !0;
        for (const M of He(S))
          if (Nn.has(M.name))
            for (const b of M.features) {
              if (b.type === 1)
                continue;
              const E = b.type === 2, v = E ? 2 : 3, R = b.rings.filter((A) => A.length >= v).map((A) => A.map(([L, T]) => {
                const F = $e(h, u, L, T, M.extent, r);
                return [F.lon, F.lat];
              }));
              R.length && x.push({ layer: M.name, cls: String(b.tags.class ?? ""), line: E, lonLat: R });
            }
      } catch (y) {
        y?.name === "AbortError" && n?.aborted;
      }
    }
  return w ? x : null;
}
const U = (s, t) => parseInt(s.slice(t, t + 2), 16);
function D(s, t, e) {
  let n = "#";
  for (let i = 1; i < 7; i += 2) {
    const r = U(s, i);
    n += Math.round(r + (U(t, i) - r) * e).toString(16).padStart(2, "0");
  }
  return n;
}
const Be = [
  "land",
  "water",
  "wood",
  "grass",
  "sand",
  "wetland",
  "ice",
  "landuse",
  "roadMajor",
  "roadMinor",
  "roadCasing",
  "path",
  "rail",
  "building",
  "boundary"
];
function te(s) {
  return s ? {
    land: "#2a2f3a",
    water: "#33445f",
    wood: "#2c3730",
    grass: "#313d33",
    sand: "#3a3730",
    wetland: "#2d3838",
    ice: "#39404a",
    landuse: "#2e3340",
    roadMajor: "#454c5e",
    roadMinor: "#3a4152",
    roadCasing: "#20242e",
    path: "#3c4354",
    rail: "#4a5060",
    building: "#333a48",
    boundary: "#5a4a63"
  } : {
    land: "#f3f0e9",
    water: "#a3c9ef",
    wood: "#c6d8b4",
    grass: "#d7e7c4",
    sand: "#e9e1c9",
    wetland: "#d2dec9",
    ice: "#e7eef1",
    landuse: "#ece7dd",
    roadMajor: "#ffffff",
    roadMinor: "#ffffff",
    roadCasing: "#cbc3b2",
    path: "#e2d4b6",
    rail: "#b6b6bf",
    building: "#e2dacd",
    boundary: "#c1a3c1"
  };
}
const ee = {
  motorway: 16,
  trunk: 14,
  primary: 12,
  secondary: 10,
  tertiary: 8,
  minor: 6,
  residential: 6,
  unclassified: 6,
  living_street: 5,
  pedestrian: 5,
  service: 4,
  track: 3,
  path: 2,
  footway: 2,
  cycleway: 2,
  steps: 2
}, Bn = 1.4, nt = 0.4;
function jn(s) {
  return /wood|forest|tree/.test(s) ? "wood" : /sand|beach|dune/.test(s) ? "sand" : /wetland|marsh|mangrove|bog|swamp/.test(s) ? "wetland" : /ice|glacier|snow/.test(s) ? "ice" : "grass";
}
function Gn(s) {
  return /wood|forest/.test(s) ? "wood" : /park|pitch|playground|recreation|golf|garden|grass|meadow|cemetery|farm|orchard|vineyard/.test(s) ? "grass" : "landuse";
}
function ne(s, t, e) {
  for (const n of t.lonLat) {
    const [i, r] = e(n[0][0], n[0][1]);
    s.moveTo(i, r);
    for (let o = 1; o < n.length; o++) {
      const [a, c] = e(n[o][0], n[o][1]);
      s.lineTo(a, c);
    }
    t.line || s.closePath();
  }
}
function Un(s, t) {
  const e = D(s, "#0e1420", 0.62), n = D(s, "#2a2445", 0.45), i = D(s, "#7a3f1e", 0.28), r = D(s, "#fff2d8", 0.16);
  return t < -8 ? e : t < 0 ? D(e, n, (t + 8) / 8) : t < 6 ? D(n, i, t / 6) : t < 25 ? D(i, r, (t - 6) / 19) : r;
}
function Wn(s, t) {
  const e = {};
  for (const n of Be)
    e[n] = Un(s[n], t);
  return e;
}
function Yn(s, t, e, n, i, r, o) {
  const a = Wn(r.palette, o), c = (p) => r.hidden.has(p);
  s.clearRect(0, 0, t, t), c("land") || (s.fillStyle = a.land, s.fillRect(0, 0, t, t)), s.lineJoin = "round", s.lineCap = "round";
  const l = (p, x) => {
    const w = new Path2D();
    ne(w, p, n), s.fillStyle = x, s.fill(w, "evenodd");
  }, g = (p, x, w) => {
    const h = new Path2D();
    ne(h, p, n), s.strokeStyle = x, s.lineWidth = w, s.stroke(h);
  };
  for (const p of e) {
    if (p.line || p.layer !== "landcover")
      continue;
    const x = jn(p.cls);
    c(x) || l(p, a[x]);
  }
  for (const p of e) {
    if (p.line || p.layer !== "landuse")
      continue;
    const x = Gn(p.cls);
    c(x) || l(p, a[x]);
  }
  if (!c("grass"))
    for (const p of e)
      !p.line && p.layer === "park" && l(p, a.grass);
  if (!c("roadCasing"))
    for (const p of e)
      !p.line && p.layer === "aeroway" && l(p, a.roadCasing);
  if (!c("water")) {
    for (const p of e)
      !p.line && p.layer === "water" && l(p, a.water);
    for (const p of e) {
      if (!p.line || p.layer !== "waterway")
        continue;
      const x = (p.cls === "stream" || p.cls === "ditch" || p.cls === "drain" ? 1.4 : 3) * i * nt;
      g(p, a.water, Math.max(1, x));
    }
  }
  const f = e.filter((p) => p.line && p.layer === "transportation" && p.cls !== "rail" && !/^path|footway|cycleway|steps|track/.test(p.cls)), d = (p) => ee[p] ?? 6;
  f.sort((p, x) => d(p.cls) - d(x.cls));
  const m = (p) => (ee[p] ?? 6) * i * nt;
  if (!c("roadCasing"))
    for (const p of f)
      g(p, a.roadCasing, m(p.cls) + Bn * i * nt);
  for (const p of f) {
    const x = d(p.cls) >= 8 ? "roadMajor" : "roadMinor";
    c(x) || g(p, a[x], m(p.cls));
  }
  if (s.setLineDash([Math.max(2, i), Math.max(2, i)]), !c("path"))
    for (const p of e)
      !p.line || p.layer !== "transportation" || !/^path|footway|cycleway|steps|track/.test(p.cls) || g(p, a.path, Math.max(1, 2 * i * nt));
  if (!c("rail"))
    for (const p of e)
      !p.line || p.layer !== "transportation" || p.cls !== "rail" || g(p, a.rail, Math.max(1, 3 * i * nt));
  if (s.setLineDash([]), !c("building"))
    for (const p of e)
      !p.line && p.layer === "building" && l(p, a.building);
  if (!c("boundary")) {
    s.setLineDash([Math.max(3, 2 * i), Math.max(3, 2 * i)]);
    for (const p of e)
      !p.line || p.layer !== "boundary" || g(p, a.boundary, Math.max(1, 1.2 * i * nt));
    s.setLineDash([]);
  }
}
async function zn(s, t, e, n, i) {
  const r = De, [o, a] = Zt(t, s, r), c = xn, l = Math.floor(o) - c, g = Math.floor(a) - c, d = (2 * c + 1) * it, m = (o - l) * it, p = (a - g) * it, x = Oe(s, r), w = d / 2 / x * 1.15, h = await $n(s, t, w, i) ?? [], u = document.createElement("canvas");
  u.width = d, u.height = d, u.className = "ground";
  const _ = u.getContext("2d"), y = (b, E) => {
    const [v, R] = Zt(b, E, r);
    return [(v - l) * it, (R - g) * it];
  }, S = (b, E) => {
    _ && Yn(_, d, h, y, x, b, E);
  };
  S(e, n);
  const M = document.createElement("div");
  return M.className = "ground-fade", M.style.width = `${d}px`, M.style.height = `${d}px`, { ground: { el: u, fade: M, homeX: m, homeY: p, size: d }, repaint: S };
}
var Xn = typeof globalThis < "u" ? globalThis : typeof window < "u" ? window : typeof global < "u" ? global : typeof self < "u" ? self : {}, je = { exports: {} };
(function(s, t) {
  (function(e, n) {
    s.exports = n();
  })(Xn, function() {
    class e {
      constructor(h, u) {
        this.next = null, this.key = h, this.data = u, this.left = null, this.right = null;
      }
    }
    function n(w, h) {
      return w > h ? 1 : w < h ? -1 : 0;
    }
    function i(w, h, u) {
      const _ = new e(null, null);
      let y = _, S = _;
      for (; ; ) {
        const M = u(w, h.key);
        if (M < 0) {
          if (h.left === null) break;
          if (u(w, h.left.key) < 0) {
            const b = h.left;
            if (h.left = b.right, b.right = h, h = b, h.left === null) break;
          }
          S.left = h, S = h, h = h.left;
        } else if (M > 0) {
          if (h.right === null) break;
          if (u(w, h.right.key) > 0) {
            const b = h.right;
            if (h.right = b.left, b.left = h, h = b, h.right === null) break;
          }
          y.right = h, y = h, h = h.right;
        } else break;
      }
      return y.right = h.left, S.left = h.right, h.left = _.right, h.right = _.left, h;
    }
    function r(w, h, u, _) {
      const y = new e(w, h);
      if (u === null) return y.left = y.right = null, y;
      u = i(w, u, _);
      const S = _(w, u.key);
      return S < 0 ? (y.left = u.left, y.right = u, u.left = null) : S >= 0 && (y.right = u.right, y.left = u, u.right = null), y;
    }
    function o(w, h, u) {
      let _ = null, y = null;
      if (h) {
        h = i(w, h, u);
        const S = u(h.key, w);
        S === 0 ? (_ = h.left, y = h.right) : S < 0 ? (y = h.right, h.right = null, _ = h) : (_ = h.left, h.left = null, y = h);
      }
      return { left: _, right: y };
    }
    function a(w, h, u) {
      return h === null ? w : (w === null || (h = i(w.key, h, u), h.left = w), h);
    }
    function c(w, h, u, _, y) {
      if (w) {
        _(`${h}${u ? "└── " : "├── "}${y(w)}
`);
        const S = h + (u ? "    " : "│   ");
        w.left && c(w.left, S, !1, _, y), w.right && c(w.right, S, !0, _, y);
      }
    }
    class l {
      constructor(h = n) {
        this._root = null, this._size = 0, this._comparator = h;
      }
      insert(h, u) {
        return this._size++, this._root = r(h, u, this._root, this._comparator);
      }
      add(h, u) {
        const _ = new e(h, u);
        this._root === null && (_.left = _.right = null, this._size++, this._root = _);
        const y = this._comparator, S = i(h, this._root, y), M = y(h, S.key);
        return M === 0 ? this._root = S : (M < 0 ? (_.left = S.left, _.right = S, S.left = null) : M > 0 && (_.right = S.right, _.left = S, S.right = null), this._size++, this._root = _), this._root;
      }
      remove(h) {
        this._root = this._remove(h, this._root, this._comparator);
      }
      _remove(h, u, _) {
        let y;
        return u === null ? null : (u = i(h, u, _), _(h, u.key) === 0 ? (u.left === null ? y = u.right : (y = i(h, u.left, _), y.right = u.right), this._size--, y) : u);
      }
      pop() {
        let h = this._root;
        if (h) {
          for (; h.left; ) h = h.left;
          return this._root = i(h.key, this._root, this._comparator), this._root = this._remove(h.key, this._root, this._comparator), { key: h.key, data: h.data };
        }
        return null;
      }
      findStatic(h) {
        let u = this._root;
        const _ = this._comparator;
        for (; u; ) {
          const y = _(h, u.key);
          if (y === 0) return u;
          y < 0 ? u = u.left : u = u.right;
        }
        return null;
      }
      find(h) {
        return this._root && (this._root = i(h, this._root, this._comparator), this._comparator(h, this._root.key) !== 0) ? null : this._root;
      }
      contains(h) {
        let u = this._root;
        const _ = this._comparator;
        for (; u; ) {
          const y = _(h, u.key);
          if (y === 0) return !0;
          y < 0 ? u = u.left : u = u.right;
        }
        return !1;
      }
      forEach(h, u) {
        let _ = this._root;
        const y = [];
        let S = !1;
        for (; !S; ) _ !== null ? (y.push(_), _ = _.left) : y.length !== 0 ? (_ = y.pop(), h.call(u, _), _ = _.right) : S = !0;
        return this;
      }
      range(h, u, _, y) {
        const S = [], M = this._comparator;
        let b = this._root, E;
        for (; S.length !== 0 || b; ) if (b) S.push(b), b = b.left;
        else {
          if (b = S.pop(), E = M(b.key, u), E > 0) break;
          if (M(b.key, h) >= 0 && _.call(y, b)) return this;
          b = b.right;
        }
        return this;
      }
      keys() {
        const h = [];
        return this.forEach(({ key: u }) => {
          h.push(u);
        }), h;
      }
      values() {
        const h = [];
        return this.forEach(({ data: u }) => {
          h.push(u);
        }), h;
      }
      min() {
        return this._root ? this.minNode(this._root).key : null;
      }
      max() {
        return this._root ? this.maxNode(this._root).key : null;
      }
      minNode(h = this._root) {
        if (h) for (; h.left; ) h = h.left;
        return h;
      }
      maxNode(h = this._root) {
        if (h) for (; h.right; ) h = h.right;
        return h;
      }
      at(h) {
        let u = this._root, _ = !1, y = 0;
        const S = [];
        for (; !_; ) if (u) S.push(u), u = u.left;
        else if (S.length > 0) {
          if (u = S.pop(), y === h) return u;
          y++, u = u.right;
        } else _ = !0;
        return null;
      }
      next(h) {
        let u = this._root, _ = null;
        if (h.right) {
          for (_ = h.right; _.left; ) _ = _.left;
          return _;
        }
        const y = this._comparator;
        for (; u; ) {
          const S = y(h.key, u.key);
          if (S === 0) break;
          S < 0 ? (_ = u, u = u.left) : u = u.right;
        }
        return _;
      }
      prev(h) {
        let u = this._root, _ = null;
        if (h.left !== null) {
          for (_ = h.left; _.right; ) _ = _.right;
          return _;
        }
        const y = this._comparator;
        for (; u; ) {
          const S = y(h.key, u.key);
          if (S === 0) break;
          S < 0 ? u = u.left : (_ = u, u = u.right);
        }
        return _;
      }
      clear() {
        return this._root = null, this._size = 0, this;
      }
      toList() {
        return d(this._root);
      }
      load(h, u = [], _ = !1) {
        let y = h.length;
        const S = this._comparator;
        if (_ && x(h, u, 0, y - 1, S), this._root === null) this._root = g(h, u, 0, y), this._size = y;
        else {
          const M = p(this.toList(), f(h, u), S);
          y = this._size + y, this._root = m({ head: M }, 0, y);
        }
        return this;
      }
      isEmpty() {
        return this._root === null;
      }
      get size() {
        return this._size;
      }
      get root() {
        return this._root;
      }
      toString(h = (u) => String(u.key)) {
        const u = [];
        return c(this._root, "", !0, (_) => u.push(_), h), u.join("");
      }
      update(h, u, _) {
        const y = this._comparator;
        let { left: S, right: M } = o(h, this._root, y);
        y(h, u) < 0 ? M = r(u, _, M, y) : S = r(u, _, S, y), this._root = a(S, M, y);
      }
      split(h) {
        return o(h, this._root, this._comparator);
      }
      *[Symbol.iterator]() {
        let h = this._root;
        const u = [];
        let _ = !1;
        for (; !_; ) h !== null ? (u.push(h), h = h.left) : u.length !== 0 ? (h = u.pop(), yield h, h = h.right) : _ = !0;
      }
    }
    function g(w, h, u, _) {
      const y = _ - u;
      if (y > 0) {
        const S = u + Math.floor(y / 2), M = w[S], b = h[S], E = new e(M, b);
        return E.left = g(w, h, u, S), E.right = g(w, h, S + 1, _), E;
      }
      return null;
    }
    function f(w, h) {
      const u = new e(null, null);
      let _ = u;
      for (let y = 0; y < w.length; y++) _ = _.next = new e(w[y], h[y]);
      return _.next = null, u.next;
    }
    function d(w) {
      let h = w;
      const u = [];
      let _ = !1;
      const y = new e(null, null);
      let S = y;
      for (; !_; ) h ? (u.push(h), h = h.left) : u.length > 0 ? (h = S = S.next = u.pop(), h = h.right) : _ = !0;
      return S.next = null, y.next;
    }
    function m(w, h, u) {
      const _ = u - h;
      if (_ > 0) {
        const y = h + Math.floor(_ / 2), S = m(w, h, y), M = w.head;
        return M.left = S, w.head = w.head.next, M.right = m(w, y + 1, u), M;
      }
      return null;
    }
    function p(w, h, u) {
      const _ = new e(null, null);
      let y = _, S = w, M = h;
      for (; S !== null && M !== null; ) u(S.key, M.key) < 0 ? (y.next = S, S = S.next) : (y.next = M, M = M.next), y = y.next;
      return S !== null ? y.next = S : M !== null && (y.next = M), _.next;
    }
    function x(w, h, u, _, y) {
      if (u >= _) return;
      const S = w[u + _ >> 1];
      let M = u - 1, b = _ + 1;
      for (; ; ) {
        do
          M++;
        while (y(w[M], S) < 0);
        do
          b--;
        while (y(w[b], S) > 0);
        if (M >= b) break;
        let E = w[M];
        w[M] = w[b], w[b] = E, E = h[M], h[M] = h[b], h[b] = E;
      }
      x(w, h, u, b, y), x(w, h, b + 1, _, y);
    }
    return l;
  });
})(je);
var Kn = je.exports, Vn = Kn;
function qn(s) {
  return s && typeof s == "object" && "default" in s ? s : { default: s };
}
var jt = /* @__PURE__ */ qn(Vn);
const lt = (s, t) => s.ll.x <= t.x && t.x <= s.ur.x && s.ll.y <= t.y && t.y <= s.ur.y, Ht = (s, t) => {
  if (t.ur.x < s.ll.x || s.ur.x < t.ll.x || t.ur.y < s.ll.y || s.ur.y < t.ll.y) return null;
  const e = s.ll.x < t.ll.x ? t.ll.x : s.ll.x, n = s.ur.x < t.ur.x ? s.ur.x : t.ur.x, i = s.ll.y < t.ll.y ? t.ll.y : s.ll.y, r = s.ur.y < t.ur.y ? s.ur.y : t.ur.y;
  return {
    ll: {
      x: e,
      y: i
    },
    ur: {
      x: n,
      y: r
    }
  };
};
let J = Number.EPSILON;
J === void 0 && (J = Math.pow(2, -52));
const Zn = J * J, se = (s, t) => {
  if (-J < s && s < J && -J < t && t < J)
    return 0;
  const e = s - t;
  return e * e < Zn * s * t ? 0 : s < t ? -1 : 1;
};
class Jn {
  constructor() {
    this.reset();
  }
  reset() {
    this.xRounder = new ie(), this.yRounder = new ie();
  }
  round(t, e) {
    return {
      x: this.xRounder.round(t),
      y: this.yRounder.round(e)
    };
  }
}
class ie {
  constructor() {
    this.tree = new jt.default(), this.round(0);
  }
  // Note: this can rounds input values backwards or forwards.
  //       You might ask, why not restrict this to just rounding
  //       forwards? Wouldn't that allow left endpoints to always
  //       remain left endpoints during splitting (never change to
  //       right). No - it wouldn't, because we snap intersections
  //       to endpoints (to establish independence from the segment
  //       angle for t-intersections).
  round(t) {
    const e = this.tree.add(t), n = this.tree.prev(e);
    if (n !== null && se(e.key, n.key) === 0)
      return this.tree.remove(t), n.key;
    const i = this.tree.next(e);
    return i !== null && se(e.key, i.key) === 0 ? (this.tree.remove(t), i.key) : t;
  }
}
const dt = new Jn(), z = 11102230246251565e-32, H = 134217729, Qn = (3 + 8 * z) * z;
function It(s, t, e, n, i) {
  let r, o, a, c, l = t[0], g = n[0], f = 0, d = 0;
  g > l == g > -l ? (r = l, l = t[++f]) : (r = g, g = n[++d]);
  let m = 0;
  if (f < s && d < e)
    for (g > l == g > -l ? (o = l + r, a = r - (o - l), l = t[++f]) : (o = g + r, a = r - (o - g), g = n[++d]), r = o, a !== 0 && (i[m++] = a); f < s && d < e; )
      g > l == g > -l ? (o = r + l, c = o - r, a = r - (o - c) + (l - c), l = t[++f]) : (o = r + g, c = o - r, a = r - (o - c) + (g - c), g = n[++d]), r = o, a !== 0 && (i[m++] = a);
  for (; f < s; )
    o = r + l, c = o - r, a = r - (o - c) + (l - c), l = t[++f], r = o, a !== 0 && (i[m++] = a);
  for (; d < e; )
    o = r + g, c = o - r, a = r - (o - c) + (g - c), g = n[++d], r = o, a !== 0 && (i[m++] = a);
  return (r !== 0 || m === 0) && (i[m++] = r), m;
}
function ts(s, t) {
  let e = t[0];
  for (let n = 1; n < s; n++) e += t[n];
  return e;
}
function pt(s) {
  return new Float64Array(s);
}
const es = (3 + 16 * z) * z, ns = (2 + 12 * z) * z, ss = (9 + 64 * z) * z * z, st = pt(4), re = pt(8), oe = pt(12), ae = pt(16), $ = pt(4);
function is(s, t, e, n, i, r, o) {
  let a, c, l, g, f, d, m, p, x, w, h, u, _, y, S, M, b, E;
  const v = s - i, R = e - i, A = t - r, L = n - r;
  y = v * L, d = H * v, m = d - (d - v), p = v - m, d = H * L, x = d - (d - L), w = L - x, S = p * w - (y - m * x - p * x - m * w), M = A * R, d = H * A, m = d - (d - A), p = A - m, d = H * R, x = d - (d - R), w = R - x, b = p * w - (M - m * x - p * x - m * w), h = S - b, f = S - h, st[0] = S - (h + f) + (f - b), u = y + h, f = u - y, _ = y - (u - f) + (h - f), h = _ - M, f = _ - h, st[1] = _ - (h + f) + (f - M), E = u + h, f = E - u, st[2] = u - (E - f) + (h - f), st[3] = E;
  let T = ts(4, st), F = ns * o;
  if (T >= F || -T >= F || (f = s - v, a = s - (v + f) + (f - i), f = e - R, l = e - (R + f) + (f - i), f = t - A, c = t - (A + f) + (f - r), f = n - L, g = n - (L + f) + (f - r), a === 0 && c === 0 && l === 0 && g === 0) || (F = ss * o + Qn * Math.abs(T), T += v * g + L * a - (A * l + R * c), T >= F || -T >= F)) return T;
  y = a * L, d = H * a, m = d - (d - a), p = a - m, d = H * L, x = d - (d - L), w = L - x, S = p * w - (y - m * x - p * x - m * w), M = c * R, d = H * c, m = d - (d - c), p = c - m, d = H * R, x = d - (d - R), w = R - x, b = p * w - (M - m * x - p * x - m * w), h = S - b, f = S - h, $[0] = S - (h + f) + (f - b), u = y + h, f = u - y, _ = y - (u - f) + (h - f), h = _ - M, f = _ - h, $[1] = _ - (h + f) + (f - M), E = u + h, f = E - u, $[2] = u - (E - f) + (h - f), $[3] = E;
  const et = It(4, st, 4, $, re);
  y = v * g, d = H * v, m = d - (d - v), p = v - m, d = H * g, x = d - (d - g), w = g - x, S = p * w - (y - m * x - p * x - m * w), M = A * l, d = H * A, m = d - (d - A), p = A - m, d = H * l, x = d - (d - l), w = l - x, b = p * w - (M - m * x - p * x - m * w), h = S - b, f = S - h, $[0] = S - (h + f) + (f - b), u = y + h, f = u - y, _ = y - (u - f) + (h - f), h = _ - M, f = _ - h, $[1] = _ - (h + f) + (f - M), E = u + h, f = E - u, $[2] = u - (E - f) + (h - f), $[3] = E;
  const W = It(et, re, 4, $, oe);
  y = a * g, d = H * a, m = d - (d - a), p = a - m, d = H * g, x = d - (d - g), w = g - x, S = p * w - (y - m * x - p * x - m * w), M = c * l, d = H * c, m = d - (d - c), p = c - m, d = H * l, x = d - (d - l), w = l - x, b = p * w - (M - m * x - p * x - m * w), h = S - b, f = S - h, $[0] = S - (h + f) + (f - b), u = y + h, f = u - y, _ = y - (u - f) + (h - f), h = _ - M, f = _ - h, $[1] = _ - (h + f) + (f - M), E = u + h, f = E - u, $[2] = u - (E - f) + (h - f), $[3] = E;
  const X = It(W, oe, 4, $, ae);
  return ae[X - 1];
}
function rs(s, t, e, n, i, r) {
  const o = (t - r) * (e - i), a = (s - i) * (n - r), c = o - a, l = Math.abs(o + a);
  return Math.abs(c) >= es * l ? c : -is(s, t, e, n, i, r, l);
}
const yt = (s, t) => s.x * t.y - s.y * t.x, Ge = (s, t) => s.x * t.x + s.y * t.y, ce = (s, t, e) => {
  const n = rs(s.x, s.y, t.x, t.y, e.x, e.y);
  return n > 0 ? -1 : n < 0 ? 1 : 0;
}, xt = (s) => Math.sqrt(Ge(s, s)), os = (s, t, e) => {
  const n = {
    x: t.x - s.x,
    y: t.y - s.y
  }, i = {
    x: e.x - s.x,
    y: e.y - s.y
  };
  return yt(i, n) / xt(i) / xt(n);
}, as = (s, t, e) => {
  const n = {
    x: t.x - s.x,
    y: t.y - s.y
  }, i = {
    x: e.x - s.x,
    y: e.y - s.y
  };
  return Ge(i, n) / xt(i) / xt(n);
}, he = (s, t, e) => t.y === 0 ? null : {
  x: s.x + t.x / t.y * (e - s.y),
  y: e
}, le = (s, t, e) => t.x === 0 ? null : {
  x: e,
  y: s.y + t.y / t.x * (e - s.x)
}, cs = (s, t, e, n) => {
  if (t.x === 0) return le(e, n, s.x);
  if (n.x === 0) return le(s, t, e.x);
  if (t.y === 0) return he(e, n, s.y);
  if (n.y === 0) return he(s, t, e.y);
  const i = yt(t, n);
  if (i == 0) return null;
  const r = {
    x: e.x - s.x,
    y: e.y - s.y
  }, o = yt(r, t) / i, a = yt(r, n) / i, c = s.x + a * t.x, l = e.x + o * n.x, g = s.y + a * t.y, f = e.y + o * n.y, d = (c + l) / 2, m = (g + f) / 2;
  return {
    x: d,
    y: m
  };
};
class j {
  // for ordering sweep events in the sweep event queue
  static compare(t, e) {
    const n = j.comparePoints(t.point, e.point);
    return n !== 0 ? n : (t.point !== e.point && t.link(e), t.isLeft !== e.isLeft ? t.isLeft ? 1 : -1 : tt.compare(t.segment, e.segment));
  }
  // for ordering points in sweep line order
  static comparePoints(t, e) {
    return t.x < e.x ? -1 : t.x > e.x ? 1 : t.y < e.y ? -1 : t.y > e.y ? 1 : 0;
  }
  // Warning: 'point' input will be modified and re-used (for performance)
  constructor(t, e) {
    t.events === void 0 ? t.events = [this] : t.events.push(this), this.point = t, this.isLeft = e;
  }
  link(t) {
    if (t.point === this.point)
      throw new Error("Tried to link already linked events");
    const e = t.point.events;
    for (let n = 0, i = e.length; n < i; n++) {
      const r = e[n];
      this.point.events.push(r), r.point = this.point;
    }
    this.checkForConsuming();
  }
  /* Do a pass over our linked events and check to see if any pair
   * of segments match, and should be consumed. */
  checkForConsuming() {
    const t = this.point.events.length;
    for (let e = 0; e < t; e++) {
      const n = this.point.events[e];
      if (n.segment.consumedBy === void 0)
        for (let i = e + 1; i < t; i++) {
          const r = this.point.events[i];
          r.consumedBy === void 0 && n.otherSE.point.events === r.otherSE.point.events && n.segment.consume(r.segment);
        }
    }
  }
  getAvailableLinkedEvents() {
    const t = [];
    for (let e = 0, n = this.point.events.length; e < n; e++) {
      const i = this.point.events[e];
      i !== this && !i.segment.ringOut && i.segment.isInResult() && t.push(i);
    }
    return t;
  }
  /**
   * Returns a comparator function for sorting linked events that will
   * favor the event that will give us the smallest left-side angle.
   * All ring construction starts as low as possible heading to the right,
   * so by always turning left as sharp as possible we'll get polygons
   * without uncessary loops & holes.
   *
   * The comparator function has a compute cache such that it avoids
   * re-computing already-computed values.
   */
  getLeftmostComparator(t) {
    const e = /* @__PURE__ */ new Map(), n = (i) => {
      const r = i.otherSE;
      e.set(i, {
        sine: os(this.point, t.point, r.point),
        cosine: as(this.point, t.point, r.point)
      });
    };
    return (i, r) => {
      e.has(i) || n(i), e.has(r) || n(r);
      const {
        sine: o,
        cosine: a
      } = e.get(i), {
        sine: c,
        cosine: l
      } = e.get(r);
      return o >= 0 && c >= 0 ? a < l ? 1 : a > l ? -1 : 0 : o < 0 && c < 0 ? a < l ? -1 : a > l ? 1 : 0 : c < o ? -1 : c > o ? 1 : 0;
    };
  }
}
let hs = 0;
class tt {
  /* This compare() function is for ordering segments in the sweep
   * line tree, and does so according to the following criteria:
   *
   * Consider the vertical line that lies an infinestimal step to the
   * right of the right-more of the two left endpoints of the input
   * segments. Imagine slowly moving a point up from negative infinity
   * in the increasing y direction. Which of the two segments will that
   * point intersect first? That segment comes 'before' the other one.
   *
   * If neither segment would be intersected by such a line, (if one
   * or more of the segments are vertical) then the line to be considered
   * is directly on the right-more of the two left inputs.
   */
  static compare(t, e) {
    const n = t.leftSE.point.x, i = e.leftSE.point.x, r = t.rightSE.point.x, o = e.rightSE.point.x;
    if (o < n) return 1;
    if (r < i) return -1;
    const a = t.leftSE.point.y, c = e.leftSE.point.y, l = t.rightSE.point.y, g = e.rightSE.point.y;
    if (n < i) {
      if (c < a && c < l) return 1;
      if (c > a && c > l) return -1;
      const f = t.comparePoint(e.leftSE.point);
      if (f < 0) return 1;
      if (f > 0) return -1;
      const d = e.comparePoint(t.rightSE.point);
      return d !== 0 ? d : -1;
    }
    if (n > i) {
      if (a < c && a < g) return -1;
      if (a > c && a > g) return 1;
      const f = e.comparePoint(t.leftSE.point);
      if (f !== 0) return f;
      const d = t.comparePoint(e.rightSE.point);
      return d < 0 ? 1 : d > 0 ? -1 : 1;
    }
    if (a < c) return -1;
    if (a > c) return 1;
    if (r < o) {
      const f = e.comparePoint(t.rightSE.point);
      if (f !== 0) return f;
    }
    if (r > o) {
      const f = t.comparePoint(e.rightSE.point);
      if (f < 0) return 1;
      if (f > 0) return -1;
    }
    if (r !== o) {
      const f = l - a, d = r - n, m = g - c, p = o - i;
      if (f > d && m < p) return 1;
      if (f < d && m > p) return -1;
    }
    return r > o ? 1 : r < o || l < g ? -1 : l > g ? 1 : t.id < e.id ? -1 : t.id > e.id ? 1 : 0;
  }
  /* Warning: a reference to ringWindings input will be stored,
   *  and possibly will be later modified */
  constructor(t, e, n, i) {
    this.id = ++hs, this.leftSE = t, t.segment = this, t.otherSE = e, this.rightSE = e, e.segment = this, e.otherSE = t, this.rings = n, this.windings = i;
  }
  static fromRing(t, e, n) {
    let i, r, o;
    const a = j.comparePoints(t, e);
    if (a < 0)
      i = t, r = e, o = 1;
    else if (a > 0)
      i = e, r = t, o = -1;
    else throw new Error(`Tried to create degenerate segment at [${t.x}, ${t.y}]`);
    const c = new j(i, !0), l = new j(r, !1);
    return new tt(c, l, [n], [o]);
  }
  /* When a segment is split, the rightSE is replaced with a new sweep event */
  replaceRightSE(t) {
    this.rightSE = t, this.rightSE.segment = this, this.rightSE.otherSE = this.leftSE, this.leftSE.otherSE = this.rightSE;
  }
  bbox() {
    const t = this.leftSE.point.y, e = this.rightSE.point.y;
    return {
      ll: {
        x: this.leftSE.point.x,
        y: t < e ? t : e
      },
      ur: {
        x: this.rightSE.point.x,
        y: t > e ? t : e
      }
    };
  }
  /* A vector from the left point to the right */
  vector() {
    return {
      x: this.rightSE.point.x - this.leftSE.point.x,
      y: this.rightSE.point.y - this.leftSE.point.y
    };
  }
  isAnEndpoint(t) {
    return t.x === this.leftSE.point.x && t.y === this.leftSE.point.y || t.x === this.rightSE.point.x && t.y === this.rightSE.point.y;
  }
  /* Compare this segment with a point.
   *
   * A point P is considered to be colinear to a segment if there
   * exists a distance D such that if we travel along the segment
   * from one * endpoint towards the other a distance D, we find
   * ourselves at point P.
   *
   * Return value indicates:
   *
   *   1: point lies above the segment (to the left of vertical)
   *   0: point is colinear to segment
   *  -1: point lies below the segment (to the right of vertical)
   */
  comparePoint(t) {
    if (this.isAnEndpoint(t)) return 0;
    const e = this.leftSE.point, n = this.rightSE.point, i = this.vector();
    if (e.x === n.x)
      return t.x === e.x ? 0 : t.x < e.x ? 1 : -1;
    const r = (t.y - e.y) / i.y, o = e.x + r * i.x;
    if (t.x === o) return 0;
    const a = (t.x - e.x) / i.x, c = e.y + a * i.y;
    return t.y === c ? 0 : t.y < c ? -1 : 1;
  }
  /**
   * Given another segment, returns the first non-trivial intersection
   * between the two segments (in terms of sweep line ordering), if it exists.
   *
   * A 'non-trivial' intersection is one that will cause one or both of the
   * segments to be split(). As such, 'trivial' vs. 'non-trivial' intersection:
   *
   *   * endpoint of segA with endpoint of segB --> trivial
   *   * endpoint of segA with point along segB --> non-trivial
   *   * endpoint of segB with point along segA --> non-trivial
   *   * point along segA with point along segB --> non-trivial
   *
   * If no non-trivial intersection exists, return null
   * Else, return null.
   */
  getIntersection(t) {
    const e = this.bbox(), n = t.bbox(), i = Ht(e, n);
    if (i === null) return null;
    const r = this.leftSE.point, o = this.rightSE.point, a = t.leftSE.point, c = t.rightSE.point, l = lt(e, a) && this.comparePoint(a) === 0, g = lt(n, r) && t.comparePoint(r) === 0, f = lt(e, c) && this.comparePoint(c) === 0, d = lt(n, o) && t.comparePoint(o) === 0;
    if (g && l)
      return d && !f ? o : !d && f ? c : null;
    if (g)
      return f && r.x === c.x && r.y === c.y ? null : r;
    if (l)
      return d && o.x === a.x && o.y === a.y ? null : a;
    if (d && f) return null;
    if (d) return o;
    if (f) return c;
    const m = cs(r, this.vector(), a, t.vector());
    return m === null || !lt(i, m) ? null : dt.round(m.x, m.y);
  }
  /**
   * Split the given segment into multiple segments on the given points.
   *  * Each existing segment will retain its leftSE and a new rightSE will be
   *    generated for it.
   *  * A new segment will be generated which will adopt the original segment's
   *    rightSE, and a new leftSE will be generated for it.
   *  * If there are more than two points given to split on, new segments
   *    in the middle will be generated with new leftSE and rightSE's.
   *  * An array of the newly generated SweepEvents will be returned.
   *
   * Warning: input array of points is modified
   */
  split(t) {
    const e = [], n = t.events !== void 0, i = new j(t, !0), r = new j(t, !1), o = this.rightSE;
    this.replaceRightSE(r), e.push(r), e.push(i);
    const a = new tt(i, o, this.rings.slice(), this.windings.slice());
    return j.comparePoints(a.leftSE.point, a.rightSE.point) > 0 && a.swapEvents(), j.comparePoints(this.leftSE.point, this.rightSE.point) > 0 && this.swapEvents(), n && (i.checkForConsuming(), r.checkForConsuming()), e;
  }
  /* Swap which event is left and right */
  swapEvents() {
    const t = this.rightSE;
    this.rightSE = this.leftSE, this.leftSE = t, this.leftSE.isLeft = !0, this.rightSE.isLeft = !1;
    for (let e = 0, n = this.windings.length; e < n; e++)
      this.windings[e] *= -1;
  }
  /* Consume another segment. We take their rings under our wing
   * and mark them as consumed. Use for perfectly overlapping segments */
  consume(t) {
    let e = this, n = t;
    for (; e.consumedBy; ) e = e.consumedBy;
    for (; n.consumedBy; ) n = n.consumedBy;
    const i = tt.compare(e, n);
    if (i !== 0) {
      if (i > 0) {
        const r = e;
        e = n, n = r;
      }
      if (e.prev === n) {
        const r = e;
        e = n, n = r;
      }
      for (let r = 0, o = n.rings.length; r < o; r++) {
        const a = n.rings[r], c = n.windings[r], l = e.rings.indexOf(a);
        l === -1 ? (e.rings.push(a), e.windings.push(c)) : e.windings[l] += c;
      }
      n.rings = null, n.windings = null, n.consumedBy = e, n.leftSE.consumedBy = e.leftSE, n.rightSE.consumedBy = e.rightSE;
    }
  }
  /* The first segment previous segment chain that is in the result */
  prevInResult() {
    return this._prevInResult !== void 0 ? this._prevInResult : (this.prev ? this.prev.isInResult() ? this._prevInResult = this.prev : this._prevInResult = this.prev.prevInResult() : this._prevInResult = null, this._prevInResult);
  }
  beforeState() {
    if (this._beforeState !== void 0) return this._beforeState;
    if (!this.prev) this._beforeState = {
      rings: [],
      windings: [],
      multiPolys: []
    };
    else {
      const t = this.prev.consumedBy || this.prev;
      this._beforeState = t.afterState();
    }
    return this._beforeState;
  }
  afterState() {
    if (this._afterState !== void 0) return this._afterState;
    const t = this.beforeState();
    this._afterState = {
      rings: t.rings.slice(0),
      windings: t.windings.slice(0),
      multiPolys: []
    };
    const e = this._afterState.rings, n = this._afterState.windings, i = this._afterState.multiPolys;
    for (let a = 0, c = this.rings.length; a < c; a++) {
      const l = this.rings[a], g = this.windings[a], f = e.indexOf(l);
      f === -1 ? (e.push(l), n.push(g)) : n[f] += g;
    }
    const r = [], o = [];
    for (let a = 0, c = e.length; a < c; a++) {
      if (n[a] === 0) continue;
      const l = e[a], g = l.poly;
      if (o.indexOf(g) === -1)
        if (l.isExterior) r.push(g);
        else {
          o.indexOf(g) === -1 && o.push(g);
          const f = r.indexOf(l.poly);
          f !== -1 && r.splice(f, 1);
        }
    }
    for (let a = 0, c = r.length; a < c; a++) {
      const l = r[a].multiPoly;
      i.indexOf(l) === -1 && i.push(l);
    }
    return this._afterState;
  }
  /* Is this segment part of the final result? */
  isInResult() {
    if (this.consumedBy) return !1;
    if (this._isInResult !== void 0) return this._isInResult;
    const t = this.beforeState().multiPolys, e = this.afterState().multiPolys;
    switch (Q.type) {
      case "union": {
        const n = t.length === 0, i = e.length === 0;
        this._isInResult = n !== i;
        break;
      }
      case "intersection": {
        let n, i;
        t.length < e.length ? (n = t.length, i = e.length) : (n = e.length, i = t.length), this._isInResult = i === Q.numMultiPolys && n < i;
        break;
      }
      case "xor": {
        const n = Math.abs(t.length - e.length);
        this._isInResult = n % 2 === 1;
        break;
      }
      case "difference": {
        const n = (i) => i.length === 1 && i[0].isSubject;
        this._isInResult = n(t) !== n(e);
        break;
      }
      default:
        throw new Error(`Unrecognized operation type found ${Q.type}`);
    }
    return this._isInResult;
  }
}
class ue {
  constructor(t, e, n) {
    if (!Array.isArray(t) || t.length === 0)
      throw new Error("Input geometry is not a valid Polygon or MultiPolygon");
    if (this.poly = e, this.isExterior = n, this.segments = [], typeof t[0][0] != "number" || typeof t[0][1] != "number")
      throw new Error("Input geometry is not a valid Polygon or MultiPolygon");
    const i = dt.round(t[0][0], t[0][1]);
    this.bbox = {
      ll: {
        x: i.x,
        y: i.y
      },
      ur: {
        x: i.x,
        y: i.y
      }
    };
    let r = i;
    for (let o = 1, a = t.length; o < a; o++) {
      if (typeof t[o][0] != "number" || typeof t[o][1] != "number")
        throw new Error("Input geometry is not a valid Polygon or MultiPolygon");
      let c = dt.round(t[o][0], t[o][1]);
      c.x === r.x && c.y === r.y || (this.segments.push(tt.fromRing(r, c, this)), c.x < this.bbox.ll.x && (this.bbox.ll.x = c.x), c.y < this.bbox.ll.y && (this.bbox.ll.y = c.y), c.x > this.bbox.ur.x && (this.bbox.ur.x = c.x), c.y > this.bbox.ur.y && (this.bbox.ur.y = c.y), r = c);
    }
    (i.x !== r.x || i.y !== r.y) && this.segments.push(tt.fromRing(r, i, this));
  }
  getSweepEvents() {
    const t = [];
    for (let e = 0, n = this.segments.length; e < n; e++) {
      const i = this.segments[e];
      t.push(i.leftSE), t.push(i.rightSE);
    }
    return t;
  }
}
class ls {
  constructor(t, e) {
    if (!Array.isArray(t))
      throw new Error("Input geometry is not a valid Polygon or MultiPolygon");
    this.exteriorRing = new ue(t[0], this, !0), this.bbox = {
      ll: {
        x: this.exteriorRing.bbox.ll.x,
        y: this.exteriorRing.bbox.ll.y
      },
      ur: {
        x: this.exteriorRing.bbox.ur.x,
        y: this.exteriorRing.bbox.ur.y
      }
    }, this.interiorRings = [];
    for (let n = 1, i = t.length; n < i; n++) {
      const r = new ue(t[n], this, !1);
      r.bbox.ll.x < this.bbox.ll.x && (this.bbox.ll.x = r.bbox.ll.x), r.bbox.ll.y < this.bbox.ll.y && (this.bbox.ll.y = r.bbox.ll.y), r.bbox.ur.x > this.bbox.ur.x && (this.bbox.ur.x = r.bbox.ur.x), r.bbox.ur.y > this.bbox.ur.y && (this.bbox.ur.y = r.bbox.ur.y), this.interiorRings.push(r);
    }
    this.multiPoly = e;
  }
  getSweepEvents() {
    const t = this.exteriorRing.getSweepEvents();
    for (let e = 0, n = this.interiorRings.length; e < n; e++) {
      const i = this.interiorRings[e].getSweepEvents();
      for (let r = 0, o = i.length; r < o; r++)
        t.push(i[r]);
    }
    return t;
  }
}
class fe {
  constructor(t, e) {
    if (!Array.isArray(t))
      throw new Error("Input geometry is not a valid Polygon or MultiPolygon");
    try {
      typeof t[0][0][0] == "number" && (t = [t]);
    } catch {
    }
    this.polys = [], this.bbox = {
      ll: {
        x: Number.POSITIVE_INFINITY,
        y: Number.POSITIVE_INFINITY
      },
      ur: {
        x: Number.NEGATIVE_INFINITY,
        y: Number.NEGATIVE_INFINITY
      }
    };
    for (let n = 0, i = t.length; n < i; n++) {
      const r = new ls(t[n], this);
      r.bbox.ll.x < this.bbox.ll.x && (this.bbox.ll.x = r.bbox.ll.x), r.bbox.ll.y < this.bbox.ll.y && (this.bbox.ll.y = r.bbox.ll.y), r.bbox.ur.x > this.bbox.ur.x && (this.bbox.ur.x = r.bbox.ur.x), r.bbox.ur.y > this.bbox.ur.y && (this.bbox.ur.y = r.bbox.ur.y), this.polys.push(r);
    }
    this.isSubject = e;
  }
  getSweepEvents() {
    const t = [];
    for (let e = 0, n = this.polys.length; e < n; e++) {
      const i = this.polys[e].getSweepEvents();
      for (let r = 0, o = i.length; r < o; r++)
        t.push(i[r]);
    }
    return t;
  }
}
class St {
  /* Given the segments from the sweep line pass, compute & return a series
   * of closed rings from all the segments marked to be part of the result */
  static factory(t) {
    const e = [];
    for (let n = 0, i = t.length; n < i; n++) {
      const r = t[n];
      if (!r.isInResult() || r.ringOut) continue;
      let o = null, a = r.leftSE, c = r.rightSE;
      const l = [a], g = a.point, f = [];
      for (; o = a, a = c, l.push(a), a.point !== g; )
        for (; ; ) {
          const d = a.getAvailableLinkedEvents();
          if (d.length === 0) {
            const x = l[0].point, w = l[l.length - 1].point;
            throw new Error(`Unable to complete output ring starting at [${x.x}, ${x.y}]. Last matching segment found ends at [${w.x}, ${w.y}].`);
          }
          if (d.length === 1) {
            c = d[0].otherSE;
            break;
          }
          let m = null;
          for (let x = 0, w = f.length; x < w; x++)
            if (f[x].point === a.point) {
              m = x;
              break;
            }
          if (m !== null) {
            const x = f.splice(m)[0], w = l.splice(x.index);
            w.unshift(w[0].otherSE), e.push(new St(w.reverse()));
            continue;
          }
          f.push({
            index: l.length,
            point: a.point
          });
          const p = a.getLeftmostComparator(o);
          c = d.sort(p)[0].otherSE;
          break;
        }
      e.push(new St(l));
    }
    return e;
  }
  constructor(t) {
    this.events = t;
    for (let e = 0, n = t.length; e < n; e++)
      t[e].segment.ringOut = this;
    this.poly = null;
  }
  getGeom() {
    let t = this.events[0].point;
    const e = [t];
    for (let l = 1, g = this.events.length - 1; l < g; l++) {
      const f = this.events[l].point, d = this.events[l + 1].point;
      ce(f, t, d) !== 0 && (e.push(f), t = f);
    }
    if (e.length === 1) return null;
    const n = e[0], i = e[1];
    ce(n, t, i) === 0 && e.shift(), e.push(e[0]);
    const r = this.isExteriorRing() ? 1 : -1, o = this.isExteriorRing() ? 0 : e.length - 1, a = this.isExteriorRing() ? e.length : -1, c = [];
    for (let l = o; l != a; l += r) c.push([e[l].x, e[l].y]);
    return c;
  }
  isExteriorRing() {
    if (this._isExteriorRing === void 0) {
      const t = this.enclosingRing();
      this._isExteriorRing = t ? !t.isExteriorRing() : !0;
    }
    return this._isExteriorRing;
  }
  enclosingRing() {
    return this._enclosingRing === void 0 && (this._enclosingRing = this._calcEnclosingRing()), this._enclosingRing;
  }
  /* Returns the ring that encloses this one, if any */
  _calcEnclosingRing() {
    let t = this.events[0];
    for (let i = 1, r = this.events.length; i < r; i++) {
      const o = this.events[i];
      j.compare(t, o) > 0 && (t = o);
    }
    let e = t.segment.prevInResult(), n = e ? e.prevInResult() : null;
    for (; ; ) {
      if (!e) return null;
      if (!n) return e.ringOut;
      if (n.ringOut !== e.ringOut)
        return n.ringOut.enclosingRing() !== e.ringOut ? e.ringOut : e.ringOut.enclosingRing();
      e = n.prevInResult(), n = e ? e.prevInResult() : null;
    }
  }
}
class de {
  constructor(t) {
    this.exteriorRing = t, t.poly = this, this.interiorRings = [];
  }
  addInterior(t) {
    this.interiorRings.push(t), t.poly = this;
  }
  getGeom() {
    const t = [this.exteriorRing.getGeom()];
    if (t[0] === null) return null;
    for (let e = 0, n = this.interiorRings.length; e < n; e++) {
      const i = this.interiorRings[e].getGeom();
      i !== null && t.push(i);
    }
    return t;
  }
}
class us {
  constructor(t) {
    this.rings = t, this.polys = this._composePolys(t);
  }
  getGeom() {
    const t = [];
    for (let e = 0, n = this.polys.length; e < n; e++) {
      const i = this.polys[e].getGeom();
      i !== null && t.push(i);
    }
    return t;
  }
  _composePolys(t) {
    const e = [];
    for (let n = 0, i = t.length; n < i; n++) {
      const r = t[n];
      if (!r.poly)
        if (r.isExteriorRing()) e.push(new de(r));
        else {
          const o = r.enclosingRing();
          o.poly || e.push(new de(o)), o.poly.addInterior(r);
        }
    }
    return e;
  }
}
class fs {
  constructor(t) {
    let e = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : tt.compare;
    this.queue = t, this.tree = new jt.default(e), this.segments = [];
  }
  process(t) {
    const e = t.segment, n = [];
    if (t.consumedBy)
      return t.isLeft ? this.queue.remove(t.otherSE) : this.tree.remove(e), n;
    const i = t.isLeft ? this.tree.add(e) : this.tree.find(e);
    if (!i) throw new Error(`Unable to find segment #${e.id} [${e.leftSE.point.x}, ${e.leftSE.point.y}] -> [${e.rightSE.point.x}, ${e.rightSE.point.y}] in SweepLine tree.`);
    let r = i, o = i, a, c;
    for (; a === void 0; )
      r = this.tree.prev(r), r === null ? a = null : r.key.consumedBy === void 0 && (a = r.key);
    for (; c === void 0; )
      o = this.tree.next(o), o === null ? c = null : o.key.consumedBy === void 0 && (c = o.key);
    if (t.isLeft) {
      let l = null;
      if (a) {
        const f = a.getIntersection(e);
        if (f !== null && (e.isAnEndpoint(f) || (l = f), !a.isAnEndpoint(f))) {
          const d = this._splitSafely(a, f);
          for (let m = 0, p = d.length; m < p; m++)
            n.push(d[m]);
        }
      }
      let g = null;
      if (c) {
        const f = c.getIntersection(e);
        if (f !== null && (e.isAnEndpoint(f) || (g = f), !c.isAnEndpoint(f))) {
          const d = this._splitSafely(c, f);
          for (let m = 0, p = d.length; m < p; m++)
            n.push(d[m]);
        }
      }
      if (l !== null || g !== null) {
        let f = null;
        l === null ? f = g : g === null ? f = l : f = j.comparePoints(l, g) <= 0 ? l : g, this.queue.remove(e.rightSE), n.push(e.rightSE);
        const d = e.split(f);
        for (let m = 0, p = d.length; m < p; m++)
          n.push(d[m]);
      }
      n.length > 0 ? (this.tree.remove(e), n.push(t)) : (this.segments.push(e), e.prev = a);
    } else {
      if (a && c) {
        const l = a.getIntersection(c);
        if (l !== null) {
          if (!a.isAnEndpoint(l)) {
            const g = this._splitSafely(a, l);
            for (let f = 0, d = g.length; f < d; f++)
              n.push(g[f]);
          }
          if (!c.isAnEndpoint(l)) {
            const g = this._splitSafely(c, l);
            for (let f = 0, d = g.length; f < d; f++)
              n.push(g[f]);
          }
        }
      }
      this.tree.remove(e);
    }
    return n;
  }
  /* Safely split a segment that is currently in the datastructures
   * IE - a segment other than the one that is currently being processed. */
  _splitSafely(t, e) {
    this.tree.remove(t);
    const n = t.rightSE;
    this.queue.remove(n);
    const i = t.split(e);
    return i.push(n), t.consumedBy === void 0 && this.tree.add(t), i;
  }
}
const pe = typeof process < "u" && process.env.POLYGON_CLIPPING_MAX_QUEUE_SIZE || 1e6, ds = typeof process < "u" && process.env.POLYGON_CLIPPING_MAX_SWEEPLINE_SEGMENTS || 1e6;
class ps {
  run(t, e, n) {
    Q.type = t, dt.reset();
    const i = [new fe(e, !0)];
    for (let f = 0, d = n.length; f < d; f++)
      i.push(new fe(n[f], !1));
    if (Q.numMultiPolys = i.length, Q.type === "difference") {
      const f = i[0];
      let d = 1;
      for (; d < i.length; )
        Ht(i[d].bbox, f.bbox) !== null ? d++ : i.splice(d, 1);
    }
    if (Q.type === "intersection")
      for (let f = 0, d = i.length; f < d; f++) {
        const m = i[f];
        for (let p = f + 1, x = i.length; p < x; p++)
          if (Ht(m.bbox, i[p].bbox) === null) return [];
      }
    const r = new jt.default(j.compare);
    for (let f = 0, d = i.length; f < d; f++) {
      const m = i[f].getSweepEvents();
      for (let p = 0, x = m.length; p < x; p++)
        if (r.insert(m[p]), r.size > pe)
          throw new Error("Infinite loop when putting segment endpoints in a priority queue (queue size too big).");
    }
    const o = new fs(r);
    let a = r.size, c = r.pop();
    for (; c; ) {
      const f = c.key;
      if (r.size === a) {
        const m = f.segment;
        throw new Error(`Unable to pop() ${f.isLeft ? "left" : "right"} SweepEvent [${f.point.x}, ${f.point.y}] from segment #${m.id} [${m.leftSE.point.x}, ${m.leftSE.point.y}] -> [${m.rightSE.point.x}, ${m.rightSE.point.y}] from queue.`);
      }
      if (r.size > pe)
        throw new Error("Infinite loop when passing sweep line over endpoints (queue size too big).");
      if (o.segments.length > ds)
        throw new Error("Infinite loop when passing sweep line over endpoints (too many sweep line segments).");
      const d = o.process(f);
      for (let m = 0, p = d.length; m < p; m++) {
        const x = d[m];
        x.consumedBy === void 0 && r.insert(x);
      }
      a = r.size, c = r.pop();
    }
    dt.reset();
    const l = St.factory(o.segments);
    return new us(l).getGeom();
  }
}
const Q = new ps(), gs = function(s) {
  for (var t = arguments.length, e = new Array(t > 1 ? t - 1 : 0), n = 1; n < t; n++)
    e[n - 1] = arguments[n];
  return Q.run("union", s, e);
};
var _s = {
  union: gs
}, ms = _s;
function Ue(s, t) {
  if (t < -6)
    return D(s, "#0a0e1a", 0.85);
  const e = D(s, "#0a0e1a", 0.85), n = D(s, "#2a2540", 0.55), i = D(s, "#5a3220", 0.35);
  return t < 0 ? D(e, n, (t + 6) / 6) : t < 6 ? D(n, i, t / 6) : t < 20 ? D(i, s, (t - 6) / 14) : s;
}
function ge(s, t, e) {
  const n = Ue(s, t);
  return `rgba(${U(n, 1)},${U(n, 3)},${U(n, 5)},${e})`;
}
function ys(s) {
  return s.map((t) => `${t[0].toFixed(1)},${t[1].toFixed(1)}`).join(" ");
}
function We(s, t, e) {
  let n = !1;
  for (let i = 0, r = e.length - 1; i < e.length; r = i++) {
    const [o, a] = e[i], [c, l] = e[r];
    a > t != l > t && s < (c - o) * (t - a) / (l - a) + o && (n = !n);
  }
  return n;
}
function ws(s) {
  if (We(0, 0, s))
    return 0;
  let t = 1 / 0;
  for (let e = 0, n = s.length - 1; e < s.length; n = e++) {
    const [i, r] = s[n], o = s[e][0] - i, a = s[e][1] - r, c = o * o + a * a, l = c ? Math.max(0, Math.min(1, (-i * o - r * a) / c)) : 0;
    t = Math.min(t, Math.hypot(i + l * o, r + l * a));
  }
  return t;
}
function Ye(s, t) {
  return `helios-bld3:${s.toFixed(4)}:${t.toFixed(4)}`;
}
function xs(s, t) {
  try {
    localStorage.removeItem(Ye(s, t));
  } catch {
  }
}
function Ss(s, t, e, n) {
  const i = G, r = G * Math.cos(t * k), o = [], a = /* @__PURE__ */ new Set(), c = n + 250;
  for (const { lonLat: l, heightM: g } of s) {
    let f = 0, d = 0;
    for (const [y, S] of l)
      f += (y - e) * r, d += (S - t) * i;
    if (Math.hypot(f / l.length, d / l.length) > c)
      continue;
    const m = l.map(([y, S]) => [
      (y - e) * r,
      (S - t) * i
    ]), p = m.length - 1;
    if (m.length > 1 && m[0][0] === m[p][0] && m[0][1] === m[p][1] && m.pop(), m.length < 3)
      continue;
    let x = 0;
    for (let y = 0; y < m.length; y++) {
      const S = (y + 1) % m.length;
      x += m[y][0] * m[S][1] - m[S][0] * m[y][1];
    }
    x < 0 && m.reverse();
    let w = 0, h = 0;
    for (const [y, S] of m)
      w += y, h += S;
    w /= m.length, h /= m.length;
    const u = ws(m);
    if (u > n)
      continue;
    const _ = `${w.toFixed(1)}|${h.toFixed(1)}|${g ?? "n"}|${m.length}`;
    a.has(_) || (a.add(_), o.push({
      footprint: m,
      centerX: w,
      centerY: h,
      distanceM: u,
      osmHeightM: g
    }));
  }
  return o.sort((l, g) => l.distanceM - g.distanceM), o.slice(0, Ce);
}
function bs() {
  const s = pn, t = gn;
  return {
    //CCW winding (positive signed area), like parsed OSM footprints, for consistent back-face culling.
    footprint: [
      [-s, -t],
      [s, -t],
      [s, t],
      [-s, t]
    ],
    height: Ie,
    isHome: !0,
    centerX: 0,
    centerY: 0
  };
}
async function Ms(s, t, e) {
  const n = s, i = t, r = Math.round(Le), o = Ye(n, i);
  try {
    const l = localStorage.getItem(o), g = l ? JSON.parse(l) : null;
    if (g?.buildings?.length && Date.now() - g.time < Te)
      return g.buildings;
  } catch {
  }
  const a = await Hn(n, i, r, e);
  if (a === null)
    return null;
  const c = Ss(a, n, i, r);
  if (c.length) {
    try {
      localStorage.setItem(o, JSON.stringify({ time: Date.now(), buildings: c }));
    } catch {
    }
    return c;
  }
  return [];
}
function Es(s) {
  const t = /* @__PURE__ */ new Map();
  for (const n of s) {
    const i = `${n.height.toFixed(3)}|${n.isHome ? "h" : "n"}`, r = t.get(i);
    r ? r.push(n) : t.set(i, [n]);
  }
  const e = [];
  for (const n of t.values()) {
    if (n.length === 1) {
      e.push({ ...n[0], detail: [n[0].footprint] });
      continue;
    }
    let i;
    try {
      const r = n.map((o) => [[...o.footprint, o.footprint[0]]]);
      i = ms.union(r[0], ...r.slice(1));
    } catch {
      for (const o of n)
        e.push({ ...o, detail: [o.footprint] });
      continue;
    }
    for (const r of i) {
      const o = r.map((d) => d.slice(0, -1).map(([m, p]) => [m, p])).filter((d) => d.length >= 3);
      if (o.length === 0)
        continue;
      const a = o[0];
      let c = 0, l = 0;
      for (const d of a)
        c += d[0], l += d[1];
      const g = c / a.length, f = l / a.length;
      e.push({
        footprint: a,
        holes: o.slice(1),
        //Only the originals that landed in THIS block: a group can merge into several blocks.
        detail: n.filter((d) => We(d.centerX, d.centerY, a)).map((d) => d.footprint),
        height: n[0].height,
        isHome: n[0].isHome,
        centerX: g,
        centerY: f
      });
    }
  }
  return e;
}
function vs(s, t) {
  if (s.length === 0)
    return [bs()];
  let e = s.filter((a) => a.distanceM <= t.radiusM);
  e.length === 0 && (e = [s[0]]), e = e.slice(0, Math.max(0, t.count)), e.length === 0 && (e = [s[0]]);
  const n = e.map((a) => ({
    footprint: a.footprint,
    height: t.realSize ? Math.min(fn, a.osmHeightM ?? dn) : t.fixedHeightM,
    isHome: !1,
    centerX: a.centerX,
    centerY: a.centerY
  })), i = 0;
  n[i].isHome = !0;
  const r = n[i], o = Math.max(0, t.clusterRadiusM);
  if (o > 0)
    for (let a = 0; a < n.length; a++) {
      if (a === i)
        continue;
      const c = n[a].centerX - r.centerX, l = n[a].centerY - r.centerY;
      Math.hypot(c, l) <= o && (n[a].isHome = !0);
    }
  return Es(n);
}
function Ct(s, t = !1) {
  let e = 0;
  for (let r = 0; r < s.length; r++) {
    const o = (r + 1) % s.length;
    e += s[r][0] * s[o][1] - s[o][0] * s[r][1];
  }
  const n = e < 0 ? [...s].reverse() : s;
  return (t ? [...n].reverse() : n).map((r, o) => `${o === 0 ? "M" : "L"}${r[0].toFixed(1)},${r[1].toFixed(1)}`).join("") + "Z";
}
function Rs(s, t, e, n, i) {
  const r = Math.min(1, e.altitude / Fe);
  if (r <= 0)
    return "";
  const o = (e.azimuth + 180) * k, a = Z * (1 - $t);
  let c = "", l = "", g = 0;
  for (const d of t) {
    if (s.project3(d.centerX, d.centerY, 0).depth >= a)
      continue;
    const m = Math.min(d.height / Math.tan(e.altitude * k), En), p = Math.sin(o) * m, x = Math.cos(o) * m, w = d.footprint.map((I) => s.project(I[0], I[1], 0)), h = d.footprint.map((I) => s.project(I[0] + p, I[1] + x, 0));
    let u = 0, _ = 0;
    for (const I of w)
      u += I[0], _ += I[1];
    let y = 0, S = 0;
    for (const I of h)
      y += I[0], S += I[1];
    const M = w.length || 1;
    let b = y / M - u / M, E = S / M - _ / M;
    const v = Math.hypot(b, E) || 1;
    b /= v, E /= v;
    const R = u / M, A = _ / M;
    let L = -1 / 0;
    for (const I of w) {
      const B = (I[0] - R) * b + (I[1] - A) * E;
      B > L && (L = B);
    }
    let T = -1 / 0;
    for (const I of h) {
      const B = (I[0] - R) * b + (I[1] - A) * E;
      B > T && (T = B);
    }
    const F = [R + b * L, A + E * L], et = [R + b * T, A + E * T], W = `hsh${g}`;
    g += 1, c += `<linearGradient id="${W}" gradientUnits="userSpaceOnUse" x1="${F[0].toFixed(1)}" y1="${F[1].toFixed(1)}" x2="${et[0].toFixed(1)}" y2="${et[1].toFixed(1)}"><stop offset="0" stop-color="${n}" stop-opacity="1"/><stop offset="1" stop-color="${n}" stop-opacity="0"/></linearGradient>`;
    let X = Ct(h);
    for (const I of [d.footprint, ...d.holes ?? []]) {
      const B = I.map((O) => s.project(O[0], O[1], 0)), K = I.map((O) => s.project(O[0] + p, O[1] + x, 0));
      for (let O = 0; O < B.length; O++) {
        const Y = (O + 1) % B.length;
        X += Ct([B[O], B[Y], K[Y], K[O]]);
      }
    }
    l += `<path d="${X}" fill="url(#${W})" fill-rule="nonzero"/>`;
  }
  if (!l)
    return "";
  let f = "M-9999,-9999L9999,-9999L9999,9999L-9999,9999Z";
  for (const d of t)
    for (const m of [d.footprint, ...d.holes ?? []])
      f += Ct(m.map((p) => s.project(p[0], p[1], 0)));
  return c += `<clipPath id="hsh-clip" clipPathUnits="userSpaceOnUse"><path d="${f}" clip-rule="evenodd"/></clipPath>`, `<defs>${c}</defs><g opacity="${(i * r).toFixed(3)}" clip-path="url(#hsh-clip)">${l}</g>`;
}
const _e = 0.25, As = 150;
function Ls(s, t) {
  for (const e of [s, t])
    for (let n = 0; n < e.length; n++) {
      const i = e[n], r = e[(n + 1) % e.length];
      let o = -(r[1] - i[1]), a = r[0] - i[0];
      const c = Math.hypot(o, a);
      if (c < 1e-9)
        continue;
      o /= c, a /= c;
      let l = 1 / 0, g = -1 / 0, f = 1 / 0, d = -1 / 0;
      for (const m of s) {
        const p = m[0] * o + m[1] * a;
        p < l && (l = p), p > g && (g = p);
      }
      for (const m of t) {
        const p = m[0] * o + m[1] * a;
        p < f && (f = p), p > d && (d = p);
      }
      if (g <= f + _e)
        return { nx: o, ny: a, c: (g + f) / 2 };
      if (d <= l + _e)
        return { nx: -o, ny: -a, c: -(l + d) / 2 };
    }
  return null;
}
const me = /* @__PURE__ */ new WeakMap();
function Is(s) {
  const t = me.get(s);
  if (t)
    return t;
  const e = [];
  for (let n = 0; n < s.length; n++)
    for (let i = n + 1; i < s.length; i++) {
      if (Math.hypot(
        s[n].centerX - s[i].centerX,
        s[n].centerY - s[i].centerY
      ) > As)
        continue;
      const r = Ls(s[n].footprint, s[i].footprint);
      r && e.push({ i: n, j: i, nx: r.nx, ny: r.ny, c: r.c });
    }
  return me.set(s, e), e;
}
function Cs(s) {
  const t = s.tiltDeg * k, e = s.bearingDeg * k, n = s.pxPerMetre || 1;
  return {
    e: Z * Math.sin(t) * Math.sin(e) / n,
    n: -(Z * Math.sin(t) * Math.cos(e)) / n
  };
}
function Ts(s, t, e) {
  if (e.length < 2)
    return e;
  const n = /* @__PURE__ */ new Map();
  e.forEach((l, g) => n.set(l.index, g));
  const i = e.map(() => []), r = e.map(() => 0), o = Cs(s);
  for (const l of Is(t)) {
    const g = n.get(l.i), f = n.get(l.j);
    if (g === void 0 || f === void 0)
      continue;
    const d = o.e * l.nx + o.n * l.ny, m = d < l.c ? f : g, p = d < l.c ? g : f;
    i[m].push(p), r[p] += 1;
  }
  const a = [], c = e.map(() => !1);
  for (; a.length < e.length; ) {
    let l = -1;
    for (let g = 0; g < e.length; g++)
      c[g] || r[g] > 0 || (l < 0 || e[g].depth < e[l].depth) && (l = g);
    if (l < 0)
      for (let g = 0; g < e.length; g++)
        c[g] || (l < 0 || e[g].depth < e[l].depth) && (l = g);
    if (l < 0)
      break;
    c[l] = !0, a.push({ index: e[l].index });
    for (const g of i[l])
      r[g] -= 1;
  }
  return a;
}
function Ps(s, t, e, n, i, r = 0.25, o = {}, a = 180) {
  const c = Math.sin(a * k), l = Math.cos(a * k), g = Math.max(0, Math.min(1, e / Fe)), f = Z * (1 - $t), d = t.map((b, E) => {
    const v = s.project3(b.centerX, b.centerY, 0);
    let R = -1 / 0;
    for (const A of b.footprint) {
      const L = s.project3(A[0], A[1], 0).depth;
      L > R && (R = L);
    }
    return { index: E, depth: R, cameraZ: v.depth };
  }).filter((b) => b.cameraZ < f), m = Ts(s, t, d), p = Ue(n.neighbor, e), x = D(p, "#000000", 0.34), w = D(p, "#000000", 0.04), h = D(p, "#000000", 0.3), u = [], _ = [];
  for (const { index: b } of m) {
    const E = t[b], v = E.isHome ? _ : u, R = ye(E.footprint), A = [R, ...(E.holes ?? []).map(ye)], L = E.height * i * (E.isHome ? o.growth ?? 1 : 1), T = o.color ?? n.home, F = E.isHome ? D(T, "#000000", 0.38) : x, et = E.isHome ? D(T, "#000000", 0.06) : w, W = o.color ?? n.home, X = E.isHome ? ge(D(W, "#ffffff", 0.18), e, 0.92) : p;
    let I = h;
    if (E.isHome) {
      const C = D(o.color ?? n.home, "#ffffff", 0.5);
      I = `rgba(${U(C, 1)},${U(C, 3)},${U(C, 5)},0.1)`;
    }
    const B = E.isHome ? 1 : 0.4;
    for (const C of A) {
      const N = C.map((P) => s.project(P[0], P[1], 0)), V = C.map((P) => s.project(P[0], P[1], L));
      for (let P = 0; P < N.length; P++) {
        const q = (P + 1) % N.length, ot = N[P], at = N[q], ct = V[q], ht = V[P];
        if (ot[0] * at[1] - at[0] * ot[1] + (at[0] * ct[1] - ct[0] * at[1]) + (ct[0] * ht[1] - ht[0] * ct[1]) + (ht[0] * ot[1] - ot[0] * ht[1]) >= 0)
          continue;
        const Wt = C[q][0] - C[P][0], Yt = C[q][1] - C[P][1], zt = Math.hypot(Wt, Yt) || 1, ze = Math.max(0, Yt / zt * c + -Wt / zt * l) * g, Xt = D(F, et, ze), Xe = E.isHome ? ge(Xt, e, 0.9) : Xt, Ke = `<polygon points="${ys([ot, at, ct, ht])}" fill="${Xe}" stroke="${I}" stroke-width="${B}"/>`, Ve = Math.max(
          s.project3(C[P][0], C[P][1], 0).depth,
          s.project3(C[q][0], C[q][1], 0).depth,
          s.project3(C[P][0], C[P][1], L).depth,
          s.project3(C[q][0], C[q][1], L).depth
        );
        v.push({ depth: Ve, svg: Ke });
      }
    }
    let K = -1 / 0;
    for (const C of R) {
      const N = s.project3(C[0], C[1], L).depth;
      N > K && (K = N);
    }
    const O = A.map((C) => C.map((N, V) => {
      const P = s.project(N[0], N[1], L);
      return `${V === 0 ? "M" : "L"}${P[0].toFixed(1)},${P[1].toFixed(1)}`;
    }).join("") + "Z").join(""), Y = (E.detail ?? []).map((C) => C.map((N, V) => {
      const P = s.project(N[0], N[1], L);
      return `${V === 0 ? "M" : "L"}${P[0].toFixed(1)},${P[1].toFixed(1)}`;
    }).join("") + "Z").join("");
    v.push({
      depth: K,
      svg: `<path d="${O}" fill="${X}" fill-rule="evenodd" stroke="${I}" stroke-width="${E.isHome ? 1 : 0.6}"/>` + (Y ? `<path d="${Y}" fill="none" stroke="${I}" stroke-width="${E.isHome ? 1 : 0.6}"/>` : "")
    });
  }
  u.sort((b, E) => b.depth - E.depth);
  const y = Math.max(0, Math.min(1, r)).toFixed(3), S = u.length ? `<g opacity="${y}">${u.map((b) => b.svg).join("")}</g>` : "";
  _.sort((b, E) => b.depth - E.depth);
  const M = _.map((b) => b.svg).join("");
  return S + M;
}
function ye(s) {
  const t = s.length;
  if (t < 4)
    return s;
  const e = [];
  for (let n = 0; n < t; n++) {
    const i = s[(n + t - 1) % t], r = s[n], o = s[(n + 1) % t], a = o[0] - i[0], c = o[1] - i[1], l = (r[0] - i[0]) * c - (r[1] - i[1]) * a;
    Math.abs(l) / (Math.hypot(a, c) || 1) > 0.05 && e.push(r);
  }
  return e.length >= 3 ? e : s;
}
const we = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? !1;
class ks {
  constructor(t, e = {}) {
    this.camera = new Ln(), this._groundAltitude = 45, this._groundToken = 0, this._buildings = [], this._sun = { azimuth: 0, altitude: 0 }, this._growth = 1, this._home = { growth: 1 }, this._homeRaf = 0, this._palette = {
      home: "#488fc2",
      neighbor: "#cccccc",
      shadow: "#000000",
      shadowOpacity: 0.32,
      neighborOpacity: 0.25
    }, this._redrawScheduled = !1, this._rafToken = 0, this._growthRaf = 0, this._alive = !0, this._obsW = -1, this._obsH = -1, this._container = t, e.shadow && (this._palette.shadow = e.shadow), e.shadowOpacity != null && (this._palette.shadowOpacity = e.shadowOpacity), this._groundHolder = document.createElement("div"), this._groundHolder.className = "scene-ground-holder", this._sceneSvg = document.createElementNS(bn, "svg"), this._sceneSvg.setAttribute("class", "scene-svg"), t.appendChild(this._groundHolder), t.appendChild(this._sceneSvg), this._resizeObserver = new ResizeObserver((r) => {
      const o = r[r.length - 1]?.contentRect;
      if (!o)
        return;
      const a = Math.round(o.width), c = Math.round(o.height);
      a === this._obsW && c === this._obsH || (this._obsW = a, this._obsH = c, this.scheduleRedraw());
    }), this._resizeObserver.observe(t);
    const n = t.clientWidth, i = t.clientHeight;
    n > 0 && i > 0 && this.camera.setViewport(n, i);
  }
  //Build the ground basemap for a home position. One style serves both themes; dark mode is a CSS
  //filter on the canvas, so a theme flip never re-tiles.
  async setLocation(t, e, n) {
    this.camera.pxPerMetre = Oe(t);
    const i = ++this._groundToken, r = await zn(t, e, n, this._groundAltitude);
    !this._alive || i !== this._groundToken || (this._groundStyleCur = n, this._ground = r.ground, this._groundRepaint = r.repaint, this._groundHolder.replaceChildren(r.ground.el, r.ground.fade), r.ground.el.addEventListener("contextrestored", () => {
      this._alive && this._groundStyleCur && this.setGroundStyle(this._groundStyleCur);
    }), this.scheduleRedraw());
  }
  //Repaint the ground with a new style (theme flip / colour config) from the cached vector features, no fetch.
  setGroundStyle(t) {
    this._groundStyleCur = t, this._groundRepaint && (this._groundRepaint(t, this._groundAltitude), this.scheduleRedraw());
  }
  //Repaint the ground for a new sun altitude (the day/night colour grade), from the cached features, no fetch.
  setGroundAltitude(t) {
    this._groundAltitude = t, this._groundRepaint && this._groundStyleCur && (this._groundRepaint(this._groundStyleCur, t), this.scheduleRedraw());
  }
  setBuildings(t) {
    this._buildings = t, this.scheduleRedraw();
  }
  setSun(t, e) {
    this._sun = { azimuth: t, altitude: e }, this.scheduleRedraw();
  }
  setGrowth(t) {
    this._growth = Math.max(0, Math.min(1, t));
  }
  //Play the one-off building rise: prisms grow from the ground to full height (0 -> 1, cubic-out),
  //matching the HA energy dashboard graph animation. Instant under prefers-reduced-motion. The host
  //replays it whenever buildings (re)arrive, so it stays in step with the graphs.
  animateGrowth() {
    if (this._growthRaf && (cancelAnimationFrame(this._growthRaf), this._growthRaf = 0), we()) {
      this._growth = 1, this.scheduleRedraw();
      return;
    }
    this._growth = 0, this.scheduleRedraw();
    const t = performance.now(), e = (n) => {
      if (!this._alive) {
        this._growthRaf = 0;
        return;
      }
      const i = Math.min(1, (n - t) / vn);
      this._growth = 1 - (1 - i) ** 3, this.scheduleRedraw(), this._growthRaf = i < 1 ? requestAnimationFrame(e) : 0;
    };
    this._growthRaf = requestAnimationFrame(e);
  }
  setPalette(t) {
    this._palette = { ...this._palette, ...t }, this.scheduleRedraw();
  }
  //Set the home prism's colour instantly. Keeps the current squash multiplier so it doesn't interrupt an
  //in-flight animation.
  setHome(t) {
    this._home = { color: t, growth: this._home.growth ?? 1 }, this.scheduleRedraw();
  }
  //Animate the home to a new colour: squash to the ground (old colour), swap colour at the bottom, then
  //grow back up (new colour). Instant under reduced motion or on first paint (no prior colour).
  animateHomeTo(t) {
    if (this._homeRaf && (cancelAnimationFrame(this._homeRaf), this._homeRaf = 0), !this._home.color || we()) {
      this._home = { color: t, growth: 1 }, this.scheduleRedraw();
      return;
    }
    const e = Rn, n = An, i = performance.now(), r = (o) => {
      if (!this._alive) {
        this._homeRaf = 0;
        return;
      }
      const a = o - i;
      if (a < e) {
        const c = a / e;
        this._home = { ...this._home, growth: 1 - c * c * c };
      } else if (a < e + n) {
        const c = (a - e) / n;
        this._home = { color: t, growth: 1 - (1 - c) ** 3 };
      } else {
        this._home = { color: t, growth: 1 }, this.scheduleRedraw(), this._homeRaf = 0;
        return;
      }
      this.scheduleRedraw(), this._homeRaf = requestAnimationFrame(r);
    };
    this._homeRaf = requestAnimationFrame(r);
  }
  setCameraBearing(t) {
    this.camera.setPose(t, this.camera.tiltDeg), this.scheduleRedraw();
  }
  setCameraPitch(t) {
    this.camera.setPose(this.camera.bearingDeg, t), this.scheduleRedraw();
  }
  getCameraBearing() {
    return this.camera.bearingDeg;
  }
  getCameraPitch() {
    return this.camera.tiltDeg;
  }
  //rAF-coalesced redraw: many setters per frame collapse to one paint.
  scheduleRedraw() {
    this._redrawScheduled || !this._alive || (this._redrawScheduled = !0, this._rafToken = requestAnimationFrame(() => {
      this._redrawScheduled = !1, this._draw();
    }));
  }
  _draw() {
    if (!this._alive)
      return;
    const t = this._container.clientWidth || 0, e = this._container.clientHeight || 0;
    if (t === 0 || e === 0)
      return;
    if (this.camera.setViewport(t, e), this._ground) {
      const { transform: r, transformOrigin: o } = this.camera.groundTransform(this._ground.homeX, this._ground.homeY);
      this._ground.el.style.transformOrigin = o, this._ground.el.style.transform = r, this._ground.fade.style.transformOrigin = o, this._ground.fade.style.transform = r;
    }
    this._sceneSvg.setAttribute("viewBox", `0 0 ${t} ${e}`);
    const n = this._sun.altitude, i = this._buildings;
    this._sceneSvg.innerHTML = '<g class="scene-shadows">' + Rs(this.camera, i, this._sun, this._palette.shadow, this._palette.shadowOpacity) + '</g><g class="scene-buildings">' + Ps(this.camera, i, n, this._palette, this._growth, this._palette.neighborOpacity, this._home, this._sun.azimuth) + "</g>", this.onAfterDraw?.();
  }
  cleanup() {
    this._alive = !1, this._resizeObserver?.disconnect(), this._resizeObserver = void 0, this._rafToken && (cancelAnimationFrame(this._rafToken), this._rafToken = 0), this._growthRaf && (cancelAnimationFrame(this._growthRaf), this._growthRaf = 0), this._homeRaf && (cancelAnimationFrame(this._homeRaf), this._homeRaf = 0), this._groundHolder.remove(), this._sceneSvg.remove();
  }
}
let xe = null, Tt = null;
function ft(s, t, e) {
  const n = `${s.getTime()}|${t.toFixed(6)}|${e.toFixed(6)}`;
  if (n === xe && Tt !== null)
    return Tt;
  const i = Math.PI / 180, r = s.getUTCHours() + s.getUTCMinutes() / 60 + s.getUTCSeconds() / 3600, o = Math.floor((s.getTime() - Date.UTC(s.getUTCFullYear(), 0, 0)) / 864e5), a = 23.45 * Math.sin(i * (360 / 365) * (o - 81)), c = i * (360 / 365) * (o - 81), l = 9.87 * Math.sin(2 * c) - 7.53 * Math.cos(c) - 1.5 * Math.sin(c);
  let g = 15 * (r + e / 15 + l / 60 - 12);
  g = ((g + 180) % 360 + 360) % 360 - 180;
  const f = Math.sin(i * t) * Math.sin(i * a) + Math.cos(i * t) * Math.cos(i * a) * Math.cos(i * g), d = Math.asin(Math.max(-1, Math.min(1, f))) / i, m = Math.cos(d * i), p = m > 1e-4 ? (Math.sin(i * a) - Math.sin(i * t) * f) / (Math.cos(i * t) * m) : 0;
  let x = Math.acos(Math.max(-1, Math.min(1, p))) / i;
  g > 0 && (x = 360 - x);
  const w = { altitude: d, azimuth: x };
  return xe = n, Tt = w, w;
}
function Se(s, t, e, n) {
  return Math.min(100, Nt(s, t, e, n) / 10);
}
function Nt(s, t, e, n) {
  const r = ft(s, t, e).altitude;
  if (r <= 0)
    return 0;
  const o = Math.PI / 180, a = Math.sin(r * o), c = 1098 * a * Math.exp(-0.059 / a), g = 1 - 0.75 * (Math.max(0, Math.min(100, n)) / 100) ** 3.4;
  return Math.max(0, c * g);
}
const be = 1, Ds = 4;
function Me(s, t, e, n) {
  const i = s.length, r = (x) => (x % i + i) % i, o = (x) => {
    const w = r(x);
    return !n || n(w) ? s[w] : s[r(x < t ? t : t + 1)];
  }, a = o(t - 1), c = o(t), l = o(t + 1), g = o(t + 2), f = c[0] + (l[0] - a[0]) / 6, d = c[1] + (l[1] - a[1]) / 6, m = l[0] - (g[0] - c[0]) / 6, p = l[1] - (g[1] - c[1]) / 6;
  return `M ${c[0].toFixed(2)} ${c[1].toFixed(2)} C ${f.toFixed(2)} ${d.toFixed(2)}, ${m.toFixed(2)} ${p.toFixed(2)}, ${l[0].toFixed(2)} ${l[1].toFixed(2)}`;
}
function Fs(s, t, e) {
  return t.map((n) => {
    const i = s.project3(e * n.e, e * n.n, 0);
    return { x: i.x, y: i.y, depth: i.depth };
  });
}
function Os(s, t, e, n, i) {
  return e.map((r, o) => {
    const a = t.values[o], c = a !== null && isFinite(a), l = c ? Math.max(0, Math.min(1, a / t.peak)) * i : 0, g = s.project3(n * r.e, n * r.n, l);
    return { x: g.x, y: g.y, has: c, up: l };
  });
}
function Hs(s, t) {
  if (s < 2)
    return [];
  let e = -1;
  for (let o = 0; o < s; o++)
    if (t(o) !== t((o - 1 + s) % s)) {
      e = o;
      break;
    }
  if (e < 0) {
    const o = Array.from({ length: s }, (a, c) => c);
    return o.push(0), [{ idx: o, near: t(0) }];
  }
  const n = [];
  for (let o = 0; o <= s; o++)
    n.push((e + o) % s);
  const i = [];
  let r = [n[0]];
  for (let o = 1; o < n.length; o++)
    t(n[o]) !== t(n[o - 1]) && (i.push({ idx: r, near: t(n[o - 1]) }), r = [n[o - 1]]), r.push(n[o]);
  return i.push({ idx: r, near: t(n[n.length - 1]) }), i.filter((o) => o.idx.length >= 2);
}
function Ns(s) {
  return Hs(s.length, (t) => s[t].depth > 0);
}
function $s(s) {
  let t = 1 / 0, e = -1 / 0;
  for (const i of s)
    i < t && (t = i), i > e && (e = i);
  const n = e - t || 1;
  return s.map((i) => (i - t) / n);
}
function Bs(s, t, e) {
  const n = s.length, i = (y) => s[(y % n + n) % n], r = Math.floor(t), o = t - r, a = i(r - 1), c = i(r), l = i(r + 1), g = i(r + 2), f = c[0] + (l[0] - a[0]) / 6, d = c[1] + (l[1] - a[1]) / 6, m = l[0] - (g[0] - c[0]) / 6, p = l[1] - (g[1] - c[1]) / 6, x = 1 - o, w = x * x * x, h = 3 * x * x * o, u = 3 * x * o * o, _ = o * o * o;
  return [
    w * c[0] + h * f + u * m + _ * l[0],
    w * c[1] + h * d + u * p + _ * l[1]
  ];
}
const _t = () => ({ foot: "", risers: "", strands: [], leader: null, beads: [] });
function js(s, t, e, n, i, r) {
  if (e.sunSlot === null || n.altitude <= 0)
    return;
  const o = e.base.length, a = (e.sunSlot % o + o) % o, c = Math.floor(a), l = (c + 1) % o, g = n.altitude * k, f = n.azimuth * k, d = e.radiusM * Math.cos(g) * Math.sin(f), m = e.radiusM * Math.cos(g) * Math.cos(f), p = t.project3(d, m, e.radiusM * Math.sin(g)), w = t.project3(d, m, 0).depth > 0 ? s.near : s.far, h = [];
  let u = 0, _ = 1 / 0, y = "";
  for (let S = 0; S < i.length; S++) {
    const M = r[S];
    if (!M[c].has || !M[l].has)
      continue;
    const b = Bs(M.map((v) => [v.x, v.y]), a), E = i[S].segColours?.[c] ?? i[S].colour;
    h.push({ x: b[0], y: b[1], colour: E }), b[1] < _ && (_ = b[1], u = b[0], y = E);
  }
  h.length !== 0 && (w.beads = h, w.leader = { x1: p.x, y1: p.y, x2: u, y2: _, stroke: y });
}
function Gs(s, t, e) {
  if (!s.hasViewport || !(t.radiusM > 0) || t.sweep <= 0 || t.base.length < 2)
    return { far: _t(), near: _t() };
  const n = t.strands.filter((p) => p.peak > 0 && p.values.length === t.base.length);
  if (n.length === 0)
    return { far: _t(), near: _t() };
  const i = t.base.length, r = () => ({ foot: "", risers: "", strands: n.map((p) => ({ spans: [], dashed: p.dashed ?? !1 })), leader: null, beads: [] }), o = { far: r(), near: r() }, a = t.radiusM * Mn, c = Fs(s, t.base, t.radiusM), l = $s(c.map((p) => p.depth)), g = c.map((p) => [p.x, p.y]), f = n.map((p) => Os(s, p, t.base, t.radiusM, a)), d = t.sweep >= 1 ? i : t.sweep * i, m = Math.max(1, Math.round(i / 24));
  for (const p of Ns(c)) {
    const x = p.near ? o.near : o.far, w = p.idx.filter((_) => _ <= d);
    if (w.length < 2)
      continue;
    const h = [], u = [];
    for (let _ = 1; _ < w.length; _++)
      h.push(Me(g, w[_ - 1]));
    for (const _ of w) {
      if (_ % m !== 0)
        continue;
      let y = -1, S = -1 / 0;
      for (let b = 0; b < n.length; b++) {
        const E = f[b][_];
        E.has && E.up > S && (S = E.up, y = b);
      }
      if (y < 0)
        continue;
      const M = f[y][_];
      u.push(`M ${c[_].x.toFixed(2)} ${c[_].y.toFixed(2)} L ${M.x.toFixed(2)} ${M.y.toFixed(2)}`);
    }
    x.foot = x.foot ? `${x.foot} ${h.join(" ")}` : h.join(" "), x.risers = x.risers ? `${x.risers} ${u.join(" ")}` : u.join(" ");
    for (let _ = 0; _ < n.length; _++) {
      const y = n[_], S = f[_], M = S.map((v) => [v.x, v.y]), b = (v) => S[v].has, E = x.strands[_];
      for (let v = 1; v < w.length; v++) {
        const R = w[v - 1], A = w[v];
        if (!S[R].has || !S[A].has)
          continue;
        const L = 0.5 * (l[R] + l[A]);
        E.spans.push({
          d: Me(M, R, !0, b),
          w: be + (Ds - be) * L,
          //A span is a prediction if either end is: the changeover then lands ON a sample rather than
          //between two, so solid meets dashed exactly where the readings stop.
          predicted: y.predicted[R] || y.predicted[A],
          //Per-slot colour where the strand carries one (battery flow), else its solid colour.
          colour: y.segColours?.[R] ?? y.colour
        });
      }
    }
  }
  return js(o, s, t, e, n, f), o;
}
function Us(s) {
  const t = [];
  for (const n of s)
    n == null || Number.isNaN(n) || t.push(n);
  if (t.length === 0)
    return null;
  t.sort((n, i) => n - i);
  const e = Math.trunc(t.length / 2);
  return t.length % 2 === 0 ? (t[e - 1] + t[e]) / 2 : t[e];
}
function Ws(s, t, e) {
  const n = "ecmwf_ifs025";
  return s >= 41.3 && s <= 51.2 && t >= -5.5 && t <= 8.5 ? ["meteofrance_seamless", n] : s >= 49.5 && s <= 61 && t >= -10.5 && t <= 2 ? ["ukmo_seamless", n] : s >= 46 && s <= 56 && t >= 5 && t <= 22 ? ["dwd_icon_seamless", n] : s >= 36.5 && s <= 47 && t >= 10 && t <= 18.5 ? ["italia_meteo_arpae_icon_2i", n] : s >= 54.5 && s <= 71.5 && t >= 4 && t <= 32 ? ["metno_seamless", n] : s >= 24.5 && s <= 49.5 && t >= -125 && t <= -66.5 ? ["gfs_seamless", n] : s >= 33 && s <= 39 && t >= 124.5 && t <= 132 ? ["kma_seamless", n] : s >= 24 && s <= 46 && t >= 122 && t <= 146 ? ["jma_seamless", n] : s >= -47.5 && s <= -10 && t >= 112 && t <= 179 ? ["bom_access_global", n] : [n, "gfs_seamless"];
}
const Pt = /* @__PURE__ */ new Map();
function Gt(s, t, e) {
  return `${ke}${e}:${s.toFixed(rt)},${t.toFixed(rt)}`;
}
function Ys() {
  let s = 0;
  try {
    const t = window.localStorage;
    if (!t)
      return 0;
    const e = [];
    for (let n = 0; n < t.length; n++) {
      const i = t.key(n);
      i && i.startsWith(ke) && e.push(i);
    }
    for (const n of e)
      t.removeItem(n), s++;
  } catch {
  }
  return s;
}
function zs(s, t, e) {
  try {
    const n = window.localStorage?.getItem(Gt(s, t, e));
    if (!n)
      return null;
    const i = JSON.parse(n);
    if (Date.now() - i.storedAt > an || new Date(i.storedAt).toDateString() !== (/* @__PURE__ */ new Date()).toDateString())
      return null;
    const r = i.payload;
    return !r || Array.isArray(r) || !Array.isArray(r.times) ? null : {
      lat: r.lat,
      lon: r.lon,
      times: r.times.map((o) => new Date(o)),
      cloudCover: r.cloudCover ?? [],
      cloudLow: r.cloudLow ?? [],
      cloudMid: r.cloudMid ?? [],
      cloudHigh: r.cloudHigh ?? [],
      shortwave: r.shortwave ?? []
    };
  } catch {
    return null;
  }
}
function Xs(s, t, e, n) {
  try {
    const i = {
      storedAt: Date.now(),
      payload: {
        lat: n.lat,
        lon: n.lon,
        times: n.times.map((r) => r.toISOString()),
        cloudCover: n.cloudCover,
        cloudLow: n.cloudLow,
        cloudMid: n.cloudMid,
        cloudHigh: n.cloudHigh,
        shortwave: n.shortwave
      }
    };
    window.localStorage?.setItem(Gt(s, t, e), JSON.stringify(i));
  } catch {
  }
}
const Ks = [
  "shortwave_radiation_instant",
  "cloud_cover_low",
  "cloud_cover_mid",
  "cloud_cover_high"
];
function mt(s, t, e) {
  const n = s?.hourly?.[t];
  if (Array.isArray(n))
    return n.map((a) => a == null || Number.isNaN(a) ? null : Number(a));
  const i = [];
  for (const a of e) {
    const c = s?.hourly?.[`${t}_${a}`];
    Array.isArray(c) && i.push(c.map((l) => l == null || Number.isNaN(l) ? null : Number(l)));
  }
  if (i.length === 0)
    return [];
  const r = Math.max(...i.map((a) => a.length)), o = new Array(r);
  for (let a = 0; a < r; a++)
    o[a] = Us(i.map((c) => c[a]));
  return o;
}
const kt = (s) => s.map((t) => t ?? 0), Vs = (s) => s.map((t) => t ?? -1);
async function qs(s, t, e, n, i) {
  const r = Number(s.toFixed(rt)), o = Number(t.toFixed(rt)), a = zs(r, o, n);
  if (a)
    return a;
  const c = Gt(r, o, n), l = Pt.get(c);
  if (l)
    return l;
  const g = (async () => {
    const f = Ws(r, o);
    let d = `https://api.open-meteo.com/v1/forecast?latitude=${r.toFixed(rt)}&longitude=${o.toFixed(rt)}&hourly=${Ks.join(",")}&models=${f.join(",")}&past_days=${rn}&forecast_days=${on}&timezone=auto`;
    e !== void 0 && (d += `&elevation=${e.toFixed(0)}`);
    try {
      const m = await fetch(d, { signal: i });
      if (!m.ok) {
        if (m.status === 429) {
          const b = new Error("Open-Meteo rate limit (HTTP 429)");
          throw b.status = 429, b;
        }
        return null;
      }
      const p = await m.json(), x = Array.isArray(p) ? p[0] : p, h = (x?.hourly?.time ?? []).map((b) => new Date(b)), u = kt(mt(x, "cloud_cover_low", f)), _ = kt(mt(x, "cloud_cover_mid", f)), y = kt(mt(x, "cloud_cover_high", f)), S = u.map((b, E) => {
        const v = Math.max(0, Math.min(100, b ?? 0)), R = Math.max(0, Math.min(100, _[E] ?? 0)), A = Math.max(0, Math.min(100, y[E] ?? 0));
        return Math.min(100, v + 0.6 * R + 0.2 * A);
      }), M = {
        lat: r,
        lon: o,
        times: h,
        cloudCover: S,
        cloudLow: u,
        cloudMid: _,
        cloudHigh: y,
        shortwave: Vs(mt(x, "shortwave_radiation_instant", f))
      };
      return Xs(r, o, n, M), M;
    } catch (m) {
      if (m && typeof m == "object" && m.status === 429)
        throw m;
      return null;
    }
  })();
  Pt.set(c, g);
  try {
    return await g;
  } finally {
    Pt.delete(c);
  }
}
function Zs(s, t) {
  if (!s.length)
    return 0;
  const e = t.getTime();
  let n = 0, i = Math.abs(s[0].getTime() - e);
  for (let r = 1; r < s.length; r++) {
    const o = Math.abs(s[r].getTime() - e);
    if (o < i)
      i = o, n = r;
    else if (o > i)
      break;
  }
  return n;
}
function Js(s, t) {
  const e = {
    cloudCover: 0,
    cloudLow: 0,
    cloudMid: 0,
    cloudHigh: 0,
    shortwave: -1
  };
  if (!s || !s.times.length)
    return e;
  const n = Zs(s.times, t);
  return n < 0 || n >= s.times.length ? e : {
    cloudCover: s.cloudCover[n] ?? 0,
    cloudLow: s.cloudLow[n] ?? 0,
    cloudMid: s.cloudMid[n] ?? 0,
    cloudHigh: s.cloudHigh[n] ?? 0,
    shortwave: s.shortwave[n] ?? -1
  };
}
function Ee(s, t) {
  if (!Number.isFinite(s) || s <= 0)
    return 1;
  const e = 600, n = 1200;
  return s <= e ? 1 : s >= n ? t : 1 + (t - 1) * (s - e) / (n - e);
}
function Qs(s) {
  if (!Number.isFinite(s) || s <= 0)
    return 1;
  const t = 360, e = 600, n = 1200, i = 0.72, r = 2.2;
  return s <= t ? i : s < e ? i + (1 - i) * (s - t) / (e - t) : s >= n ? r : 1 + (r - 1) * (s - e) / (n - e);
}
function ti(s, t, e, n) {
  const i = ft(s, t, e), r = i.altitude * k, o = i.azimuth * k, a = Ot * n, c = a * Math.cos(r) * Math.sin(o), l = a * Math.cos(r) * Math.cos(o), g = a * Math.sin(r), f = G, d = G * Math.cos(t * k);
  return {
    lon: e + c / d,
    lat: t + l / f,
    altitudeM: g,
    altitudeDeg: i.altitude
  };
}
function ei(s, t) {
  if (s >= 6)
    return 1;
  if (s <= -6)
    return t;
  const e = (s + 6) / 12;
  return t + (1 - t) * e;
}
const ni = (s, t, e) => Math.max(t, Math.min(e, s));
function si(s) {
  const t = s?.["building-color"];
  return (typeof t == "string" ? t.trim() : "") || "grey";
}
function Ut(s, t, e, n, i) {
  const r = s?.[t], o = typeof r == "number" ? r : typeof r == "string" ? parseFloat(r) : NaN;
  return Number.isFinite(o) ? ni(Math.round(o), n, i) : e;
}
function ii(s) {
  const t = s?.["map-theme-mode"];
  return t === "dark" || t === "light" || t === "custom" ? t : "auto";
}
function ri(s) {
  return `map-color-${s}`;
}
function oi(s) {
  return `map-show-${s}`;
}
function ai(s, t) {
  const e = s?.[ri(t)];
  return typeof e == "string" ? e.trim() : "";
}
function ci(s, t) {
  return s?.[oi(t)] !== !1;
}
function hi(s) {
  return Ut(s, "display-radius", qe, Ze, Le);
}
function li(s) {
  return Ut(s, "building-count", cn, hn, Ce);
}
function ui(s) {
  return s?.["building-real-size"] !== !1;
}
function fi(s) {
  return Ut(s, "building-height", Ie, ln, un);
}
function di(s, t) {
  return `--${(s ?? "").trim() || t}-color`;
}
function ve(s, t, e, n = "") {
  const i = (t ?? "").trim();
  return /^(#|rgb)/i.test(i) ? i : !i && !n ? e : bt(s, di(i, n), e);
}
function bt(s, t, e) {
  if (!s)
    return e;
  const n = getComputedStyle(s).getPropertyValue(t).trim();
  if (/^#[0-9a-f]{6}$/i.test(n))
    return n;
  if (/^#[0-9a-f]{3}$/i.test(n))
    return "#" + n.slice(1).split("").map((r) => r + r).join("");
  const i = n.match(/rgba?\(\s*([0-9.]+)[,\s]+([0-9.]+)[,\s]+([0-9.]+)/i);
  if (i) {
    const r = (o) => Math.max(0, Math.min(255, Math.round(parseFloat(o)))).toString(16).padStart(2, "0");
    return "#" + r(i[1]) + r(i[2]) + r(i[3]);
  }
  return e;
}
function pi(s) {
  try {
    const t = bt(s, "--primary-background-color", "#ffffff");
    return (0.299 * U(t, 1) + 0.587 * U(t, 3) + 0.114 * U(t, 5)) / 255 < 0.5;
  } catch {
  }
  return !1;
}
const Mt = /* @__PURE__ */ new Map(), Re = 6e5;
function gi(s) {
  const t = Mt.get(s);
  return t ? Date.now() - t.ts > wn ? (Mt.delete(s), null) : t.data : null;
}
const Et = class Et {
  constructor(t, e, n, i, r = !1, o = "") {
    this._curveInput = null, this._fetchLat = 0, this._fetchLon = 0, this._mapReady = !1, this._homeHourlyData = null, this._selectedTime = null, this._lastAtmosphereAlt = -999, this._lastGroundAlt = -999, this._rateLimitStreak = 0, this._otherErrorStreak = 0, this._obsW = -1, this._obsH = -1, this._paused = !1, this._sensorIrradianceSamples = null, this.cacheKey = "", this._autoRotateLastFrame = 0, this._autoRotateLastUserAction = 0, this._buildingsData = null, this._buildingsRaw = null, this._buildingsFetchDone = !1, this._buildingsLocKey = "", this._grown = !1, this._cachedCanvasCssW = 0, this._cachedCanvasCssH = 0, this.homeLat = n[1], this.homeLon = n[0], this.homeElevation = typeof i == "number" && Number.isFinite(i) ? i : void 0, this.cfg = { ...e }, this._editMode = r, this.cacheKey = o, this._fetchLat = this.homeLat, this._fetchLon = this.homeLon, this._initMapInstance(t);
  }
  //_weatherTimer holds either a setInterval id (refresh) or a setTimeout id (back-off); the ID spaces
  //aren't guaranteed disjoint by spec, so clear both.
  _clearWeatherTimer() {
    this._weatherTimer !== void 0 && (window.clearInterval(this._weatherTimer), window.clearTimeout(this._weatherTimer), this._weatherTimer = void 0);
  }
  setSolarIrradianceSamples(t) {
    if (!t || t.length === 0) {
      if (this._sensorIrradianceSamples === null)
        return;
      this._sensorIrradianceSamples = null, this._arcInputsCache = void 0, this._renderForCurrentSelection();
      return;
    }
    const e = [];
    for (const i of t) {
      const r = i.time.getTime();
      isFinite(r) && (!isFinite(i.wm2) || i.wm2 < 0 || e.push({ tMs: r, wm2: i.wm2 }));
    }
    e.sort((i, r) => i.tMs - r.tMs);
    const n = e.length > 0 ? e : null;
    this._sensorSamplesEqual(this._sensorIrradianceSamples, n) || (this._sensorIrradianceSamples = n, this._arcInputsCache = void 0, this._renderForCurrentSelection());
  }
  _sensorSamplesEqual(t, e) {
    if (t === e)
      return !0;
    if (t === null || e === null || t.length !== e.length)
      return !1;
    for (let n = 0; n < t.length; n++)
      if (t[n].tMs !== e[n].tMs || t[n].wm2 !== e[n].wm2)
        return !1;
    return !0;
  }
  //Nearest-neighbour lookup over the sensor history; returns the W/m² reading closest to `t` within the
  //window, else null (caller falls back to the model). Linear scan is fine for ~hourly few-day samples.
  _sensorIrradianceAt(t) {
    const e = this._sensorIrradianceSamples;
    if (!e || e.length === 0)
      return null;
    const n = t.getTime();
    let i = -1, r = Number.POSITIVE_INFINITY;
    for (let o = 0; o < e.length; o++) {
      const a = Math.abs(e[o].tMs - n);
      if (a < r)
        r = a, i = o;
      else if (a > r)
        break;
    }
    return i < 0 || r > Et.SENSOR_IRRADIANCE_WINDOW_MS ? null : e[i].wm2;
  }
  _cameraPoseStorageKey() {
    const t = this.cacheKey.trim();
    if (t)
      return `helios:camera-pose:${t}`;
    const e = Math.round(this.homeLat * 1e3) / 1e3, n = Math.round(this.homeLon * 1e3) / 1e3;
    return `helios:camera-pose:${e}:${n}`;
  }
  _readStoredPose() {
    try {
      const t = window.localStorage.getItem(this._cameraPoseStorageKey());
      if (!t)
        return null;
      const e = JSON.parse(t);
      if (e && typeof e == "object")
        return e;
    } catch {
    }
    return null;
  }
  _writeStoredPose(t) {
    try {
      window.localStorage.setItem(this._cameraPoseStorageKey(), JSON.stringify(t));
    } catch {
    }
  }
  //Resting pose at init: the stored bearing/pitch from localStorage (the drag-set angle) first, then the YAML
  //camera-*-deg keys, then the hemisphere-aware default (south up in NH, north up in SH). Wrapped/clamped
  //against stale reads.
  _initialBearing() {
    const t = this._readStoredPose(), e = t && typeof t.bearing == "number" ? t.bearing : NaN, n = Number(this.cfg["camera-bearing-deg"]), i = Number.isFinite(e) ? e : n;
    return Number.isFinite(i) ? (i % 360 + 360) % 360 : this.homeLat >= 0 ? 180 : 0;
  }
  _initialPitch() {
    const t = this._readStoredPose(), e = t && typeof t.pitch == "number" ? t.pitch : NaN, n = Number(this.cfg["camera-pitch-deg"]), i = Number.isFinite(e) ? e : n;
    return Number.isFinite(i) ? Math.max(Dt, Math.min(Ft, i)) : tn;
  }
  //True when drag-rotate/pitch and idle auto-orbit are all suppressed (locked pose). The editor/YAML
  //`camera-locked` toggle is the sole authority: a stale localStorage flag must never override it.
  isCameraLocked() {
    return this.cfg["camera-locked"] === !0;
  }
  //Persist the camera's CURRENT bearing/pitch to localStorage, so reopening the dashboard restores the exact
  //view. Called on drag-end and by the card on teardown (captures an auto-rotated bearing too). No-op before
  //the renderer exists.
  persistCameraPose() {
    this._renderer && this._writeStoredPose({
      bearing: this._renderer.getCameraBearing(),
      pitch: this._renderer.getCameraPitch()
    });
  }
  //Day curve, or null to hide it. The card owns the data and the renderer owns the projection, but the RADIUS is
  //neither's: the curve stands on the sun arc projected down, and the arc scale lives here. So the card hands over
  //everything but the radius, and this stamps it on.
  setDayCurve(t) {
    this._curveInput = t;
  }
  //Screen-space curve for one instant, as the two depth passes the card layers around its chips. Projected here
  //rather than in the renderer because the curve is a READING, not scene geometry: like the sun arc it has to
  //reach above the chips, and nothing the renderer draws can - #map-container is its own stacking context, so its
  //whole subtree is pinned below the HUD. Being a HUD layer also puts it clear of the buildings, which it used to
  //cut straight through.
  projectDayCurve(t) {
    if (!this._curveInput || !this._renderer)
      return null;
    const e = ft(t, this.homeLat, this.homeLon), n = { ...this._curveInput, radiusM: Ot * this._sunArcScale() };
    return Gs(this._renderer.camera, n, e);
  }
  //Home prism colour, driven by the card's active chip: `color` is the chip's accent. `animate` plays the
  //squash/grow on a chip change; an instant set is used for same-chip scrubs.
  setHomeAppearance(t, e) {
    this._renderer && (e ? this._renderer.animateHomeTo(t) : this._renderer.setHome(t));
  }
  //No zoom in the 2.5D renderer (the camera sits at one fixed altitude); return a fixed constant so the
  //sun-arc-scale memo key keeps a stable value.
  getCameraZoom() {
    return 18;
  }
  //Time-based auto-orbit around the home, counter to the sun's apparent motion so camera and sun visually
  //counter-orbit. Idempotent rAF loop integrating in seconds (delta-time) so speed is constant across
  //refresh rates; pauses for AUTO_ROTATE_INACTIVITY_MS after every user gesture, then resumes from the
  //camera's current bearing. Self-terminates when the renderer goes away or rotation is disabled;
  //updateConfig re-arms it when the toggle/lock flips back.
  _startAutoRotateLoop() {
    if (this._autoRotateRaf !== void 0 || !this._renderer)
      return;
    this._autoRotateLastFrame = performance.now(), this._autoRotateLastUserAction = 0, this._autoRotateBearing = this._renderer.getCameraBearing();
    const t = (e) => {
      const n = this._renderer;
      if (!n) {
        this._autoRotateRaf = void 0;
        return;
      }
      if (this._paused) {
        this._autoRotateRaf = void 0;
        return;
      }
      const i = Math.max(0, e - this._autoRotateLastFrame) / 1e3;
      this._autoRotateLastFrame = e;
      const r = Date.now() - this._autoRotateLastUserAction, o = this.cfg["auto-rotate-enabled"] === !0, a = this.isCameraLocked();
      if (!o || a) {
        this._autoRotateRaf = void 0;
        return;
      }
      r >= Kt ? ((this._autoRotateBearing === void 0 || r - Kt < 16) && (this._autoRotateBearing = n.getCameraBearing()), this._autoRotateBearing -= nn * i, n.setCameraBearing(this._autoRotateBearing)) : this._autoRotateBearing = n.getCameraBearing(), this._autoRotateRaf = requestAnimationFrame(t);
    };
    this._autoRotateRaf = requestAnimationFrame(t);
  }
  _initMapInstance(t) {
    this._container = t, this._renderer = new ks(t, {
      shadow: "#000000",
      shadowOpacity: this._shadowOpacity()
    }), this._renderer.setCameraBearing(this._initialBearing()), this._renderer.setCameraPitch(this._initialPitch()), this._resolvePalette(), this._renderer.onAfterDraw = () => {
      this.onMapTransform?.();
    }, this._resizeObserver = new ResizeObserver((u) => {
      const _ = u[u.length - 1]?.contentRect;
      if (!_)
        return;
      const y = Math.round(_.width), S = Math.round(_.height);
      y === this._obsW && S === this._obsH || (this._obsW = y, this._obsH = S, this._cachedCanvasCssW = _.width || this._cachedCanvasCssW, this._cachedCanvasCssH = _.height || this._cachedCanvasCssH, this._arcScaleMemo = void 0);
    }), this._resizeObserver.observe(t), this._cachedCanvasCssW = t.clientWidth || this._cachedCanvasCssW, this._cachedCanvasCssH = t.clientHeight || this._cachedCanvasCssH, this._bootstrapRenderer(), t.style.touchAction = "pan-y", t.style.userSelect = "none", t.style.webkitUserSelect = "none";
    const e = 0.35, n = 0.3, i = 8;
    let r = !1, o = 0, a = 0, c = null, l = null, g = 0, f = 0, d = null;
    const m = (u, _, y) => {
      if (!this._renderer)
        return;
      const S = u - o, M = _ - a;
      o = u, a = _, this._autoRotateLastUserAction = Date.now(), this._renderer.setCameraBearing(this._renderer.getCameraBearing() - S * e);
      const b = Math.max(Dt, Math.min(
        Ft,
        this._renderer.getCameraPitch() - M * n
      ));
      this._renderer.setCameraPitch(b);
    }, p = (u) => {
      if (!this.isCameraLocked()) {
        if (u.pointerType === "touch") {
          if (l !== null)
            return;
          l = u.pointerId, g = u.clientX, f = u.clientY, o = u.clientX, a = u.clientY, d = null;
          return;
        }
        if (!(u.pointerType === "mouse" && u.button !== 0) && c === null) {
          c = u.pointerId, o = u.clientX, a = u.clientY, this._autoRotateLastUserAction = Date.now(), u.preventDefault(), r = !0;
          try {
            t.setPointerCapture(u.pointerId);
          } catch {
          }
        }
      }
    }, x = (u) => {
      if (u.pointerType === "touch") {
        if (u.pointerId !== l)
          return;
        if (d === null) {
          const _ = u.clientX - g, y = u.clientY - f;
          if (Math.hypot(_, y) < i)
            return;
          if (d = Math.abs(_) > Math.abs(y) ? "rotate" : "page", d === "page") {
            l = null;
            return;
          }
          o = u.clientX, a = u.clientY, r = !0, this._autoRotateLastUserAction = Date.now();
          return;
        }
        if (!r)
          return;
        m(u.clientX, u.clientY);
        return;
      }
      u.pointerId !== c || !r || (u.preventDefault(), m(u.clientX, u.clientY));
    }, w = (u) => {
      if (u.pointerType === "touch") {
        if (u.pointerId !== l)
          return;
        l = null, d = null, r && (r = !1, this.persistCameraPose());
        return;
      }
      if (u.pointerId !== c)
        return;
      const _ = r;
      r = !1, c = null;
      try {
        t.releasePointerCapture(u.pointerId);
      } catch {
      }
      _ && this.persistCameraPose();
    }, h = (u) => {
      u.preventDefault();
    };
    t.addEventListener("pointerdown", p), t.addEventListener("pointermove", x), t.addEventListener("pointerup", w), t.addEventListener("pointercancel", w), t.addEventListener("dragstart", h), this._dragRotateHandlers = { canvas: t, onDown: p, onMove: x, onEnd: w, onDragStart: h }, this._refreshWeather();
  }
  //Async bootstrap: resolve the basemap for the home, then mark ready, feed buildings + sun, and kick off
  //the periodic atmosphere refresh + auto-rotate loop.
  async _bootstrapRenderer() {
    const t = this._renderer;
    if (t) {
      try {
        await t.setLocation(this.homeLat, this.homeLon, this._groundStyle());
      } catch {
      }
      this._renderer === t && this._onRendererReady();
    }
  }
  //Arm the 60 s sky/atmosphere refresh, clearing any existing timer first so it never double-arms.
  //_refreshShadowsAndAtmosphere short-circuits when the sun barely moved, so the cost is negligible; the
  //paused skip avoids even that signature check while the card is invisible.
  _startSkyTimer() {
    window.clearInterval(this._skyTimer), this._skyTimer = window.setInterval(() => {
      this._paused || this._refreshShadowsAndAtmosphere();
    }, 6e4);
  }
  //Called once the renderer's basemap has resolved: feeds the (possibly already-cached) buildings, paints
  //the first atmosphere pass, arms the sky refresh + auto-rotate loop, and renders the current selection.
  _onRendererReady() {
    this._renderer && (this._mapReady = !0, this._applyBuildings(), this._ensureBuildings(), this._lastAtmosphereAlt = -999, this._refreshShadowsAndAtmosphere(), this._startSkyTimer(), this._startAutoRotateLoop(), this._homeHourlyData && this._renderForCurrentSelection());
  }
  //Resolve a stored map colour (a ui_color token or a raw #hex / rgb()) to a paintable colour.
  _resolveMapColor(t, e) {
    return ve(this._container, t, e);
  }
  //The vector basemap style for the active config: 'auto' follows the HA theme, 'dark'/'light' force a
  //polarity, 'custom' takes the per-layer colours + visibility (seeded off the theme default for unset keys).
  _groundStyle() {
    const t = this._container ? pi(this._container) : !1, e = ii(this.cfg);
    if (e === "custom") {
      const i = te(t), r = { ...i }, o = /* @__PURE__ */ new Set();
      for (const a of Be) {
        const c = ai(this.cfg, a);
        c && (r[a] = this._resolveMapColor(c, i[a])), ci(this.cfg, a) || o.add(a);
      }
      return { palette: r, hidden: o };
    }
    return { palette: te(e === "dark" ? !0 : e === "light" ? !1 : t), hidden: /* @__PURE__ */ new Set() };
  }
  //Push the full scene palette to the renderer from the live HA theme tokens + the building-opacity
  //config. Re-run on init and on every theme flip.
  _resolvePalette() {
    this._renderer?.setPalette({
      home: bt(this._container, "--energy-grid-consumption-color", "#488fc2"),
      neighbor: this._buildingColor(),
      shadow: bt(this._container, "--shadow-color", "#000000"),
      shadowOpacity: this._shadowsEnabled() ? this._shadowOpacity() : 0,
      neighborOpacity: this._buildingOpacity()
    }), this._renderer?.setGroundStyle(this._groundStyle());
  }
  //Master shadow toggle. False = no cast shadows; true = shadows cast from building footprints.
  _shadowsEnabled() {
    return this.cfg["shadows-enabled"] !== !1;
  }
  _shadowOpacity() {
    const t = Number(this.cfg["shadow-opacity"]);
    return Number.isFinite(t) ? Math.max(0, Math.min(1, t)) : sn;
  }
  //Resolve weather variables at a given time from the home location. Source: _homeHourlyData; the pure
  //lookup lives in engine/weather-resolve (null returns the empty sentinel so timeline ramps render flat,
  //shortwave = -1 means no model value this hour and the caller falls back to Haurwitz).
  _getWeatherAtTime(t) {
    return Js(this._homeHourlyData, t);
  }
  //Public wrapper for _getTimeRange so the card's 30 s tick can re-fetch the window after midnight rollover.
  getTimelineRange() {
    return this._getTimeRange();
  }
  //Card -> engine: set the active rolling window. Card owns the source of truth; engine just renders it.
  setPeriodDays(t, e) {
    this._periodPastDays = t, this._periodFutureDays = e;
  }
  //Visible timeline window: pastDays before today through futureDays after, from local midnight,
  //inclusive of today. The Open-Meteo payload may stretch further (calibration), but the axis is clipped.
  _getTimeRange() {
    const t = this._periodPastDays ?? 2, e = this._periodFutureDays ?? 1, n = /* @__PURE__ */ new Date();
    n.setHours(0, 0, 0, 0);
    const i = n.getTime() - t * 864e5, r = n.getTime() + (e + 1) * 864e5;
    return { start: new Date(i), end: new Date(r) };
  }
  _renderForCurrentSelection() {
    if (!this._renderer)
      return;
    const t = this._selectedTime ?? /* @__PURE__ */ new Date(), e = this._getWeatherAtTime(t), n = Se(t, this.homeLat, this.homeLon, e.cloudCover);
    let i = -1;
    e.shortwave >= 0 && (i = Math.max(0, Math.min(100, e.shortwave / 1e3 * 100)));
    const r = this._sensorIrradianceAt(t), o = r !== null ? Math.max(0, Math.min(100, r / 1e3 * 100)) : -1;
    let a, c;
    o >= 0 ? (a = o, c = "sensor") : i >= 0 ? (a = i, c = "shortwave") : (a = n, c = "haurwitz"), this.onWeatherUpdate?.(
      {
        cloudCover: e.cloudCover,
        cloudLow: e.cloudLow,
        cloudMid: e.cloudMid,
        cloudHigh: e.cloudHigh,
        timeRange: this._getTimeRange(),
        isLiveTime: this._selectedTime === null,
        pvPower: a,
        pvPowerHaurwitz: n,
        pvPowerShortwave: i,
        irradianceSource: c
      }
    );
  }
  //Global display radius from the display-radius slider (50-500 m, default 200); the buildings fetch +
  //shadow fade band both derive their boundary from it, so geometry stops at one consistent edge.
  _buildingRadiusMeters() {
    return hi(this.cfg);
  }
  //Resolves the configured surroundings opacity (0..1). Falls back
  //to DEFAULT_BUILDING_OPACITY for missing or invalid input.
  _buildingOpacity() {
    const t = Number(this.cfg["building-opacity"]);
    return Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : Je;
  }
  //Cluster radius (m): every building whose centroid is within it (or that contains the home) joins the
  //home group at full opacity, so attached outbuildings read as one with the house. 0 = single-polygon home.
  _buildingClusterRadiusMeters() {
    const t = Number(this.cfg["building-cluster-radius"]);
    return !Number.isFinite(t) || t < 0 ? Qe : Math.min(100, t);
  }
  //Building base tint: the configured ui_color token resolved to #rrggbb off the live theme (canvas
  //drawing needs a concrete hex, not a CSS var). Shared by the renderer palette and the diagnostics
  //snapshot, so a building-colour change re-tints via _resolvePalette without a refetch.
  _buildingColor() {
    return ve(this._container, si(this.cfg), "#9e9e9e", "grey");
  }
  //Location-keyed key for the raw fetch + shared cache. Options are deliberately absent: a building-option
  //change keeps the same key, so it never triggers a re-fetch, only a re-interpret.
  _buildingsLocationKey() {
    return `${this.homeLat.toFixed(6)}|${this.homeLon.toFixed(6)}`;
  }
  //Ensure the raw footprints for the current LOCATION are in hand, then interpret + render them. Re-fetches
  //the tiles only when the home location changed; a pure option change finds the raw data already present
  //and just re-interprets via _applyBuildings (no network).
  _ensureBuildings() {
    if (!this._renderer)
      return;
    const t = this._buildingsLocationKey();
    if (this._buildingsRaw && this._buildingsLocKey === t) {
      this._applyBuildings();
      return;
    }
    const e = gi(t);
    if (e) {
      this._buildingsRaw = e, this._buildingsFetchDone = !0, this._buildingsLocKey = t, this._applyBuildings(), this._lastAtmosphereAlt = -999, this._refreshShadowsAndAtmosphere();
      return;
    }
    this._buildingsAbort?.abort(), this._clearBuildingsRetry();
    const n = new AbortController();
    this._buildingsAbort = n, Ms(this.homeLat, this.homeLon, n.signal).then((i) => {
      if (!(n.signal.aborted || !this._renderer)) {
        if (i === null) {
          this._buildingsFetchDone = !0, this._scheduleBuildingsRetry(), this._applyBuildings();
          return;
        }
        this._buildingsRaw = i, this._buildingsFetchDone = !0, this._buildingsLocKey = t, Mt.set(t, { data: i, ts: Date.now() }), this._applyBuildings(), this._lastAtmosphereAlt = -999, this._refreshShadowsAndAtmosphere();
      }
    }).catch(() => {
    });
  }
  //Editor "force building download": drop every cache layer for the current location (persisted raw,
  //shared module cache, in-memory raw) and re-fetch right away, bypassing any pending outage retry.
  forceBuildingsRefetch() {
    xs(this.homeLat, this.homeLon), Mt.delete(this._buildingsLocationKey()), this._buildingsRaw = null, this._buildingsFetchDone = !1, this._buildingsLocKey = "", this._clearBuildingsRetry(), this._ensureBuildings();
  }
  _scheduleBuildingsRetry() {
    this._buildingsRetryTimer === void 0 && (this._buildingsRetryTimer = window.setTimeout(() => {
      this._buildingsRetryTimer = void 0, this._renderer && this._ensureBuildings();
    }, yn));
  }
  _clearBuildingsRetry() {
    this._buildingsRetryTimer !== void 0 && (window.clearTimeout(this._buildingsRetryTimer), this._buildingsRetryTimer = void 0);
  }
  //Interpret the raw footprints with the CURRENT options (radius/count/real-size/height/cluster) and hand
  //the result to the renderer (it extrudes home + surroundings and casts their shadows itself). Pure +
  //cheap, so this is the re-render path for every building-option change (no tile round-trip).
  _applyBuildings() {
    if (this._renderer) {
      if (this._buildingsRaw === null && !this._buildingsFetchDone) {
        this._buildingsData = [], this._pushRenderableSources();
        return;
      }
      this._buildingsData = vs(this._buildingsRaw ?? [], {
        radiusM: this._buildingRadiusMeters(),
        count: li(this.cfg),
        realSize: ui(this.cfg),
        fixedHeightM: fi(this.cfg),
        clusterRadiusM: this._buildingClusterRadiusMeters()
      }), this._pushRenderableSources();
    }
  }
  //Hand the interpreted footprints to the renderer. `buildings` is empty during the loading window (no fetch
  //settled yet) and otherwise carries at least the fallback house.
  _pushRenderableSources() {
    if (!this._renderer)
      return;
    const t = this._buildingsData ?? [];
    this._renderer.setBuildings(t), t.length && !this._grown && (this._grown = !0, this._editMode || this._renderer.animateGrowth());
  }
  //Drive the renderer's sun position for the current (live or scrubbed) time. The renderer paints the
  //building face shading and cast shadows itself from this azimuth/altitude via one setter, and the ground
  //re-tints through the graded day/night palette. The ≥1.5° altitude throttle (~6 min of motion) avoids needless redraws.
  _refreshShadowsAndAtmosphere() {
    if (!this._renderer)
      return;
    const t = this._selectedTime ?? /* @__PURE__ */ new Date(), e = ft(t, this.homeLat, this.homeLon), { altitude: n, azimuth: i } = e;
    Math.abs(n - this._lastAtmosphereAlt) < 1.5 || (this._lastAtmosphereAlt = n, this._renderer.setPalette({
      shadowOpacity: this._shadowsEnabled() ? this._shadowOpacity() : 0
    }), this._renderer.setSun(i, n), Math.abs(n - this._lastGroundAlt) >= 4 && (this._lastGroundAlt = n, this._renderer.setGroundAltitude(n)));
  }
  async _refreshWeather(t, e) {
    const n = t ?? this.homeLat, i = e ?? this.homeLon;
    this._fetchAbortController?.abort(), this._fetchAbortController = new AbortController();
    const r = this._fetchAbortController.signal;
    this._clearWeatherTimer();
    try {
      const o = "high";
      this._homeHourlyData = await qs(
        n,
        i,
        this.homeElevation,
        o,
        r
      ), this._renderForCurrentSelection(), this._rateLimitStreak = 0, this._otherErrorStreak = 0, this._selectedTime === null && !this._paused && (this._weatherTimer = window.setInterval(
        () => this._refreshWeather(this._fetchLat, this._fetchLon),
        Re
      ));
    } catch (o) {
      if (o.name === "AbortError" || (this.onWeatherUpdate?.(
        {
          cloudCover: 0,
          cloudLow: 0,
          cloudMid: 0,
          cloudHigh: 0,
          timeRange: this._getTimeRange(),
          isLiveTime: this._selectedTime === null,
          pvPower: 0,
          pvPowerHaurwitz: 0,
          pvPowerShortwave: -1,
          irradianceSource: "haurwitz"
        }
      ), this._paused))
        return;
      let a;
      if (o.status === 429) {
        const c = Math.min(this._rateLimitStreak, Vt.length - 1);
        a = Vt[c], this._rateLimitStreak++, this._weatherTimer = window.setTimeout(
          () => this._refreshWeather(this._fetchLat, this._fetchLon),
          a
        );
      } else {
        const c = Math.min(this._otherErrorStreak, qt.length - 1);
        a = qt[c], this._otherErrorStreak++, this._weatherTimer = window.setTimeout(
          () => this._refreshWeather(this._fetchLat, this._fetchLon),
          a
        );
      }
    }
  }
  //Wipe cached Open-Meteo payloads, drop the in-memory snapshot, and re-fetch (editor's "reset data
  //cache" button). Returns the count removed for a UI confirmation.
  resetDataCache() {
    const t = Ys();
    return this._homeHourlyData = null, this._refreshWeather(this._fetchLat, this._fetchLon), t;
  }
  //IntersectionObserver gate: an off-screen/hidden-tab card calls setPaused(true) to stop the periodic
  //refresh and dome re-projection. Un-pause does one immediate refresh so the sun matches now, not where
  //it was when the card scrolled away.
  //Repaint the vector ground from its cached features. No network, no re-tiling: the geometry is already in
  //memory, this only re-runs the painter.
  //
  //Needed because the ground is a CANVAS painted ONCE, then only moved about by a CSS transform; the draw loop
  //never touches its pixels. Browsers are free to drop a canvas's backing store while a tab sits in the
  //background, and nothing here would ever put it back: the map came back blank while the SVG buildings, being
  //DOM, survived untouched. That is the exact shape of the "left it on a wall tablet and the basemap vanished"
  //report, and a wall tablet is precisely where a card sits idle for hours.
  repaintGround() {
    this._renderer?.setGroundStyle(this._groundStyle());
  }
  setPaused(t) {
    this._paused !== t && (this._paused = t, t ? (this._skyTimer !== void 0 && (window.clearInterval(this._skyTimer), this._skyTimer = void 0), this._clearWeatherTimer()) : (this._refreshShadowsAndAtmosphere(), this._startAutoRotateLoop(), this._startSkyTimer(), this._weatherTimer === void 0 && this._refreshWeather(this._fetchLat, this._fetchLon)));
  }
  isPaused() {
    return this._paused;
  }
  //True once the camera has measured a real viewport. The HUD gates on it so its projections never centre
  //on the (0,0) seed (which would flash the whole HUD into the top-left for a frame).
  isViewportReady() {
    return this._renderer?.camera.hasViewport ?? !1;
  }
  //Move the home to new coordinates: re-tile the basemap, re-fetch the buildings + weather for the new
  //location, and re-cast shadows.
  setHome(t, e) {
    t === this.homeLat && e === this.homeLon || (this.homeLat = t, this.homeLon = e, this._fetchLat = t, this._fetchLon = e, this._renderer?.setLocation(t, e, this._groundStyle()), this._ensureBuildings(), this._lastAtmosphereAlt = -999, this._refreshShadowsAndAtmosphere(), this._refreshWeather(t, e));
  }
  //Screen-space layout of the on-map readout chips and their leader lines. Returns positions (CSS px
  //relative to the canvas) for the cloud chip (outside the ring), PV chip, battery SoC/Power chips, the
  //grid chip, the ring edge (hemisphere-aware anchor direction for the cloud fill interp), and
  //the projected home point (chip-leader anchor / disc centre). Null when the map isn't ready (card skips
  //the overlay that frame).
  projectHomeLabelLayout() {
    if (!this._renderer)
      return null;
    const t = this._projectScenePoint(this.homeLon, this.homeLat, 0);
    if (!t)
      return null;
    const e = this._heliosScale(), n = this._clusterLiftScale(), i = 84 * e, r = 60 * e, o = 28 * n, a = t.y - o, c = t.x, l = a - r, g = t.x + i, f = a - r / 2, d = t.x - i, m = a - r / 2, p = a + r / 2, x = a + r;
    return {
      pvLabel: { x: c, y: l },
      batteryLabel: { x: g, y: f },
      gridLabel: { x: d, y: m },
      groupLabels: [
        { x: d, y: p },
        //slot 0: top-left
        { x: d, y: x },
        //slot 1: bottom-left
        { x: g, y: p },
        //slot 2: top-right
        { x: g, y: x }
        //slot 3: bottom-right
      ],
      home: { x: t.x, y: a }
    };
  }
  //Horizontal chip-cluster spread ramp (MAX 1.6); the pure ramp math lives in engine/hud-layout.
  _heliosScale() {
    const t = Math.min(this._cachedCanvasCssW || 1 / 0, this._cachedCanvasCssH || 1 / 0);
    return Ee(t, 1.6);
  }
  //Steeper vertical-lift ramp (MAX 2.4 vs _heliosScale's 1.6) so the chip->home leader keeps pace with
  //canvas growth and the home stays anchored low. Same FLOOR/TOP breakpoints so transitions hinge together.
  _clusterLiftScale() {
    const t = Math.min(this._cachedCanvasCssW || 1 / 0, this._cachedCanvasCssH || 1 / 0);
    return Ee(t, 2.4);
  }
  //Dynamic sun-arc radius scale: size the arc so its widest on-screen reach is a fixed fraction of the
  //card's smaller side at any size/zoom/home. Measure ground px-per-metre at the home via an 8-direction
  //probe circle, taking the max home->point distance (the projected ellipse's semi-major axis, invariant
  //to bearing/pitch) so the arc holds steady through auto-rotation. Memoised per (canvas, zoom).
  _sunArcScale() {
    const t = this._cachedCanvasCssW, e = this._cachedCanvasCssH, n = Math.min(t || 1 / 0, e || 1 / 0), i = this._renderer ? this.getCameraZoom() : -1, r = this._arcScaleMemo;
    if (r && r.w === t && r.h === e && r.zoom === i)
      return r.scale;
    let o = Qs(n);
    if (this._renderer && Number.isFinite(n) && n > 0) {
      const a = Math.PI / 180, c = G, l = G * Math.cos(this.homeLat * a), g = 60, f = this._projectScenePoint(this.homeLon, this.homeLat, 0);
      if (f) {
        let d = 0;
        for (let p = 0; p < 8; p++) {
          const x = p / 8 * 2 * Math.PI, w = g * Math.sin(x), h = g * Math.cos(x), u = this._projectScenePoint(
            this.homeLon + w / l,
            this.homeLat + h / c,
            0
          );
          if (!u)
            continue;
          const _ = Math.hypot(u.x - f.x, u.y - f.y);
          _ > d && (d = _);
        }
        const m = d / g;
        if (m > 0) {
          const x = 0.41 * n / m;
          o = Math.max(0.72, Math.min(x / Ot, 6));
        }
      }
    }
    return this._arcScaleMemo = { w: t, h: e, zoom: i, scale: o }, o;
  }
  //Public accessor so the card scales the sun disc + halo with the arc radius (else the disc stays its
  //grid-tuned pixel size and reads as a tiny dot on a giant curve on a fullscreen canvas).
  getSunArcScale() {
    return this._sunArcScale();
  }
  //Keystone projection: lon/lat/altitude -> screen px via the SceneCamera. Every card-facing projection
  //method (projectSunScene, projectHomeLabelLayout, getSunArcScale) routes through here. Coordinates are converted to local metres relative to
  //the home, then the camera's project3() returns {x, y, depth}. The camera basis is refreshed each frame
  //by the renderer's _draw (setViewport), so this is a cheap per-point transform with no per-frame cache.
  _projectScenePoint(t, e, n) {
    if (!this._renderer)
      return null;
    const i = G, r = G * Math.cos(this.homeLat * Math.PI / 180), o = (t - this.homeLon) * r, a = (e - this.homeLat) * i;
    return this._renderer.camera.project3(o, a, n);
  }
  //Screen-space layout of the solar arc, the sun's current position, and the incidence ray. Null until
  //ready. Each arc point carries the irradiance (W/m², live cloud applied uniformly across the day, a
  //simplification that stays reactive without a per-hour forecast) and a `nearness` in [0..1] (1 =
  //nearest depth) the card uses to scale segment thickness + sun-disc radius for a perspective ribbon.
  projectSunScene(t) {
    if (!this._renderer)
      return null;
    const e = this._projectScenePoint(this.homeLon, this.homeLat, 0);
    if (!e)
      return null;
    const n = new Date(t);
    n.setHours(0, 0, 0, 0);
    const r = 24 * 60 * 60 * 1e3 / vt, o = this._homeHourlyData ? this._getWeatherAtTime(t)?.cloudCover ?? 0 : 0, a = n.getTime(), c = Math.round(o), l = Math.round(this._sunArcScale() * 100);
    let g = this._arcInputsCache;
    if (!g || g.dayStartMs !== a || g.cloudPctInt !== c || g.scaleKey !== l) {
      const v = [];
      for (let R = 0; R < vt; R++) {
        const A = new Date(a + R * r), L = this._sunSpherePoint(A);
        if (!L) {
          v.push(null);
          continue;
        }
        const T = this._sensorIrradianceAt(A), F = T !== null ? T : Nt(A, this.homeLat, this.homeLon, o);
        v.push({
          lon: L.lon,
          lat: L.lat,
          altitudeM: L.altitudeM,
          altitudeDeg: L.altitudeDeg,
          wm2: F,
          //altitudeM is R·sin(α), same sign as α, so < 0 means below the horizon. Surface a flag,
          //not the value, since the card only switches render mode (solid vs dotted).
          belowHorizon: L.altitudeM < 0
        });
      }
      g = { dayStartMs: a, cloudPctInt: c, scaleKey: l, samples: v }, this._arcInputsCache = g;
    }
    const f = [];
    for (let v = 0; v < vt; v++) {
      const R = g.samples[v];
      if (!R)
        continue;
      const A = this._projectScenePoint(R.lon, R.lat, R.altitudeM);
      A && f.push({
        x: A.x,
        y: A.y,
        depth: A.depth,
        altitude: R.altitudeDeg,
        belowHorizon: R.belowHorizon
      });
    }
    const d = this._sunSpherePoint(t), m = ft(t, this.homeLat, this.homeLon).altitude, p = this._sensorIrradianceAt(t), x = p !== null ? p : Nt(t, this.homeLat, this.homeLon, o);
    let w = null;
    d && (w = this._projectScenePoint(d.lon, d.lat, d.altitudeM)), w || (w = { ...e, depth: e.depth });
    let h = 1 / 0, u = -1 / 0;
    for (const v of f)
      v.depth < h && (h = v.depth), v.depth > u && (u = v.depth);
    w.depth < h && (h = w.depth), w.depth > u && (u = w.depth);
    const _ = u - h || 1, y = (v) => (v - h) / _, S = f.map((v) => ({
      x: v.x,
      y: v.y,
      altitude: v.altitude,
      nearness: y(v.depth),
      belowHorizon: v.belowHorizon
    })), M = ei(m, en);
    let b = null, E = null;
    for (let v = 1; v < g.samples.length; v++) {
      const R = g.samples[v - 1], A = g.samples[v];
      if (!R || !A)
        continue;
      const L = R.altitudeDeg < gt, T = A.altitudeDeg < gt;
      if (L === T)
        continue;
      const F = R.altitudeDeg - gt, W = A.altitudeDeg - gt - F, X = Math.abs(W) < 1e-6 ? 0.5 : -F / W, I = Math.max(0, Math.min(1, X)), B = R.lon + (A.lon - R.lon) * I, K = R.lat + (A.lat - R.lat) * I, O = this._projectScenePoint(B, K, 0);
      if (!O)
        continue;
      const Y = this._projectScenePoint(R.lon, R.lat, R.altitudeM), C = this._projectScenePoint(A.lon, A.lat, A.altitudeM), N = Y && C ? Math.atan2(C.y - Y.y, C.x - Y.x) : 0, V = new Date(a + (v - 1 + I) * r), P = { x: O.x, y: O.y, angleRad: N, time: V };
      L && !T ? b = P : !L && T && (E = P);
    }
    return {
      arc: S,
      sun: {
        x: w.x,
        y: w.y,
        irradiance: x,
        altitude: m,
        nearness: y(w.depth)
      },
      home: { x: e.x, y: e.y },
      daylight: M,
      sunrise: b,
      sunset: E
    };
  }
  //date -> 3D point on the celestial hemisphere (centred on home) for _projectScenePoint; the pure
  //geometry lives in engine/sun-arc, fed the current kiosk arc scale.
  _sunSpherePoint(t) {
    return ti(t, this.homeLat, this.homeLon, this._sunArcScale());
  }
  //Set the scrub time (null = live). Swaps the weather refresh cadence and re-renders.
  setSelectedTime(t) {
    this._selectedTime = t, t === null ? (this._clearWeatherTimer(), this._paused || (this._weatherTimer = window.setInterval(
      () => this._refreshWeather(this._fetchLat, this._fetchLon),
      Re
    ))) : this._clearWeatherTimer(), this._mapReady && (this._lastAtmosphereAlt = -999, this._renderForCurrentSelection(), this._refreshShadowsAndAtmosphere());
  }
  //Hourly series for the chart (one entry per hour over the forecast window): irradiance (W/m², sensor ->
  //shortwave -> Haurwitz fallback so the curve stays continuous past the model horizon), effective cloud
  //and the per-altitude bands. Null until the first fetch. The card re-renders the chart on every onWeatherUpdate.
  getTimelineSeries() {
    const t = this._homeHourlyData;
    if (!t || !t.times.length)
      return null;
    const e = t.times.map((o, a) => {
      const c = this._sensorIrradianceAt(t.times[a]);
      if (c !== null)
        return c;
      const l = t.shortwave[a] ?? -1;
      return l >= 0 ? l : Se(t.times[a], this.homeLat, this.homeLon, t.cloudCover[a] ?? 0) * 10;
    }), n = t.times.map((o, a) => t.cloudLow[a] ?? 0), i = t.times.map((o, a) => t.cloudMid[a] ?? 0), r = t.times.map((o, a) => t.cloudHigh[a] ?? 0);
    return {
      times: t.times.slice(),
      irradiance: e,
      cloudLow: n,
      cloudMid: i,
      cloudHigh: r
    };
  }
  updateConfig(t) {
    const e = this._buildingRadiusMeters(), n = this._shadowOpacity(), i = this._shadowsEnabled(), r = this.cfg["auto-rotate-enabled"] === !0, o = this.isCameraLocked();
    this.cfg = { ...t };
    const a = this.cfg["auto-rotate-enabled"] === !0, c = this.isCameraLocked();
    if (a && !c && !(r && !o) && this._renderer && this._startAutoRotateLoop(), o !== c && this._renderer && (this._writeStoredPose({
      bearing: this._renderer.getCameraBearing(),
      pitch: this._renderer.getCameraPitch()
    }), this._renderer.scheduleRedraw()), !this._renderer)
      return;
    const f = this._buildingRadiusMeters();
    this._ensureBuildings(), f !== e && (this._lastAtmosphereAlt = -999, this._refreshShadowsAndAtmosphere());
    const d = this._shadowOpacity(), m = this._shadowsEnabled();
    this._resolvePalette(), (d !== n || m !== i) && (this._lastAtmosphereAlt = -999, this._refreshShadowsAndAtmosphere()), this._renderer.scheduleRedraw(), this._homeHourlyData && this._mapReady && this._renderForCurrentSelection();
  }
  cleanup() {
    if (this._clearWeatherTimer(), window.clearInterval(this._skyTimer), this._fetchAbortController?.abort(), this._buildingsAbort?.abort(), this._clearBuildingsRetry(), this._arcInputsCache = void 0, this._resizeObserver?.disconnect(), this._autoRotateRaf !== void 0 && (cancelAnimationFrame(this._autoRotateRaf), this._autoRotateRaf = void 0), this._dragRotateHandlers) {
      const t = this._dragRotateHandlers;
      t.canvas.removeEventListener("pointerdown", t.onDown), t.canvas.removeEventListener("pointermove", t.onMove), t.canvas.removeEventListener("pointerup", t.onEnd), t.canvas.removeEventListener("pointercancel", t.onEnd), t.canvas.removeEventListener("dragstart", t.onDragStart);
    }
    this._buildingsData = null, this._buildingsRaw = null, this._buildingsFetchDone = !1, this._buildingsLocKey = "", this._homeHourlyData = null, this._dragRotateHandlers = void 0;
    try {
      this._renderer?.cleanup();
    } catch {
    }
    this._renderer = void 0, this._mapReady = !1;
  }
};
Et.SENSOR_IRRADIANCE_WINDOW_MS = 30 * 60 * 1e3;
let Ae = Et;
export {
  Ae as HeliosEngine
};
