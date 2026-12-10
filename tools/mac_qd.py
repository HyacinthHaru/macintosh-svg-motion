#!/usr/bin/env python3
"""mac_qd — a tiny 1-bit QuickDraw kit whose window chrome is measured from (and verified against)
Apple's own Macintosh 40th-anniversary wallpaper bitmaps.

Every primitive here either copies Apple pixels verbatim (logo, corners, scroll arrows, grow box,
DA frame slices, desktop icons) or re-creates a measured spec (document window title bar) that is
checked pixel-by-pixel in tools/verify_chrome.py.
"""
import argparse
import struct
from pathlib import Path
import numpy as np
from PIL import Image

DEFAULT_SRC = Path(__file__).resolve().parents[1] / "assets"
W, H = 512, 342


def parse_assets_dir():
    parser = argparse.ArgumentParser()
    parser.add_argument("--assets-dir", type=Path, default=DEFAULT_SRC,
                        help="source assets directory (default: %(default)s)")
    src = parser.parse_args().assets_dir.resolve()
    if not src.is_dir():
        parser.error(f"asset directory does not exist: {src} (set --assets-dir)")
    return src


def load_bits(path):
    return np.array(Image.open(path).convert("L")) < 128


# --------------------------------------------------------------------------------------------
# NFNT fonts (Chicago12 / Geneva12 / Geneva9 / Monaco9) — same decoder as the Lab
# --------------------------------------------------------------------------------------------
def load_nfnt(path):
    data = open(path, "rb").read()
    (fontType, firstChar, lastChar, widMax, kernMax, nDescent, fRectWidth, fRectHeight,
     owTLoc, ascent, descent, leading, rowWords) = struct.unpack(">HHHHhhHHHHHHH", data[:26])
    row_bytes = rowWords * 2
    bitmap = data[26:26 + row_bytes * fRectHeight]
    loc_off = 26 + row_bytes * fRectHeight
    n = lastChar - firstChar + 1
    locs = struct.unpack(f">{n + 2}H", data[loc_off:loc_off + (n + 2) * 2])
    owt_off = 16 + owTLoc * 2
    cnt = min(n + 1, (len(data) - owt_off) // 2)
    owt = struct.unpack(f">{cnt}H", data[owt_off:owt_off + cnt * 2])
    glyphs = {}
    for code in range(firstChar, min(lastChar, 255) + 1):
        i = code - firstChar
        if i >= len(owt) or owt[i] == 0xFFFF:
            continue
        off, wid = (owt[i] >> 8) & 0xFF, owt[i] & 0xFF
        x0, x1 = locs[i], locs[i + 1]
        pts = [(bx - x0 + off + kernMax, y) for y in range(fRectHeight) for bx in range(x0, x1)
               if bitmap[y * row_bytes + (bx >> 3)] & (0x80 >> (bx & 7))]
        glyphs[code] = (wid, pts)
    return {"height": fRectHeight, "ascent": ascent, "descent": descent, "leading": leading, "glyphs": glyphs}


def text_width(font, s):
    f = FONTS[font]
    return sum(f["glyphs"].get(ord(c), f["glyphs"][32])[0] for c in s)


# --------------------------------------------------------------------------------------------
# Canvas
# --------------------------------------------------------------------------------------------
class Canvas:
    def __init__(self, fill=False):
        self.b = np.full((H, W), fill, dtype=bool)

    # -- pixels -----------------------------------------------------------------------------
    def px(self, x, y, v=True):
        if 0 <= x < W and 0 <= y < H:
            self.b[y, x] = v

    def fill(self, x0, y0, x1, y1, v=True):            # inclusive rect
        self.b[max(0, y0):min(H, y1 + 1), max(0, x0):min(W, x1 + 1)] = v

    def frame(self, x0, y0, x1, y1, v=True):
        self.fill(x0, y0, x1, y0, v); self.fill(x0, y1, x1, y1, v)
        self.fill(x0, y0, x0, y1, v); self.fill(x1, y0, x1, y1, v)

    def hline(self, x0, x1, y, v=True, step=1):
        for x in range(x0, x1 + 1, step):
            self.px(x, y, v)

    def vline(self, x, y0, y1, v=True, step=1):
        for y in range(y0, y1 + 1, step):
            self.px(x, y, v)

    def line(self, x0, y0, x1, y1, v=True):
        dx, dy = abs(x1 - x0), -abs(y1 - y0)
        sx, sy = (1 if x0 < x1 else -1), (1 if y0 < y1 else -1)
        err = dx + dy
        while True:
            self.px(x0, y0, v)
            if x0 == x1 and y0 == y1:
                break
            e2 = 2 * err
            if e2 >= dy: err += dy; x0 += sx
            if e2 <= dx: err += dx; y0 += sy

    def stamp(self, bits, x, y, mode="copy"):
        h, w = bits.shape
        ys, xs = slice(max(0, y), min(H, y + h)), slice(max(0, x), min(W, x + w))
        sub = bits[ys.start - y:ys.stop - y, xs.start - x:xs.stop - x]
        if mode == "copy":
            self.b[ys, xs] = sub
        elif mode == "or":
            self.b[ys, xs] |= sub
        elif mode == "xor":
            self.b[ys, xs] ^= sub

    def pattern(self, x0, y0, x1, y1, pat):
        """pat: 8 strings of 8 chars ('#'=black), anchored to screen coordinates like QuickDraw."""
        for y in range(max(0, y0), min(H, y1 + 1)):
            row = pat[y % len(pat)]
            for x in range(max(0, x0), min(W, x1 + 1)):
                self.b[y, x] = row[x % len(row)] == "#"

    def text(self, font, s, x, ytop, v=True):
        f = FONTS[font]
        for c in s:
            wid, pts = f["glyphs"].get(ord(c), f["glyphs"][32])
            for gx, gy in pts:
                self.px(x + gx, ytop + gy, v)
            x += wid
        return x

    def invert(self, x0, y0, x1, y1):
        self.b[y0:y1 + 1, x0:x1 + 1] ^= True

    def save(self, path, scale=1):
        im = Image.fromarray(np.where(self.b, 0, 255).astype(np.uint8))
        if scale > 1:
            im = im.resize((W * scale, H * scale), Image.NEAREST)
        im.save(path)


# --------------------------------------------------------------------------------------------
# Apple patterns
# --------------------------------------------------------------------------------------------
PAT_GRAY = ["#." * 4, ".#" * 4]                      # desktop 50% gray: black where (x+y) even
PAT_LTGRAY = ["#...#...", "........", "..#...#.", "........"]
PAT_DKGRAY = [".###.###", "########", "###.###.", "########"]


# --------------------------------------------------------------------------------------------
# Screen furniture copied from Apple bitmaps
# --------------------------------------------------------------------------------------------
def screen_corners(c):
    tl = CORNER_TL
    c.stamp(tl, 0, 0, "or")
    c.stamp(tl[:, ::-1], W - 5, 0, "or")
    c.stamp(tl[::-1, :], 0, H - 5, "or")
    c.stamp(tl[::-1, ::-1], W - 5, H - 5, "or")


def desktop(c):
    c.pattern(0, 20, W - 1, H - 1, PAT_GRAY)


MENU_X0 = 42            # first title x (measured: "File" in FinderTrash / MacPaint / MacWrite)
MENU_GAP = 13           # blank pixels between titles (measured, 0 px diff on 3 Apple menubars)


def menubar(c, titles, gap=MENU_GAP):
    c.fill(0, 0, W - 1, 18, False)
    c.fill(0, 19, W - 1, 19, True)
    c.stamp(APPLE_LOGO, 14, 0)
    x = MENU_X0
    xs = []
    for t in titles:
        xs.append(x)
        x = c.text("Chicago12", t, x, 2) + gap
    return xs


def title_hilite_rect(xs, titles, i, gap=MENU_GAP):
    """Rect a pressed menu title inverts (QuickDraw: title width + 1/2 gap each side)."""
    x0 = xs[i] - gap // 2 - 1
    x1 = xs[i] + text_width("Chicago12", titles[i]) + gap // 2 - 1
    return x0, 0, x1, 18


# --------------------------------------------------------------------------------------------
# Document window (System 1 style) — measured on FinderTrash "MacPaint" window
#   X = left border column, Y = top border row, R = right border column, B = bottom border row
# --------------------------------------------------------------------------------------------
def doc_window(c, X, Y, R, B, title, zoom=False, vscroll=False, hscroll=False, grow=None,
               shadow=True, active=True):
    c.fill(X, Y, R, B, False)
    c.frame(X, Y, R, B)
    if shadow:
        c.fill(X + 1, B + 1, R + 1, B + 1)
        c.fill(R + 1, Y + 1, R + 1, B + 1)
    c.fill(X, Y + 18, R, Y + 18)                        # title separator
    if active:
        for yy in range(Y + 4, Y + 15, 2):
            c.fill(X + 2, yy, R - 2, yy)
        c.fill(X + 8, Y + 3, X + 20, Y + 15, False)     # close box halo
        c.frame(X + 9, Y + 4, X + 19, Y + 14)
        if zoom:
            c.fill(R - 20, Y + 3, R - 8, Y + 15, False)
            c.stamp(ZOOM_BOX, R - 19, Y + 4)
    tw = text_width("Chicago12", title)
    tx = (X + R + 1) // 2 - (tw + 1) // 2           # measured on FinderTrash (0 px diff)
    c.fill(tx - 6, Y + 1, tx + tw + 5, Y + 17, False)
    c.text("Chicago12", title, tx, Y + 2)
    content = [X + 1, Y + 19, R - 1, B - 1]
    if vscroll:
        c.fill(R - 15, Y + 18, R - 15, B)
        c.stamp(UP_BOX[1:], R - 15, Y + 19)             # arrow box starts right under the separator
        bottom = B - 15 if (hscroll or grow) else B
        c.stamp(DOWN_BOX, R - 15, bottom - 15)
        content[2] = R - 16
    if hscroll:
        c.fill(X, B - 15, R, B - 15)
        c.stamp(LEFT_BOX, X, B - 15)
        c.stamp(np.fliplr(LEFT_BOX[:, :17]), R - 31, B - 15)
        content[3] = B - 16
    if grow or (vscroll and hscroll):
        c.stamp(GROW_BOX, R - 15, B - 15)
    return content


# --------------------------------------------------------------------------------------------
# Desk accessory window — 9-slice of Apple's Puzzle DA (black rounded title bar, woven border)
# --------------------------------------------------------------------------------------------
_PX0, _PY0, _PX1, _PY1 = 394, 97, 484, 206           # Puzzle frame bbox (inclusive)
DA_INSET = (6, 25, 6, 6)                              # content inset: left, top, right, bottom


def da_window(c, x0, y0, x1, y1, title):
    """Frame bbox (x0,y0)-(x1,y1) inclusive. Content area returned (white)."""
    c.fill(x0, y0, x1, y1, False)
    # edges (tiled from the frame's own origin so the weave phase matches Apple's)
    for x in range(x0 + 9, x1 - 8):                    # column-wise, keeping Apple's weave phase
        k = (x - x0 - (468 - _PX0)) % 4
        c.b[y0:y0 + 25, x] = DA_T[:, k]
        c.b[y1 - 5:y1 + 1, x] = DA_B[:, k]
    for y in range(y0 + 25, y1 - 5, 4):
        c.stamp(DA_L[:min(4, y1 - 5 - y)], x0, y)
        c.stamp(DA_R[:min(4, y1 - 5 - y)], x1 - 5, y)
    c.stamp(DA_TL, x0, y0, "copy"); c.stamp(DA_TR, x1 - 8, y0, "copy")
    c.stamp(DA_BL, x0, y1 - 5, "copy"); c.stamp(DA_BR, x1 - 8, y1 - 5, "copy")
    c.stamp(DA_CLOSE, x0 + 9, y0 + 4)
    c.text("Chicago12", title, x0 + 28, y0 + 2, False)   # DA titles sit 9 px right of the close box
    return [x0 + DA_INSET[0], y0 + DA_INSET[1], x1 - DA_INSET[2], y1 - DA_INSET[3]]


# --------------------------------------------------------------------------------------------
# Push button (rounded rect, from Apple's CancelButton.png) and small helpers
# --------------------------------------------------------------------------------------------
def push_button(c, x0, y0, w, label=None, font="Chicago12"):
    """Rounded push button, height 18 (Apple metrics). Left/right caps 8 px from CancelButton."""
    c.fill(x0, y0, x0 + w - 1, y0 + 17, False)
    c.stamp(BTN[:, :8], x0, y0)
    c.stamp(BTN[:, 66:], x0 + w - 8, y0)
    for x in range(x0 + 8, x0 + w - 8):
        c.b[y0:y0 + 18, x] = BTN[:, 8]
    if label:
        tw = text_width(font, label)
        c.text(font, label, x0 + (w - tw) // 2, y0 + 2)
    return x0, y0, x0 + w - 1, y0 + 17


def load_assets(src):
    global SRC, SCENE, FONTS, BTN, APPLE_LOGO, CORNER_TL, STARTUP_DISK, TRASH_ICON
    global UP_BOX, DOWN_BOX, GROW_BOX, LEFT_BOX, ZOOM_BOX
    global DA_TL, DA_TR, DA_BL, DA_BR, DA_T, DA_B, DA_L, DA_R, DA_CLOSE

    scenes = {n: load_bits(src / "scenes_512x342" / f"{n}.png") for n in
              ["FinderTrash", "FinderWindow", "DeskAccessories", "System1ControlPanel", "MacWriteEmpty",
               "MacPaint", "MacPaintHello", "QuitDialog", "StartupDesktop", "MacWriteCrazyOnes"]}
    fonts = {k: load_nfnt(src / "fonts_NFNT" / f"{k}.bin") for k in ("Chicago12", "Geneva12", "Geneva9", "Monaco9")}
    button = load_bits(src / "sprites_and_ui" / "CancelButton.png")[:, :74]  # 74 x 18 normal state
    SRC, SCENE, FONTS, BTN = src, scenes, fonts, button

    ft = SCENE["FinderTrash"]
    APPLE_LOGO = ft[0:19, 14:36].copy()               # apple + padding (menubar rows 0..18)
    CORNER_TL = ft[0:5, 0:5].copy()                   # rounded screen corner mask (black)
    STARTUP_DISK = ft[22:77, 448:500].copy()          # "Startup" disk icon incl. label (on gray)
    TRASH_ICON = SCENE["System1ControlPanel"][280:330, 452:500].copy()  # Trash icon incl. label (on gray)
    UP_BOX = ft[127:143, 486:502].copy()              # 16x16: top line, up arrow, bottom line
    DOWN_BOX = ft[179:195, 486:502].copy()
    GROW_BOX = ft[194:210, 486:502].copy()
    LEFT_BOX = ft[194:210, 286:304].copy()
    ZOOM_BOX = ft[93:104, 482:493].copy()

    da = SCENE["DeskAccessories"]
    DA_TL = da[_PY0:122, _PX0:403]                    # 9 x 25
    DA_TR = da[_PY0:122, 476:_PX1 + 1]                # 9 x 25
    DA_BL = da[201:_PY1 + 1, _PX0:403]
    DA_BR = da[201:_PY1 + 1, 476:_PX1 + 1]
    DA_T = da[_PY0:122, 468:472]                      # 4-px period, plain black title rows
    DA_B = da[201:_PY1 + 1, 468:472]
    DA_L = da[122:126, _PX0:400]                      # 4-row period, 6 px wide
    DA_R = da[122:126, 479:_PX1 + 1]
    DA_CLOSE = da[101:112, 403:414]                   # 11 x 11 white close box on black
