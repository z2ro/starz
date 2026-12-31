"""Draw the pictures of the solar field, the volatile well and the planetary depot (224x224 WebP, transparent).

The other pictures are dark gunmetal concept art, so these are not renders of the light voxel models: they show the same
subjects, built from small primitives and drawn with ray casting in the light, view and frame of that art.
Needs numpy and Pillow. Usage: python3 tools/render_building_art.py [output directory] [id ...]
"""
import sys
from pathlib import Path
import numpy as np
from PIL import Image, ImageFilter

SIZE, SS = 224, 3
OUT = Path(__file__).parents[1] / 'frontend/assets/buildings/concepts'
# View of 2:1 (azimuth 45, elevation 30). x runs to the lower right, y to the lower left, z up; one unit is one pixel.
RIGHT, UP, EYE = (np.array(v) / np.linalg.norm(v) for v in ([1, -1, 0], [-1, -1, 6 ** .5], [1.5 ** .5, 1.5 ** .5, 1]))
LIGHT = np.array([-.12, .60, .79])
# colour, light of its own (0 or 1), pattern
MATERIALS = {
    'metal': ((132, 126, 138), 0, 'plate'), 'light': ((170, 165, 174), 0, 'plate'), 'dark': ((70, 66, 76), 0, 'plate'),
    'pipe': ((140, 134, 146), 0, ''), 'black': ((34, 32, 40), 0, ''), 'amber': ((222, 140, 28), 0, ''),
    'stone': ((112, 95, 92), 0, 'block'), 'deck': ((82, 76, 80), 0, 'deck'), 'hazard': ((226, 150, 30), 0, 'hazard'),
    'cell': ((26, 60, 106), 0, 'cell'), 'teal': ((44, 132, 144), 0, 'rib'), 'orange': ((216, 124, 34), 0, 'rib'),
    'steel': ((136, 131, 142), 0, 'rib'), 'slate': ((84, 82, 98), 0, 'rib'),
    'cyan': ((36, 200, 216), 1, ''), 'lamp': ((250, 164, 36), 1, ''), 'white': ((255, 214, 120), 1, ''),
}


class Scene:
    def __init__(self):
        self.parts = []

    def slab(self, centre, half, material, tilt=0.):
        """Box around a centre, turned by `tilt` degrees about the x axis."""
        c, s = np.cos(np.radians(tilt)), np.sin(np.radians(tilt))
        axes = np.array([[1, 0, 0], [0, c, -s], [0, s, c]], float)
        self.parts.append(('box', np.array(centre, float), axes, np.array(half, float), material, float(np.linalg.norm(half))))

    def box(self, x0, y0, z0, x1, y1, z1, material):
        a, b = np.array([x0, y0, z0], float), np.array([x1, y1, z1], float)
        self.slab((a + b) / 2, (b - a) / 2, material)

    def rod(self, start, end, radius, material, end_radius=None):
        """Cylinder, or a cone when the end has another radius."""
        a, b = np.array(start, float), np.array(end, float)
        length = np.linalg.norm(b - a)
        w = (b - a) / length
        u = np.cross(w, [0, 0, 1.] if abs(w[2]) < .9 else [1., 0, 0])
        u /= np.linalg.norm(u)
        end_radius = radius if end_radius is None else end_radius
        shape = np.array([radius, end_radius, length], float)
        self.parts.append(('rod', (a + b) / 2, np.array([u, np.cross(w, u), w]), shape, material, float(np.hypot(length / 2, max(radius, end_radius)))))

    def ball(self, centre, radius, material):
        self.parts.append(('ball', np.array(centre, float), np.eye(3), np.array([radius] * 3, float), material, float(radius)))

    def pipe(self, points, radius, material='pipe', collar=None):
        p, way = [np.array(q, float) for q in points], [points[0]]
        for a, b, c in zip(p, p[1:], p[2:]):  # a round elbow at each corner
            a, c = (b + (e - b) * min(.5, 2.4 * radius / np.linalg.norm(e - b)) for e in (a, c))
            way += [a * (1 - t) ** 2 + 2 * b * t * (1 - t) + c * t * t for t in np.linspace(0, 1, 6)]
        way.append(points[-1])
        for a, b in zip(way, way[1:]):
            if np.linalg.norm(np.subtract(b, a)) > .01:
                self.rod(a, b, radius, material)
        for b in way[1:-1]:
            self.ball(b, radius, material)
        for p, q in ((points[0], points[1]), (points[-1], points[-2])) if collar else ():
            d = np.subtract(q, p) / np.linalg.norm(np.subtract(q, p))
            self.rod(p, np.add(p, d * 2), radius * 1.45, collar)

    def ring(self, x, y, z, radius, thick, material, steps=28):
        turn = [(x + radius * np.cos(t), y + radius * np.sin(t), z) for t in np.linspace(0, 2 * np.pi, steps + 1)]
        for a, b in zip(turn, turn[1:]):
            self.rod(a, b, thick, material)

    def rail(self, points, z, height=6):
        for (ax, ay), (bx, by) in zip(points, points[1:]):
            for h in (height, height / 2):
                self.rod((ax, ay, z + h), (bx, by, z + h), .55, 'amber')
            n = max(1, round(np.hypot(bx - ax, by - ay) / 6))
            for i in range(n + 1):
                x, y = ax + (bx - ax) * i / n, ay + (by - ay) * i / n
                self.rod((x, y, z), (x, y, z + height), .55, 'amber')

    def lot(self, half):
        """The plinth that the other pictures have: blocks of stone, a dark deck and painted marks."""
        self.box(-half, -half, -8, half, half, 0, 'stone')
        self.box(-half + 4, -half + 4, 0, half - 4, half - 4, .8, 'deck')
        for i in range(4):
            self.box(half - 34 + i * 4, half - 8, .8, half - 32 + i * 4, half - 5, 1.1, 'amber')
            self.box(half - 8, half - 40 + i * 4, .8, half - 5, half - 38 + i * 4, 1.1, 'amber')

    def clutter(self, *spots):
        """Small cabinets, valves and flasks that fill the deck."""
        for i, (x, y) in enumerate(spots):
            if i % 3 == 0:
                self.box(x - 4, y - 3, 0, x + 4, y + 3, 9, 'metal')
                self.box(x - 3, y - 2, 9, x + 3, y + 2, 10.5, 'dark')
                self.box(x - 2, y + 3, 4, x + 1, y + 3.4, 7, 'lamp')
                self.box(x + 4, y - 1.5, 3, x + 4.4, y + 1.5, 7, 'cyan')
            elif i % 3 == 1:
                self.rod((x, y, 0), (x, y, 8), 3, 'metal')
                self.rod((x, y, 8), (x, y, 11), 3, 'light', 1)
                self.rod((x, y, 3), (x, y, 5), 3.3, 'amber')
            else:
                self.box(x - 3, y - 3, 0, x + 3, y + 3, 5, 'dark')
                self.rod((x, y, 5), (x, y, 11), 1.3, 'pipe')
                self.rod((x, y, 8), (x, y, 9.4), 2.6, 'amber')

    def cabin(self, x0, y0, x1, y1, top, door=True):
        """Control room: chamfered roof, amber trim, lit windows on both sides that the viewer sees."""
        self.box(x0, y0, 0, x1, y1, 3, 'dark')
        self.box(x0 + 1, y0 + 1, 3, x1 - 1, y1 - 1, top, 'metal')
        self.box(x0, y0, top, x1, y1, top + 2.5, 'light')
        self.box(x0 + 4, y0 + 4, top + 2.5, x1 - 4, y1 - 4, top + 5, 'dark')
        for i in range(int((x1 - x0 - 6) // 5)):
            self.box(x0 + 4 + i * 5, y1 - 1, top - 6, x0 + 7.4 + i * 5, y1 - .4, top - 3, 'lamp' if i % 3 else 'cyan')
        for i in range(int((y1 - y0 - 6) // 5)):
            self.box(x1 - 1, y0 + 4 + i * 5, top - 6, x1 - .4, y0 + 7.4 + i * 5, top - 3, 'cyan')
        if door:
            m = (y0 + y1) / 2
            self.box(x1 - 1, m - 4.5, 1, x1, m + 4.5, top - 8, 'amber')
            self.box(x1, m - 3, 1, x1 + .4, m + 3, top - 9.5, 'cyan')

    def crate(self, x, y, z, material):
        w, d = 26, 12
        self.box(x, y, z, x + w, y + d, z + 11, material)
        for px in (x, x + w):
            for py in (y, y + d):
                self.box(px - .7, py - .7, z, px + .7, py + .7, z + 11, 'dark')
        self.box(x + w, y + 2, z + 2, x + w + .5, y + d - 2, z + 9, 'dark')
        self.box(x + w + .5, y + 4, z + 6, x + w + .9, y + 7, z + 8, 'cyan')


def hit(part, origin, ray):
    """Distance to a part along one direction for many origins (inf when it misses), and the local point and normal."""
    kind, centre, axes, shape, _, _ = part
    o, d = (origin - centre) @ axes.T, axes @ ray
    d = np.where(np.abs(d) < 1e-9, 1e-9, d)
    if kind == 'box':
        a, b = (-shape - o) / d, (shape - o) / d
        near, far = np.minimum(a, b), np.maximum(a, b)
        t, axis = near.max(1), near.argmax(1)
        t = np.where((t <= far.min(1)) & (t > 1e-3), t, np.inf)
        normal = np.zeros_like(o)
        normal[np.arange(len(o)), axis] = -np.sign(d[axis])
    elif kind == 'ball':
        b = o @ d
        q = b * b - (o * o).sum(1) + shape[0] ** 2
        t = -b - np.sqrt(np.maximum(q, 0))
        t = np.where((q > 0) & (t > 1e-3), t, np.inf)
        normal = (o + np.where(np.isfinite(t), t, 0)[:, None] * d) / shape[0]
    else:
        r0, r1, length = shape
        k = (r1 - r0) / length
        z = o[:, 2] + length / 2
        r = r0 + k * z
        a = d[0] ** 2 + d[1] ** 2 - (k * d[2]) ** 2
        a = a if abs(a) > 1e-9 else 1e-9
        b = o[:, 0] * d[0] + o[:, 1] * d[1] - k * d[2] * r
        q = b * b - a * (o[:, 0] ** 2 + o[:, 1] ** 2 - r * r)
        t = (-b - np.sign(a) * np.sqrt(np.maximum(q, 0))) / a
        end = z + t * d[2]
        t = np.where((q > 0) & (end >= 0) & (end <= length) & (t > 1e-3), t, np.inf)
        p = o + np.where(np.isfinite(t), t, 0)[:, None] * d
        normal = np.stack([p[:, 0], p[:, 1], np.full(len(o), -k * max(r0, r1))], 1)
        normal /= np.linalg.norm(normal, axis=1)[:, None] + 1e-9
        top = d[2] < 0
        cap = ((length if top else 0) - z) / d[2]
        x, y = o[:, 0] + cap * d[0], o[:, 1] + cap * d[1]
        on = (x * x + y * y <= (r1 if top else r0) ** 2) & (cap > 1e-3) & (cap < t)
        t = np.where(on, cap, t)
        normal[on] = [0, 0, 1 if top else -1]
    return t, o + np.where(np.isfinite(t), t, 0)[:, None] * d, normal


def surface(part, local, normal):
    """Colour of each point of a part, with plates, ribs and cells, and the light edge that the other pictures have."""
    kind, centre, axes, shape, material, _ = part
    base, _, pattern = MATERIALS[material]
    colour, n = np.tile(np.array(base, float), (len(local), 1)), len(local)
    if kind == 'box':
        axis = np.abs(normal).argmax(1)
        first, second = np.where(axis == 0, 1, 0), np.where(axis == 2, 1, 2)
        u, v = local[np.arange(n), first], local[np.arange(n), second]
        hu, hv = shape[first], shape[second]
        edge = np.minimum(hu - np.abs(u), hv - np.abs(v))
        big = np.minimum(hu, hv) > 2
    elif kind == 'rod':
        cap = np.abs(normal[:, 2]) > .99
        u, v = np.arctan2(local[:, 1], local[:, 0]) * shape[0], local[:, 2]
        axis, hu, hv = np.where(cap, 2, 0), np.full(n, 1e3), np.full(n, shape[2] / 2)
        edge = np.where(cap, shape[1] - np.hypot(local[:, 0], local[:, 1]), hv - np.abs(v))
        big = np.full(n, shape[0] > 3 and shape[2] > 3)
    else:
        u, v = np.arctan2(local[:, 1], local[:, 0]) * shape[0] * .8, np.arcsin(np.clip(local[:, 2] / shape[0], -1, 1)) * shape[0]
        axis, edge, big = np.zeros(n, int), np.full(n, 9.), np.full(n, shape[0] > 3)
    gain = np.ones(n)
    if pattern == 'plate':
        gain[big & ((np.abs((u + 3) % 11) < .8) | (np.abs((v + 2) % 9) < .8)) & (edge > 1.2)] = .62
        gain *= 1 + .07 * np.sin(np.floor((u + 3) / 11) * 7.3 + np.floor((v + 2) / 9) * 4.1)
    elif pattern == 'rib':
        gain[(axis != 2) & (u % 3.4 < 1.3) & (edge > 1.4)] = .6
        gain[(axis == 2) & (u % 6.8 < .9)] = .75
    elif pattern == 'cell':
        glint = np.clip(1 - np.abs((u + v * .8 + 8) % 34 - 12) / 7, 0, 1)
        colour += glint[:, None] * np.array([30, 62, 70])
        line = ((u + shape[0]) % 5.6 < .85) | ((v + shape[1]) % 6.2 < .85)
        colour[line & (axis == 2)] = (84, 138, 170)
        colour[axis != 2] = (150, 144, 156)
    elif pattern == 'block':
        gain = 1 + .16 * np.sin(np.floor(u / 13) * 5.1 + axis)
        gain[(axis != 2) & (u % 13 < 1)] = .45
    elif pattern == 'deck':
        tile = np.sin(np.floor(u / 9) * 12.9898 + np.floor(v / 9) * 78.233) * 43758.5
        gain = .86 + .3 * (tile - np.floor(tile))
        gain[(u % 9 < .8) | (v % 9 < .8)] = .55
    elif pattern == 'hazard':
        colour[(u + v) % 7 < 3.2] = (44, 40, 46)
    if MATERIALS[material][1]:
        core = np.clip(edge / 2.2, 0, 1) if kind == 'box' else np.clip(normal @ (axes @ EYE), 0, 1) ** 3
        return colour * (.7 + .3 * core[:, None]) + 55 * core[:, None]
    colour *= gain[:, None]
    rim = (edge < 1.) & big & (pattern not in ('deck', 'block'))
    colour[rim] = colour[rim] * .6 + np.array([222, 216, 226]) * .4
    return colour


def spread():
    """Directions over the sky for the ambient light."""
    i = np.arange(28) + .5
    z, t = 1 - i / 28 * 1.1, i * 2.39996
    r = np.sqrt(1 - z * z)
    return np.stack([r * np.cos(t), r * np.sin(t), z], 1)


def blocked(parts, points, ray, reach=1e9):
    out = np.zeros(len(points), bool)
    for part in parts:
        offset = part[1] - points
        along = offset @ ray
        close = (offset * offset).sum(1) - along ** 2 < part[5] ** 2
        some = np.flatnonzero(close & (along > -part[5]) & ~out)
        if len(some):
            out[some] = hit(part, points[some], ray)[0] < reach
    return out


def render(scene, ground=139.):
    n, parts = SIZE * SS, scene.parts
    sx, sy = np.meshgrid((np.arange(n) + .5) / SS - SIZE / 2, ground - (np.arange(n) + .5) / SS)
    start = (sx.ravel()[:, None] * RIGHT + sy.ravel()[:, None] * UP) + EYE * 400
    depth, owner = np.full(n * n, np.inf), np.full(n * n, -1)
    colour, normals = np.zeros((n * n, 3)), np.zeros((n * n, 3))
    for i, part in enumerate(parts):
        cx, cy = part[1] @ RIGHT, part[1] @ UP
        some = np.flatnonzero((np.abs(sx.ravel() - cx) < part[5] + 1) & (np.abs(sy.ravel() - cy) < part[5] + 1))
        t, local, normal = hit(part, start[some], -EYE)
        won = t < depth[some]
        some = some[won]
        depth[some], owner[some] = t[won], i
        colour[some], normals[some] = surface(part, local[won], normal[won]), normal[won] @ part[2]
    solid = np.flatnonzero(owner >= 0)
    points, normal = start[solid] - depth[solid][:, None] * EYE + normals[solid] * .05, normals[solid]
    sky, weight = np.zeros(len(solid)), np.zeros(len(solid))
    for ray in spread():
        facing = np.maximum(normal @ ray, 0)
        weight += facing
        some = np.flatnonzero(facing > 0)
        sky[some] += facing[some] * ~blocked(parts, points[some], ray, 45)
    sky /= weight + 1e-6
    sun = np.maximum(normal @ LIGHT, 0) * ~blocked(parts, points, LIGHT)
    shine = np.maximum(normal @ ((LIGHT + EYE) / np.linalg.norm(LIGHT + EYE)), 0) ** 22 * (sun > 0)
    glow = np.array([MATERIALS[p[4]][1] for p in parts])[owner[solid]] > 0
    lit = colour[solid] * ((.06 + .46 * sky)[:, None] * [.94, .95, 1.08] + sun[:, None] * [.70, .66, .63]) + shine[:, None] * 48
    lit *= 1 + .07 * np.random.default_rng(7).standard_normal((n * n, 1))[solid]
    image, light = np.zeros((n * n, 3)), np.zeros((n * n, 3))
    image[solid] = np.where(glow[:, None], colour[solid], lit)
    light[solid[glow]] = colour[solid[glow]]
    # Dark line where one part stands in front of another, on the part behind; a thin one round the whole picture.
    deep, line = np.where(np.isfinite(depth), depth, 1e4).reshape(n, n), np.zeros((n, n), bool)
    for dy, dx in ((0, 1), (1, 0), (0, -1), (-1, 0)):
        for step in (1, 2):
            line |= deep - np.roll(deep, (dy * step, dx * step), (0, 1)) > 3.
    image, light, body = image.reshape(n, n, 3), light.reshape(n, n, 3), (owner >= 0).reshape(n, n)
    image[line & ~light.any(2)] *= .22
    alpha = body | line
    small = lambda a: a.reshape(SIZE, SS, SIZE, SS, -1).mean((1, 3))
    cover = small(alpha[..., None].astype(float))
    flat = small(image * alpha[..., None]) / np.maximum(cover, 1e-6)
    halo = sum(np.asarray(Image.fromarray(np.clip(small(light), 0, 255).astype('uint8')).filter(ImageFilter.GaussianBlur(r)), float) * k for r, k in ((1.5, .4), (5, .6)))
    rgb = Image.fromarray(np.clip(flat + halo * (1 - flat / 255 * .6), 0, 255).astype('uint8'))
    picture = rgb.filter(ImageFilter.UnsharpMask(1, 70, 0)).convert('RGBA')
    picture.putalpha(Image.fromarray((np.clip(cover[..., 0], 0, 1) * 253).astype('uint8')))
    return picture


def solar_field():
    s = Scene()
    s.lot(59)
    # Three rows of panels on frames, turned to the light.
    for y in (37, 8, -21):
        for x in (-37, 0, 37):
            s.slab((x, y, 15), (17, 12.5, .9), 'cell', 32)
            s.slab((x, y - .8, 13.6), (17.8, 13.3, .8), 'amber', 32)
            s.rod((x, y - 2, 0), (x, y - 2, 13), 1.6, 'pipe')
            s.box(x - 5, y - 6, 0, x + 5, y + 2, 2.5, 'dark')
        s.rod((-52, y - 2, 9), (52, y - 2, 9), 1.1, 'pipe')
        s.box(54, y - 5, 0, 57, y + 2, 7, 'metal')
        s.box(57, y - 3, 3, 57.4, y, 5.5, 'cyan')
    # Collector: a tower at the back whose prongs hold the charged core.
    x, y = -36, -46
    s.rod((x, y, 0), (x, y, 6), 11, 'dark')
    s.rod((x, y, 6), (x, y, 46), 7.5, 'metal', 5.5)
    for z in (16, 36):
        s.rod((x, y, z), (x, y, z + 2.5), 8.6, 'amber')
    for z in (21, 26, 31):
        s.box(x - 2.5, y + 4, z, x + 2.5, y + 7.2, z + 3, 'lamp')
        s.box(x + 4, y - 2.5, z, x + 7.2, y + 2.5, z + 3, 'cyan')
    s.rod((x, y, 46), (x, y, 49), 11, 'light')
    s.rail([(x + 10 * np.cos(t), y + 10 * np.sin(t)) for t in np.linspace(0, 2 * np.pi, 11)], 49, 5)
    s.rod((x, y, 49), (x, y, 53), 5, 'dark')
    s.ball((x, y, 61), 7.5, 'white')
    s.ring(x, y, 61, 10.5, 1.2, 'lamp')
    for t in (.3, 2.4, 4.5):
        a, b = np.cos(t), np.sin(t)
        s.pipe([(x + 6 * a, y + 6 * b, 49), (x + 13 * a, y + 13 * b, 57), (x + 11 * a, y + 11 * b, 70)], 1.3)
    # Accumulators and the control room along the back edge.
    for i, bx in enumerate((-14, -2)):
        s.rod((bx, -46, 0), (bx, -46, 20), 5, 'metal')
        s.ball((bx, -46, 20), 5, 'light')
        s.rod((bx, -46, 12), (bx, -46, 16), 5.4, 'cyan')
    s.cabin(10, -56, 46, -38, 20, False)
    s.rod((38, -50, 24), (38, -50, 44), .8, 'pipe')
    s.ball((38, -50, 45), 1.2, 'cyan')
    s.pipe([(-26, -46, 4), (10, -46, 4)], 1.8, 'pipe', 'amber')
    s.pipe([(-52, -46, 0), (-52, -46, 30), (-42, -46, 30)], 1.5, 'pipe', 'amber')
    s.clutter((52, -30), (-53, -32), (52, -48), (-46, 53), (-4, 54), (-22, 53), (32, 54))
    s.pipe([(-40, 54, 3), (26, 54, 3)], 1.5, 'pipe', 'amber')
    for i in range(5):
        s.box(-36 + i * 13, 57, -5, -30 + i * 13, 59.5, -3, 'lamp' if i % 2 else 'cyan')
    return s


def volatile_well():
    s = Scene()
    s.lot(57)
    # The siphon over the bore: a tall column inside three lit collector rings, between four braced legs.
    x, y = -18, -8
    s.rod((x, y, 0), (x, y, 4), 21, 'dark')
    s.rod((x, y, 4), (x, y, 5), 15, 'cyan')
    s.rod((x, y, 4), (x, y, 13), 9, 'metal', 6)
    s.rod((x, y, 13), (x, y, 78), 5.2, 'light')
    for z in (22, 40, 58):
        s.ring(x, y, z, 14, 2, 'cyan')
        s.ring(x, y, z - 3, 14, 1.8, 'dark')
        s.rod((x, y, z - 4), (x, y, z + 2), 7, 'amber')
        for t in np.arange(4) * np.pi / 2:
            s.rod((x, y, z - 2), (x + 14 * np.cos(t), y + 14 * np.sin(t), z - 2), 1, 'pipe')
    feet = [(x + 17 * a, y + 17 * b) for a, b in ((1, 1), (-1, 1), (-1, -1), (1, -1))]
    heads = [(x + 7 * a, y + 7 * b) for a, b in ((1, 1), (-1, 1), (-1, -1), (1, -1))]
    for (fx, fy), (hx, hy) in zip(feet, heads):
        s.rod((fx, fy, 0), (hx, hy, 76), 1.5, 'metal')
        s.box(fx - 3, fy - 3, 0, fx + 3, fy + 3, 5, 'metal')
    s.box(x - 10, y - 10, 76, x + 10, y + 10, 79, 'metal')
    s.rail([(x + 9.5 * a, y + 9.5 * b) for a, b in ((-1, 1), (1, 1), (1, -1), (-1, -1), (-1, 1))], 79, 5)
    s.rod((x, y, 79), (x, y, 88), 5.5, 'metal', 3)
    s.rod((x, y, 88), (x, y, 100), .8, 'pipe')
    s.ball((x, y, 101), 1.3, 'cyan')
    # The pressure sphere on its legs.
    x, y = 32, -30
    for t in np.arange(6) * np.pi / 3 + .3:
        s.rod((x + 15 * np.cos(t), y + 15 * np.sin(t), 0), (x + 15 * np.cos(t), y + 15 * np.sin(t), 27), 1.5, 'pipe')
    s.rod((x, y, 0), (x, y, 3), 20, 'dark')
    s.ball((x, y, 28), 19, 'metal')
    s.rod((x, y, 24), (x, y, 32), 19.3, 'amber')
    s.ring(x, y, 28, 19.6, .7, 'lamp')
    s.rod((x, y, 46), (x, y, 50), 4.5, 'light')
    s.pipe([(x, y, 48), (x, y, 57), (x - 6, y, 61), (x - 24, y, 61), (x - 30, y, 57), (x - 30, y + 14, 40), (-12, -8, 40)], 2.6, 'pipe', 'amber')
    # Two flasks, the pump house and the line to them.
    for fx, fy, top in ((-38, 34, 20), (-20, 42, 15)):
        s.rod((fx, fy, 0), (fx, fy, 3), 9, 'dark')
        s.rod((fx, fy, 3), (fx, fy, top), 7.5, 'metal')
        s.rod((fx, fy, top), (fx, fy, top + 5), 7.5, 'light', 2.5)
        s.rod((fx, fy, top / 2), (fx, fy, top / 2 + 3), 7.8, 'cyan')
        s.pipe([(fx, fy, top + 4), (fx, fy, top + 9), (fx, fy - 10, top + 9), (fx + 6, fy - 22, 6)], 1.6, 'pipe', 'amber')
    s.cabin(10, 14, 42, 36, 20)
    s.rod((20, 24, 25), (20, 24, 28), 4.5, 'black')
    s.rod((32, 24, 25), (32, 24, 28), 4.5, 'black')
    s.pipe([(4, -2, 5), (24, -2, 5), (24, 16, 5)], 2.4, 'pipe', 'amber')
    s.pipe([(-8, 46, 4), (48, 46, 4), (48, 0, 4)], 1.8, 'pipe', 'amber')
    s.pipe([(-46, -30, 0), (-46, -30, 34), (-24, -14, 34)], 1.8, 'pipe', 'amber')
    s.rail([(12, -52), (12, -8), (52, -8)], 0, 7)
    s.box(-50, -2, 0, -38, 18, 14, 'metal')
    s.box(-48, 0, 14, -40, 16, 17, 'dark')
    for y in (2, 7, 12):
        s.box(-47 + y / 2, 18, 5, -45 + y / 2, 18.4, 10, 'lamp')
    s.clutter((2, 36), (0, 18), (-4, 28), (50, 20), (50, 34), (-48, 26), (-30, 20), (-48, 46), (30, 50))
    return s


def storage_depot():
    s = Scene()
    s.lot(58)
    # The hall at the back, with two lit gates.
    s.box(-54, -54, 0, 38, -26, 30, 'metal')
    s.box(-55, -55, 30, 39, -25, 33, 'light')
    s.box(-48, -50, 33, 32, -30, 37, 'dark')
    for x in (-38, -12, 14):
        s.box(x - 3, -56, 0, x + 1, -24.5, 34, 'amber')
        s.box(x + 5, -47, 37, x + 17, -33, 41, 'metal')
        s.rod((x + 11, -40, 41), (x + 11, -40, 42.5), 4.4, 'black')
    for y in (-48, -40, -32):
        s.box(38, y, 19, 38.6, y + 4, 23, 'lamp')
    s.box(38, -48, 0, 39.5, -30, 17, 'amber')
    s.box(39.5, -46, 0, 40, -32, 15, 'dark')
    for z in (3, 7, 11):
        s.box(40, -45, z, 40.4, -33, z + 2, 'cyan')
    s.pipe([(30, -56, 0), (30, -56, 44), (18, -50, 44), (18, -50, 37)], 1.8, 'pipe', 'amber')
    s.rod((-48, -44, 37), (-48, -44, 66), .9, 'pipe')
    s.ball((-48, -44, 67), 1.3, 'lamp')
    # Stacks of containers: two rows before the hall, and the high one on the right.
    for x, y, tones in (
            (-54, -16, ('teal', 'steel', 'orange')), (-26, -16, ('orange', 'slate', 'teal')), (-54, -2, ('steel', 'orange')),
            (-26, -2, ('teal', 'steel')), (24, -18, ('slate', 'teal', 'steel', 'orange')), (24, -4, ('steel', 'orange', 'teal')),
            (24, 10, ('orange', 'steel')), (24, 24, ('teal',))):
        for i, tone in enumerate(tones):
            s.crate(x, y, i * 11.5 + .8, tone)
    # The gantry over the yard, with a container on its hoist.
    for x in (-50, 12):
        for y in (22, 48):
            s.box(x - 2.5, y - 2.5, 0, x + 2.5, y + 2.5, 50, 'metal')
            s.box(x - 3, y - 3, 12, x + 3, y + 3, 20, 'amber')
            s.box(x - .9, y + 2.5, 26, x + .9, y + 2.9, 42, 'cyan')
            s.box(x - 4, y - 5, 0, x + 4, y + 5, 5, 'dark')
        s.box(x - 2, 22, 28, x + 2, 48, 31, 'amber')
        s.box(x - 2.5, 20, 48, x + 2.5, 50, 53, 'metal')
    for y in (24, 46):
        s.box(-56, y - 2.5, 53, 20, y + 2.5, 59, 'hazard')
    s.box(-32, 20, 59, -14, 50, 65, 'metal')
    s.box(-30, 24, 65, -16, 40, 67, 'dark')
    s.box(-29, 50, 56, -17, 56, 64, 'dark')
    s.box(-27, 56, 59, -19, 56.4, 63, 'cyan')
    for x in (-32, -14):
        for y in (31, 39):
            s.rod((x, y, 34), (x, y, 59), .7, 'pipe')
    s.box(-36, 28, 31, -10, 42, 34, 'dark')
    s.crate(-36, 29, 20, 'orange')
    # What waits in front, and a small hauler.
    s.crate(-42, 42, .8, 'steel')
    s.box(22, 42, 2, 42, 52, 7, 'amber')
    s.box(35, 42, 7, 42, 52, 14, 'metal')
    s.box(42, 43, 9, 42.5, 51, 12.5, 'cyan')
    s.box(23, 43, 7, 33, 51, 12, 'teal')
    s.clutter((52, -46), (55, -20), (54, 4), (54, 22), (-6, 52), (52, 36))
    return s


SCENES = {'solar_field': solar_field, 'volatile_well': volatile_well, 'storage_depot': storage_depot}
if __name__ == '__main__':
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else OUT
    for name in sys.argv[2:] or SCENES:
        file = folder / f'{name}.webp'
        render(SCENES[name]()).save(file, quality=90, method=6)
        print(f'{file}: {file.stat().st_size} bytes')
