"""
Turn the Smithsonian's scan-built model of the 1903 Wright Flyer, as it is
downloaded, into what the flight draws: one binary of its meshes and a WebP
beside it for each texture.

    python -I convert-flyer.py <wrightflyer_joined_fullRes.obj> <out directory>

Needs `numpy`, `scipy`, `pillow` and `fast-simplification`. Run once, when
the model changes; what it writes is checked in (public/models/flyer). The
file is the one convert-aircraft.py writes, read by
src/lib/studio/flight/model.ts.

The model is true to size, in metres, as one mesh of 1.7 million triangles
with one plain material. It is made of some 650 shells that touch nowhere,
which is what all of this works on: each is a strut, a wire, a fitting or a
wing of its own (`shells`). A shell is called here by its number, largest
span of the mesh's own order first met first; the numbers hold for this one
file, which is checked (`EXPECTED`) before anything is done with them.

What is done with them:

- Each is made lighter on its own (`fast-simplification`), as far as its
  shape allows, and its normals are worked out again with its creases kept.
- Each is given a material: muslin, spruce, the engine's black, steel, brass,
  rubber. The model has no texture and no texture coordinates; the muslin's
  weave and seams and the spruce's grain are drawn here (`muslin`, `spruce`)
  and laid along each shell.
- What moves on the aircraft is made to move, each part with its hinge and
  how far it turns (`Parts`): the two planes of the elevator with the rocking
  arms and the struts that join them, the lever the pilot holds and the bar
  and pulley it turns; the twin rudder with its cables; the hip cradle that
  warps the wings, with its straps and cables; the propellers and their
  sprockets. Struts and cables between two things that move apart are made in
  two halves, one sliding past the other, each pointing at where the other
  starts.
- The wings have no hinge: the cradle twists them. That is written down as a
  warp (`WARP`) for the renderer's shader, which bends everything on them by
  where it is.

The model has the elevator and the rudder as the aircraft hangs in the
museum, the elevator's nose up and the rudder to the left. Both are put to
their middle here, by the keys of their parts.
"""
import json
import struct
import sys
from pathlib import Path

import fast_simplification
import numpy as np
from PIL import Image
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

TITLE = {
    "title": "1903 Wright Flyer",
    "author": "Smithsonian National Air and Space Museum",
    "licence": "CC0 1.0 Universal (Public Domain Dedication)",
    "source": "https://www.si.edu/object/3d/1903-wright-flyer:d8c62e5e-4ebc-11ea-b77f-2e728ce88125",
}

EXPECTED = {0: 517742, 5: 379204, 117: 11817, 118: 16194, 203: 130209, 311: 6208, 430: 6932, 418: 830, 445: 8696, 124: 2824, 539: 2740}
"""How many triangles some of the shells have: the file the numbers below are of."""

# What each shell is made of; steel where not said.
MUSLIN = {0, 5, 117, 118, 311, 430}
SPRUCE = {
    # The skids and the frames on them, the booms, the elevator's outriggers.
    197, 198, 199, 289, 313, 243, 244, 245, 446, 482, 487, 213, 493, 219, 214, 228, 492, 491, 369, 226, 494,
    # The struts between the wings.
    86, 609, 600, 51, 571, 363, 514, 10, 515, 50, 625, 145, 9, 87, 570, 358, 146, 626,
    # The elevator's arms and struts, its lever; the rudder's spars and boards.
    216, 381, 466, 120, 566, 406, 201, 206, 217, 218, 379, 380, 385, 393, 465, 467, 470, 479, 445,
    314, 320, 322, 333, 349, 350, 351,
    # The cradle, the footrest, and the propellers' drums.
    418, 432, 278,
}
PROPELLER = {124, 539}
ENGINE = {203, 196, 302, 250}
RADIATOR = {312}
BRASS = {511, 394, 304}
RUBBER = {301, 306, 307, 376, 296, 345}

ELEVATOR = {
    # Nose up, as the model has it, to nose down: how far each way from level flight's place, and where that is from the model's, degrees.
    "middle": -14.0, "throw": 14.0,
    # The spar each plane turns on (two points along it), forward, right, down.
    "upper": ((3.065, 1.79, -0.292), (3.13, -1.815, -0.272)),
    "lower": ((3.065, 1.79, 0.317), (3.13, -1.815, 0.342)),
    "bar": ((3.07, 0.70, 0.012), (3.075, -0.72, 0.012)),
}
RUDDER = {"throw": 15.0}
LEVER = ((1.115, 0.66, 0.53), (1.117, -0.74, 0.525))
CRADLE_SLIDE_M = 0.075
"""How far the pilot's hips push the cradle to either side."""

WARP = {
    # The shader's: how far down the wing's trailing edge goes at the tip, metres, with the stick all the way over (the left
    # one, with the right wing going down; the right one goes up as far), and where that starts from: outwards from the last
    # struts the wires hold square, and aft from the front spar, which they keep straight.
    "most": 0.21, "inner": 2.42, "tip": 6.15, "front": 0.86, "rear": -1.08,
}
BREAKS = {"wingRoot": 2.2, "tail": -1.62, "ragged": 0.06}

PROPELLER_TRIANGLES = 2400
CREASE_DEG = 38.0
VERTEX = np.dtype([("p", "<u2", 4), ("n", "i1", 4), ("uv", "<u2", 2)])
CHUNK = 65535


def read_obj(path: str) -> tuple:
    """The mesh's corners, in the aircraft's frame (forward, right, down; the file has left, up, forward), and its triangles."""
    points, faces = [], []
    with open(path) as lines:
        for line in lines:
            if line.startswith("v "):
                points.append(line[2:].split())
            elif line.startswith("f "):
                corners = [corner.split("/")[0] for corner in line[2:].split()]
                for i in range(1, len(corners) - 1):
                    faces.append((corners[0], corners[i], corners[i + 1]))
    points = np.array(points, float)
    return np.c_[points[:, 2], -points[:, 0], -points[:, 1]], np.array(faces, int) - 1, points


def shells(points: np.ndarray, faces: np.ndarray, as_read: np.ndarray) -> dict:
    """The mesh's shells, by number: each its own corners, welded, and its triangles."""
    unique, first, weld = np.unique(np.round(as_read, 4), axis=0, return_index=True, return_inverse=True)
    weld = weld.ravel()
    welded = points[first]
    faces = weld[faces]
    edges = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]]])
    _, label = connected_components(coo_matrix((np.ones(len(edges)), (edges[:, 0], edges[:, 1])), shape=(len(unique),) * 2), directed=False)
    of = label[faces[:, 0]]
    order = np.argsort(of, kind="stable")
    starts = np.searchsorted(of[order], np.arange(label.max() + 2))
    found = {}
    for number in range(label.max() + 1):
        mine = faces[order[starts[number]:starts[number + 1]]]
        mine = mine[(mine[:, 0] != mine[:, 1]) & (mine[:, 1] != mine[:, 2]) & (mine[:, 0] != mine[:, 2])]
        if not len(mine):
            continue
        used, index = np.unique(mine, return_inverse=True)
        found[number] = (welded[used], index.reshape(-1, 3))
    return found


def wanted(number: int, count: int) -> int:
    """How many triangles a shell is made into."""
    if number in (0, 5):
        return 46_000
    if number == 203:
        return 30_000
    if number in PROPELLER:
        return PROPELLER_TRIANGLES
    # A strut or a fitting, seen from a seat or from some way off: a fifth of a fine one, a third of a plain one.
    if count > 8_000:
        return max(count // 5, 1_800)
    return max(count // 3, min(count, 240))


def lighter(points: np.ndarray, faces: np.ndarray, count: int) -> tuple:
    """A shell in about `count` triangles: again from what came of it for as long as that is getting there."""
    for _ in range(8):
        before = len(faces)
        if before <= count * 1.05:
            break
        out, index = fast_simplification.simplify(points.astype(np.float32), faces.astype(np.int32), target_count=count, agg=4)
        points, index = out.astype(float), index.astype(int)
        faces = index[(index[:, 0] != index[:, 1]) & (index[:, 1] != index[:, 2]) & (index[:, 0] != index[:, 2])]
        if len(faces) > before * 0.97:
            break
    return points, faces


def creased(points: np.ndarray, faces: np.ndarray) -> np.ndarray:
    """Each triangle's three normals: the faces round a corner smoothed into one where they lie within `CREASE_DEG` of its own."""
    a, b, c = (points[faces[:, k]] for k in range(3))
    cross = np.cross(b - a, c - a)
    area = np.linalg.norm(cross, axis=1)
    flat = cross / np.maximum(area, 1e-14)[:, None]
    corner = faces.ravel()
    owner = np.repeat(np.arange(len(faces)), 3)
    order = np.argsort(corner, kind="stable")
    corner, owner = corner[order], owner[order]
    starts = np.searchsorted(corner, np.arange(len(points) + 1))
    sizes = np.diff(starts)
    normals = np.zeros((len(faces) * 3, 3))
    least = np.cos(np.radians(CREASE_DEG))
    # Corners of as many faces each together.
    for size in np.unique(sizes[sizes > 0]):
        which = np.nonzero(sizes == size)[0]
        rows = starts[which][:, None] + np.arange(size)
        mine = owner[rows]
        facing = flat[mine]
        near = np.einsum("nik,njk->nij", facing, facing) > least
        # And the faces near those, and so on round the corner: each smooth run of them shares one normal.
        for _ in range(int(np.ceil(np.log2(size))) if size > 1 else 0):
            near = np.matmul(near.astype(np.float32), near.astype(np.float32)) > 0
        weight = near * area[mine][:, None, :]
        smooth = np.einsum("nij,njk->nik", weight, facing)
        normals[order[rows].ravel()] = smooth.reshape(-1, 3)
    length = np.linalg.norm(normals, axis=1)
    bad = length < 1e-14
    normals[bad] = np.repeat(flat, 3, axis=0)[bad]
    normals /= np.maximum(np.linalg.norm(normals, axis=1), 1e-14)[:, None]
    return normals.reshape(-1, 3, 3)


def laid(points: np.ndarray, normals: np.ndarray, kind: str, number: int) -> np.ndarray:
    """Where each corner is on its material's texture: muslin laid flat over a wing or a rudder, spruce with its grain along the shell."""
    if kind == "muslin":
        flat = points[:, [1, 0]] if number in (0, 5, 117, 118) else points[:, [2, 0]]
        return flat / MUSLIN_M
    if kind in ("spruce", "propeller"):
        middle = points.mean(0)
        _, axes = np.linalg.eigh(np.cov((points - middle).T))
        along = (points - middle) @ axes[:, 2]
        across = (points - middle) @ axes[:, 1] + (points - middle) @ axes[:, 0]
        return np.c_[along / SPRUCE_M[0] + number * 0.37, across / SPRUCE_M[1] + number * 0.61]
    return np.zeros((len(points), 2))


MUSLIN_M = 1.22
SPRUCE_M = (1.1, 0.16)
"""How much of the aircraft each texture covers once, metres; the spruce's along and across the grain."""


def noise(rng: np.random.Generator, size: tuple, scale: tuple, power: float = 1.0) -> np.ndarray:
    """Noise that tiles, -1 to 1 or so, no finer than `scale` pixels down and across."""
    fy, fx = np.meshgrid(np.fft.fftfreq(size[0]), np.fft.rfftfreq(size[1]), indexing="ij")
    keep = np.exp(-((fy * scale[0]) ** 2 + (fx * scale[1]) ** 2) ** power * 6)
    made = np.fft.irfft2(np.fft.rfft2(rng.standard_normal(size)) * keep, s=size)
    return made / (made.std() * 2.2)


def muslin(size: int = 512) -> Image.Image:
    """
    Unbleached muslin: cream, unevenly so, with the weave only just there,
    sewn in strips on the bias: a seam across it corner to corner.
    """
    rng = np.random.default_rng(1903)
    y, x = np.mgrid[0:size, 0:size]
    tone = 1 + 0.022 * noise(rng, (size, size), (90, 90)) + 0.016 * noise(rng, (size, size), (14, 14))
    tone += 0.012 * noise(rng, (size, size), (2, 26)) + 0.012 * noise(rng, (size, size), (26, 2))
    across = ((x + y + size / 2) % size - size / 2) / np.sqrt(2)
    tone -= 0.085 * np.exp(-(((across - 3.2) / 1.0) ** 2)) + 0.085 * np.exp(-(((across + 3.2) / 1.0) ** 2))
    tone -= 0.03 * (np.abs(across) < 3.2)
    warm = 0.012 * noise(rng, (size, size), (120, 120))
    colour = np.stack([0.905 * tone, 0.868 * tone - warm * 0.3, 0.775 * tone - warm], axis=-1)
    return Image.fromarray(np.uint8(np.clip(colour, 0, 1) * 255 + 0.5))


def spruce(size: tuple = (256, 512)) -> Image.Image:
    """Clear spruce, varnished: fine straight grain along the texture, darker where the year's late wood is."""
    rng = np.random.default_rng(17)
    grain = noise(rng, size, (3, 260)) * 0.5 + noise(rng, size, (12, 400)) * 0.6
    tone = 1 + 0.10 * grain + 0.03 * noise(rng, size, (40, 60))
    colour = np.stack([0.76 * tone, 0.625 * tone ** 1.15, 0.445 * tone ** 1.3], axis=-1)
    return Image.fromarray(np.uint8(np.clip(colour, 0, 1) * 255 + 0.5))


MATERIALS = {
    "muslin": {"texture": "muslin.webp", "colour": [1, 1, 1], "opacity": 1, "through": 0.42},
    "spruce": {"texture": "spruce.webp", "colour": [1, 1, 1], "opacity": 1},
    # Spruce too, painted: the Wrights' aluminium over canvas at the tips, worn to a warm grey.
    "propeller": {"texture": "spruce.webp", "colour": [0.86, 0.88, 0.95], "opacity": 1},
    "engine": {"texture": None, "colour": [0.17, 0.175, 0.185], "opacity": 1},
    "radiator": {"texture": None, "colour": [0.40, 0.41, 0.42], "opacity": 1},
    "steel": {"texture": None, "colour": [0.36, 0.36, 0.37], "opacity": 1},
    "brass": {"texture": None, "colour": [0.60, 0.47, 0.27], "opacity": 1},
    "rubber": {"texture": None, "colour": [0.11, 0.10, 0.10], "opacity": 1},
}


def material_of(number: int) -> str:
    for name, numbers in (("muslin", MUSLIN), ("propeller", PROPELLER), ("spruce", SPRUCE), ("engine", ENGINE), ("radiator", RADIATOR),
                          ("brass", BRASS), ("rubber", RUBBER)):
        if number in numbers:
            return name
    return "steel"


def unit(v) -> np.ndarray:
    v = np.asarray(v, float)
    return v / np.linalg.norm(v)


def turned(point, pivot, axis, degrees: float) -> np.ndarray:
    """A point turned about an axis through `pivot`, the right-handed way."""
    k, v, a = unit(axis), np.asarray(point, float) - pivot, np.radians(degrees)
    return np.asarray(pivot, float) + v * np.cos(a) + np.cross(k, v) * np.sin(a) + k * (k @ v) * (1 - np.cos(a))


STEPS = np.linspace(-1, 1, 9)
"""Where along its drive a strut between two moving things has its turn written down."""


class Parts:
    """The moving parts, and the meshes on them."""

    def __init__(self, meshes: dict):
        self.shells = meshes
        self.parts: dict = {}
        self.pieces: list = []
        """What is drawn: a shell's number, its corners and triangles, and the part it is on."""

    def hinge(self, name: str, numbers, pivot, axis, keys, drive: str, **more) -> None:
        self.parts[name] = {
            "pivot": [round(float(v), 4) for v in pivot], "axis": [round(float(v), 5) for v in unit(axis)],
            "keys": [[round(float(at), 4), round(float(angle), 3 if not more.get("slide") else 5)] for at, angle in keys], "drive": drive, **more,
        }
        for number in numbers:
            self.pieces.append((number, *self.shells.pop(number), name))

    def at(self, name, point, drive: float) -> np.ndarray:
        """Where a point of a part (None: of the airframe) is with its drive at `drive`."""
        if name is None:
            return np.asarray(point, float)
        part = self.parts[name]
        keys = np.array(part["keys"])
        angle = np.interp(drive, keys[:, 0], keys[:, 1])
        if part.get("slide"):
            return np.asarray(point, float) + np.array(part["axis"]) * angle
        return turned(point, np.array(part["pivot"]), part["axis"], angle)

    def turn(self, name, drive: float) -> tuple:
        """A part's axis and turn there; none for the airframe or a part that slides."""
        if name is None or self.parts[name].get("slide"):
            return np.array([0, 0, 1.0]), 0.0
        keys = np.array(self.parts[name]["keys"])
        return np.array(self.parts[name]["axis"]), float(np.interp(drive, keys[:, 0], keys[:, 1]))

    def strut(self, name: str, mesh: tuple, number: int, drive: str, a: tuple, b: tuple, axis, share: float = 0.62) -> None:
        """
        A strut, or a cable, between a point of one part and a point of another:
        `a` and `b`, each a part's name (None for the airframe) and the point, as the
        model has them. Two pieces, one on each end, each long enough that they
        overlap however far apart the ends are, and each turning about `axis` through
        its own end so as to point at the other's.
        """
        points, faces = mesh
        ends = {"a": a, "b": b}
        for mine, other in (("a", "b"), ("b", "a")):
            part, end = ends[mine]
            far_part, far = ends[other]
            axis = unit(axis)
            along = unit(np.asarray(far, float) - end)
            length = np.linalg.norm(np.asarray(far, float) - end)
            keys = []
            for step in STEPS:
                want = self.at(far_part, far, step) - self.at(part, end, step)
                # The carrying part's own turn is undone first; the axis is the same for all of these.
                way, carried = self.turn(part, step)
                want = turned(want, np.zeros(3), way, -carried)
                flat = lambda v: v - axis * (axis @ v)
                angle = np.degrees(np.arctan2(axis @ np.cross(flat(along), flat(want)), flat(along) @ flat(want)))
                keys.append((step, angle))
            reach = (points - end) @ along
            kept = points - np.maximum(reach - share * length, 0)[:, None] * along
            piece = f"{name}.{mine}"
            self.parts[piece] = {
                "pivot": [round(float(v), 4) for v in end], "axis": [round(float(v), 5) for v in axis],
                "keys": [[round(float(at), 4), round(float(angle), 3)] for at, angle in keys], "drive": drive,
                **({"parent": part} if part else {}),
            }
            self.pieces.append((number, kept, faces, piece))


def ends_of(points: np.ndarray, axis: int) -> tuple:
    """The middles of a thin shell's two ends along an axis of the aircraft, least first."""
    order = np.argsort(points[:, axis])
    few = max(4, len(order) // 40)
    return points[order[:few]].mean(0), points[order[-few:]].mean(0)


def split(mesh: tuple, chosen: np.ndarray) -> tuple:
    """A mesh's triangles that are chosen, and the rest, each with their own corners."""
    out = []
    for which in (chosen, ~chosen):
        used, index = np.unique(mesh[1][which], return_inverse=True)
        out.append((mesh[0][used], index.reshape(-1, 3)))
    return tuple(out)


def along_line(mesh: tuple, a, b, within: float) -> np.ndarray:
    """Which triangles lie along the line from a to b, every corner of them."""
    a, b = np.asarray(a, float), np.asarray(b, float)
    way = unit(b - a)
    reach = (mesh[0] - a) @ way
    off = np.linalg.norm(mesh[0] - a - reach[:, None] * way, axis=1)
    on = (off < within) & (reach > -within) & (reach < np.linalg.norm(b - a) + within)
    return on[mesh[1]].all(1)


def elevator(parts: Parts) -> None:
    middle, throw = ELEVATOR["middle"], ELEVATOR["throw"]
    keys = [(-1, middle - throw), (0, middle), (1, middle + throw)]
    hinges = {}
    for name in ("upper", "lower", "bar"):
        right, left = (np.array(p) for p in ELEVATOR[name])
        hinges[name] = (right + left) / 2, right - left
    meshes = parts.shells
    parts.hinge("elevator.upper", [117], *hinges["upper"], keys, "elevator")
    parts.hinge("elevator.lower", [118], *hinges["lower"], keys, "elevator")
    # The bar they are worked by, with the arm at each station and its fittings.
    parts.hinge("elevator.arms", [220, 216, 227, 229, 231, 232, 381, 382, 384, 388, 389, 395, 466, 468, 471, 477, 461, 480],
                *hinges["bar"], keys, "elevator")
    axis = hinges["bar"][1]
    stations = {
        "right": {"front": ((206, 205), (201, 200)), "rear": ((217, 215), (218, 221))},
        "middle": {"front": ((380, 378), (379, 377)), "rear": ((385, 383), (393, 387))},
        "left": {"front": ((467, 463), (465, 460)), "rear": ((470, 469), (479, 478))},
    }
    for station, struts in stations.items():
        for place, pair in struts.items():
            for plane, (strut, tip) in zip(("upper", "lower"), pair):
                above, below = ends_of(meshes[strut][0], 2)
                on_plane, on_arm = (above, below) if plane == "upper" else (below, above)
                parts.strut(f"elevator.{station}.{place}.{plane}", meshes.pop(strut), strut, "elevator",
                            ("elevator.arms", on_arm), (f"elevator.{plane}", on_plane), axis, share=0.64)
                # The fitting it ends in, on the plane.
                parts.pieces.append((tip, *meshes.pop(tip), f"elevator.{plane}"))
    # The lever in the pilot's left hand, on a bar that turns with its drum, as far as the drum's cables turn the elevator's.
    right, left = (np.array(p) for p in LEVER)
    parts.hinge("elevator.lever", [445, 243, 278, 270, 447, 247, 483], (right + left) / 2, right - left, keys, "elevator")


def rudder(parts: Parts) -> None:
    meshes = parts.shells
    # How far to the left the model has it: the panels' own faces say.
    normals = []
    for number in (311, 430):
        points = meshes[number][0]
        normal = np.linalg.eigh(np.cov(points.T))[1][:, 0]
        normals.append(normal * np.sign(normal[0]))
    normal = unit(np.mean(normals, axis=0))
    out = np.degrees(np.arctan2(normal[0], -normal[1]))
    print(f"the rudder is {out:.1f} degrees to the left in the model")
    # The lower board and the cable to its right end are one shell.
    corners = meshes[313][0][meshes[313][1]]
    board, cable = split(meshes[313], ((corners[:, :, 0] < -2.47) & (corners[:, :, 2] > 1.02)).all(1))
    top = meshes[412][0].mean(0)
    bottom = board[0].min(0) / 2 + board[0].max(0) / 2
    meshes[313] = board
    meshes[-313] = cable
    keys = [(-1, -out + RUDDER["throw"]), (0, -out), (1, -out - RUDDER["throw"])]
    parts.hinge("rudder", [311, 430, 313, 314, 320, 322, 333, 349, 350, 351, 329, 332, 335, 352, 353, 354, 427, 428, 429, 435, 436, 437],
                (top + bottom) / 2, bottom - top, keys, "rudder")
    for name, number in (("rudder.cableRight", 185), ("rudder.cableLeft", -313)):
        aft, ahead = ends_of(meshes[number][0], 0)
        parts.strut(name, meshes.pop(number), 185, "rudder", (None, ahead), ("rudder", aft), bottom - top, share=0.55)


def cradle(parts: Parts) -> None:
    meshes = parts.shells
    parts.hinge("cradle", [418], (0, 0, 0), (0, 1, 0), [(-1, -CRADLE_SLIDE_M), (0, 0), (1, CRADLE_SLIDE_M)], "ailerons", slide=True)
    for name, number in (("cradle.strapRight", 431), ("cradle.strapLeft", 451)):
        aft, ahead = ends_of(meshes[number][0], 0)
        turn = np.degrees(np.arcsin(CRADLE_SLIDE_M / (ahead[0] - aft[0])))
        parts.hinge(name, [number], aft, (0, 0, 1), [(-1, -turn), (0, 0), (1, turn)], "ailerons")
    # The cables from its two ends, part of the shell of cables that warps the wings.
    for name, end in (("cradle.cableRight", (0.40, -0.72)), ("cradle.cableLeft", (0.40, -0.28))):
        mesh = meshes[31]
        points = mesh[0]
        near = points[(points[:, 0] > 0.36) & (np.abs(points[:, 1] - end[1]) < 0.06)]
        if not len(near):
            raise ValueError(f"no cable at {end}")
        start = near.mean(0)
        # The pulley it goes to: the furthest of the cable's own points on the other side.
        side = 1 if name.endswith("Right") else -1
        beyond = points[(points[:, 0] > -0.36) & (points[:, 1] * side > 0.6) & (points[:, 1] * side < 2.45) & (points[:, 2] > 0.4)]
        way = beyond - start
        # Straight from the cradle: the longest run of points in one line with it.
        angles = np.arctan2(way[:, 0], way[:, 1] * side)
        bins, edges = np.histogram(angles, bins=400)
        best = edges[np.argmax(bins)]
        line = beyond[np.abs(angles - best) < 0.02]
        far = line[np.argmax(line[:, 1] * side)]
        chosen = along_line(mesh, start, far, 0.03)
        print(f"{name}: {chosen.sum()} triangles from {np.round(start, 2)} to {np.round(far, 2)}")
        cable, rest = split(mesh, chosen)
        meshes[31] = rest
        parts.strut(name, cable, 31, "ailerons", (None, far), ("cradle", start), (0, 0, 1), share=0.54)


def propellers(parts: Parts) -> None:
    meshes = parts.shells
    for name, blades, nut, sprocket in (("propellerRight", 124, 129, 123), ("propellerLeft", 539, 552, 540)):
        points = meshes[blades][0]
        box = lambda number: meshes[number][0].min(0) / 2 + meshes[number][0].max(0) / 2
        axis = unit(box(sprocket) - box(nut))
        # Which way it turns, from its blades: the edge further forward leads. A blade standing up moves right if that is its right one.
        blade = points[points[:, 2] < points[:, 2].min() + 0.8]
        blade = blade - blade.mean(0)
        way = np.sign((blade[:, 0] * blade[:, 1]).mean())
        hub = box(nut) + axis * ((points.mean(0) - box(nut)) @ axis)
        parts.hinge(name, [blades, nut, sprocket], hub, axis, [(0, 0), (360, 360 * way)], "fans", blades=2, open=True)


def main(source: str, out: str) -> None:
    np.seterr(over="ignore", divide="ignore", invalid="ignore")
    points, faces, as_read = read_obj(source)
    meshes = shells(points, faces, as_read)
    print(f"{len(faces)} triangles in {len(meshes)} shells")
    for number, count in EXPECTED.items():
        if abs(len(meshes[number][1]) - count) > count * 0.04:
            raise ValueError(f"not the file this is for: shell {number} has {len(meshes[number][1])} triangles, not {count}")
    for number in list(meshes):
        shell, index = meshes[number]
        # A triangle or two on their own are slips of the mesh, not things.
        if len(index) < 16:
            del meshes[number]
            continue
        meshes[number] = lighter(shell, index, wanted(number, len(index)))
    print(f"made {sum(len(index) for _, index in meshes.values())}")

    parts = Parts(meshes)
    elevator(parts)
    rudder(parts)
    cradle(parts)
    propellers(parts)
    for number, (shell, index) in meshes.items():
        parts.pieces.append((number, shell, index, None))

    out_dir = Path(out)
    out_dir.mkdir(parents=True, exist_ok=True)
    muslin().save(out_dir / "muslin.webp", "WEBP", quality=80, method=6)
    spruce().save(out_dir / "spruce.webp", "WEBP", quality=80, method=6)

    names = list(MATERIALS)
    body, chunks = bytearray(), []

    def flush(material: str, part, position, normal, uv) -> None:
        """Triangles' corners, three by three, as one chunk or several."""
        for start in range(0, len(position), CHUNK // 3 * 3 * 4):
            end = start + CHUNK // 3 * 3 * 4
            write(material, part, position[start:end], normal[start:end], uv[start:end])

    def write(material: str, part, position, normal, uv) -> None:
        low, span = position.min(0), np.maximum(np.ptp(position, axis=0), 1e-9)
        uv = uv - np.floor(uv.min(0))
        uv_low, uv_span = uv.min(0), np.maximum(np.ptp(uv, axis=0), 1e-9)
        packed = np.zeros(len(position), dtype=VERTEX)
        packed["p"][:, :3] = np.round((position - low) / span * 65535)
        packed["n"][:, :3] = np.round(normal * 127)
        packed["uv"] = np.round((uv - uv_low) / uv_span * 65535)
        unique, inverse = np.unique(packed, return_inverse=True)
        if len(unique) > CHUNK:
            half = len(position) // 6 * 3
            write(material, part, position[:half], normal[:half], uv[:half])
            write(material, part, position[half:], normal[half:], uv[half:])
            return
        index = inverse.reshape(-1, 3)
        index = index[(index[:, 0] != index[:, 1]) & (index[:, 1] != index[:, 2]) & (index[:, 0] != index[:, 2])]
        chunk = {
            "material": names.index(material), "vertices": len(unique), "indices": int(index.size), "offset": len(body),
            "min": [round(float(v), 5) for v in low], "size": [round(float(v), 5) for v in span],
            "uvMin": [round(float(v), 6) for v in uv_low], "uvSize": [round(float(v), 6) for v in uv_span],
        }
        if part:
            chunk["part"] = part
        chunks.append(chunk)
        body.extend(unique.tobytes())
        body.extend(index.astype("<u2").tobytes())
        body.extend(b"\0" * (-len(body) % 4))

    groups: dict = {}
    for number, shell, index, part in parts.pieces:
        material = material_of(number)
        normal = creased(shell, index)
        uv = laid(shell, None, material, number)
        groups.setdefault((material, part), []).append((shell[index].reshape(-1, 3), normal.reshape(-1, 3), uv[index].reshape(-1, 2)))
    for (material, part), group in groups.items():
        flush(material, part, *(np.concatenate([g[k] for g in group]) for k in range(3)))

    header = json.dumps({
        **TITLE, "materials": [MATERIALS[name] for name in names], "chunks": chunks, "parts": parts.parts,
        "warp": WARP, "breaks": BREAKS, "open": True,
    }, separators=(",", ":")).encode()
    header += b" " * (-len(header) % 4)
    (out_dir / "flyer.bin").write_bytes(b"MCM1" + struct.pack("<I", len(header)) + header + bytes(body))
    print(f"{len(chunks)} chunks, {len(parts.parts)} parts, {sum(c['vertices'] for c in chunks)} vertices, "
          f"{sum(c['indices'] for c in chunks) // 3} triangles, {(len(body) + len(header)) / 1e6:.1f} MB")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
