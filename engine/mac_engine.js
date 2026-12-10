/* mac_engine.js — a re-implementation of Apple's WallpaperMacintoshExtension "program" runtime.
 *
 * - Parses the exact .program grammar shipped in macOS (regexes recovered from the binary).
 * - Compiles a program into a timeline (camera / scroll / mouse / scale / zoom tweens, lets, events).
 * - Simulates every control (button, radio, slider, text, puzzle, menu, finder icon, canvas…) at 60 Hz
 *   against the scripted mouse/keyboard, recording state histories so any time t can be rendered.
 * - frameAt(t) composes the 512×342 1-bit screen exactly like the original: scene image, controls,
 *   then the pointer using the classic CURS data/mask rule (mask=1 → paint data, mask=0 & data=1 → XOR).
 *
 * Coordinates follow Apple's files: y grows downward; controls are anchored at their bottom-left
 * pixel (inclusive), text-like controls at their top-left.
 */
(function (global) {
  "use strict";
  const W = 512, H = 342, TICK = 1 / 60;
  const ASSET = { img: {}, spr: {}, cur: {}, acur: {}, font: {}, programs: {} };

  // ------------------------------------------------------------------ assets
  function decodeRLE(rle) {
    const fb = new Uint8Array(W * H);
    rle.rows.forEach((spans, y) => { for (const [x, l] of spans) fb.fill(1, y * W + x, y * W + x + l); });
    return fb;
  }
  function load(A) {
    for (const [k, v] of Object.entries(A.images)) ASSET.img[k] = decodeRLE(v);
    for (const [k, v] of Object.entries(A.sprites)) {
      ASSET.spr[k] = {
        fw: v.fw, h: v.h, n: v.n,
        frames: v.data.map(s => { const a = new Uint8Array(v.fw * v.h); for (let i = 0; i < a.length; i++) { const c = s.charCodeAt(i); a[i] = c === 98 ? 2 : c === 119 ? 1 : 0; } return a; })
      };
    }
    ASSET.cur = A.cursors; ASSET.acur = A.acur; ASSET.font = A.fonts; ASSET.programs = A.programs;
  }

  // ------------------------------------------------------------------ 1-bit drawing
  const D = {
    px(fb, x, y, v) { if (x >= 0 && x < W && y >= 0 && y < H) fb[y * W + x] = v; },
    xor(fb, x, y) { if (x >= 0 && x < W && y >= 0 && y < H) fb[y * W + x] ^= 1; },
    get(fb, x, y) { return (x >= 0 && x < W && y >= 0 && y < H) ? fb[y * W + x] : 0; },
    fill(fb, x0, y0, x1, y1, v) {
      x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W - 1, x1); y1 = Math.min(H - 1, y1);
      for (let y = y0; y <= y1; y++) fb.fill(v, y * W + x0, y * W + x1 + 1);
    },
    invert(fb, x0, y0, x1, y1) {
      x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W - 1, x1); y1 = Math.min(H - 1, y1);
      for (let y = y0; y <= y1; y++) for (let i = y * W + x0, e = y * W + x1; i <= e; i++) fb[i] ^= 1;
    },
    frame(fb, x0, y0, x1, y1, v = 1) {
      D.fill(fb, x0, y0, x1, y0, v); D.fill(fb, x0, y1, x1, y1, v); D.fill(fb, x0, y0, x0, y1, v); D.fill(fb, x1, y0, x1, y1, v);
    },
    line(fb, x0, y0, x1, y1, v = 1) {
      x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
      const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
      let err = dx + dy;
      for (;;) { D.px(fb, x0, y0, v); if (x0 === x1 && y0 === y1) break; const e2 = 2 * err; if (e2 >= dy) { err += dy; x0 += sx; } if (e2 <= dx) { err += dx; y0 += sy; } }
    },
    /** sprite frame at top-left (x,y). mode "copy" (opaque w/b), "or" (black only), "xor" (black pixels invert) */
    sprite(fb, name, frame, x, y, mode = "copy") {
      const s = ASSET.spr[name]; if (!s) return;
      const f = s.frames[((frame % s.n) + s.n) % s.n];
      for (let j = 0; j < s.h; j++) {
        const yy = y + j; if (yy < 0 || yy >= H) continue;
        for (let i = 0; i < s.fw; i++) {
          const xx = x + i; if (xx < 0 || xx >= W) continue;
          const p = f[j * s.fw + i]; if (!p) continue;
          const k = yy * W + xx;
          if (mode === "copy") fb[k] = p === 2 ? 1 : 0;
          else if (mode === "or") { if (p === 2) fb[k] = 1; }
          else if (mode === "xor") fb[k] ^= 1;          // XOR sprites (drag ghosts) invert every opaque pixel
        }
      }
    },
    glyph(font, ch) { const f = ASSET.font[font]; return f.glyphs[ch] || f.glyphs[" "]; },
    measure(font, s) { let w = 0; for (const ch of s) w += D.glyph(font, ch).w; return w; },
    text(fb, font, s, x, y, v = 1) {
      for (const ch of s) { const g = D.glyph(font, ch); for (const [gx, gy] of g.p) D.px(fb, x + gx, y + gy, v); x += g.w; }
      return x;
    },
    /** Classic Macintosh cursor: mask=1 → data colour; mask=0 & data=1 → invert the screen. */
    cursor(fb, id, hx, hy) {
      const c = ASSET.cur[id]; if (!c) return;
      const ox = Math.round(hx) - c.hx, oy = Math.round(hy) - c.hy;
      for (let j = 0; j < 16; j++) {
        const yy = oy + j; if (yy < 0 || yy >= H) continue;
        const d = c.data[j], m = c.mask[j];
        for (let i = 0; i < 16; i++) {
          const xx = ox + i; if (xx < 0 || xx >= W) continue;
          const bit = 0x8000 >> i, k = yy * W + xx;
          if (m & bit) fb[k] = (d & bit) ? 1 : 0; else if (d & bit) fb[k] ^= 1;
        }
      }
    },
    pattern(fb, x0, y0, x1, y1, rows) {
      for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) {
        const r = rows[y % rows.length];
        for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) fb[y * W + x] = r.charCodeAt(x % r.length) === 35 ? 1 : 0;
      }
    }
  };

  // ------------------------------------------------------------------ timing curves (Core Animation)
  function bezier(p1x, p1y, p2x, p2y) {
    const cx = 3 * p1x, bx = 3 * (p2x - p1x) - cx, ax = 1 - cx - bx;
    const cy = 3 * p1y, by = 3 * (p2y - p1y) - cy, ay = 1 - cy - by;
    const sx = t => ((ax * t + bx) * t + cx) * t, sy = t => ((ay * t + by) * t + cy) * t;
    const dsx = t => (3 * ax * t + 2 * bx) * t + cx;
    return x => {
      if (x <= 0) return 0; if (x >= 1) return 1;
      let t = x;
      for (let i = 0; i < 8; i++) { const e = sx(t) - x; if (Math.abs(e) < 1e-6) break; const d = dsx(t); if (Math.abs(d) < 1e-6) break; t -= e / d; }
      let lo = 0, hi = 1;
      if (Math.abs(sx(t) - x) > 1e-5) { t = x; for (let i = 0; i < 30; i++) { const v = sx(t); if (v < x) lo = t; else hi = t; t = (lo + hi) / 2; } }
      return sy(t);
    };
  }
  const CURVES = {
    linear: x => x,
    easein: bezier(0.42, 0, 1, 1),
    easeout: bezier(0, 0, 0.58, 1),
    easeinout: bezier(0.42, 0, 0.58, 1),
    easeoutback: bezier(0.34, 1.56, 0.64, 1)
  };

  // ------------------------------------------------------------------ parser (grammar from the binary)
  const RX = {
    label: /^\s*(\w+):\s*$/,
    simul: /^\s*(start|end) simultaneous\s*$/,
    cancel: /^\s*cancel async "(\w+)"\s*$/,
    gosub: /^\s*gosub (\w+)\s*$/,
    goto: /^\s*goto (\w+)\s*$/,
    ret: /^\s*return\s*$/,
    exit: /^\s*exit\s*$/,
    keyboard: /^\s*keyboard "(.*)"\s*$/,
    letStr: /^\s*let (\w+) = "(.*)"\s*$/,
    letNum: /^\s*let (\w+) = (\d+)\s*$/,
    mouse: /^\s*mouse (down|up|click)\s*$/,
    reset: /^\s*reset controls\s*$/,
    waitFor: /^\s*wait for "(\w+)" to complete\s*$/,
    wait: /^\s*wait for ([\d.]+) seconds?\s*$/,
    waitUntil: /^\s*wait until ([\d.]+) seconds? before "(\w+)" completes\s*$/,
    add: /^\s*add (\w+)(?: at (-?\d+), ?(-?\d+))?(?: size (\d+), ?(\d+))?(?: value (\d+))?(?: action "(\w+)")?(?: name "(\w+)")?\s*$/,
    tween: /^\s*(camera|scroll|mouse) to ([\d.-]+), ?([\d.-]+)(?: over ([\d.]+) seconds?(?: curve (linear|easein|easeout|easeinout|easeoutback))?(?: async "(\w+)")?)?\s*$/,
    scale: /^\s*(scale|zoom) (?:to )?(in|out|[\d.-]+)(?: over ([\d.]+) seconds?(?: curve (linear|easein|easeout|easeinout|easeoutback))?(?: async "(\w+)")?)?\s*$/
  };
  function parse(text) {
    const ins = [], labels = {};
    text.split(/\r?\n/).forEach((raw, lineNo) => {
      const line = raw.replace(/\s+$/, "");
      if (!line.trim() || /^\s*\/\//.test(line)) return;
      let m;
      if ((m = line.match(RX.label))) { labels[m[1]] = ins.length; return; }
      if ((m = line.match(RX.simul))) return ins.push({ op: m[1] === "start" ? "simStart" : "simEnd", lineNo });
      if ((m = line.match(RX.cancel))) return ins.push({ op: "cancel", id: m[1] });
      if ((m = line.match(RX.gosub))) return ins.push({ op: "gosub", label: m[1] });
      if ((m = line.match(RX.goto))) return ins.push({ op: "goto", label: m[1] });
      if (RX.ret.test(line)) return ins.push({ op: "return" });
      if (RX.exit.test(line)) return ins.push({ op: "exit" });
      if ((m = line.match(RX.keyboard))) return ins.push({ op: "keyboard", text: m[1].replace(/\\n/g, "\n").replace(/\\"/g, '"') });
      if ((m = line.match(RX.letStr))) return ins.push({ op: "let", key: m[1], value: m[2] });
      if ((m = line.match(RX.letNum))) return ins.push({ op: "let", key: m[1], value: +m[2] });
      if ((m = line.match(RX.mouse))) return ins.push({ op: "mouse", act: m[1] });
      if (RX.reset.test(line)) return ins.push({ op: "reset" });
      if ((m = line.match(RX.waitFor))) return ins.push({ op: "waitFor", id: m[1] });
      if ((m = line.match(RX.wait))) return ins.push({ op: "wait", dur: +m[1] });
      if ((m = line.match(RX.waitUntil))) return ins.push({ op: "waitUntil", secs: +m[1], id: m[2] });
      if ((m = line.match(RX.add))) return ins.push({
        op: "add", type: m[1], x: m[2] !== undefined ? +m[2] : 0, y: m[3] !== undefined ? +m[3] : 0,
        w: m[4] !== undefined ? +m[4] : undefined, h: m[5] !== undefined ? +m[5] : undefined,
        value: m[6] !== undefined ? +m[6] : undefined, action: m[7], name: m[8]
      });
      if ((m = line.match(RX.tween))) return ins.push({ op: "tween", prop: m[1], x: +m[2], y: +m[3], dur: m[4] ? +m[4] : 0, curve: m[5] || "linear", id: m[6] });
      if ((m = line.match(RX.scale))) {
        const v = m[2] === "in" ? 1 : m[2] === "out" ? 0 : +m[2];
        return ins.push({ op: "tween", prop: m[1], x: v, y: 0, dur: m[3] ? +m[3] : 0, curve: m[4] || "linear", id: m[5] });
      }
      throw new Error(`program line ${lineNo + 1}: cannot parse "${line.trim()}"`);
    });
    return { ins, labels };
  }

  // ------------------------------------------------------------------ timeline compile
  const KEY_DT = 0.1;        // seconds per typed character (6 ticks)
  const CLICK_DT = 0.05;     // mouse click = down, then up 3 ticks later

  function Track(x, y) { this.segs = [{ t0: -1, t1: -1, from: [x, y], to: [x, y], curve: "linear" }]; }
  Track.prototype.at = function (t) {
    const s = this.segs; let lo = 0, hi = s.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (s[mid].t0 <= t) lo = mid; else hi = mid - 1; }
    const g = s[lo];
    if (t >= g.t1 || g.t1 <= g.t0) return g.to;
    const p = CURVES[g.curve]((t - g.t0) / (g.t1 - g.t0));
    return [g.from[0] + (g.to[0] - g.from[0]) * p, g.from[1] + (g.to[1] - g.from[1]) * p];
  };
  Track.prototype.push = function (t0, dur, to, curve) {
    const from = this.at(t0).slice();
    this.segs.push({ t0, t1: t0 + dur, from, to, curve });
  };
  function Steps(v) { this.t = [-1]; this.v = [v]; }
  Steps.prototype.set = function (t, v) {
    const n = this.t.length - 1;
    if (this.t[n] === t) { this.v[n] = v; return; }
    if (this.v[n] === v) return;
    this.t.push(t); this.v.push(v);
  };
  Steps.prototype.at = function (t) {
    const a = this.t; let lo = 0, hi = a.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (a[mid] <= t) lo = mid; else hi = mid - 1; }
    return this.v[lo];
  };

  function compile(text, name) {
    const P = parse(text);
    const tl = {
      name,
      camera: new Track(0, 45), scroll: new Track(256, 171), mouse: new Track(0, 342),
      scale: new Track(0, 0), zoom: new Track(0, 0),
      image: new Steps(null), scene: new Steps(""), cursor: new Steps("None"), ramp: new Steps("None"),
      events: [], marks: [], duration: 0
    };
    const asyncEnd = {}, stack = [];
    let T = 0, sim = null, pc = 0, guard = 0, seq = 0;
    const now = () => (sim ? sim.t0 : T);
    const advance = d => { if (d <= 0) return; if (sim) sim.max = Math.max(sim.max, d); else T += d; };
    const ev = (t, type, data) => tl.events.push(Object.assign({ t, type, seq: seq++ }, data || {}));
    while (pc < P.ins.length && guard++ < 100000) {
      const I = P.ins[pc];
      switch (I.op) {
        case "simStart": sim = { t0: T, max: 0 }; break;
        case "simEnd": if (sim) { T = sim.t0 + sim.max; sim = null; } break;
        case "tween": {
          const t0 = now(), tr = tl[I.prop];
          tr.push(t0, I.dur, [I.x, I.y], I.curve);
          if (I.id) asyncEnd[I.id] = t0 + I.dur; else advance(I.dur);
          break;
        }
        case "wait": advance(I.dur); break;
        case "waitUntil": { const tgt = (asyncEnd[I.id] ?? now()) - I.secs; advance(tgt - now()); break; }
        case "waitFor": { const tgt = asyncEnd[I.id] ?? now(); advance(tgt - now()); break; }
        case "cancel": {
          const t = now();
          for (const k of ["camera", "scroll", "mouse", "scale", "zoom"]) {
            const s = tl[k].segs, g = s[s.length - 1];
            if (g.t1 > t && asyncEnd[I.id] === g.t1) { const v = tl[k].at(t); g.t1 = t; g.to = v.slice(); }
          }
          asyncEnd[I.id] = t; break;
        }
        case "mouse": {
          const t = now();
          if (I.act === "down") ev(t, "down"); else if (I.act === "up") ev(t, "up");
          else { ev(t, "down"); ev(t + CLICK_DT, "up"); }
          break;
        }
        case "keyboard": {
          const t = now(); let i = 0;
          for (const ch of I.text) ev(t + (i++) * KEY_DT, "key", { ch });
          advance(i * KEY_DT); break;
        }
        case "let": {
          const t = now();
          if (tl[I.key] instanceof Steps) tl[I.key].set(t, I.value);
          if (I.key === "scene") tl.marks.push({ t, scene: I.value });
          ev(t, "let", { key: I.key, value: I.value });
          break;
        }
        case "add": ev(now(), "add", { spec: I }); break;
        case "reset": ev(now(), "reset"); break;
        case "gosub": stack.push(pc + 1); pc = P.labels[I.label]; if (pc === undefined) throw new Error("unknown label " + I.label); continue;
        case "goto": pc = P.labels[I.label]; continue;
        case "return": if (!stack.length) { pc = P.ins.length; continue; } pc = stack.pop(); continue;
        case "exit": pc = P.ins.length; continue;
      }
      pc++;
    }
    tl.duration = T;
    tl.events.sort((a, b) => a.t - b.t || a.seq - b.seq);
    return tl;
  }

  // ------------------------------------------------------------------ history helper for controls
  class Hist {
    constructor(v) { this.t = [-1]; this.v = [v]; }
    set(t, v) {
      const n = this.t.length - 1, last = this.v[n];
      if (shallowEq(last, v)) return;
      if (this.t[n] === t) this.v[n] = v; else { this.t.push(t); this.v.push(v); }
    }
    at(t) {
      const a = this.t; let lo = 0, hi = a.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (a[mid] <= t) lo = mid; else hi = mid - 1; }
      return this.v[lo];
    }
    get last() { return this.v[this.v.length - 1]; }
  }
  function shallowEq(a, b) {
    if (a === b) return true;
    if (!a || !b || typeof a !== "object") return false;
    const ka = Object.keys(a); if (ka.length !== Object.keys(b).length) return false;
    for (const k of ka) { const x = a[k], y = b[k]; if (x === y) continue; if (Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => v === y[i])) continue; return false; }
    return true;
  }

  // ------------------------------------------------------------------ controls
  const CONTROL_TYPES = {};
  function registerControl(type, cls) { CONTROL_TYPES[type] = cls; }

  /** rect helper for bottom-left anchored controls (Apple: y is the bottom row, inclusive) */
  const blRect = (s, w, h) => [s.x, s.y - h + 1, s.x + w - 1, s.y];
  const inR = (r, x, y) => x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];

  class Control {
    constructor(spec, ctx, t) { this.spec = spec; this.ctx = ctx; this.t0 = t; }
    hit() { return false; }
    down() {} drag() {} up() {} reset() {} key() {}
    draw() {}
  }

  class Button extends Control {
    constructor(s, ctx, t) { super(s, ctx, t); this.r = blRect(s, s.w || 16, s.h || 16); this.h = new Hist(false); this.track = false; }
    hit(x, y) { return inR(this.r, x, y); }
    down(t, x, y) { this.track = true; this.h.set(t, true); }
    drag(t, x, y) { if (this.track) this.h.set(t, inR(this.r, x, y)); }
    up(t, x, y) { if (this.track && inR(this.r, x, y) && this.spec.action) this.ctx.emit(t, this.spec.action, this); this.track = false; this.h.set(t, false); }
    reset(t) { this.track = false; this.h.set(t, false); }
    draw(fb, t) { if (this.h.at(t)) { const r = this.r; D.invert(fb, r[0] + 1, r[1] + 1, r[2] - 1, r[3] - 1); } }
  }
  registerControl("button", Button);

  class ImageButton extends Button {
    draw(fb, t) { const r = this.r; D.sprite(fb, this.spec.name, this.h.at(t) ? 1 : 0, r[0], r[1], "copy"); }
  }
  registerControl("imagebutton", ImageButton);

  class RadioGroup extends Control { constructor(s, ctx, t) { super(s, ctx, t); this.members = []; ctx.currentGroup = this; } }
  registerControl("radiobuttongroup", RadioGroup);

  class RadioButton extends Control {
    constructor(s, ctx, t) {
      super(s, ctx, t);
      this.sprite = s.name === "None" ? null : (s.name || "RadioButton");
      const spr = this.sprite && ASSET.spr[this.sprite];
      this.r = blRect(s, s.w || (spr ? spr.fw : 16), s.h || (spr ? spr.h : 16));
      this.init = !!s.value;
      this.h = new Hist({ sel: this.init, pressed: false });
      this.group = ctx.currentGroup; if (this.group) this.group.members.push(this);
      if (this.init && s.action) ctx.emit(t, s.action, this);
      this.track = false;
    }
    hit(x, y) { return inR(this.r, x, y); }
    down(t) { this.track = true; this.h.set(t, { sel: this.h.last.sel, pressed: true }); }
    drag(t, x, y) { if (this.track) this.h.set(t, { sel: this.h.last.sel, pressed: inR(this.r, x, y) }); }
    up(t, x, y) {
      if (this.track && inR(this.r, x, y)) {
        if (this.group) for (const m of this.group.members) if (m !== this) m.h.set(t, { sel: false, pressed: false });
        this.h.set(t, { sel: true, pressed: false });
        if (this.spec.action) this.ctx.emit(t, this.spec.action, this);
      } else this.h.set(t, { sel: this.h.last.sel, pressed: false });
      this.track = false;
    }
    reset(t) { this.track = false; this.h.set(t, { sel: this.init, pressed: false }); if (this.init && this.spec.action) this.ctx.emit(t, this.spec.action, this); }
    get selected() { return this.h.last.sel; }
    draw(fb, t) {
      const st = this.h.at(t), r = this.r;
      if (!this.sprite) { if (st.sel || st.pressed) D.invert(fb, r[0], r[1], r[2], r[3]); return; }
      D.sprite(fb, this.sprite, (st.sel ? 2 : 0) + (st.pressed ? 1 : 0), r[0], r[1], "copy");
    }
  }
  registerControl("radiobutton", RadioButton);

  class Slider extends Control {
    constructor(s, ctx, t) {
      super(s, ctx, t);
      this.init = s.value !== undefined ? s.value : 24;
      this.h = new Hist(this.init); this.track = null;
    }
    thumb(v) { return [this.spec.x, this.spec.y - v - 10, this.spec.x + 22, this.spec.y - v]; }
    hit(x, y) { return inR(this.thumb(this.h.last), x, y); }
    down(t, x, y) { this.track = { y0: y, v0: this.h.last }; }
    drag(t, x, y) { if (this.track) this.h.set(t, Math.max(0, Math.min(84, Math.round(this.track.v0 + (this.track.y0 - y))))); }
    up(t, x, y) { this.drag(t, x, y); this.track = null; }
    reset(t) { this.track = null; this.h.set(t, this.init); }
    draw(fb, t) { const r = this.thumb(this.h.at(t)); D.sprite(fb, "Slider", 0, r[0], r[1], "copy"); }
  }
  registerControl("slider", Slider);

  /** Editable text (MacWrite insertion, Calculator display). value 6 = right-justified display. */
  class Text extends Control {
    constructor(s, ctx, t) {
      super(s, ctx, t);
      this.font = s.name || "Geneva9";
      const f = ASSET.font[this.font];
      this.lh = f.ascent + f.descent + f.leading;
      this.right = s.value === 6;
      this.initText = s.action !== undefined ? s.action : "";
      this.h = new Hist({ text: this.initText, a: this.initText.length, b: this.initText.length, k: t, focus: false });
      this.sel = null;
      ctx.focus = this;
      ctx.on(this, (tt, act) => {
        if (/^\d$/.test(act)) { const st = this.h.last; const txt = st.text === "0" ? act : st.text + act; this.h.set(tt, Object.assign({}, st, { text: txt, a: txt.length, b: txt.length })); }
      });
    }
    lines(text) { return text.split("\n"); }
    xOfLine(line) { return this.right ? this.spec.x - D.measure(this.font, line) : this.spec.x; }
    posAt(text, x, y) {                       // text index nearest to a point
      const L = this.lines(text); let li = Math.max(0, Math.min(L.length - 1, Math.floor((y - this.spec.y) / this.lh)));
      let idx = 0; for (let i = 0; i < li; i++) idx += L[i].length + 1;
      let cx = this.xOfLine(L[li]);
      for (const ch of L[li]) { const w = D.glyph(this.font, ch).w; if (x < cx + w / 2) return idx; cx += w; idx++; }
      return idx;
    }
    caretXY(text, i) {
      const L = this.lines(text); let li = 0;
      while (li < L.length - 1 && i > L[li].length) { i -= L[li].length + 1; li++; }
      return [this.xOfLine(L[li]) + D.measure(this.font, L[li].slice(0, i)), this.spec.y + li * this.lh, li];
    }
    hit(x, y) {
      const st = this.h.last, L = this.lines(st.text);
      const w = Math.max(60, ...L.map(l => D.measure(this.font, l)));
      return !this.right && x >= this.spec.x - 2 && x <= this.spec.x + Math.max(w, 400) && y >= this.spec.y && y < this.spec.y + this.lh * (L.length + 1);
    }
    down(t, x, y) { const st = this.h.last, i = this.posAt(st.text, x, y); this.sel = i; this.h.set(t, Object.assign({}, st, { a: i, b: i, k: t, focus: true })); }
    drag(t, x, y) { if (this.sel === null) return; const st = this.h.last, i = this.posAt(st.text, x, y); this.h.set(t, Object.assign({}, st, { a: Math.min(this.sel, i), b: Math.max(this.sel, i) })); }
    up(t, x, y) { this.drag(t, x, y); this.sel = null; }
    key(t, ch) {
      const st = this.h.last;
      const txt = st.text.slice(0, st.a) + ch + st.text.slice(st.b);
      const i = st.a + ch.length;
      this.h.set(t, { text: txt, a: i, b: i, k: t, focus: true });
    }
    reset(t) { this.h.set(t, { text: this.initText, a: this.initText.length, b: this.initText.length, k: t, focus: false }); }
    draw(fb, t) {
      const st = this.h.at(t), L = this.lines(st.text);
      L.forEach((l, i) => D.text(fb, this.font, l, this.xOfLine(l), this.spec.y + i * this.lh));
      if (st.a !== st.b) {                    // selection highlight, line by line
        const [x0, y0, l0] = this.caretXY(st.text, st.a), [x1, , l1] = this.caretXY(st.text, st.b);
        for (let li = l0; li <= l1; li++) {
          const xa = li === l0 ? x0 : this.xOfLine(L[li]);
          const xb = li === l1 ? x1 : this.xOfLine(L[li]) + D.measure(this.font, L[li]);
          const yy = this.spec.y + li * this.lh;
          if (xb > xa) D.invert(fb, xa, yy, xb - 1, yy + this.lh - 1);
        }
      } else if (st.focus) {
        const iv = this.ctx.caretInterval(t);
        if (Math.floor((t - st.k) / iv) % 2 === 0) { const [cx, cy] = this.caretXY(st.text, st.a); D.fill(fb, cx - 1, cy, cx - 1, cy + this.lh - 1, 1); }
      }
    }
  }
  registerControl("text", Text);

  class Caret extends Control {
    constructor(s, ctx, t) { super(s, ctx, t); this.r = blRect(s, s.w || 1, s.h || 15); }
    draw(fb, t) { const iv = this.ctx.caretInterval(t); if (Math.floor((t - this.t0) / iv) % 2 === 0) D.fill(fb, this.r[0], this.r[1], this.r[2], this.r[3], 1); }
  }
  registerControl("caret", Caret);

  const pad2 = n => String(n).padStart(2, "0");
  class TimeText extends Control {
    constructor(s, ctx, t) { super(s, ctx, t); this.font = s.name || "Geneva12"; }
    str(t) {
      const d = new Date(this.ctx.clock0 + t * 1000);
      if (this.ctx.var("time24", t)) return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
      const h = d.getHours() % 12 || 12, hms = `${h}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
      // System 1 (Chicago 12) clock field has no room for AM/PM; System 6 (Geneva 12) shows it
      return this.font === "Chicago12" ? hms : `${hms} ${d.getHours() < 12 ? "AM" : "PM"}`;
    }
    draw(fb, t) { D.text(fb, this.font, this.str(t), this.spec.x, this.spec.y); }
  }
  registerControl("time", TimeText);
  class DateText extends TimeText {
    str(t) { const d = new Date(this.ctx.clock0 + t * 1000); return `${d.getMonth() + 1}/${d.getDate()}/${pad2(d.getFullYear() % 100)}`; }
  }
  registerControl("date", DateText);

  /** 15-puzzle (Desk Accessory). Grid bottom-left anchored, 20-px cells, 19×19 Apple tiles. */
  class Puzzle extends Control {
    constructor(s, ctx, t) {
      super(s, ctx, t);
      this.init = [1, 2, 3, 4, 5, 0, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
      this.h = new Hist(this.init.slice());
    }
    cell(i) { return [this.spec.x + (i % 4) * 20, this.spec.y - 78 + Math.floor(i / 4) * 20]; }
    hit(x, y) { return x >= this.spec.x && x < this.spec.x + 80 && y > this.spec.y - 80 && y <= this.spec.y; }
    down(t, x, y) {
      const c = Math.floor((x - this.spec.x) / 20), r = Math.floor((y - (this.spec.y - 78)) / 20);
      if (c < 0 || c > 3 || r < 0 || r > 3) return;
      const b = this.h.last.slice(), i = r * 4 + c, e = b.indexOf(0);
      if ((Math.abs(e - i) === 1 && Math.floor(e / 4) === r) || Math.abs(e - i) === 4) { b[e] = b[i]; b[i] = 0; this.h.set(t, b); }
    }
    reset(t) { this.h.set(t, this.init.slice()); }
    draw(fb, t) { const b = this.h.at(t); for (let i = 0; i < 16; i++) { const [x, y] = this.cell(i); D.sprite(fb, "PuzzleTiles", b[i], x, y, "copy"); } }
  }
  registerControl("puzzle", Puzzle);

  /** Pull-down menu (MacWrite Style). Sprite holds the inverted title + the dropdown. */
  class Menu extends Control {
    constructor(s, ctx, t) {
      super(s, ctx, t);
      this.spr = s.name || "MacWriteStyleMenu";
      const sp = ASSET.spr[this.spr];
      const rows = Math.floor((sp.h - 19) / 16);
      this.titleR = [s.x, 0, s.x + Math.min(60, sp.fw), 18];
      this.box = [s.x + 1, 19, s.x + sp.fw - 3, 19 + 16 * rows - 1];
      this.disabled = this.spr === "MacWriteStyleMenu" ? { 6: true } : {};
      this.h = new Hist({ open: false, row: -1, flash: -1, ft: 0 }); this.track = false;
    }
    rowAt(x, y) { if (!inR(this.box, x, y)) return -1; const r = Math.floor((y - 19) / 16); return this.disabled[r] ? -1 : r; }
    hit(x, y) { return inR(this.titleR, x, y); }
    down(t, x, y) { this.track = true; this.h.set(t, { open: true, row: this.rowAt(x, y), flash: -1, ft: 0 }); }
    drag(t, x, y) { if (this.track) this.h.set(t, { open: true, row: this.rowAt(x, y), flash: -1, ft: 0 }); }
    up(t, x, y) {
      const row = this.rowAt(x, y); this.track = false;
      if (row >= 0) { this.h.set(t, { open: true, row, flash: row, ft: t }); this.ctx.emit(t, "menu" + row, this); this.closeAt = t + 0.4; }
      else this.h.set(t, { open: false, row: -1, flash: -1, ft: 0 });
    }
    step(t) { if (this.closeAt && t >= this.closeAt) { this.closeAt = 0; this.h.set(t, { open: false, row: -1, flash: -1, ft: 0 }); } }
    reset(t) { this.track = false; this.closeAt = 0; this.h.set(t, { open: false, row: -1, flash: -1, ft: 0 }); }
    draw(fb, t) {
      const st = this.h.at(t); if (!st.open) return;
      D.sprite(fb, this.spr, 0, this.spec.x, 0, "copy");
      let row = st.row;
      if (st.flash >= 0) row = Math.floor((t - st.ft) / (4 * TICK)) % 2 === 0 ? st.flash : -1;   // MenuFlash: 3 blinks
      if (row >= 0) D.invert(fb, this.box[0], 19 + row * 16, this.box[2], 19 + row * 16 + 15);
    }
  }
  registerControl("menu", Menu);

  /** Boot icon: blinking “?” disk until a click inserts the disk, then the Happy Mac. */
  class StartupIcon extends Control {
    constructor(s, ctx, t) { super(s, ctx, t); this.h = new Hist(-1); this.spr = s.name || "StartupIcons"; }
    hit() { return true; }
    down(t) { if (this.h.last < 0) this.h.set(t, t); }
    reset(t) { this.h.set(t, -1); }
    draw(fb, t) {
      const ins = this.h.at(t), x = this.spec.x, y = this.spec.y - 31;
      if (ins >= 0) D.sprite(fb, this.spr, 2, x, y, "copy");
      else D.sprite(fb, this.spr, Math.floor((t - this.t0) / 0.5) % 2 === 0 ? 1 : 0, x, y, "copy");
    }
  }
  registerControl("startupicon", StartupIcon);

  const ACUR_TICKS = { Watch: 10, Ball: 5, Hand: 8, Clarus: 6 };
  class CursorDeco extends Control {
    draw(fb, t) {
      const ids = ASSET.acur[this.spec.name]; if (!ids) return;
      const f = Math.floor((t - this.t0) * 60 / (ACUR_TICKS[this.spec.name] || 8)) % ids.length;
      D.cursor(fb, ids[f], this.spec.x, this.spec.y);
    }
  }
  registerControl("cursor", CursorDeco);

  class CursorRect extends Control {
    constructor(s, ctx, t) { super(s, ctx, t); this.r = blRect(s, s.w, s.h); ctx.cursorRects.push(this); }
  }
  registerControl("cursorrect", CursorRect);

  class Icon extends Control {
    draw(fb, t) {
      const s = ASSET.spr[this.spec.name]; if (!s) return;
      const f = Math.floor((t - this.t0) * 60 / Math.max(1, this.spec.value || 8)) % s.n;
      D.sprite(fb, this.spec.name, f, this.spec.x, this.spec.y - s.h + 1, "copy");
    }
  }
  registerControl("icon", Icon);

  /** Finder icon with selection, drag outline (XOR gray ghost) and trash target behaviour. */
  class FinderIcon extends Control {
    constructor(s, ctx, t) {
      super(s, ctx, t);
      this.r = blRect(s, s.w || 64, s.h || 48);
      this.isTrash = /Trash/i.test(s.name || "");
      this.h = new Hist({ sel: false, drag: null, trashed: false, hot: false, full: false });
      ctx.finder = ctx.finder || []; ctx.finder.push(this);
    }
    hit(x, y) { const st = this.h.last; return !st.trashed && inR(this.r, x, y); }
    down(t, x, y) { for (const f of this.ctx.finder) if (f !== this) f.h.set(t, Object.assign({}, f.h.last, { sel: false })); this.h.set(t, Object.assign({}, this.h.last, { sel: true })); this.d0 = [x, y]; }
    target(x, y) { return this.ctx.finder.find(f => f !== this && f.isTrash && inR(f.r, x, y)); }
    drag(t, x, y) {
      if (!this.d0 || this.isTrash) return;
      const dx = Math.round(x - this.d0[0]), dy = Math.round(y - this.d0[1]);
      if (!this.h.last.drag && Math.abs(dx) + Math.abs(dy) < 3) return;
      this.h.set(t, Object.assign({}, this.h.last, { drag: [dx, dy] }));
      const tg = this.target(x, y);
      for (const f of this.ctx.finder) if (f.isTrash) f.h.set(t, Object.assign({}, f.h.last, { hot: f === tg }));
    }
    up(t, x, y) {
      if (!this.d0) return;
      const tg = this.h.last.drag ? this.target(x, y) : null;
      this.h.set(t, Object.assign({}, this.h.last, { drag: null, trashed: !!tg, sel: !tg }));
      if (tg) tg.h.set(t, Object.assign({}, tg.h.last, { hot: false, full: true }));
      this.d0 = null;
    }
    reset(t) { this.d0 = null; this.h.set(t, { sel: false, drag: null, trashed: false, hot: false, full: false }); }
    draw(fb, t) {
      const st = this.h.at(t), r = this.r; if (st.trashed) return;
      const f = this.isTrash ? (st.full ? 2 : 0) + (st.sel || st.hot ? 1 : 0) : (st.sel ? 1 : 0);
      D.sprite(fb, this.spec.name, f, r[0], r[1], "copy");
    }
    drawOverlay(fb, t) {
      const st = this.h.at(t); if (!st.drag || st.trashed) return;
      const [dx, dy] = st.drag;
      D.sprite(fb, this.spec.name, 2 + ((dx + dy) & 1), this.r[0] + dx, this.r[1] + dy, "xor");
    }
  }
  registerControl("findericon", FinderIcon);

  /** MacPaint canvas: paints with the brush (tool 0) or pencil (tool 1) chosen in the radio group. */
  const BRUSH = [[1, 0], [2, 0], [3, 0], [0, 1], [1, 1], [2, 1], [3, 1], [4, 1], [0, 2], [1, 2], [2, 2], [3, 2], [4, 2], [0, 3], [1, 3], [2, 3], [3, 3], [4, 3], [1, 4], [2, 4], [3, 4]].map(([x, y]) => [x - 2, y - 2]);
  class Canvas extends Control {
    constructor(s, ctx, t) { super(s, ctx, t); this.r = blRect(s, s.w, s.h); this.stamps = []; this.resetT = []; this.group = ctx.currentGroup; this.last = null; ctx.canvas = this; }
    hit(x, y) { return inR(this.r, x, y); }
    tool() { const g = this.ctx.lastGroup; if (!g) return 0; const i = g.members.findIndex(m => m.selected); return i < 0 ? 0 : i; }
    paint(t, x, y) {
      const p = [Math.round(x), Math.round(y)], q = this.last || p;
      const n = Math.max(1, Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1])));
      const brush = this.tool() === 0 ? BRUSH : [[0, 0]];
      for (let i = 0; i <= n; i++) {
        const bx = Math.round(q[0] + (p[0] - q[0]) * i / n), by = Math.round(q[1] + (p[1] - q[1]) * i / n);
        for (const [ox, oy] of brush) { const xx = bx + ox, yy = by + oy; if (inR(this.r, xx, yy)) this.stamps.push(t, xx, yy); }
      }
      this.last = p;
    }
    down(t, x, y) { this.last = null; this.paint(t, x, y); }
    drag(t, x, y) { this.paint(t, x, y); }
    up(t, x, y) { this.paint(t, x, y); this.last = null; }
    reset(t) { this.resetT.push(t); }
    draw(fb, t) {
      let from = -1; for (const r of this.resetT) if (r <= t) from = r;
      const s = this.stamps;
      for (let i = 0; i < s.length; i += 3) { if (s[i] > t) break; if (s[i] >= from) fb[s[i + 2] * W + s[i + 1]] = 1; }
    }
  }
  registerControl("canvas", Canvas);

  // ------------------------------------------------------------------ program instance
  const CARET = { caretSlow: 40, caretNormal: 24, caretFast: 12 };   // ticks per blink phase
  class Program {
    constructor(name, text, opts = {}) {
      this.name = name;
      this.tl = compile(text, name);
      this.duration = this.tl.duration > 0.5 ? this.tl.duration : 12;   // static programs (wallpaper hero) hold 12 s
      this.clock0 = opts.clock0 || Date.now();
      this.simulate();
    }
    simulate() {
      const tl = this.tl, self = this;
      const ctx = this.ctx = {
        clock0: this.clock0, controls: [], cursorRects: [], listeners: [], vars: {}, currentGroup: null, lastGroup: null, focus: null,
        on(ctl, fn) { this.listeners.push([ctl, fn]); },
        emit(t, action, src) {
          if (CARET[action]) this.setVar("caret", t, CARET[action]);
          if (action === "time12Hour") this.setVar("time24", t, false);
          if (action === "time24Hour") this.setVar("time24", t, true);
          for (const [c, fn] of this.listeners) if (c !== src) fn(t, action, src);
        },
        setVar(k, t, v) { (this.vars[k] = this.vars[k] || new Hist(undefined)).set(t, v); },
        var(k, t) { const h = this.vars[k]; return h ? h.at(t) : undefined; },
        caretInterval(t) { return (this.var("caret", t) || 24) * TICK; }
      };
      const evs = tl.events, end = this.duration;
      let ei = 0, captured = null, down = false;
      const mouseAt = t => tl.mouse.at(t);
      const steps = [];
      for (let t = 0; t <= end + 1e-9; t += TICK) steps.push(t);
      for (const e of evs) steps.push(e.t);
      steps.sort((a, b) => a - b);
      let lastT = -1;
      for (const t of steps) {
        if (t === lastT) continue; lastT = t;
        while (ei < evs.length && evs[ei].t <= t + 1e-9) {
          const e = evs[ei++], [mx, my] = mouseAt(e.t);
          if (e.type === "add") {
            const C = CONTROL_TYPES[e.spec.type];
            if (!C) { console.warn("unknown control", e.spec.type); continue; }
            const c = new C(e.spec, ctx, e.t); c.zi = ctx.controls.length; ctx.controls.push(c);
            if (e.spec.type === "radiobuttongroup") ctx.lastGroup = c;
          } else if (e.type === "reset") {
            captured = null; for (const c of ctx.controls) c.reset(e.t);
          } else if (e.type === "down") {
            down = true; captured = null;
            for (let i = ctx.controls.length - 1; i >= 0; i--) { const c = ctx.controls[i]; if (c.hit(mx, my)) { captured = c; break; } }
            if (captured) captured.down(e.t, mx, my);
          } else if (e.type === "up") {
            down = false; if (captured) captured.up(e.t, mx, my); captured = null;
          } else if (e.type === "key") {
            if (ctx.focus) ctx.focus.key(e.t, e.ch);
          }
        }
        if (down && captured) { const [mx, my] = mouseAt(t); captured.drag(t, mx, my); }
        for (const c of ctx.controls) if (c.step) c.step(t, mouseAt(t), down);
      }
    }
    sceneAt(t) { return this.tl.scene.at(t); }
    cursorAt(t) {
      const tl = this.tl, live = this.ctx.controls.filter(c => c.t0 <= t);
      let cur = tl.cursor.at(t);
      const [mx, my] = tl.mouse.at(t);
      if (cur === "Automatic") {
        cur = "Arrow";
        for (const r of this.ctx.cursorRects) if (r.t0 <= t && inR(r.r, mx, my)) cur = r.spec.name;
      }
      if (cur && cur !== "None") {
        for (const c of live) if (c.cursorAt) { const over = c.cursorAt(t, mx, my); if (over) cur = over; }
      }
      return { cur: cur || "None", mx, my };
    }
    /** Compose the 1-bit screen at time t into fb (Uint8Array 512*342). */
    frameAt(t, fb, drawPointer = true) {
      fb = fb || new Uint8Array(W * H);
      const tl = this.tl, img = tl.image.at(t);
      if (img && ASSET.img[img]) fb.set(ASSET.img[img]); else fb.fill(0);
      const live = this.ctx.controls.filter(c => c.t0 <= t);
      for (const c of live) c.draw(fb, t);
      for (const c of live) if (c.drawOverlay) c.drawOverlay(fb, t);
      if (drawPointer) {
        const { cur, mx, my } = this.cursorAt(t);
        if (cur && cur !== "None") {
          if (cur === "Brush") { for (const [ox, oy] of BRUSH) D.px(fb, Math.round(mx) + ox, Math.round(my) + oy, 1); }
          else if (ASSET.acur[cur]) { const ids = ASSET.acur[cur]; D.cursor(fb, ids[Math.floor(t * 60 / (ACUR_TICKS[cur] || 8)) % ids.length], mx, my); }
          else D.cursor(fb, { Arrow: 0, Text: 1, Crosshair: 2, Watch: 4 }[cur] ?? 0, mx, my);
        }
      }
      return fb;
    }
    view(t) {
      const tl = this.tl, cam = tl.camera.at(t), sc = tl.scroll.at(t);
      return { yaw: cam[0], pitch: cam[1], x: sc[0], y: sc[1], scale: tl.scale.at(t)[0], zoom: tl.zoom.at(t)[0], ramp: tl.ramp.at(t), scene: tl.scene.at(t) };
    }
  }

  global.MacEngine = { W, H, load, parse, compile, Program, registerControl, Control, Hist, D, ASSET, CURVES, blRect, inR, TICK, BRUSH, ACUR_TICKS };
})(typeof window !== "undefined" ? window : globalThis);
