#!/usr/bin/env python3
"""Six original Macintosh scenes, composed with Apple-exact chrome (tools/mac_qd.py, verified 0-px diff)
and scripted in Apple's own .program language so they run on the same runtime as the official ones.

Returns (images, sprites, programs) for build_assets_v2.py.
"""
import math, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
import mac_qd as q
from mac_qd import Canvas, text_width

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GEN = os.path.join(ROOT, "generated_bitmaps")


# ---------------------------------------------------------------------------------- sprite helpers
def to_sprite(frames, transparent_outside=None):
    """frames: list of bool arrays (h, w); transparent_outside: bool mask of clear pixels (same for all)."""
    h, w = frames[0].shape
    data = []
    for f in frames:
        s = []
        for y in range(h):
            for x in range(w):
                if transparent_outside is not None and transparent_outside[y, x]:
                    s.append(".")
                else:
                    s.append("b" if f[y, x] else "w")
        data.append("".join(s))
    return {"fw": w, "h": h, "n": len(frames), "data": data}


def outside_mask(bits):
    """Pixels reachable from the border without crossing black = outside a closed shape."""
    h, w = bits.shape
    out = np.zeros_like(bits)
    stack = [(x, 0) for x in range(w)] + [(x, h - 1) for x in range(w)] + [(0, y) for y in range(h)] + [(w - 1, y) for y in range(h)]
    while stack:
        x, y = stack.pop()
        if x < 0 or y < 0 or x >= w or y >= h or out[y, x] or bits[y, x]:
            continue
        out[y, x] = True
        stack += [(x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)]
    return out


def push_button_sprite(w, label=None, icon=None):
    c = Canvas()
    q.push_button(c, 0, 0, w, label)
    if icon:
        icon(c, w // 2, 9)
    n = c.b[0:18, 0:w].copy()
    outside = outside_mask(n)
    inv = n.copy()
    inv[~outside] = ~inv[~outside]
    return to_sprite([n, inv], outside)


# ---------------------------------------------------------------------------------- shared furniture
def finder_desktop(c, titles):
    q.desktop(c)
    q.menubar(c, titles)
    c.stamp(q.STARTUP_DISK, 448, 22)
    c.stamp(q.TRASH_ICON, 452, 280)


def menu_sprite(title, items, width, draw_item):
    """Pull-down menu sprite in the geometry of Apple's MacWriteStyleMenu: inverted title box
    (text at x=9, box width text+18) over a dropdown of 16-px rows starting at y=19, 1-px frame,
    1-px drop shadow right/bottom."""
    tw = text_width("Chicago12", title)
    n = len(items)
    h = 19 + 16 * n + 2
    c = Canvas()
    c.fill(0, 0, width + 1, h, False)
    c.fill(0, 0, tw + 17, 18, True)
    c.text("Chicago12", title, 9, 2, False)
    c.frame(0, 18, width - 1, 19 + 16 * n)
    c.fill(2, 20 + 16 * n, width, 20 + 16 * n)        # bottom shadow
    c.fill(width, 20, width, 20 + 16 * n)              # right shadow
    for i, it in enumerate(items):
        draw_item(c, i, it, 19 + 16 * i, width)
    bits = c.b[0:h, 0:width + 1].copy()
    clear = np.zeros_like(bits)
    clear[0:18, tw + 18:] = True
    clear[18:20, width - 1:] = True
    return to_sprite([bits], clear), {"titleW": tw + 18, "items": n, "width": width}


# =================================================================================== 1. SoundEdit
def soundedit():
    c = Canvas()
    finder_desktop(c, ["File", "Edit", "Effects", "Settings", "Windows"])
    q.screen_corners(c)
    X, Y, R, B = 30, 54, 440, 284
    q.doc_window(c, X, Y, R, B, "Chime", zoom=True, hscroll=True, grow=True)
    c.text("Geneva9", "1 sound", 40, Y + 22)
    c.text("Geneva9", "22 kHz    8-bit    mono", 150, Y + 22)
    c.text("Geneva9", "1.4 sec", 380, Y + 22)
    c.fill(X, Y + 36, R, Y + 36); c.fill(X, Y + 38, R, Y + 38)       # Finder-style double rule
    # waveform frame
    c.frame(44, 102, 352, 216)
    c.hline(46, 350, 159, True, 3)
    for k, lab in enumerate(["0.0", "0.5", "1.0"]):
        x = 46 + k * 109
        c.vline(x, 217, 220); c.text("Geneva9", lab, x - 1, 222)
    for k in range(15):
        x = 46 + round(k * 21.8)
        c.vline(x, 217, 218)
    # level meters
    c.text("Geneva9", "Level", 375, 102)
    for wx in (371, 393):
        c.frame(wx, 116, wx + 10, 206)
    for k in range(8):
        y = 204 - k * 12
        c.hline(384, 389, y, True, 2)
    c.text("Geneva9", "L", 374, 209); c.text("Geneva9", "R", 396, 209)
    # buttons are imagebuttons (sprites) — leave the slots clear, just a caption
    c.text("Geneva9", "Loop", 214, 244)
    c.frame(200, 243, 209, 252)
    c.line(201, 244, 208, 251); c.line(201, 251, 208, 244)
    sprites = {
        "PlayButton": push_button_sprite(64, "Play"),
        "StopButton": push_button_sprite(64, "Stop"),
    }
    prog = """//
//  SoundEdit — Chime
//  Original scene in the Macintosh 40th Anniversary program language
//
start simultaneous
	scale out
	let image = "Orig_SoundEdit"
	let cursor = "Arrow"
	let ramp = "None"
	add soundedit at 46, 216 size 305, 115
	add imagebutton at 44, 257 size 64, 18 action "play" name "PlayButton"
	add imagebutton at 118, 257 size 64, 18 action "stop" name "StopButton"
end simultaneous

gosub play
gosub waveform
gosub meters

exit

play:

	start simultaneous
		let scene = "play"
		let ramp = "Up"
		camera to 22.5, 45
		scroll to 110, 262
		mouse to 190, 330
		reset controls
	end simultaneous

	scroll to 110, 178 over 16 seconds async "scroll"
	scale in over 3 seconds

	wait for 1 second
	mouse to 78, 249 over 1.5 seconds curve easeout
	wait for 0.3 seconds
	mouse down
	wait for 0.25 seconds
	mouse up
	mouse to 160, 300 over 2 seconds curve easeout

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return

waveform:

	start simultaneous
		let scene = "waveform"
		let ramp = "Right"
		let cursor = "None"
		camera to -22.5, 45
		scroll to 125, 159
	end simultaneous

	scroll to 268, 159 over 18 seconds async "scroll"
	scale in over 3 seconds

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return

meters:

	start simultaneous
		let scene = "meters"
		let ramp = "Up"
		camera to 22.5, 45
		scroll to 392, 232
	end simultaneous

	scroll to 392, 128 over 14 seconds async "scroll"
	scale in over 3 seconds

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return
"""
    return c.b, sprites, prog


# =================================================================================== 2. MacDraw
ARROW_BITS = None


def macdraw():
    c = Canvas()
    q.desktop(c)
    titles = ["File", "Edit", "Style", "Font", "Layout", "Arrange", "Fill", "Lines", "Pen"]
    xs = q.menubar(c, titles)
    q.screen_corners(c)
    X, Y, R, B = 2, 22, 509, 339
    q.doc_window(c, X, Y, R, B, "Untitled", zoom=True, vscroll=True, hscroll=True)
    # tool palette: 10 cells 28x20 from y=41, right border x=31
    c.fill(31, 41, 31, 323)
    for k in range(11):
        c.fill(3, 41 + 20 * k, 30, 41 + 20 * k)
    cx = 17
    cy = lambda k: 51 + 20 * k
    # 0 arrow (CURS 0 pixels)
    import struct
    d = (q.SRC / "cursors_CURS" / "CURS_0.bin").read_bytes()
    rows = struct.unpack(">16H", d[:32])
    for j in range(16):
        for i in range(16):
            if rows[j] & (0x8000 >> i) and j < 15:
                c.px(cx - 4 + i, cy(0) - 7 + j)
    c.text("Chicago12", "A", cx - 4, cy(1) - 7)
    c.line(cx - 6, cy(2) + 5, cx + 6, cy(2) - 5)
    c.hline(cx - 6, cx + 6, cy(3)); c.vline(cx, cy(3) - 6, cy(3) + 6)
    c.frame(cx - 7, cy(4) - 5, cx + 7, cy(4) + 5)
    q_round = lambda x0, y0, x1, y1: (c.hline(x0 + 2, x1 - 2, y0), c.hline(x0 + 2, x1 - 2, y1), c.vline(x0, y0 + 2, y1 - 2), c.vline(x1, y0 + 2, y1 - 2),
                                      c.px(x0 + 1, y0 + 1), c.px(x1 - 1, y0 + 1), c.px(x0 + 1, y1 - 1), c.px(x1 - 1, y1 - 1))
    q_round(cx - 7, cy(5) - 5, cx + 7, cy(5) + 5)
    for a in range(0, 360, 4):
        c.px(round(cx + 7 * math.cos(math.radians(a))), round(cy(6) + 5 * math.sin(math.radians(a))))
    prev = None
    for a in range(0, 91, 6):
        p = (round(cx - 6 + 12 * math.sin(math.radians(a))), round(cy(7) + 6 - 11 * (1 - math.cos(math.radians(a)))))
        if prev: c.line(*prev, *p)
        prev = p
    pts = [(cx - 7, cy(8) + 2), (cx - 4, cy(8) - 4), (cx - 1, cy(8) + 1), (cx + 2, cy(8) - 3), (cx + 6, cy(8) + 4)]
    for a, b in zip(pts, pts[1:]): c.line(*a, *b)
    poly = [(cx - 7, cy(9) + 5), (cx - 3, cy(9) - 5), (cx + 7, cy(9) - 2), (cx + 4, cy(9) + 5), (cx - 7, cy(9) + 5)]
    for a, b in zip(poly, poly[1:]): c.line(*a, *b)
    # top ruler: 72 dpi, ticks every 9 px (1/8 in)
    c.fill(32, 56, 493, 56)
    for k, x in enumerate(range(41, 493, 9)):
        hgt = 7 if k % 8 == 0 else (5 if k % 4 == 0 else (3 if k % 2 == 0 else 2))
        c.vline(x, 56 - hgt, 55)
        if k % 8 == 0 and k and x + 10 < 492:
            c.text("Geneva9", str(k // 8), x + 2, 42)
    # drawing-size dots (every 1/4 in); snapping is 1/8 in
    for y in range(66, 320, 18):
        for x in range(50, 490, 18):
            c.px(x, y)

    # Fill menu, same geometry grammar as Apple's Style menu
    pats = [None, "white", q.PAT_LTGRAY, q.PAT_GRAY, q.PAT_DKGRAY, "black", ["#.......", ".#......", "..#.....", "...#....", "....#...", ".....#..", "......#.", ".......#"]]

    def item(cv, i, it, y, width):
        if it is None:
            cv.text("Chicago12", "None", 12, y + 1)
            return
        cv.frame(10, y + 3, width - 12, y + 12)
        if it == "black":
            cv.fill(11, y + 4, width - 13, y + 11)
        elif it != "white":
            for yy in range(y + 4, y + 12):
                r = it[yy % len(it)]
                for xx in range(11, width - 12):
                    cv.b[yy, xx] = r[xx % len(r)] == "#"
    spr, meta = menu_sprite("Fill", pats, 72, item)
    spr["menu"] = dict(meta, disabled=[])
    fill_x = xs[titles.index("Fill")] - 9
    sprites = {"FillMenu": spr}

    prog = f"""//
//  MacDraw — Drawing
//  Original scene in the Macintosh 40th Anniversary program language
//
start simultaneous
	scale out
	let image = "Orig_MacDraw"
	let cursor = "Arrow"
	let ramp = "None"
	add radiobuttongroup
	add radiobutton at 3, 60 size 28, 19 value 1 action "toolArrow" name "None"
	add radiobutton at 3, 140 size 28, 19 value 0 action "toolRect" name "None"
	add radiobutton at 3, 180 size 28, 19 value 0 action "toolOval" name "None"
	add drawing at 32, 323 size 461, 266
	add menu at {fill_x}, 0 name "FillMenu"
end simultaneous

gosub rectangle
gosub oval
gosub fill

exit

rectangle:

	start simultaneous
		let scene = "rectangle"
		let ramp = "Down"
		camera to 22.5, 45
		scroll to 40, 80
		mouse to 120, 300
		reset controls
	end simultaneous

	scroll to 150, 160 over 20 seconds curve easeinout async "scroll"
	scale in over 3 seconds

	wait for 1 second
	mouse to 17, 131 over 1.5 seconds curve easeout
	wait for 0.2 seconds
	mouse click
	wait for 0.6 seconds
	mouse to 104, 120 over 1.8 seconds curve easeout
	wait for 0.3 seconds
	mouse down
	mouse to 212, 192 over 4 seconds curve easeinout
	mouse up
	wait for 0.5 seconds
	mouse to 236, 230 over 1.2 seconds curve easeout

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return

oval:

	start simultaneous
		let scene = "oval"
		let ramp = "Right"
		camera to -22.5, 45
		scroll to 175, 150
	end simultaneous

	scroll to 300, 168 over 20 seconds async "scroll"
	scale in over 3 seconds

	mouse to 17, 171 over 1.5 seconds curve easeout
	wait for 0.2 seconds
	mouse click
	wait for 0.5 seconds
	mouse to 239, 120 over 2 seconds curve easeout
	wait for 0.3 seconds
	mouse down
	mouse to 329, 210 over 4.5 seconds curve easeinout
	mouse up
	wait for 0.5 seconds
	mouse to 350, 250 over 1.2 seconds curve easeout

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return

fill:

	start simultaneous
		let scene = "fill"
		let ramp = "Right"
		camera to 22.5, 45
		scroll to {fill_x - 40}, 12
		mouse to 330, 240
	end simultaneous

	scroll to {fill_x + 30}, 40 over 8 seconds curve easeout async "scroll1"
	scale in over 3 seconds
	wait for 1 second
	mouse to {fill_x + 22}, 10 over 2 seconds curve easeinout
	wait for "scroll1" to complete
	mouse down
	wait for 0.5 seconds
	scroll to 284, 165 over 14 seconds curve easeinout async "scroll2"
	mouse to {fill_x + 30}, 60 over 3 seconds curve easeinout
	wait for 0.1 seconds
	mouse up
	wait for 1 second
	mouse to 300, 236 over 3 seconds curve easeinout
	wait until 3 seconds before "scroll2" completes
	scale out over 3 seconds

	return
"""
    return c.b, sprites, prog


# =================================================================================== 3. Note Pad
NP = dict(L=154, R=357, T=105, B=240)


def notepad():
    c = Canvas()
    x0, y0, x1, y1 = 148, 80, 363, 262
    q.da_window(c, x0, y0, x1, y1, "Note Pad")
    L, R, T, B = NP["L"], NP["R"], NP["T"], NP["B"]
    for k in range(4):
        c.fill(L, B + 1 + 4 * k, R, B + 1 + 4 * k)
    cxm = (L + R + 1) // 2
    c.fill(cxm - 7, B + 2, cxm + 6, B + 15, False)
    c.vline(cxm - 7, B + 1, B + 15); c.vline(cxm + 6, B + 1, B + 15)
    e = 14
    for r in range(e + 1):
        c.hline(L, L + r, B - e + r, False)
    c.line(L, B - e, L + e, B)
    c.hline(L, L + e, B - e)
    c.vline(L + e, B - e, B)
    prog = f"""//
//  Note Pad
//  Original scene in the Macintosh 40th Anniversary program language
//
start simultaneous
	scale out
	let image = "Orig_NotePad"
	let cursor = "None"
	let ramp = "None"
	add notepad at {L}, {B} size {R - L + 1}, {B - T + 1}
end simultaneous

gosub page1
gosub turn

exit

page1:

	start simultaneous
		let scene = "page1"
		let ramp = "Down"
		let cursor = "None"
		camera to 22.5, 45
		scroll to 196, 92
		reset controls
	end simultaneous

	scroll to 214, 160 over 24 seconds curve easeout async "scroll"
	scale in over 3 seconds

	wait for 2 seconds
	keyboard "Good motion is\\nfelt, not\\n"
	wait for 0.8 seconds
	keyboard "noticed.\\n\\n"
	wait for 1.2 seconds
	keyboard "-- 1984"

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return

turn:

	start simultaneous
		let scene = "turn"
		let ramp = "Right"
		let cursor = "Arrow"
		camera to -22.5, 45
		scroll to 176, 214
		mouse to 260, 300
	end simultaneous

	scroll to 296, 150 over 26 seconds curve easeinout async "scroll"
	scale in over 3 seconds

	wait for 1 second
	mouse to 163, 232 over 1.8 seconds curve easeout
	wait for 0.4 seconds
	mouse click
	wait for 1.6 seconds
	mouse to 300, 228 over 1.5 seconds curve easeout
	let cursor = "None"
	keyboard "22.5 deg yaw\\n45 deg pitch\\n"
	wait for 0.8 seconds
	keyboard "3.0 s tide\\n\\n1-bit poetry."

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return
"""
    return c.b, {}, prog


# =================================================================================== 4. Orbit Clock
def orbitclock():
    c = Canvas()
    x0, y0, x1, y1 = 136, 84, 375, 250
    q.da_window(c, x0, y0, x1, y1, "Orbit Clock")
    # dial well
    c.frame(148, 116, 262, 230)
    cx, cy = 205, 173
    def ring(r, dash=0):
        n = int(2 * math.pi * r * 2)
        pts = set()
        for i in range(n):
            if dash and (i // 3) % dash:
                continue
            a = 2 * math.pi * i / n
            pts.add((round(cx + r * math.cos(a)), round(cy + r * math.sin(a))))
        for p in pts: c.px(*p)
    ring(50); ring(36, 2); ring(20, 3)
    for m in range(12):
        a = math.radians(m * 30 - 90)
        r0 = 44 if m % 3 == 0 else 46
        c.line(round(cx + r0 * math.cos(a)), round(cy + r0 * math.sin(a)), round(cx + 50 * math.cos(a)), round(cy + 50 * math.sin(a)))
    c.fill(cx - 2, cy - 2, cx + 2, cy + 2)
    # readouts
    c.text("Geneva9", "Local Time", 274, 115)
    c.frame(272, 128, 362, 147)
    c.text("Geneva9", "Date", 274, 152)
    c.text("Geneva9", "12hr.", 290, 184)
    c.text("Geneva9", "24hr.", 336, 184)
    c.text("Geneva9", "Orbit", 274, 206)
    c.hline(272, 362, 224, True, 2)
    prog = """//
//  Orbit Clock (Desk Accessory)
//  Original scene in the Macintosh 40th Anniversary program language
//
start simultaneous
	scale out
	let image = "Orig_OrbitClock"
	let cursor = "None"
	let ramp = "None"
	add orbitclock at 205, 173
	add time at 277, 131 name "Geneva12"
	add date at 277, 164 name "Geneva12"
	add radiobuttongroup
	add radiobutton at 272, 194 value 1 action "time12Hour"
	add radiobutton at 318, 194 value 0 action "time24Hour"
end simultaneous

gosub dial
gosub readout
gosub format

exit

dial:

	start simultaneous
		let scene = "dial"
		let ramp = "Right"
		camera to -22.5, 45
		scroll to 160, 173
	end simultaneous

	scroll to 252, 173 over 24 seconds async "scroll"
	scale in over 3 seconds

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return

readout:

	start simultaneous
		let scene = "readout"
		let ramp = "Down"
		camera to 22.5, 45
		scroll to 318, 104
	end simultaneous

	scroll to 318, 230 over 20 seconds async "scroll"
	scale in over 3 seconds

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return

format:

	start simultaneous
		let scene = "format"
		let ramp = "Right"
		let cursor = "Arrow"
		camera to -22.5, 45
		scroll to 262, 168
		mouse to 360, 240
		reset controls
	end simultaneous

	scroll to 340, 160 over 16 seconds async "scroll"
	scale in over 3 seconds

	wait for 1 second
	mouse to 325, 187 over 1.5 seconds curve easeout
	wait for 0.4 seconds
	mouse click
	wait for 4 seconds
	mouse to 279, 188 over 1.2 seconds curve easeout
	wait for 0.4 seconds
	mouse click
	wait for 0.5 seconds
	mouse to 300, 236 over 1.5 seconds curve easeout

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return
"""
    return c.b, {}, prog


# =================================================================================== 5. MacTerminal
def terminal():
    c = Canvas()
    q.desktop(c)
    q.menubar(c, ["File", "Edit", "Commands", "Settings", "Phone"])
    q.screen_corners(c)
    X, Y, R, B = 2, 22, 509, 339
    q.doc_window(c, X, Y, R, B, "MacTerminal", zoom=True, vscroll=True, grow=True)
    c.pattern(R - 14, Y + 34, R - 1, B - 31, q.PAT_GRAY)       # active scroll track
    prog = """//
//  MacTerminal — Session 1
//  Original scene in the Macintosh 40th Anniversary program language
//
start simultaneous
	scale out
	let image = "Orig_MacTerminal"
	let cursor = "None"
	let ramp = "None"
	add terminal at 8, 46 size 482, 290
end simultaneous

gosub prompt
gosub diagnostics
gosub loading

exit

prompt:

	start simultaneous
		let scene = "prompt"
		let ramp = "Down"
		camera to 22.5, 45
		scroll to 56, 36
		reset controls
	end simultaneous

	scroll to 70, 80 over 16 seconds curve easeout async "scroll"
	scale in over 3 seconds

	wait for 1.5 seconds
	keyboard "boot mac128k.rom\\n"

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return

diagnostics:

	start simultaneous
		let scene = "diagnostics"
		let ramp = "Right"
		camera to -22.5, 45
		scroll to 40, 84
	end simultaneous

	scroll to 168, 96 over 20 seconds async "scroll"
	scale in over 3 seconds

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return

loading:

	start simultaneous
		let scene = "loading"
		let ramp = "Right"
		camera to 22.5, 45
		scroll to 50, 134
	end simultaneous

	scroll to 200, 150 over 20 seconds async "scroll"
	scale in over 3 seconds

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return
"""
    return c.b, {}, prog


# =================================================================================== 6. HyperCard
HC = dict(px0=28, py0=36, px1=484, py1=262, hy=206, lx=404)


def lighthouse(c, lx, base):
    """Tapered striped tower (base y = base) with gallery, lantern glass and dome."""
    top = base - 92
    for y in range(top, base + 1):
        f = (y - top) / (base - top)
        half = round(9 + 5 * f)
        c.px(lx - half, y); c.px(lx + half, y)
        band = ((y - top) // 14) % 2 == 1
        if band:
            c.hline(lx - half, lx + half, y)
    c.fill(lx - 16, top - 2, lx + 16, top)                       # gallery deck
    for x in range(lx - 15, lx + 16, 3):
        c.vline(x, top - 7, top - 3)
    c.hline(lx - 16, lx + 16, top - 8)
    c.frame(lx - 9, top - 22, lx + 9, top - 9)                   # lantern room
    c.vline(lx - 3, top - 21, top - 10); c.vline(lx + 3, top - 21, top - 10)
    for i in range(10):                                         # dome
        c.hline(lx - 10 + i, lx + 10 - i, top - 23 - i)
    c.vline(lx, top - 38, top - 33)
    c.px(lx, top - 39)
    c.fill(lx - 3, base - 16, lx + 3, base)                       # door
    c.fill(lx - 2, base - 15, lx + 2, base, False)
    c.frame(lx - 3, base - 16, lx + 3, base)
    return top - 16                                             # lamp centre y


def hypercard():
    c = Canvas()
    q.menubar(c, ["File", "Edit", "Go", "Tools", "Objects"])
    q.screen_corners(c)
    p = HC
    c.frame(p["px0"], p["py0"], p["px1"], p["py1"])
    c.frame(p["px0"] + 2, p["py0"] + 2, p["px1"] - 2, p["py1"] - 2)
    hy = p["hy"]
    c.hline(p["px0"] + 3, p["px1"] - 3, hy)
    # headland
    cl = [(330, hy), (346, hy - 12), (362, hy - 18), (446, hy - 18), (466, hy - 9), (481, hy - 4), (481, hy)]
    for a, b in zip(cl, cl[1:]): c.line(*a, *b)
    for y in range(hy - 17, hy):
        for x in range(348, 480):
            inside = True
            if x < 362 and (hy - y) > (x - 330) * 0.75: inside = False
            if x > 446 and (hy - y) > 18 - (x - 446) * 0.5: inside = False
            if inside and (x + y) % 2 == 0: c.px(x, y)
    lamp_y = lighthouse(c, p["lx"], hy - 18)
    c.text("Chicago12", "Point Reyes Light", 30, 272)
    c.text("Geneva9", "Card 1 of 2   -   Marin Coast Stack", 31, 291)

    def ico_prev(cv, x, y):
        for i in range(6): cv.vline(x - 5 + i, y - i, y + i)
        cv.fill(x + 1, y - 2, x + 7, y + 2)
    def ico_next(cv, x, y):
        for i in range(6): cv.vline(x + 5 - i, y - i, y + i)
        cv.fill(x - 7, y - 2, x - 1, y + 2)
    def ico_home(cv, x, y):
        for i in range(6): cv.hline(x - i, x + i, y - 6 + i)
        cv.frame(x - 4, y, x + 4, y + 5); cv.fill(x - 1, y + 2, x + 1, y + 5)
    sprites = {"HCPrev": push_button_sprite(40, None, ico_prev), "HCHome": push_button_sprite(40, None, ico_home),
               "HCNext": push_button_sprite(40, None, ico_next)}
    prog = f"""//
//  HyperCard — Point Reyes Light
//  Original scene in the Macintosh 40th Anniversary program language
//
start simultaneous
	scale out
	let image = "Orig_HyperCard"
	let cursor = "None"
	let ramp = "None"
	add hypercard at {p['lx']}, {lamp_y}
	add imagebutton at 368, 318 size 40, 18 action "prev" name "HCPrev"
	add imagebutton at 412, 318 size 40, 18 action "home" name "HCHome"
	add imagebutton at 456, 318 size 40, 18 action "next" name "HCNext"
end simultaneous

gosub beam
gosub sea
gosub next

exit

beam:

	start simultaneous
		let scene = "beam"
		let ramp = "Right"
		camera to -22.5, 45
		scroll to 420, 120
		reset controls
	end simultaneous

	scroll to 200, 116 over 26 seconds curve easeinout async "scroll"
	scale in over 3 seconds

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return

sea:

	start simultaneous
		let scene = "sea"
		let ramp = "Down"
		camera to 22.5, 45
		scroll to 150, 176
	end simultaneous

	scroll to 196, 250 over 20 seconds async "scroll"
	scale in over 3 seconds

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return

next:

	start simultaneous
		let scene = "next"
		let ramp = "Right"
		let cursor = "Arrow"
		camera to -22.5, 45
		scroll to 360, 300
		mouse to 330, 340
	end simultaneous

	scroll to 256, 184 over 22 seconds curve easeinout async "scroll"
	scale in over 3 seconds

	wait for 1 second
	mouse to 476, 309 over 2 seconds curve easeout
	wait for 0.4 seconds
	mouse down
	wait for 0.2 seconds
	mouse up
	wait for 1 second
	mouse to 460, 334 over 1.5 seconds curve easeout

	wait until 3 seconds before "scroll" completes
	scale out over 3 seconds

	return
"""
    return c.b, sprites, prog


# =================================================================================== build
def build_all():
    images, sprites, programs = {}, {}, {}
    for name, fn in [("Orig_SoundEdit", soundedit), ("Orig_MacDraw", macdraw), ("Orig_NotePad", notepad),
                     ("Orig_OrbitClock", orbitclock), ("Orig_MacTerminal", terminal), ("Orig_HyperCard", hypercard)]:
        bits, spr, prog = fn()
        images[name] = bits
        sprites.update(spr)
        programs[name] = prog

    program_dir = os.path.join(ROOT, "programs")
    os.makedirs(GEN, exist_ok=True)
    os.makedirs(program_dir, exist_ok=True)
    c = Canvas()
    for name, bits in images.items():
        c.b[:] = bits
        c.save(os.path.join(GEN, f"{name}.png"))
        with open(os.path.join(program_dir, f"{name}.program"), "w", encoding="utf-8") as f:
            f.write(programs[name])
    return images, sprites, programs


if __name__ == "__main__":
    q.load_assets(q.parse_assets_dir())
    i, s, p = build_all()
    print("built", list(i), list(s))
