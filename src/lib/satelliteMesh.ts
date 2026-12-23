/**
 * A satellite's shape, as the page about it draws it (layers/satelliteRenderer.ts):
 * triangles in metres, each vertex with the material it is of. Either built
 * here from boxes, tubes and dishes (lib/meteosat12.ts), or read from a file
 * that scripts/models/convert-goes.mjs wrote.
 *
 * Every shape is in the same axes: y to the earth, x along the wings.
 */

export type Vec3 = readonly [number, number, number];

/** What a surface does with light: plain paint, crumpled foil, a grid of solar cells, or a polished radiator. */
export const SURFACES = ["paint", "foil", "cells", "mirror"] as const;
export type Surface = (typeof SURFACES)[number];

export interface Material {
  surface: Surface;
  /** Linear light, 0 to 1. */
  colour: Vec3;
}

export interface Mesh {
  materials: Material[];
  /** Three a vertex, metres. */
  positions: Float32Array;
  /** Three a vertex, of length 1. */
  normals: Float32Array;
  /** One a vertex: its place in `materials`. */
  material: Uint8Array;
  /** Three a triangle. */
  indices: Uint32Array;
}

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const times = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const unit = (a: Vec3): Vec3 => times(a, 1 / (Math.hypot(...a) || 1));

/** Where a part stands and which way it is turned: its own x, y and z, each a unit and square to the others. */
export interface Frame { at: Vec3; x: Vec3; y: Vec3; z: Vec3 }

/** A frame at a place, its y along `up`. */
export function frame(at: Vec3, up: Vec3 = [0, 1, 0]): Frame {
  const y = unit(up);
  const x = unit(cross(y, Math.abs(y[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1]));
  return { at, x, y, z: cross(x, y) };
}

const place = (f: Frame, p: Vec3): Vec3 => add(f.at, add(add(times(f.x, p[0]), times(f.y, p[1])), times(f.z, p[2])));
const turn = (f: Frame, p: Vec3): Vec3 => add(add(times(f.x, p[0]), times(f.y, p[1])), times(f.z, p[2]));

/** Puts a mesh together, a part at a time. */
export class MeshBuilder {
  private readonly materials: Material[] = [];
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly material: number[] = [];
  private readonly indices: number[] = [];

  /** A material to build with, by its number. */
  paint(surface: Surface, colour: Vec3): number {
    return this.materials.push({ surface, colour }) - 1;
  }

  private vertex(material: number, position: Vec3, normal: Vec3): number {
    this.positions.push(...position);
    this.normals.push(...normal);
    return this.material.push(material) - 1;
  }

  /** A flat four-cornered face, its corners anticlockwise as seen from its front. */
  quad(material: number, a: Vec3, b: Vec3, c: Vec3, d: Vec3): void {
    const normal = unit(cross(sub(b, a), sub(d, a)));
    const [i, j, k, l] = [a, b, c, d].map((corner) => this.vertex(material, corner, normal));
    this.indices.push(i, j, k, i, k, l);
  }

  /** A block between a floor and a roof, each four corners in the same order, anticlockwise from above. */
  block(material: number, floor: readonly [Vec3, Vec3, Vec3, Vec3], roof: readonly [Vec3, Vec3, Vec3, Vec3]): void {
    this.quad(material, ...roof);
    this.quad(material, floor[3], floor[2], floor[1], floor[0]);
    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4;
      this.quad(material, floor[i], floor[next], roof[next], roof[i]);
    }
  }

  /** A box about its frame's origin. */
  box(material: number, [w, h, d]: Vec3, f: Frame): void {
    const ring = (y: number) => ([[-w, y, d], [w, y, d], [w, y, -d], [-w, y, -d]] as Vec3[])
      .map(([x, , z]) => place(f, [x / 2, y, z / 2])) as [Vec3, Vec3, Vec3, Vec3];
    this.block(material, ring(-h / 2), ring(h / 2));
  }

  /**
   * A tube or cone standing on its frame's origin, `bottom` and `top` its
   * radii. An open one is a pipe seen into: its inside in `inside`.
   */
  tube(material: number, bottom: number, top: number, height: number, f: Frame, { sides = 28, inside }: { sides?: number; inside?: number } = {}): void {
    const lean = (bottom - top) / height;
    const wall = (of: number, inward: 1 | -1) => {
      const first = this.material.length;
      for (let i = 0; i <= sides; i++) {
        const angle = (i / sides) * 2 * Math.PI;
        const [c, s] = [Math.cos(angle), Math.sin(angle)];
        const normal = times(turn(f, unit([c, lean, s])), inward);
        this.vertex(of, place(f, [c * bottom, 0, s * bottom]), normal);
        this.vertex(of, place(f, [c * top, height, s * top]), normal);
      }
      for (let i = 0; i < sides; i++) {
        const [a, b, c, d] = [0, 1, 2, 3].map((k) => first + i * 2 + k);
        this.indices.push(...(inward === 1 ? [a, b, d, a, d, c] : [a, d, b, a, c, d]));
      }
    };
    wall(material, 1);
    this.disc(material, bottom, f, -1, 0, sides);
    if (inside === undefined) {
      this.disc(material, top, f, 1, height, sides);
    } else {
      wall(inside, -1);
      this.disc(inside, bottom, f, 1, 0.01, sides);
    }
  }

  private disc(material: number, radius: number, f: Frame, side: 1 | -1, y: number, sides: number): void {
    if (radius <= 0) return;
    const normal = times(f.y, side);
    const middle = this.vertex(material, place(f, [0, y, 0]), normal);
    for (let i = 0; i <= sides; i++) {
      const angle = (i / sides) * 2 * Math.PI;
      this.vertex(material, place(f, [Math.cos(angle) * radius, y, Math.sin(angle) * radius]), normal);
    }
    for (let i = 1; i <= sides; i++) this.indices.push(...(side === 1 ? [middle, middle + i + 1, middle + i] : [middle, middle + i, middle + i + 1]));
  }

  /** A dish on its frame's origin, open along its y, `depth` deep; `back` is its back. */
  dish(material: number, back: number, radius: number, depth: number, f: Frame, sides = 40, rings = 6): void {
    for (const side of [1, -1] as const) {
      const first = this.material.length;
      for (let r = 0; r <= rings; r++) {
        const share = r / rings;
        for (let i = 0; i <= sides; i++) {
          const angle = (i / sides) * 2 * Math.PI;
          const [c, s] = [Math.cos(angle), Math.sin(angle)];
          const slope = (2 * depth * share) / radius;
          this.vertex(
            side === 1 ? material : back,
            place(f, [c * radius * share, depth * share * share - (side === 1 ? 0 : 0.02), s * radius * share]),
            times(turn(f, unit([-c * slope, 1, -s * slope])), side),
          );
        }
      }
      for (let r = 0; r < rings; r++) {
        for (let i = 0; i < sides; i++) {
          const a = first + r * (sides + 1) + i;
          const [b, c, d] = [a + 1, a + sides + 1, a + sides + 2];
          this.indices.push(...(side === 1 ? [a, b, d, a, d, c] : [a, d, b, a, c, d]));
        }
      }
    }
  }

  /** A round bar from one place to another. */
  bar(material: number, from: Vec3, to: Vec3, thickness: number): void {
    const along = sub(to, from);
    this.tube(material, thickness / 2, thickness / 2, Math.hypot(...along), frame(from, along), { sides: 10 });
  }

  build(): Mesh {
    return {
      materials: this.materials,
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      material: new Uint8Array(this.material),
      indices: new Uint32Array(this.indices),
    };
  }
}

/** What a file says of itself, in front of its numbers. */
interface FileHeader {
  materials: Material[];
  vertices: number;
  indices: number;
  /** Metres a step of the positions' whole numbers. */
  step: number;
}

const FOUR = (bytes: number) => Math.ceil(bytes / 4) * 4;

/**
 * A shape read from its file: how long the header is (uint32), the header
 * (JSON), then the positions (int16), the materials (uint8) and the
 * triangles (uint16), each begun on a fourth byte.
 */
export function parseMesh(file: ArrayBuffer): Mesh {
  const headerBytes = new DataView(file).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 4, headerBytes))) as FileHeader;
  let at = FOUR(4 + headerBytes);
  const take = (bytes: number) => {
    const from = at;
    at += FOUR(bytes);
    return from;
  };
  const count = header.vertices;
  const positions = new Int16Array(file, take(count * 6), count * 3);
  const material = new Uint8Array(file, take(count), count);
  const indices = new Uint16Array(file, take(header.indices * 2), header.indices);
  return creased({
    materials: header.materials,
    positions: Float32Array.from(positions, (value) => value * header.step),
    material,
    indices: Uint32Array.from(indices),
  });
}

/** Faces that meet more bluntly than this are one curved surface; at a sharper edge each keeps its own shade. */
const CREASE = Math.cos((38 * Math.PI) / 180);

/**
 * The normals of a shape that has none: at each corner the mean of the faces
 * round it that turn away from this one by less than a crease. A corner on
 * an edge becomes several, one for each side.
 */
export function creased(shape: Omit<Mesh, "normals">): Mesh {
  const { positions, indices, material } = shape;
  const at = (corner: number): Vec3 => [positions[corner * 3], positions[corner * 3 + 1], positions[corner * 3 + 2]];
  // Each face's normal, as long as twice its area, so that a big face counts for more.
  const faces: Vec3[] = [];
  const round: number[][] = Array.from({ length: material.length }, () => []);
  for (let i = 0; i < indices.length; i += 3) {
    const a = at(indices[i]);
    for (let k = 0; k < 3; k++) round[indices[i + k]].push(faces.length);
    faces.push(cross(sub(at(indices[i + 1]), a), sub(at(indices[i + 2]), a)));
  }
  const units = faces.map(unit);
  const out = { positions: [] as number[], normals: [] as number[], material: [] as number[], indices: [] as number[] };
  const made = new Map<string, number>();
  for (let i = 0; i < indices.length; i++) {
    const corner = indices[i];
    const own = units[Math.floor(i / 3)];
    let sum: Vec3 = [0, 0, 0];
    for (const face of round[corner]) {
      const other = units[face];
      if (own[0] * other[0] + own[1] * other[1] + own[2] * other[2] >= CREASE) sum = add(sum, faces[face]);
    }
    const normal = unit(sum);
    const key = `${corner}:${normal.map((value) => Math.round(value * 64)).join()}`;
    let number = made.get(key);
    if (number === undefined) {
      number = out.material.push(material[corner]) - 1;
      made.set(key, number);
      out.positions.push(...at(corner));
      out.normals.push(...normal);
    }
    out.indices.push(number);
  }
  return {
    materials: shape.materials,
    positions: new Float32Array(out.positions),
    normals: new Float32Array(out.normals),
    material: new Uint8Array(out.material),
    indices: new Uint32Array(out.indices),
  };
}

/** The room a shape takes as it turns about an upright axis. */
export interface Reach {
  /** How far out it reaches, and its lowest and highest, metres. */
  radius: number;
  low: number;
  high: number;
  /** Its outline: how far out it reaches at each of a row of heights. */
  outline: { y: number; radius: number }[];
}

const OUTLINE_STEPS = 48;

/** The room a shape takes as it turns about the upright line through `pivot`, heights from there. */
export function reachOf(mesh: Pick<Mesh, "positions">, pivot: Vec3): Reach {
  const { positions } = mesh;
  let [low, high] = [Infinity, -Infinity];
  for (let i = 1; i < positions.length; i += 3) {
    low = Math.min(low, positions[i] - pivot[1]);
    high = Math.max(high, positions[i] - pivot[1]);
  }
  const step = (high - low) / OUTLINE_STEPS || 1;
  const outline = Array.from({ length: OUTLINE_STEPS + 1 }, (_, i) => ({ y: low + i * step, radius: 0 }));
  for (let i = 0; i < positions.length; i += 3) {
    const at = outline[Math.round((positions[i + 1] - pivot[1] - low) / step)];
    at.radius = Math.max(at.radius, Math.hypot(positions[i] - pivot[0], positions[i + 2] - pivot[2]));
  }
  return { radius: Math.max(...outline.map(({ radius }) => radius)), low, high, outline };
}
