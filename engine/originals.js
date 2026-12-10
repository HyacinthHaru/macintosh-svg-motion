/* originals.js — 6 original tribute controls & study notes for Apple's .program runtime.
 *
 * Every control follows Apple's deterministic Hist architecture so timelines can play at 60 Hz
 * or scrub instantaneously to any timestamp t with zero state drift.
 */
(function (global) {
  "use strict";
  const E = global.MacEngine;
  if (!E) return;
  const { W, H, Control, Hist, D, ASSET, CURVES, registerControl, blRect, inR } = E;

  const PAT_GRAY = ["#.#.#.#.", ".#.#.#.#"];
  const PAT_LTGRAY = ["#...#...", "........", "..#...#.", "........"];
  const PAT_DKGRAY = [".###.###", "########", "###.###.", "########"];
  const PAT_DIAG = [
    "#.......", ".#......", "..#.....", "...#....",
    "....#...", ".....#..", "......#.", ".......#"
  ];
  const BAYER4 = [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5]
  ];

  // ========================================================================= 1. SoundEdit
  class SoundEditControl extends Control {
    constructor(s, ctx, t) {
      super(s, ctx, t);
      this.r = blRect(s, s.w || 305, s.h || 115); // [46, 102, 350, 216]
      this.n = 305;
      this.cy = 159;
      this.top = new Uint8Array(this.n);
      this.bot = new Uint8Array(this.n);
      this.rms = new Float32Array(this.n);
      this._buildWaveform();
      this.playH = new Hist(-1);
      ctx.on(this, (tt, act) => {
        if (act === "play") this.playH.set(tt, tt);
        else if (act === "stop") this.playH.set(tt, -1);
      });
    }
    _buildWaveform() {
      for (let i = 0; i < this.n; i++) {
        let env = 0;
        if (i >= 4) {
          const u1 = i - 4;
          const a1 = Math.min(1, u1 / 3.5) * Math.exp(-u1 / 62);
          const a2 = i >= 82 ? Math.min(1, (i - 82) / 3.0) * 0.84 * Math.exp(-(i - 82) / 88) : 0;
          const a3 = i >= 168 ? Math.min(1, (i - 168) / 4.0) * 0.56 * Math.exp(-(i - 168) / 96) : 0;
          env = Math.min(1, a1 + a2 + a3);
        }
        const mod = 0.62 + 0.24 * Math.sin(i * 0.44) + 0.14 * Math.cos(i * 1.13);
        const asymT = 0.86 + 0.14 * Math.sin(i * 0.87);
        const asymB = 0.86 + 0.14 * Math.cos(i * 0.79 + 0.6);
        const hT = Math.min(51, Math.max(0, Math.round(env * mod * asymT * 52)));
        const hB = Math.min(51, Math.max(0, Math.round(env * mod * asymB * 52)));
        this.top[i] = hT;
        this.bot[i] = hB;
        this.rms[i] = Math.min(1, env * (0.78 + 0.22 * Math.sin(i * 0.27)));
      }
    }
    reset(t) { this.playH.set(t, -1); }
    _levelsAt(t, tPlay, loopDur) {
      if (tPlay < 0 || t < tPlay) return { l: 0, r: 0, pl: 0, pr: 0 };
      let l = 0, r = 0, pl = 0, pr = 0;
      let plT = tPlay, prT = tPlay;
      const dt = 1 / 30;
      const start = Math.max(tPlay, t - 1.4);
      for (let tau = start; tau <= t + 1e-6; tau += dt) {
        const ph = ((tau - tPlay) % loopDur) / loopDur;
        const idx = Math.min(this.n - 1, Math.floor(ph * this.n));
        const base = this.rms[idx];
        const il = Math.min(1, base * (0.92 + 0.12 * Math.sin(tau * 17.0)));
        const ir = Math.min(1, base * (0.90 + 0.13 * Math.cos(tau * 15.3 + 0.8)));
        l = Math.max(il, l * Math.exp(-dt / 0.14));
        r = Math.max(ir, r * Math.exp(-dt / 0.14));
        if (l >= pl) { pl = l; plT = tau; }
        else if (tau - plT > 0.42) pl = Math.max(l, pl - dt * 1.35);
        if (r >= pr) { pr = r; prT = tau; }
        else if (tau - prT > 0.42) pr = Math.max(r, pr - dt * 1.35);
      }
      return { l, r, pl, pr };
    }
    draw(fb, t) {
      const tPlay = this.playH.at(t);
      const playing = tPlay >= 0 && t >= tPlay;
      const loopDur = 2.8;
      const headIdx = playing ? Math.floor((((t - tPlay) % loopDur) / loopDur) * this.n) : -1;

      // Waveform columns inside (46..350, 104..214)
      for (let i = 0; i < this.n; i++) {
        const x = 46 + i;
        const hT = this.top[i], hB = this.bot[i];
        if (hT === 0 && hB === 0) continue;
        const y0 = this.cy - hT, y1 = this.cy + hB;
        if (playing && i <= headIdx) {
          D.fill(fb, x, y0, x, y1, 1);
        } else {
          D.px(fb, x, y0, 1);
          D.px(fb, x, y1, 1);
          for (let y = y0 + 1; y < y1; y++) {
            if (((x + y) & 1) === 0) D.px(fb, x, y, 1);
          }
        }
      }

      // Playhead cursor + top/bottom triangular pips
      if (playing && headIdx >= 0) {
        const hx = 46 + headIdx;
        for (let y = 103; y <= 215; y++) D.xor(fb, hx, y);
        for (let d = 0; d <= 2; d++) {
          D.fill(fb, Math.max(45, hx - (2 - d)), 103 + d, Math.min(351, hx + (2 - d)), 103 + d, 1);
          D.fill(fb, Math.max(45, hx - (2 - d)), 215 - d, Math.min(351, hx + (2 - d)), 215 - d, 1);
        }
      }

      // Horizontal scrollbar thumb inside Chime window (x: 47..408, y: 270..283)
      const thumbRange = 393 - 48;
      const tx = 48 + (playing ? Math.round((headIdx / (this.n - 1)) * Math.min(120, thumbRange)) : 0);
      D.fill(fb, tx, 270, tx + 13, 283, 0);
      D.frame(fb, tx, 270, tx + 13, 283, 1);

      // Segmented L/R level meters: wells at (371..381, 116..206) and (393..403, 116..206)
      const lv = this._levelsAt(t, tPlay, loopDur);
      const SEGS = 28; // 28 * 3 = 84 px (y: 120..204)
      const drawMeter = (x0, val, peak) => {
        const nSeg = Math.round(val * SEGS);
        const pSeg = Math.round(peak * SEGS);
        for (let s = 0; s < nSeg; s++) {
          const yb = 204 - s * 3;
          D.fill(fb, x0, yb - 1, x0 + 6, yb, 1);
        }
        if (pSeg > 0 && pSeg >= nSeg) {
          const yb = 204 - (pSeg - 1) * 3;
          D.fill(fb, x0, yb - 1, x0 + 6, yb, 1);
        }
      };
      drawMeter(373, lv.l, lv.pl);
      drawMeter(395, lv.r, lv.pr);
    }
  }
  registerControl("soundedit", SoundEditControl);

  // ========================================================================= 2. MacDraw
  const snapX = x => Math.max(41, Math.min(482, 41 + Math.round((x - 41) / 9) * 9));
  const snapY = y => Math.max(66, Math.min(318, 66 + Math.round((y - 66) / 9) * 9));
  const MENU_FILLS = ["none", "white", "ltgray", "gray", "dkgray", "black", "diag"];

  function fillPixel(mode, x, y, cur) {
    if (mode === "none") return cur;
    if (mode === "white") return 0;
    if (mode === "black") return 1;
    const pat = mode === "ltgray" ? PAT_LTGRAY : mode === "gray" ? PAT_GRAY : mode === "dkgray" ? PAT_DKGRAY : PAT_DIAG;
    return pat[y % pat.length].charCodeAt(x % 8) === 35 ? 1 : 0;
  }

  function drawOvalShape(fb, x0, y0, x1, y1, fillMode) {
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const rx = Math.max(1, (x1 - x0) / 2), ry = Math.max(1, (y1 - y0) / 2);
    const inside = (x, y) => {
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      return dx * dx + dy * dy <= 1.0;
    };
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (!inside(x, y)) continue;
        const edge = !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1);
        if (edge) D.px(fb, x, y, 1);
        else if (fillMode !== "none") D.px(fb, x, y, fillPixel(fillMode, x, y, D.get(fb, x, y)));
      }
    }
  }

  function drawRectShape(fb, x0, y0, x1, y1, fillMode) {
    if (fillMode !== "none") {
      for (let y = y0 + 1; y < y1; y++) {
        for (let x = x0 + 1; x < x1; x++) {
          D.px(fb, x, y, fillPixel(fillMode, x, y, D.get(fb, x, y)));
        }
      }
    }
    D.frame(fb, x0, y0, x1, y1, 1);
  }

  function drawHandles(fb, x0, y0, x1, y1) {
    const xm = Math.round((x0 + x1) / 2), ym = Math.round((y0 + y1) / 2);
    for (const [hx, hy] of [[x0, y0], [xm, y0], [x1, y0], [x0, ym], [x1, ym], [x0, y1], [xm, y1], [x1, y1]]) {
      D.fill(fb, hx - 1, hy - 1, hx + 1, hy + 1, 1);
    }
  }

  class MacDrawControl extends Control {
    constructor(s, ctx, t) {
      super(s, ctx, t);
      this.r = blRect(s, s.w || 461, s.h || 266); // [32, 58, 492, 323]
      this.toolH = new Hist("arrow");
      this.stateH = new Hist({ shapes: [], sel: -1, drag: null });
      this.mouseH = new Hist([0, 342]);
      this.group = ctx.lastGroup;
      ctx.on(this, (tt, act) => {
        if (act === "toolArrow") this.toolH.set(tt, "arrow");
        else if (act === "toolRect") this.toolH.set(tt, "rect");
        else if (act === "toolOval") this.toolH.set(tt, "oval");
        else if (/^menu\d+$/.test(act)) {
          const idx = +act.slice(4);
          const fill = MENU_FILLS[idx] || "ltgray";
          const st = this.stateH.last;
          if (st.sel >= 0 && st.shapes[st.sel]) {
            const shapes = st.shapes.map((sh, i) => i === st.sel ? Object.assign({}, sh, { fill }) : sh);
            this.stateH.set(tt, { shapes, sel: st.sel, drag: null });
          }
        }
      });
    }
    step(t, mouse) { this.mouseH.set(t, mouse); }
    cursorAt(t, mx, my) {
      return this.toolH.at(t) !== "arrow" && inR(this.r, mx, my) ? "Crosshair" : null;
    }
    hit(x, y) { return inR(this.r, x, y); }
    down(t, x, y) {
      const tool = this.toolH.last;
      const st = this.stateH.last;
      if (tool === "rect" || tool === "oval") {
        const sx = snapX(x), sy = snapY(y);
        this.anchor = [sx, sy, tool];
        this.stateH.set(t, { shapes: st.shapes, sel: -1, drag: [tool, sx, sy, sx, sy] });
      } else {
        let hitIdx = -1;
        for (let i = st.shapes.length - 1; i >= 0; i--) {
          const sh = st.shapes[i];
          if (x >= sh.x0 && x <= sh.x1 && y >= sh.y0 && y <= sh.y1) { hitIdx = i; break; }
        }
        this.stateH.set(t, { shapes: st.shapes, sel: hitIdx, drag: null });
      }
    }
    drag(t, x, y) {
      if (!this.anchor) return;
      const [ax, ay, kind] = this.anchor;
      const bx = snapX(x), by = snapY(y);
      const st = this.stateH.last;
      this.stateH.set(t, {
        shapes: st.shapes,
        sel: -1,
        drag: [kind, Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)]
      });
    }
    up(t, x, y) {
      if (!this.anchor) return;
      this.drag(t, x, y);
      const st = this.stateH.last;
      const d = st.drag;
      this.anchor = null;
      if (d && d[3] - d[1] >= 9 && d[4] - d[2] >= 9) {
        const shapes = st.shapes.concat([{ kind: d[0], x0: d[1], y0: d[2], x1: d[3], y1: d[4], fill: "white" }]);
        this.stateH.set(t, { shapes, sel: shapes.length - 1, drag: null });
      } else {
        this.stateH.set(t, { shapes: st.shapes, sel: st.sel, drag: null });
      }
      // Authentic MacDraw behaviour: auto-return palette to Arrow selection tool after creating a shape
      this.toolH.set(t, "arrow");
      if (this.group && this.group.members.length) {
        this.group.members.forEach((m, idx) => m.h.set(t, { sel: idx === 0, pressed: false }));
      }
    }
    reset(t) {
      this.anchor = null;
      this.toolH.set(t, "arrow");
      this.stateH.set(t, { shapes: [], sel: -1, drag: null });
    }
    draw(fb, t) {
      const st = this.stateH.at(t);
      const [mx, my] = this.mouseH.at(t);
      // Ruler tracking hairline while cursor is inside canvas
      if (inR(this.r, mx, my)) {
        const rx = Math.round(mx);
        for (let ry = 43; ry <= 55; ry += 2) D.xor(fb, rx, ry);
      }
      // Committed QuickDraw shapes
      for (const sh of st.shapes) {
        if (sh.kind === "oval") drawOvalShape(fb, sh.x0, sh.y0, sh.x1, sh.y1, sh.fill);
        else drawRectShape(fb, sh.x0, sh.y0, sh.x1, sh.y1, sh.fill);
      }
      // Selection handles
      if (st.sel >= 0 && st.shapes[st.sel] && !st.drag) {
        const sh = st.shapes[st.sel];
        drawHandles(fb, sh.x0, sh.y0, sh.x1, sh.y1);
      }
      // Live rubber-band marching ants + inch measurement badge
      if (st.drag) {
        const [kind, x0, y0, x1, y1] = st.drag;
        const phase = Math.floor(t * 16);
        for (let x = x0; x <= x1; x++) {
          if (((x + phase) & 3) < 2) { D.xor(fb, x, y0); D.xor(fb, x, y1); }
        }
        for (let y = y0 + 1; y < y1; y++) {
          if (((y + phase) & 3) < 2) { D.xor(fb, x0, y); D.xor(fb, x1, y); }
        }
        if (kind === "oval" && x1 - x0 >= 6 && y1 - y0 >= 6) {
          const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
          const steps = Math.max(24, Math.round((rx + ry) * 2));
          for (let i = 0; i < steps; i += 2) {
            const a = (2 * Math.PI * i) / steps;
            D.px(fb, Math.round(cx + rx * Math.cos(a)), Math.round(cy + ry * Math.sin(a)), 1);
          }
        }
        if (x1 - x0 >= 9 || y1 - y0 >= 9) {
          const wIn = ((x1 - x0) / 72).toFixed(2), hIn = ((y1 - y0) / 72).toFixed(2);
          const lbl = `${wIn} x ${hIn}"`;
          const lw = D.measure("Geneva9", lbl);
          const bx = Math.min(486 - lw - 6, x1 + 5), by = Math.min(308, y1 + 4);
          D.fill(fb, bx, by, bx + lw + 5, by + 13, 0);
          D.frame(fb, bx, by, bx + lw + 5, by + 13, 1);
          D.text(fb, "Geneva9", lbl, bx + 3, by + 2, 1);
        }
      }
    }
  }
  registerControl("drawing", MacDrawControl);

  // ========================================================================= 3. Note Pad
  class NotePadControl extends Control {
    constructor(s, ctx, t) {
      super(s, ctx, t);
      this.L = s.x;                       // 154
      this.B = s.y;                       // 240
      this.Wp = s.w || 204;               // R = 357
      this.Hp = s.h || 136;               // T = 105
      this.R = this.L + this.Wp - 1;
      this.T = this.B - this.Hp + 1;
      this.h = new Hist({ p1: "", p2: "", turnT: -1, k: 0, active: false });
      ctx.focus = this;
    }
    hit(x, y) {
      return x >= this.L && x <= this.L + 22 && y >= this.B - 22 && y <= this.B;
    }
    down() { this.track = true; }
    up(t, x, y) {
      if (this.track && this.hit(x, y)) {
        const st = this.h.last;
        if (st.turnT < 0) this.h.set(t, Object.assign({}, st, { turnT: t, k: t, active: true }));
      }
      this.track = false;
    }
    key(t, ch) {
      const st = this.h.last;
      if (st.turnT >= 0) {
        this.h.set(t, Object.assign({}, st, { p2: st.p2 + ch, k: t, active: true }));
      } else {
        this.h.set(t, Object.assign({}, st, { p1: st.p1 + ch, k: t, active: true }));
      }
    }
    reset(t) {
      this.track = false;
      this.h.set(t, { p1: "", p2: "", turnT: -1, k: t, active: false });
    }
    _drawTextAndCaret(fb, text, t, k, showCaret) {
      const font = "Geneva12", lh = 16;
      const x0 = this.L + 12, y0 = this.T + 10;
      const lines = text.split("\n");
      lines.forEach((ln, idx) => D.text(fb, font, ln, x0, y0 + idx * lh, 1));
      if (showCaret) {
        const iv = this.ctx.caretInterval(t);
        if (Math.floor((t - k) / iv) % 2 === 0) {
          const lastIdx = lines.length - 1;
          const cx = x0 + D.measure(font, lines[lastIdx]);
          const cy = y0 + lastIdx * lh;
          D.fill(fb, cx, cy, cx, cy + 12, 1);
        }
      }
    }
    draw(fb, t) {
      const st = this.h.at(t);
      const TURN_DUR = 1.3;
      const turning = st.turnT >= 0 && (t - st.turnT) < TURN_DUR;
      const turned = st.turnT >= 0 && (t - st.turnT) >= TURN_DUR;
      const prog = turning ? CURVES.easeinout((t - st.turnT) / TURN_DUR) : (turned ? 1 : 0);

      // Footer page number in centered knockout (250..261, 242..255)
      const pgStr = prog >= 0.45 ? "2" : "1";
      const pw = D.measure("Geneva9", pgStr);
      D.text(fb, "Geneva9", pgStr, 256 - Math.floor(pw / 2), 243, 1);

      if (!turning && !turned) {
        this._drawTextAndCaret(fb, st.p1, t, st.k, true);
        return;
      }
      if (turned) {
        this._drawTextAndCaret(fb, st.p2, t, st.k, true);
        return;
      }

      // Mid-turn geometric reflection across moving 45-deg crease u + v = d
      const { L, R, T, B, Wp, Hp } = this;
      D.fill(fb, L, B - 14, L + 14, B, 0); // clear baked static dog-ear
      this._drawTextAndCaret(fb, st.p1, t, st.k, false);

      const d = Math.round(14 + prog * (344 - 14));
      for (let y = T; y <= B; y++) {
        const v = B - y;
        for (let x = L; x <= R; x++) {
          const u = x - L;
          const sum = u + v;
          if (sum < d) {
            // Peeled corner reveals blank Page 2 underneath
            fb[y * W + x] = 0;
            continue;
          }
          const u0 = d - v, v0 = d - u;
          const inFlap = u0 >= 0 && u0 < Wp && v0 >= 0 && v0 < Hp;
          if (inFlap) {
            const onEdge = sum === d || u0 === 0 || v0 === 0 || u0 === Wp - 1 || v0 === Hp - 1;
            fb[y * W + x] = onEdge ? 1 : 0;
          } else if (u0 >= -3 && u0 < Wp && v0 >= -3 && v0 < Hp) {
            // 3-px 50%-dithered QuickDraw paper shadow cast onto Page 1
            if (((x + y) & 1) === 0) fb[y * W + x] = 1;
          }
        }
      }
    }
  }
  registerControl("notepad", NotePadControl);

  // ========================================================================= 4. Orbit Clock
  class OrbitClockControl extends Control {
    draw(fb, t) {
      const cx = this.spec.x, cy = this.spec.y; // (205, 173)
      const d = new Date(this.ctx.clock0 + t * 1000);
      const secRaw = d.getSeconds() + d.getMilliseconds() / 1000;
      const whole = Math.floor(secRaw), fr = secRaw - whole;
      const jump = fr < 0.14 ? (fr / 0.14) + 0.14 * Math.sin((fr / 0.14) * Math.PI) : 1;
      const secStepped = whole + jump - 1;

      const aSec = (secStepped / 60) * 2 * Math.PI - Math.PI / 2;
      const aMin = ((d.getMinutes() + secRaw / 60) / 60) * 2 * Math.PI - Math.PI / 2;
      const aHr = (((d.getHours() % 12) + d.getMinutes() / 60) / 12) * 2 * Math.PI - Math.PI / 2;

      // 4 twinkling corner stars inside dial well (148..262, 116..230)
      const stars = [[157, 125, 0], [253, 125, 1.7], [157, 221, 3.3], [253, 221, 4.9]];
      for (const [sx, sy, ph] of stars) {
        const tw = Math.sin(t * 2.6 + ph);
        D.px(fb, sx, sy, 1);
        if (tw > 0.15) {
          D.px(fb, sx - 1, sy, 1); D.px(fb, sx + 1, sy, 1);
          D.px(fb, sx, sy - 1, 1); D.px(fb, sx, sy + 1, 1);
        }
        if (tw > 0.72) {
          D.px(fb, sx - 2, sy, 1); D.px(fb, sx + 2, sy, 1);
          D.px(fb, sx, sy - 2, 1); D.px(fb, sx, sy + 2, 1);
        }
      }

      // Outer orbital planet (r = 36, 18s period) & inner moonlet (r = 20, -9.5s period)
      const orbPhase = (t % 18) / 18;
      const oa1 = orbPhase * 2 * Math.PI - Math.PI / 2;
      const ox1 = Math.round(cx + 36 * Math.cos(oa1)), oy1 = Math.round(cy + 36 * Math.sin(oa1));
      D.fill(fb, ox1 - 2, oy1 - 1, ox1 + 2, oy1 + 1, 0);
      D.fill(fb, ox1 - 1, oy1 - 2, ox1 + 1, oy1 + 2, 0);
      D.px(fb, ox1, oy1 - 2, 1); D.px(fb, ox1, oy1 + 2, 1);
      D.px(fb, ox1 - 2, oy1, 1); D.px(fb, ox1 + 2, oy1, 1);
      D.px(fb, ox1 - 1, oy1 - 1, 1); D.px(fb, ox1 + 1, oy1 - 1, 1);
      D.px(fb, ox1 - 1, oy1 + 1, 1); D.px(fb, ox1 + 1, oy1 + 1, 1);

      const oa2 = -(t / 9.5) * 2 * Math.PI + 0.8;
      const ox2 = Math.round(cx + 20 * Math.cos(oa2)), oy2 = Math.round(cy + 20 * Math.sin(oa2));
      D.fill(fb, ox2 - 1, oy2 - 1, ox2 + 1, oy2 + 1, 1);
      D.px(fb, ox2, oy2, 0);

      // 2-px thick hour hand (r = 25)
      const hx = cx + 25 * Math.cos(aHr), hy = cy + 25 * Math.sin(aHr);
      const px = -Math.sin(aHr), py = Math.cos(aHr);
      D.line(fb, cx, cy, hx, hy, 1);
      D.line(fb, cx + px * 0.7, cy + py * 0.7, hx + px * 0.7, hy + py * 0.7, 1);
      D.line(fb, cx - px * 0.7, cy - py * 0.7, hx - px * 0.7, hy - py * 0.7, 1);

      // 1-px minute hand (r = 39)
      D.line(fb, cx, cy, cx + 39 * Math.cos(aMin), cy + 39 * Math.sin(aMin), 1);

      // Second hand (r = 44) with counterweight tail (r = -10)
      const tx = Math.round(cx - 10 * Math.cos(aSec)), ty = Math.round(cy - 10 * Math.sin(aSec));
      D.line(fb, tx, ty, cx + 44 * Math.cos(aSec), cy + 44 * Math.sin(aSec), 1);
      D.fill(fb, tx - 1, ty - 1, tx + 1, ty + 1, 1);

      // Center watchmaker hub
      D.fill(fb, cx - 2, cy - 2, cx + 2, cy + 2, 1);
      D.px(fb, cx, cy, 0);

      // Synced Orbit phase slider pip on rail (272..362, y=224)
      const rx = Math.round(275 + orbPhase * (359 - 275));
      D.fill(fb, rx - 2, 221, rx + 2, 227, 0);
      D.frame(fb, rx - 2, 221, rx + 2, 227, 1);
      D.fill(fb, rx, 223, rx, 225, 1);
    }
  }
  registerControl("orbitclock", OrbitClockControl);

  // ========================================================================= 5. MacTerminal
  const SPIN = ["|", "/", "-", "\\"];
  class MacTerminalControl extends Control {
    constructor(s, ctx, t) {
      super(s, ctx, t);
      this.h = new Hist({ cmd: "", enterT: -1, k: 0 });
      ctx.focus = this;
    }
    key(t, ch) {
      const st = this.h.last;
      if (ch === "\n") this.h.set(t, Object.assign({}, st, { enterT: t, k: t }));
      else this.h.set(t, Object.assign({}, st, { cmd: st.cmd + ch, k: t }));
    }
    reset(t) { this.h.set(t, { cmd: "", enterT: -1, k: t }); }
    draw(fb, t) {
      const st = this.h.at(t);
      const F = "Monaco9", x0 = 10;
      const typeSlice = (str, dt, t0, cps = 24) => {
        if (dt < t0) return null;
        const n = Math.min(str.length, Math.floor((dt - t0) * cps));
        return str.slice(0, n);
      };

      // Session status header + prompt line
      D.text(fb, F, "MacTerminal 1.1  [TTY0 9600 8N1 ONLINE]", x0, 46, 1);
      const promptStr = "$ " + st.cmd;
      const cx0 = D.text(fb, F, promptStr, x0, 60, 1);

      let activeLines = 2;
      let cursorX = cx0, cursorY = 60, showBlock = st.enterT < 0;

      if (st.enterT >= 0 && t >= st.enterT) {
        const dt = t - st.enterT;
        // Stage 1: MC68000 & ROM checksum (dt 0.3 .. 8.5s -> visible end of prompt & start of diagnostics)
        const l1 = typeSlice("MC68000 @ 7.8336 MHz ... BUS OK", dt, 0.35, 22);
        if (l1 !== null) { cursorX = D.text(fb, F, l1, x0, 76, 1); cursorY = 76; activeLines = 3; showBlock = l1.length < 31; }

        const l2 = typeSlice("ROM 64K  [400000-40FFFF]  SUM 28BA OK", dt, 3.2, 20);
        if (l2 !== null) { cursorX = D.text(fb, F, l2, x0, 88, 1); cursorY = 88; activeLines = 4; showBlock = l2.length < 37; }

        // Stage 2: Live RAM bank test counting 004K..128K across diagnostics shot (t = 16..36s -> dt = 9.8..29.8s)
        if (dt >= 7.2) {
          activeLines = 5;
          const ramP = Math.min(1, (dt - 7.2) / 14.5);
          const kb = Math.min(128, Math.max(4, Math.round((ramP * 32)) * 4));
          const kbStr = String(kb).padStart(3, "0") + "K";
          const tail = ramP >= 1 ? `${kbStr} OK` : `${kbStr} ${SPIN[Math.floor(t * 10) & 3]}`;
          cursorX = D.text(fb, F, `RAM TEST [000000-01FFFF]  ${tail}`, x0, 100, 1);
          cursorY = 100; showBlock = ramP < 1;
        }

        const l4 = typeSlice("VIA 6522 / SCC 8530 / IWM ... READY", dt, 22.3, 20);
        if (l4 !== null) { cursorX = D.text(fb, F, l4, x0, 112, 1); cursorY = 112; activeLines = 6; showBlock = l4.length < 35; }

        // Stage 3: Disk image mount & live progress bar across loading shot (t = 36..56s -> dt = 29.8..49.8s)
        const l5 = typeSlice("MOUNTING SYSTEM.IMAGE (400K GCR)...", dt, 27.5, 22);
        if (l5 !== null) { cursorX = D.text(fb, F, l5, x0, 128, 1); cursorY = 128; activeLines = 7; showBlock = l5.length < 35; }

        if (dt >= 30.2) {
          activeLines = 8;
          const lp = Math.min(1, (dt - 30.2) / 13.8);
          const cells = 24, filled = Math.round(lp * cells);
          const bar = "#".repeat(filled) + ".".repeat(cells - filled);
          const pct = String(Math.round(lp * 100)).padStart(3, " ") + "%";
          cursorX = D.text(fb, F, `LOAD [${bar}] ${pct}`, x0, 140, 1);
          cursorY = 140; showBlock = lp < 1;
        }

        const l7 = typeSlice("QUICKDRAW INIT ... 512x342 1-BIT OK", dt, 44.4, 24);
        if (l7 !== null) { cursorX = D.text(fb, F, l7, x0, 154, 1); cursorY = 154; activeLines = 9; showBlock = l7.length < 35; }

        if (dt >= 46.5) {
          activeLines = 10;
          cursorX = D.text(fb, F, "$ ", x0, 168, 1);
          cursorY = 168;
          showBlock = true;
        }
      }

      // Blinking 6x10 terminal block cursor
      if (showBlock && Math.floor((t - st.k) / 0.45) % 2 === 0) {
        D.fill(fb, cursorX, cursorY, cursorX + 5, cursorY + 9, 1);
      }

      // Vertical scrollbar thumb along active gray track (x: 495..508, y: 56..308)
      const trackRange = 294 - 57;
      const ty = 57 + Math.round(((activeLines - 2) / 8) * Math.min(96, trackRange));
      D.fill(fb, 495, ty, 508, ty + 13, 0);
      D.frame(fb, 495, ty, 508, ty + 13, 1);
    }
  }
  registerControl("terminal", MacTerminalControl);

  // ========================================================================= 6. HyperCard
  function drawCloud(fb, x, y, w) {
    D.fill(fb, x + 4, y, x + w - 5, y + 6, 0);
    D.fill(fb, x + 4, y + 6, x + w - 4, y + 6, 1);
    D.px(fb, x + 2, y + 5, 1); D.px(fb, x + 3, y + 5, 1);
    D.px(fb, x + 1, y + 4, 1); D.px(fb, x + 2, y + 3, 1);
    D.fill(fb, x + 3, y + 2, x + 6, y + 2, 1);
    D.fill(fb, x + 7, y, x + w - 9, y, 1);
    D.px(fb, x + 6, y + 1, 1); D.px(fb, x + w - 8, y + 1, 1);
    D.fill(fb, x + w - 7, y + 2, x + w - 4, y + 2, 1);
    D.px(fb, x + w - 3, y + 3, 1); D.px(fb, x + w - 2, y + 4, 1);
    D.px(fb, x + w - 3, y + 5, 1);
  }

  function drawSailboat(fb, bx, hy, t) {
    const bob = Math.round(Math.sin(t * 2.1) * 1);
    const y = hy + bob;
    // White knockouts for sails so clouds/beam don't bleed through
    for (let j = 0; j < 18; j++) {
      const sw = Math.max(1, Math.floor((j * 9) / 17));
      D.fill(fb, bx - sw - 1, y - 22 + j, bx - 1, y - 22 + j, 0);
      D.px(fb, bx - sw - 1, y - 22 + j, 1);
    }
    D.fill(fb, bx - 10, y - 5, bx - 1, y - 5, 1);
    for (let j = 0; j < 14; j++) {
      const sw = Math.max(1, Math.floor((j * 6) / 13));
      D.fill(fb, bx + 1, y - 18 + j, bx + 1 + sw, y - 18 + j, 0);
      D.px(fb, bx + 1 + sw, y - 18 + j, 1);
    }
    D.fill(fb, bx + 1, y - 5, bx + 7, y - 5, 1);
    // Mast & hull
    D.fill(fb, bx, y - 23, bx, y - 3, 1);
    D.fill(fb, bx - 11, y - 3, bx + 9, y - 3, 1);
    D.fill(fb, bx - 9, y - 2, bx + 8, y - 2, 0);
    D.px(fb, bx - 10, y - 2, 1); D.px(fb, bx + 8, y - 2, 1);
    D.fill(fb, bx - 8, y - 1, bx + 7, y - 1, 1);
    // Shimmer reflection on water
    const sh = Math.floor(t * 4) & 1;
    D.fill(fb, bx - 6 + sh, hy + 2, bx + 4 + sh, hy + 2, 1);
    D.fill(fb, bx - 3 - sh, hy + 4, bx + 2 - sh, hy + 4, 1);
  }

  function drawHomeCard(fb, t) {
    // Card 2 interior: [31..481, 39..259]
    D.fill(fb, 31, 39, 481, 259, 0);
    D.pattern(fb, 31, 39, 481, 74, PAT_LTGRAY);
    D.fill(fb, 31, 75, 481, 75, 1);
    // Shadowed title plaque
    D.fill(fb, 146, 46, 369, 68, 1);
    D.fill(fb, 144, 44, 367, 66, 0);
    D.frame(fb, 144, 44, 367, 66, 1);
    const hdr = "Welcome to HyperCard";
    D.text(fb, "Chicago12", hdr, 256 - Math.floor(D.measure("Chicago12", hdr) / 2), 48, 1);

    // 2 x 3 HyperCard Home Stack Icon Gallery across (66..446, 86..248)
    const cards = [
      { x: 108, y: 120, label: "Intro", kind: "mac" },
      { x: 256, y: 120, label: "Home", kind: "home" },
      { x: 404, y: 120, label: "Stacks", kind: "stacks" },
      { x: 108, y: 204, label: "Point Reyes", kind: "light" },
      { x: 256, y: 204, label: "Clip Art", kind: "paint" },
      { x: 404, y: 204, label: "Chimes", kind: "music" }
    ];
    for (const c of cards) {
      const x0 = c.x - 42, y0 = c.y - 28, x1 = c.x + 42, y1 = c.y + 34;
      D.fill(fb, x0 + 2, y0 + 2, x1 + 2, y1 + 2, 1);
      D.fill(fb, x0, y0, x1, y1, 0);
      D.frame(fb, x0, y0, x1, y1, 1);
      const lw = D.measure("Geneva9", c.label);
      D.text(fb, "Geneva9", c.label, c.x - Math.floor(lw / 2), y1 - 14, 1);
      const ix = c.x, iy = c.y - 6;
      if (c.kind === "mac" && ASSET.spr["StartupIcons"]) {
        D.sprite(fb, "StartupIcons", 2, ix - 16, iy - 16, "copy");
      } else if (c.kind === "home") {
        for (let i = 0; i <= 12; i++) D.fill(fb, ix - i, iy - 13 + i, ix + i, iy - 13 + i, 1);
        D.fill(fb, ix + 5, iy - 12, ix + 8, iy - 6, 1);
        D.fill(fb, ix - 9, iy, ix + 9, iy + 12, 0);
        D.frame(fb, ix - 9, iy - 1, ix + 9, iy + 12, 1);
        D.fill(fb, ix - 2, iy + 5, ix + 2, iy + 12, 1);
        D.frame(fb, ix - 6, iy + 2, ix - 3, iy + 5, 1);
        D.frame(fb, ix + 3, iy + 2, ix + 6, iy + 5, 1);
      } else if (c.kind === "stacks") {
        for (let k = 2; k >= 0; k--) {
          D.fill(fb, ix - 12 + k * 3, iy - 10 - k * 2, ix + 8 + k * 3, iy + 8 - k * 2, 0);
          D.frame(fb, ix - 12 + k * 3, iy - 10 - k * 2, ix + 8 + k * 3, iy + 8 - k * 2, 1);
        }
        D.fill(fb, ix - 9, iy - 6, ix + 4, iy - 6, 1);
        D.fill(fb, ix - 9, iy - 2, ix + 2, iy - 2, 1);
        D.fill(fb, ix - 9, iy + 2, ix + 5, iy + 2, 1);
      } else if (c.kind === "light") {
        // Mini animated lighthouse beacon right near (256..300, 200)!
        D.line(fb, ix - 5, iy + 12, ix - 3, iy - 4, 1);
        D.line(fb, ix + 5, iy + 12, ix + 3, iy - 4, 1);
        D.fill(fb, ix - 6, iy + 12, ix + 6, iy + 12, 1);
        D.fill(fb, ix - 5, iy - 5, ix + 5, iy - 5, 1);
        D.frame(fb, ix - 3, iy - 10, ix + 3, iy - 5, 1);
        D.fill(fb, ix - 2, iy - 12, ix + 2, iy - 11, 1);
        if (Math.floor(t * 3) % 2 === 0) {
          D.line(fb, ix - 6, iy - 8, ix - 14, iy - 11, 1);
          D.line(fb, ix - 6, iy - 7, ix - 14, iy - 5, 1);
          D.line(fb, ix + 6, iy - 8, ix + 14, iy - 11, 1);
          D.line(fb, ix + 6, iy - 7, ix + 14, iy - 5, 1);
        }
      } else if (c.kind === "paint") {
        D.frame(fb, ix - 12, iy - 9, ix + 6, iy + 9, 1);
        D.pattern(fb, ix - 11, iy - 8, ix + 5, iy + 8, PAT_LTGRAY);
        D.line(fb, ix + 1, iy + 3, ix + 12, iy - 10, 1);
        D.line(fb, ix + 2, iy + 4, ix + 13, iy - 9, 1);
        D.fill(fb, ix - 1, iy + 3, ix + 2, iy + 6, 1);
      } else if (c.kind === "music") {
        for (let s = -2; s <= 2; s++) D.fill(fb, ix - 15, iy + s * 3, ix + 15, iy + s * 3, ((s + 2) & 1) ? 1 : 1);
        // Clean 3-line staff + beamed eighth notes
        D.fill(fb, ix - 15, iy - 8, ix + 15, iy + 10, 0);
        for (let s = -6; s <= 6; s += 4) D.fill(fb, ix - 14, iy + s, ix + 14, iy + s, 1);
        D.fill(fb, ix - 8, iy + 5, ix - 4, iy + 8, 1);
        D.fill(fb, ix + 3, iy + 2, ix + 7, iy + 5, 1);
        D.fill(fb, ix - 4, iy - 8, ix - 4, iy + 6, 1);
        D.fill(fb, ix + 7, iy - 10, ix + 7, iy + 3, 1);
        D.line(fb, ix - 4, iy - 8, ix + 7, iy - 10, 1);
        D.line(fb, ix - 4, iy - 7, ix + 7, iy - 9, 1);
      }
    }
  }

  class HyperCardControl extends Control {
    constructor(s, ctx, t) {
      super(s, ctx, t);
      this.lx = s.x; // 404
      this.ly = s.y; // 80
      this.h = new Hist({ card: 1, from: 1, transT: -1 });
      this.tmp = new Uint8Array(W * H);
      ctx.on(this, (tt, act) => {
        const st = this.h.last;
        if (act === "next" && st.card !== 2) this.h.set(tt, { card: 2, from: st.card, transT: tt });
        else if ((act === "prev" || act === "home") && st.card !== 1) this.h.set(tt, { card: 1, from: st.card, transT: tt });
      });
    }
    reset(t) { this.h.set(t, { card: 1, from: 1, transT: -1 }); }
    _drawCard1Scene(fb, t) {
      const lx = this.lx, ly = this.ly, hy = 206;
      const theta = t * 0.65;
      const sweep = Math.cos(theta);                     // -1..1 horizontal azimuth foreshortening
      const glare = Math.sin(theta) * Math.sin(theta);   // peaks when Fresnel lens faces camera
      const tilt = 0.11 * Math.sin(theta * 0.5);
      const reachL = 135 + 245 * Math.abs(sweep);
      const reachR = 70 + 95 * Math.abs(sweep);

      // 4x4 Bayer ordered-dither rotating dual Fresnel beam + lantern halo in sky [31..481, 39..187]
      for (let y = 39; y <= 187; y++) {
        const vy = y - ly;
        for (let x = 31; x <= 481; x++) {
          const vx = x - lx;
          if (Math.abs(vx) <= 16 && y >= 41) continue; // keep tower silhouette crisp
          if (fb[y * W + x]) continue;
          const dist = Math.hypot(vx, vy);
          let inten = 0;
          // Circular lantern glare when beam sweeps toward/away from viewer
          if (dist < 38) {
            const h = Math.max(0, 1 - dist / 38);
            inten = Math.max(inten, h * h * (0.25 + 0.65 * glare));
          }
          // Sweeping left/right Fresnel cones (always visible, breathing in reach & density)
          const maxR = vx < 0 ? reachL : reachR;
          if (dist >= 10 && dist <= maxR) {
            const slope = vx < 0 ? -tilt : tilt;
            const cyBeam = vx * slope;
            const halfW = 3.5 + Math.abs(vx) * (0.115 + 0.035 * Math.abs(sweep));
            const dy = Math.abs(vy - cyBeam);
            if (dy < halfW) {
              const cone = 1 - dy / halfW;
              const atten = 1 - dist / (maxR + 20);
              const dirBoost = (vx < 0 ? (0.55 + 0.45 * Math.max(0, -sweep)) : (0.55 + 0.45 * Math.max(0, sweep)));
              inten = Math.max(inten, cone * cone * (0.24 + 0.76 * atten) * dirBoost);
            }
          }
          if (inten > 0.04) {
            const thr = (BAYER4[y & 3][x & 3] + 0.5) / 16;
            if (inten > thr) fb[y * W + x] = 1;
          }
        }
      }

      // Drifting 1-bit clouds
      const c1 = 44 + Math.floor((t * 3.2) % 250);
      const c2 = 44 + Math.floor((145 + t * 2.1) % 250);
      drawCloud(fb, c1, 62, 34);
      drawCloud(fb, c2, 92, 26);

      // Drifting & bobbing pixel sailboat near horizon (framed in `sea` shot)
      const boatX = 118 + Math.round(((t * 3.4) % 170));
      drawSailboat(fb, boatX, hy, t);

      // 3-layer parallax ocean wave glints in [33..479, 210..256]
      const rows = [
        { y: 213, step: 26, len: 7, spd: 5.0 },
        { y: 222, step: 34, len: 10, spd: -7.2 },
        { y: 234, step: 42, len: 13, spd: 9.5 },
        { y: 248, step: 52, len: 16, spd: -11.5 }
      ];
      for (const r of rows) {
        const shift = Math.round(t * r.spd);
        for (let k = -2; k < 14; k++) {
          const wx = 36 + ((((k * r.step + shift) % 436) + 436) % 436);
          const wy = r.y + ((k & 1) ? 2 : 0);
          const xEnd = Math.min(478, wx + r.len);
          if (wx >= 34 && wx < xEnd) D.fill(fb, wx, wy, xEnd, wy, 1);
        }
      }

      // Subtle lighthouse reflection column shimmering on the sea below lx=404
      for (let y = 210; y <= 255; y += 3) {
        const wob = Math.round(Math.sin(t * 4.2 + y * 0.35) * 3);
        const rw = 3 + ((y - 210) >> 4);
        D.fill(fb, lx - rw + wob, y, lx + rw + wob, y, 1);
      }
    }
    draw(fb, t) {
      const st = this.h.at(t);
      const DISSOLVE_DUR = 1.25;
      const inTrans = st.transT >= 0 && (t - st.transT) < DISSOLVE_DUR;
      const p = inTrans ? (t - st.transT) / DISSOLVE_DUR : 1;

      if (st.card === 1 && !inTrans) {
        this._drawCard1Scene(fb, t);
        return;
      }

      if (st.card === 2 && !inTrans) {
        drawHomeCard(fb, t);
        D.fill(fb, 28, 270, 356, 308, 0);
        D.text(fb, "Chicago12", "HyperCard Home", 30, 272, 1);
        D.text(fb, "Geneva9", "Card 2 of 2   -   Marin Coast Stack", 31, 291, 1);
        return;
      }

      // Authentic Bill Atkinson 1-bit pixel dissolve between Card 1 and Card 2
      this._drawCard1Scene(fb, t);
      this.tmp.fill(0);
      drawHomeCard(this.tmp, t);
      const toCard2 = st.card === 2;
      const thr = Math.floor((toCard2 ? p : 1 - p) * 256);
      for (let y = 39; y <= 259; y++) {
        const row = y * W;
        for (let x = 31; x <= 481; x++) {
          const h = ((x * 73) + (y * 151) + ((x ^ y) * 37)) & 255;
          if (h < thr) fb[row + x] = this.tmp[row + x];
        }
      }
      if ((toCard2 && p >= 0.5) || (!toCard2 && p < 0.5)) {
        D.fill(fb, 28, 270, 356, 308, 0);
        D.text(fb, "Chicago12", "HyperCard Home", 30, 272, 1);
        D.text(fb, "Geneva9", "Card 2 of 2   -   Marin Coast Stack", 31, 291, 1);
      }
    }
  }
  registerControl("hypercard", HyperCardControl);

  // ========================================================================= Chinese Study Notes
  global.ORIGINAL_NOTES = {
    Orig_SoundEdit: [
      "1-bit 声波与峰值保持",
      "严格使用 FinderTrash 校验 0 像素误差的 System 1 文档窗口与 CancelButton 端帽按钮。点击 Play 后，播放头扫过的 8-bit 钟声波形由 50% 抖动切换为实心黑柱，右侧 L/R 双声道分段电平表按真实峰值保持（0.42s）与重力回落律动。"
    ],
    Orig_MacDraw: [
      "9px 标尺吸附与菜单填充",
      "复刻 1984 MacDraw 72dpi 标尺（每 9px = 1/8 英寸刻度，光标在画布内时标尺实时出现 XOR 追踪线）。拖拽橡皮筋框自动吸附网格并显示英寸尺寸浮窗，松手生成 8 个 3×3 选中手柄并自动切回箭头工具；最后拉下 Fill 菜单将椭圆填充为 QuickDraw 浅灰图案。"
    ],
    Orig_NotePad: [
      "几何镜像折角翻页",
      "使用与 Apple Puzzle 0 像素误差的编织边框 Desk Accessory 窗口。第一页以 Geneva 12 键入短句后，光标点击左下折角，沿 45° 移动折痕做精确的二维平面反射翻页（含 3px 50% 抖动纸张投影），无缝翻至第 2 页继续书写。"
    ],
    Orig_OrbitClock: [
      "机械秒针过冲与星轨同步",
      "虚构但严守 1984 Desk Accessory 规范的天文钟附件：1Hz 石英跳秒带微弹性过冲，内外双轨道天体连续反向公转，右侧面板的 Orbit 相位游标与外轨行星同步滑行，并复用原版 Geneva 12 时钟与 12/24 小时制单选控件。"
    ],
    Orig_MacTerminal: [
      "Monaco 9 电传诊断流",
      "全程采用 Apple 原版 Monaco 9 等宽点阵字体与 6×10 闪烁块状光标。三个镜头分别对准命令键入、MC68000/128K 内存实时计数自检、以及 400K 系统镜像字符进度条加载，右侧灰色滚动条滑块随输出行数同步下移。"
    ],
    Orig_HyperCard: [
      "Bayer 有序抖动光束与溶解转场",
      "致敬 Bill Atkinson 1987 HyperCard：灯塔双侧光束以 4×4 Bayer 矩阵实时计算有序抖动，配合三层视差海浪与漂移帆船；点击下一页按钮触发经典 1-bit 像素哈希溶解（visual effect dissolve），切入含 Happy Mac 图标的 Home 卡片。"
    ]
  };
})(typeof window !== "undefined" ? window : globalThis);
