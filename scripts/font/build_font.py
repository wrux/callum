"""Build the site's display typeface, Bonnyman Display, from the hand-drawn wordmark.

The letters that appear in `public/wordmark-symbol.svg` (A B C E L M N O R T U
V Y) are lifted straight from the artwork, straightened and scaled to a common
cap height. Every other glyph is drawn here from simple shapes and then
roughened so it sits alongside the hand-cut originals.

The result is a variable font with two axes:

    wght  500-900  Weight. 900 is the wordmark's own weight.
    WOBL  0-100    Wobble. Nudges and tilts every letter; animate it between
                   values for a hand-drawn "boiling line" effect.

Run from the repo root:

    python3 -m venv .venv-font
    .venv-font/bin/pip install fonttools brotli shapely numpy
    .venv-font/bin/python scripts/font/build_font.py

Output: public/fonts/bonnyman-display.woff2 (the download for the web),
        public/fonts/bonnyman-display.ttf (for installing on a computer) and
        src/assets/fonts/bonnyman-display-site*.woff2, the lighter cuts this
        site itself loads (see `build_site_fonts`).
"""

import math
import random
import re
import unicodedata
from pathlib import Path

import numpy as np
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString
from fontTools.fontBuilder import FontBuilder
from fontTools.misc.transform import Transform
from fontTools.pens.basePen import BasePen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.transformPen import TransformPen
from fontTools.svgLib.path import parse_path
from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables.TupleVariation import TupleVariation
from fontTools.varLib import instancer
from shapely import affinity
from shapely.geometry import LineString, MultiPoint, MultiPolygon, Point, Polygon, box
from shapely.geometry.polygon import orient
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parents[2]
WORDMARK = ROOT / 'public' / 'wordmark-symbol.svg'
OUTPUT = ROOT / 'public' / 'fonts' / 'bonnyman-display.woff2'
OUTPUT_TTF = OUTPUT.with_suffix('.ttf')
# The site's own copies go through the site build, which adds a fingerprint to
# their names so browsers can keep them for a year.
SITE_OUTPUT = ROOT / 'src' / 'assets' / 'fonts' / 'bonnyman-display-site.woff2'
SITE_OUTPUT_EXTRA = SITE_OUTPUT.with_name('bonnyman-display-site-extra.woff2')

# The full terms live in public/fonts/bonnyman-display-licence.txt.
LICENCE_SUMMARY = (
    'Free for personal and commercial use, including embedding in websites, apps '
    'and documents. You may not modify the font files or redistribute them. '
    'Full terms: https://callum.co.uk/font'
)

UPM = 1000
CAP = 700
STROKE = 200  # stem weight of the drawn glyphs, matched to the wordmark's L
BEARING = 34  # space either side of every glyph
LIGHTEN = 34  # how far the outline moves inward at the lightest weight
SIMPLIFY = 0.9  # outline points closer than this to a straight run are dropped
# The site's copies drop more points. At 2 units (a fifth of a percent of the
# letter's height) the edge looks the same at heading sizes, for a quarter
# fewer bytes.
SITE_SIMPLIFY = 2.0
# What the site's main file covers: everything on an English keyboard plus the
# signs the site uses. Accented letters go in a second file that a browser
# only fetches for a page that has one.
SITE_CORE = (
    list(range(0x20, 0x7F))
    + [0xA0, 0xA3, 0xA9, 0xB0, 0xB7, 0xD7]
    + [0x2013, 0x2014, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2026, 0x20AC]
    + [0x2190, 0x2191, 0x2192, 0x2193, 0x2197]
)
# gvar phantom points (left, right, top, bottom): pull the advance in so
# lighter weights don't space out.
WEIGHT_PHANTOM = [(0, 0), (round(-LIGHTEN * 1.2), 0), (0, 0), (0, 0)]

# Which path in the wordmark is which letter (in document order). The first of
# each list is the default glyph; the rest become alternates so doubled letters
# don't look stamped.
WORDMARK_LETTERS = {
    'C': [10],
    'A': [8, 6],
    'L': [13, 12, 22],
    'U': [7],
    'M': [1, 0],
    'B': [5],
    'O': [9],
    'N': [3, 4, 2],
    'Y': [11],
    'T': [20],
    'R': [19, 14],
    'V': [18],
    'E': [16, 15],
}


# ---------------------------------------------------------------------------
# Letters taken from the wordmark
# ---------------------------------------------------------------------------


class FlattenPen(BasePen):
    """Collects contours as point lists, flattening curves."""

    def __init__(self, steps=5):
        super().__init__(None)
        self.steps = steps
        self.contours = []

    def _moveTo(self, pt):
        self.contours.append([pt])

    def _lineTo(self, pt):
        self.contours[-1].append(pt)

    def _curveToOne(self, a, b, c):
        p0 = self.contours[-1][-1]
        for i in range(1, self.steps + 1):
            t = i / self.steps
            u = 1 - t
            self.contours[-1].append(
                (
                    u**3 * p0[0] + 3 * u * u * t * a[0] + 3 * u * t * t * b[0] + t**3 * c[0],
                    u**3 * p0[1] + 3 * u * u * t * a[1] + 3 * u * t * t * b[1] + t**3 * c[1],
                )
            )

    def _closePath(self):
        pass


def flatten(path_data, transform=None):
    pen = FlattenPen()
    parse_path(path_data, TransformPen(pen, transform) if transform else pen)
    return [contour for contour in pen.contours if len(contour) > 2]


def contours_to_shape(contours):
    """Largest contour is the outline; anything inside it is a counter."""
    polygons = sorted((Polygon(c).buffer(0) for c in contours), key=lambda p: -p.area)
    outer = polygons[0]
    holes = [p for p in polygons[1:] if outer.contains(p.representative_point())]
    return outer.difference(unary_union(holes)) if holes else outer


def lean(path_data):
    """Angle the letter was drawn at (the wordmark arches upward)."""
    points = [p for contour in flatten(path_data) for p in contour]
    corners = list(MultiPoint(points).minimum_rotated_rectangle.exterior.coords)[:4]
    best = None
    for i in range(4):
        a, b = corners[i], corners[(i + 1) % 4]
        angle = math.degrees(math.atan2(b[1] - a[1], b[0] - a[0]))
        angle = ((angle + 90) % 180) - 90
        if best is None or abs(angle + 6) < abs(best + 6):
            best = angle
    return best


def wordmark_glyph(path_data):
    upright = Transform().rotate(math.radians(-lean(path_data)))
    shape = contours_to_shape(flatten(path_data, upright))
    x0, y0, x1, y1 = shape.bounds
    scale = CAP / (y1 - y0)
    # SVG y runs down, font y runs up.
    return affinity.affine_transform(shape, [scale, 0, 0, -scale, -x0 * scale, y1 * scale])


# ---------------------------------------------------------------------------
# Drawn glyphs
# ---------------------------------------------------------------------------


def rect(x0, y0, x1, y1):
    return box(x0, y0, x1, y1)


def ellipse(cx, cy, rx, ry, tilt=0):
    shape = affinity.scale(Point(0, 0).buffer(1, 48), rx, ry)
    return affinity.translate(affinity.rotate(shape, tilt), cx, cy)


def arc(cx, cy, r, start, end, steps=40):
    return [
        (
            cx + r * math.cos(math.radians(start + (end - start) * i / steps)),
            cy + r * math.sin(math.radians(start + (end - start) * i / steps)),
        )
        for i in range(steps + 1)
    ]


def oval_arc(cx, cy, rx, ry, start, end, steps=48):
    return [
        (
            cx + rx * math.cos(math.radians(start + (end - start) * i / steps)),
            cy + ry * math.sin(math.radians(start + (end - start) * i / steps)),
        )
        for i in range(steps + 1)
    ]


def ring(cx, cy, r, hole):
    return ellipse(cx, cy, r, r) - ellipse(cx, cy, hole, hole)


def stroke(points, width=STROKE, cap='flat'):
    caps = {'flat': 2, 'round': 1, 'square': 3}
    return LineString(points).buffer(width / 2, cap_style=caps[cap], join_style=1)


def clip(shape, y0=0, y1=CAP):
    return shape.intersection(box(-2000, y0, 4000, y1))


def dot(cx, cy=105, r=108):
    return ellipse(cx, cy, r, r * 0.97)


def draw_glyphs(real):
    S = STROKE
    g = {}

    g['D'] = (rect(0, 0, 290, CAP) | ellipse(290, 350, 265, 350)) - ellipse(285, 350, 58, 165)
    g['F'] = rect(0, 0, 212, CAP) | rect(0, 518, 468, CAP) | rect(0, 258, 408, 432)
    # A C-shaped bowl that stops short of the top right, with a flat bar
    # reaching back in at the waist.
    g['G'] = stroke(oval_arc(296, 350, 196, 250, 72, 350), S) | rect(322, 262, 592, 418)
    g['H'] = rect(0, 0, 206, CAP) | rect(376, 0, 582, CAP) | rect(0, 256, 582, 446)
    g['I'] = rect(0, 0, 214, CAP)
    g['J'] = clip(stroke([(338, 760), (338, 232)] + arc(222, 232, 116, 0, -180) + [(106, 268)], S))
    g['K'] = rect(0, 0, 206, CAP) | clip(
        stroke([(560, 760), (150, 330)], S * 0.96) | stroke([(170, 380), (590, -60)], S * 0.96)
    )
    g['P'] = (rect(0, 0, 212, CAP) | rect(0, 262, 250, CAP) | ellipse(250, 481, 250, 219)) - ellipse(
        262, 486, 52, 50
    )
    g['Q'] = (ellipse(292, 350, 292, 358) - ellipse(290, 356, 74, 172, tilt=-6)) | stroke(
        [(340, 200), (560, -50)], 150, cap='round'
    )
    s_shape = stroke(
        oval_arc(250, 494, 150, 116, 28, 270) + oval_arc(250, 250, 156, 128, 90, -152)[1:], S * 0.9
    )
    g['S'] = s_shape
    g['W'] = affinity.scale(real['M'][1], 1, -1, origin=(0, CAP / 2))
    g['X'] = clip(stroke([(40, -60), (560, 760)], S * 0.98) | stroke([(40, 760), (560, -60)], S * 0.98))
    g['Z'] = rect(0, 518, 520, CAP) | rect(0, 0, 540, 184) | clip(stroke([(470, 680), (70, 20)], S * 0.98))

    g['zero'] = ellipse(258, 350, 258, 358) - ellipse(258, 352, 62, 170)
    g['one'] = rect(128, 0, 340, CAP) | clip(stroke([(40, 500), (240, 660)], 170))
    g['two'] = rect(0, 0, 500, 186) | clip(
        stroke(arc(250, 472, 128, 172, -38) + [(96, 96)], S)
    )
    g['three'] = stroke(arc(214, 482, 132, 162, -90) + arc(214, 218, 132, 90, -162)[1:], S * 0.92)
    g['four'] = rect(304, 0, 508, CAP) | rect(0, 148, 584, 328) | clip(
        stroke([(420, 760), (96, 238)], S * 0.94), 148, CAP
    )
    g['five'] = rect(36, 518, 500, CAP) | rect(36, 330, 240, CAP) | stroke(
        arc(238, 232, 132, 138, -152), S
    )
    six = (ellipse(268, 252, 268, 252) - ellipse(272, 240, 56, 60)) | clip(
        stroke([(128, 300), (360, 760)], S)
    )
    g['six'] = six
    g['nine'] = affinity.rotate(six, 180, origin=(268, CAP / 2))
    g['seven'] = rect(0, 516, 520, CAP) | clip(stroke([(440, 640), (190, -60)], S))
    g['eight'] = (ellipse(262, 508, 226, 192) | ellipse(262, 208, 262, 214)) - ellipse(
        262, 512, 46, 44
    ) - ellipse(262, 206, 56, 54)

    g['period'] = dot(108)
    g['comma'] = dot(120) | stroke([(150, 100), (52, -130)], 108, cap='round')
    g['colon'] = dot(108) | dot(108, 470)
    g['semicolon'] = g['comma'] | dot(120, 470)
    g['exclam'] = Polygon([(8, CAP), (248, CAP), (206, 268), (52, 268)]) | dot(128)
    g['question'] = stroke(arc(218, 498, 112, 172, -66) + [(222, 262)], 180) | dot(226)
    g['hyphen'] = rect(0, 262, 330, 436)
    g['endash'] = rect(0, 268, 500, 430)
    g['emdash'] = rect(0, 268, 780, 430)
    quote = Polygon([(10, CAP), (208, CAP), (170, 432), (56, 432)])
    g['quotesingle'] = quote
    g['quotedbl'] = quote | affinity.translate(quote, 232, 0)
    g['slash'] = stroke([(40, -40), (340, 740)], 168)
    g['parenleft'] = stroke(arc(520, 350, 420, 132, 228), 168)
    g['parenright'] = stroke(arc(-300, 350, 420, 48, -48), 168)
    g['plus'] = rect(0, 262, 470, 438) | rect(146, 116, 324, 584)
    g['ampersand'] = (
        stroke(
            [(560, 30), (190, 470)]
            + arc(272, 536, 96, 214, -34)
            + [(132, 262)]
            + arc(262, 196, 146, 152, 328)
            + [(540, 372)],
            176,
        )
    )

    # Symbols
    g['numbersign'] = (
        stroke([(160, -10), (206, 710)], 118)
        | stroke([(366, -10), (412, 710)], 118)
        | rect(-10, 176, 560, 292)
        | rect(10, 408, 580, 524)
    )
    g['dollar'] = s_shape | stroke([(250, -90), (250, 790)], 96)
    g['percent'] = ring(130, 556, 130, 42) | ring(530, 144, 130, 42) | stroke([(120, -10), (540, 710)], 104)
    g['asterisk'] = unary_union(
        [
            stroke(
                [
                    (170 + 160 * math.cos(math.radians(a)), 530 + 160 * math.sin(math.radians(a))),
                    (170 - 160 * math.cos(math.radians(a)), 530 - 160 * math.sin(math.radians(a))),
                ],
                92,
                cap='round',
            )
            for a in (90, 30, 150)
        ]
    )
    g['equal'] = rect(0, 150, 440, 296) | rect(0, 404, 440, 550)
    g['underscore'] = rect(0, -170, 520, -40)
    euro = (ellipse(330, 350, 292, 358) - ellipse(344, 352, 96, 176)) - rect(372, 262, 800, 448)
    g['Euro'] = euro | rect(-30, 392, 330, 486) | rect(-30, 222, 330, 316)
    g['sterling'] = (
        stroke(oval_arc(322, 500, 142, 112, 12, 180) + [(180, 150)], S * 0.9)
        | rect(30, 0, 540, 176)
        | rect(20, 286, 430, 400)
    )
    g['less'] = stroke([(430, 610), (70, 350), (430, 90)], 132)
    g['greater'] = stroke([(40, 610), (400, 350), (40, 90)], 132)
    g['bracketleft'] = rect(0, -90, 150, 790) | rect(0, 650, 300, 790) | rect(0, -90, 300, 50)
    g['bracketright'] = rect(150, -90, 300, 790) | rect(0, 650, 300, 790) | rect(0, -90, 300, 50)
    g['backslash'] = stroke([(40, 740), (340, -40)], 168)
    g['bar'] = rect(0, -90, 150, 790)
    g['degree'] = ring(130, 574, 130, 46)
    g['bullet'] = dot(126, 350, 126)
    g['periodcentered'] = dot(96, 350, 96)
    g['ellipsis'] = dot(108) | dot(372) | dot(636)
    g['multiply'] = stroke([(20, 150), (400, 550)], 128) | stroke([(20, 550), (400, 150)], 128)
    g['copyright'] = ring(370, 350, 370, 278) | stroke(arc(378, 350, 118, 52, 308), 100)
    g['at'] = (
        stroke(arc(400, 330, 316, -52, 286), 112)
        | ring(392, 330, 156, 44)
        | stroke([(548, 470), (548, 250), (640, 150)], 108)
    )
    arrow = rect(0, 284, 430, 416) | Polygon([(330, 580), (660, 350), (330, 120)])
    g['arrowright'] = arrow
    g['arrowleft'] = affinity.scale(arrow, -1, 1, origin=(330, 350))
    g['arrowup'] = affinity.rotate(arrow, 90, origin=(330, 350))
    g['arrowdown'] = affinity.rotate(arrow, -90, origin=(330, 350))
    g['arrowupright'] = affinity.rotate(arrow, 45, origin=(330, 350))
    return g


def draw_marks():
    """Accents, centred on x = 0. Top marks sit above the caps; hooks hang below."""
    m = {}
    m['grave'] = stroke([(-70, 918), (56, 786)], 98, cap='round')
    m['acute'] = stroke([(70, 918), (-56, 786)], 98, cap='round')
    m['circumflex'] = stroke([(-112, 780), (0, 908), (112, 780)], 84, cap='round')
    m['caron'] = stroke([(-112, 912), (0, 784), (112, 912)], 84, cap='round')
    m['tilde'] = stroke([(-126, 800), (-62, 876), (0, 842), (62, 808), (126, 884)], 80, cap='round')
    m['dieresis'] = dot(-82, 846, 58) | dot(82, 846, 58)
    m['dotaccent'] = dot(0, 846, 62)
    m['ring'] = ring(0, 858, 86, 30)
    m['macron'] = rect(-120, 800, 120, 888)
    m['breve'] = stroke(arc(0, 930, 104, 200, 340), 78, cap='round')
    m['hungarumlaut'] = stroke([(-20, 918), (-110, 786)], 86, cap='round') | stroke(
        [(140, 918), (50, 786)], 86, cap='round'
    )
    m['cedilla'] = stroke([(16, 40), (36, -70), (-44, -168)], 92, cap='round')
    m['ogonek'] = stroke([(20, 40), (-36, -70), (44, -168)], 92, cap='round')
    return m


COMBINING = {
    0x300: 'grave', 0x301: 'acute', 0x302: 'circumflex', 0x303: 'tilde',
    0x304: 'macron', 0x306: 'breve', 0x307: 'dotaccent', 0x308: 'dieresis',
    0x30A: 'ring', 0x30B: 'hungarumlaut', 0x30C: 'caron', 0x327: 'cedilla',
    0x328: 'ogonek',
}


def accented_letters():
    """Every capital in Latin-1 and Latin Extended-A that is one letter plus one
    supported accent: (codepoint, glyph name, base letter, mark name)."""
    found = []
    for codepoint in range(0xC0, 0x180):
        char = chr(codepoint)
        if not char.isupper():
            continue
        parts = unicodedata.normalize('NFD', char)
        if len(parts) == 2 and parts[0] in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' and ord(parts[1]) in COMBINING:
            mark = COMBINING[ord(parts[1])]
            found.append((codepoint, parts[0] + mark, parts[0], mark))
    return found


# ---------------------------------------------------------------------------
# Hand-cut finish for the drawn glyphs
# ---------------------------------------------------------------------------


class Noise:
    """Smooth 2D value noise."""

    def __init__(self, seed, wavelength):
        rng = np.random.default_rng(seed)
        self.grid = rng.uniform(-1, 1, (64, 64, 2))
        self.wavelength = wavelength

    def __call__(self, x, y):
        u = x / self.wavelength + 16
        v = y / self.wavelength + 16
        iu, iv = int(math.floor(u)), int(math.floor(v))
        fu, fv = u - iu, v - iv
        fu, fv = fu * fu * (3 - 2 * fu), fv * fv * (3 - 2 * fv)
        g = self.grid
        a, b = g[iu % 64, iv % 64], g[(iu + 1) % 64, iv % 64]
        c, d = g[iu % 64, (iv + 1) % 64], g[(iu + 1) % 64, (iv + 1) % 64]
        return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv


def roughen(shape, seed):
    """Round the corners, bend the stems a little and fray the edge."""
    rng = random.Random(seed)
    shape = shape.buffer(0)
    shape = affinity.rotate(shape, rng.uniform(-1.6, 1.6), origin='centroid')
    shape = affinity.skew(shape, xs=rng.uniform(-1.2, 1.2), origin='centroid')
    shape = shape.buffer(-22, join_style=1).buffer(48, join_style=1).buffer(-26, join_style=1)
    shape = shape.segmentize(11)

    bend = Noise(seed * 3 + 1, 330)
    wobble = Noise(seed * 3 + 2, 60)
    fray = Noise(seed * 3 + 3, 17)

    def move(x, y):
        dx, dy = bend(x, y) * 15 + wobble(x, y) * 6 + fray(x, y) * 3.2
        return x + dx, y + dy

    def ring(coords):
        return [move(x, y) for x, y in coords]

    parts = shape.geoms if isinstance(shape, MultiPolygon) else [shape]
    moved = [
        Polygon(ring(part.exterior.coords), [ring(hole.coords) for hole in part.interiors])
        for part in parts
    ]
    return unary_union([part.buffer(0) for part in moved])


def fit(shape, y0=None, height=None):
    """Sit the glyph on the left bearing; optionally force its vertical extent."""
    x0, by0, x1, by1 = shape.bounds
    if height is not None:
        scale = height / (by1 - by0)
        shape = affinity.scale(shape, scale, scale, origin=(x0, by0))
        shape = affinity.translate(shape, 0, y0 - by0)
        x0 = shape.bounds[0]
    return affinity.translate(shape, BEARING - x0, 0)


# ---------------------------------------------------------------------------
# Font assembly
# ---------------------------------------------------------------------------


def outline(shape, tolerance=SIMPLIFY):
    """Contours as rounded point lists, material always on the left, plus how
    far each contour may move inward at the lightest weight. Thin parts such as
    accents move less so they never collapse."""
    contours = []
    lightening = []
    parts = shape.geoms if isinstance(shape, MultiPolygon) else [shape]
    for part in parts:
        part = orient(part.simplify(tolerance), 1.0)
        thickness = 2 * part.area / part.length
        amount = min(LIGHTEN, thickness * 0.3)
        for coords in [part.exterior.coords, *[hole.coords for hole in part.interiors]]:
            points = [(round(x), round(y)) for x, y in coords[:-1]]
            points = [p for i, p in enumerate(points) if p != points[i - 1]]
            if len(points) >= 3:
                contours.append(points)
                lightening.append(amount)
    return contours, lightening


def draw(contours):
    pen = TTGlyphPen(None)
    for points in contours:
        pen.moveTo(points[0])
        for point in points[1:]:
            pen.lineTo(point)
        pen.closePath()
    return pen.glyph()


def inward_normals(points, reach=26):
    """Unit normals pointing into the letter, smoothed so offsets don't kink."""
    count = len(points)
    normals = []
    for i in range(count):
        ahead = behind = i
        travelled = 0
        while travelled < reach and (ahead + 1) % count != i:
            nxt = (ahead + 1) % count
            travelled += math.dist(points[ahead], points[nxt])
            ahead = nxt
        travelled = 0
        while travelled < reach and (behind - 1) % count != i:
            prev = (behind - 1) % count
            travelled += math.dist(points[behind], points[prev])
            behind = prev
        dx = points[ahead][0] - points[behind][0]
        dy = points[ahead][1] - points[behind][1]
        length = math.hypot(dx, dy) or 1
        normals.append((-dy / length, dx / length))
    return normals


def weight_deltas(contours, lightening):
    """Offsets that take the outline to its lightest weight."""
    deltas = []
    for points, amount in zip(contours, lightening):
        for nx, ny in inward_normals(points):
            # The extra shift left keeps the side bearings even once the
            # advance width narrows with the weight (see WEIGHT_PHANTOM).
            deltas.append((round(nx * amount - LIGHTEN * 0.6), round(ny * amount)))
    return deltas


def wobble_deltas(contours, seed):
    """Offsets for the wobble axis: a tilt, a hop and a soft warp."""
    rng = random.Random(seed * 7 + 5)
    every = [p for points in contours for p in points]
    cx = sum(x for x, _ in every) / len(every)
    cy = sum(y for _, y in every) / len(every)
    angle = math.radians(rng.choice([-1, 1]) * rng.uniform(2.5, 5))
    hop = rng.uniform(-22, 22)
    warp = Noise(seed * 7 + 6, 260)
    cos, sin = math.cos(angle), math.sin(angle)
    deltas = []
    for x, y in every:
        rx = cx + (x - cx) * cos - (y - cy) * sin
        ry = cy + (x - cx) * sin + (y - cy) * cos
        wx, wy = warp(x, y) * 16
        deltas.append((round(rx - x + wx), round(ry - y + hop + wy)))
    return deltas


def build(tolerance=SIMPLIFY):
    """Assemble the whole font and return it with its glyph count."""
    svg = WORDMARK.read_text()
    paths = re.findall(r'<path\s+d="([^"]+)"', svg)

    real = {
        letter: [wordmark_glyph(paths[index]) for index in indexes]
        for letter, indexes in WORDMARK_LETTERS.items()
    }

    glyphs = {}  # name -> shape
    alternates = {}  # letter -> [alternate glyph names]
    for letter, shapes in real.items():
        glyphs[letter] = fit(shapes[0])
        for number, shape in enumerate(shapes[1:], start=1):
            name = f'{letter}.alt{number}'
            glyphs[name] = fit(shape)
            alternates.setdefault(letter, []).append(name)

    # Glyphs that keep the full cap height after roughening.
    full_height = set('DFGHIJKPSXZ') | {
        'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
        'exclam', 'question', 'ampersand', 'numbersign', 'percent', 'Euro', 'sterling',
    }
    for seed, (name, shape) in enumerate(draw_glyphs(real).items(), start=11):
        if name == 'W':
            glyphs[name] = fit(shape)
            continue
        rough = roughen(shape, seed)
        if name in full_height:
            glyphs[name] = fit(rough, 0, CAP)
        else:
            glyphs[name] = fit(rough)

    # Curly quotes reuse the straight ones.
    glyphs['quoteright'] = glyphs['quotesingle']
    glyphs['quoteleft'] = fit(affinity.rotate(glyphs['quotesingle'], 180, origin='centroid'))
    glyphs['quotedblright'] = glyphs['quotedbl']
    glyphs['quotedblleft'] = fit(affinity.rotate(glyphs['quotedbl'], 180, origin='centroid'))

    # Accented capitals: the plain letter with a roughened mark placed over
    # (or under) its middle.
    marks = {name: roughen(shape, 300 + i) for i, (name, shape) in enumerate(draw_marks().items())}
    accented = accented_letters()
    for _, name, base, mark in accented:
        x0, _, x1, _ = glyphs[base].bounds
        glyphs[name] = unary_union(
            [glyphs[base], affinity.translate(marks[mark], (x0 + x1) / 2, 0)]
        )

    def over(base, shape, seed):
        x0, _, x1, _ = glyphs[base].bounds
        joined = unary_union(
            [glyphs[base], affinity.translate(roughen(shape, seed), (x0 + x1) / 2, 0)]
        )
        return fit(joined)

    glyphs['Oslash'] = over('O', stroke([(-250, -50), (250, 750)], 78), 401)
    glyphs['Lslash'] = over('L', stroke([(-190, 250), (60, 450)], 96), 402)
    glyphs['Dcroat'] = over('D', rect(-370, 296, -150, 404), 403)

    widths = {name: round(shape.bounds[2] + BEARING) for name, shape in glyphs.items()}

    order = ['.notdef', 'space', *glyphs.keys()]
    widths['.notdef'] = 500
    widths['space'] = 236

    cmap = {0x20: 'space', 0xA0: 'space'}
    for letter in 'ABCDEFGHIJKLMNOPQRSTUVWXYZ':
        cmap[ord(letter)] = letter
        cmap[ord(letter.lower())] = letter  # caps only: lowercase maps to capitals
    for char, name in {
        '0': 'zero', '1': 'one', '2': 'two', '3': 'three', '4': 'four',
        '5': 'five', '6': 'six', '7': 'seven', '8': 'eight', '9': 'nine',
        '.': 'period', ',': 'comma', ':': 'colon', ';': 'semicolon',
        '!': 'exclam', '?': 'question', '-': 'hyphen', '\u2013': 'endash',
        '\u2014': 'emdash', "'": 'quotesingle', '"': 'quotedbl',
        '\u2018': 'quoteleft', '\u2019': 'quoteright',
        '\u201c': 'quotedblleft', '\u201d': 'quotedblright',
        '/': 'slash', '(': 'parenleft', ')': 'parenright', '+': 'plus',
        '&': 'ampersand',
        '#': 'numbersign', '$': 'dollar', '%': 'percent', '*': 'asterisk',
        '=': 'equal', '_': 'underscore', '\u20ac': 'Euro', '\u00a3': 'sterling',
        '<': 'less', '>': 'greater', '[': 'bracketleft', ']': 'bracketright',
        '\\': 'backslash', '|': 'bar', '\u00b0': 'degree', '\u2022': 'bullet',
        '\u00b7': 'periodcentered', '\u2026': 'ellipsis', '\u00d7': 'multiply',
        '\u00a9': 'copyright', '@': 'at', '\u2192': 'arrowright',
        '\u2190': 'arrowleft', '\u2191': 'arrowup', '\u2193': 'arrowdown',
        '\u2197': 'arrowupright',
        '\u00d8': 'Oslash', '\u0141': 'Lslash', '\u0110': 'Dcroat',
        '\u0131': 'I',
    }.items():
        cmap[ord(char)] = name
        if char.lower() != char:
            cmap[ord(char.lower())] = name
    for codepoint, name, _, _ in accented:
        cmap[codepoint] = name
        lower = chr(codepoint).lower()
        if len(lower) == 1:
            cmap[ord(lower)] = name

    builder = FontBuilder(UPM, isTTF=True)
    builder.setupGlyphOrder(order)
    builder.setupCharacterMap(cmap)

    outlines = {name: outline(shape, tolerance) for name, shape in glyphs.items()}
    contours = {name: found[0] for name, found in outlines.items()}
    lightening = {name: found[1] for name, found in outlines.items()}
    drawn = {
        '.notdef': draw(outline(rect(60, 0, 440, CAP) - rect(120, 60, 380, CAP - 60))[0]),
        'space': TTGlyphPen(None).glyph(),
    }
    for name in glyphs:
        drawn[name] = draw(contours[name])
    builder.setupGlyf(drawn)

    family = 'Bonnyman Display'
    metrics = {}
    for name in order:
        glyph = builder.font['glyf'][name]
        metrics[name] = (widths[name], getattr(glyph, 'xMin', 0) if glyph.numberOfContours else 0)
    builder.setupHorizontalMetrics(metrics)
    builder.setupHorizontalHeader(ascent=820, descent=-180)
    builder.setupNameTable(
        {
            'familyName': family,
            'styleName': 'Regular',
            'copyright': 'Copyright (c) 2026 Callum Bonnyman. All rights reserved.',
            'designer': 'Callum Bonnyman',
            'designerURL': 'https://callum.co.uk',
            'licenseDescription': LICENCE_SUMMARY,
            'licenseInfoURL': 'https://callum.co.uk/font',
        }
    )
    builder.setupOS2(
        sTypoAscender=820,
        sTypoDescender=-180,
        sTypoLineGap=0,
        usWinAscent=980,
        usWinDescent=240,
        sCapHeight=CAP,
        sxHeight=CAP,
        usWeightClass=900,
    )
    builder.setupPost()

    builder.setupFvar(
        [
            ('wght', 500, 900, 900, 'Weight'),
            ('WOBL', 0, 0, 100, 'Wobble'),
        ],
        # Named instances and the STAT table below are what Apple's text
        # engine needs: without them iOS and macOS Safari draw the font at
        # its lightest weight unless the page spells out 'wght' itself.
        [
            {'stylename': 'Black', 'location': {'wght': 900, 'WOBL': 0}},
            {'stylename': 'Medium', 'location': {'wght': 500, 'WOBL': 0}},
        ],
    )
    builder.setupStat(
        [
            {
                'tag': 'wght',
                'name': 'Weight',
                'values': [
                    {'value': 500, 'name': 'Medium'},
                    {'value': 900, 'name': 'Black', 'flags': 0x2},
                ],
            },
            {
                'tag': 'WOBL',
                'name': 'Wobble',
                'values': [
                    {'value': 0, 'name': 'Still', 'flags': 0x2},
                    {'value': 100, 'name': 'Wobbly'},
                ],
            },
        ]
    )
    phantom = [(0, 0)] * 4
    variations = {}
    for seed, name in enumerate(glyphs):
        variations[name] = [
            TupleVariation(
                {'wght': (-1.0, -1.0, 0.0)}, weight_deltas(contours[name], lightening[name]) + WEIGHT_PHANTOM
            ),
            TupleVariation({'WOBL': (0.0, 1.0, 1.0)}, wobble_deltas(contours[name], seed) + phantom),
        ]
    builder.setupGvar(variations)

    # Rotate through the hand-drawn alternates when a letter repeats, either
    # doubled (LL) or with one glyph between (NAN).
    rules = []
    for letter, names in alternates.items():
        cycle = [letter, *names]
        for i in range(len(cycle)):
            current, following = cycle[i], cycle[(i + 1) % len(cycle)]
            if following == letter:
                continue
            rules.append(f"    sub {current} {letter}' by {following};")
            rules.append(f"    sub {current} @any {letter}' by {following};")
    every = ' '.join(name for name in order if name not in ('.notdef',))
    kerning = [
        ('L', 'T', -70), ('L', 'V', -80), ('L', 'Y', -80), ('L', 'W', -40),
        ('T', 'A', -80), ('A', 'T', -70), ('A', 'V', -90), ('V', 'A', -90),
        ('A', 'Y', -90), ('Y', 'A', -90), ('F', 'A', -70), ('P', 'A', -70),
        ('T', 'O', -30), ('R', 'Y', -30), ('K', 'O', -30), ('T', 'J', -70),
        ('A', 'W', -50), ('W', 'A', -50), ('F', 'period', -90), ('P', 'period', -90),
        ('T', 'period', -80), ('Y', 'period', -80), ('V', 'period', -80),
        ('T', 'comma', -80), ('Y', 'comma', -80), ('V', 'comma', -80),
    ]

    def variants(letter):
        return '[' + ' '.join([letter, *alternates.get(letter, [])]) + ']'

    features = (
        f'@any = [{every}];\n'
        'feature calt {\n' + '\n'.join(rules) + '\n} calt;\n'
        'feature kern {\n'
        + '\n'.join(f'    pos {variants(a)} {variants(b)} {value};' for a, b, value in kerning)
        + '\n} kern;\n'
    )
    addOpenTypeFeaturesFromString(builder.font, features)

    return builder.font, len(order)


def unicode_range(codepoints):
    """Codepoints as a CSS unicode-range value."""
    runs = []
    for codepoint in sorted(codepoints):
        if runs and codepoint == runs[-1][1] + 1:
            runs[-1][1] = codepoint
        else:
            runs.append([codepoint, codepoint])
    return ', '.join(
        f'U+{a:X}' if a == b else f'U+{a:X}-{b:X}' for a, b in runs
    )


def build_site_fonts():
    """The cuts the site loads: weight fixed at 900 (the only one its headings
    use), wobble kept, fewer outline points, and split in two by character."""
    font, _ = build(SITE_SIMPLIFY)
    scratch = SITE_OUTPUT.with_suffix('.ttf')
    SITE_OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    font.save(scratch)
    covered = set(TTFont(scratch).getBestCmap())
    core = covered & set(SITE_CORE)
    written = []
    for path, codepoints in ((SITE_OUTPUT, core), (SITE_OUTPUT_EXTRA, covered - core)):
        part = TTFont(scratch)
        options = Options()
        options.layout_features = ['*']
        options.notdef_outline = True
        options.glyph_names = False
        options.name_IDs = [1, 2, 3, 4, 6]
        subsetter = Subsetter(options)
        subsetter.populate(unicodes=codepoints)
        subsetter.subset(part)
        part = instancer.instantiateVariableFont(part, {'wght': 900})
        part.flavor = 'woff2'
        part.save(path)
        written.append((path, unicode_range(codepoints)))
    scratch.unlink()
    return written


if __name__ == '__main__':
    font, count = build()
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    font.save(OUTPUT_TTF)
    font.flavor = 'woff2'
    font.save(OUTPUT)
    print(f'Wrote {OUTPUT.relative_to(ROOT)} ({count} glyphs, {OUTPUT.stat().st_size / 1024:.1f} KB)')
    for path, covers in build_site_fonts():
        print(f'Wrote {path.relative_to(ROOT)} ({path.stat().st_size / 1024:.1f} KB)')
        print(f'  unicode-range: {covers};')
