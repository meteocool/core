/**
 * Turns NASA's model of the GOES-R weather satellites into the shape the page
 * about GOES-19 loads (src/lib/satelliteMesh.ts `parseMesh`).
 *
 *   node scripts/models/convert-goes.mjs GOES-16.glb public/models/goes-19/goes-19.bin
 *
 * The file is public/GOES-16.glb of https://github.com/Flowm/satvis-3d-models,
 * which is NASA's in metres. The packages it is read with are not the app's:
 * install them beside a copy of this script, outside the repository.
 *
 *   npm i @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions draco3dgltf meshoptimizer
 */
import { readFile, writeFile } from "node:fs/promises";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { simplify, weld } from "@gltf-transform/functions";
import draco from "draco3dgltf";
import { MeshoptSimplifier } from "meshoptimizer";

const [, , from, to] = process.argv;

/** How far a surface may move, as a share of the model's size: about 1 cm. */
const ERROR = 0.0008;
/** The wing with the sun's instruments on its yoke starts here, metres from the body's middle, and turns about this line. */
const WING = { from: 1.86, y: -0.9, z: 0, degrees: 62 };

/** The model's materials by a word in their name: what each is drawn as. The solar cells as tiles are left out: they are drawn as a grid on the panel. */
const MATERIALS = [
  ["Parasol-Solar", null],
  ["solarpanel-faces", { surface: "cells", colour: [0.016, 0.022, 0.07] }],
  ["black-Foil", { surface: "foil", colour: [0.03, 0.03, 0.036] }],
  ["black", { surface: "paint", colour: [0.03, 0.03, 0.034] }],
  ["bronze", { surface: "foil", colour: [0.62, 0.44, 0.2] }],
  ["gold", { surface: "foil", colour: [0.62, 0.38, 0.1] }],
  ["brown", { surface: "foil", colour: [0.6, 0.57, 0.52] }],
  ["MagBoom", { surface: "paint", colour: [0.12, 0.12, 0.12] }],
  ["silver", { surface: "mirror", colour: [0.42, 0.42, 0.42] }],
  ["Silver", { surface: "mirror", colour: [0.62, 0.62, 0.64] }],
  ["grey", { surface: "paint", colour: [0.32, 0.32, 0.33] }],
  ["white", { surface: "paint", colour: [0.8, 0.78, 0.75] }],
];

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "draco3d.decoder": await draco.createDecoderModule() });
const model = await io.readBinary(new Uint8Array(await readFile(from)));
await MeshoptSimplifier.ready;
// The page works the normals out again (`creased`), so only the places count, and corners shared stay shared.
for (const mesh of model.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) primitive.setAttribute("NORMAL", null);
await model.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: 0, error: ERROR }));

const turned = (WING.degrees * Math.PI) / 180;
/** Into the page's axes: the model has the earth down its y. */
const place = ([x, y, z]) => [x, -y, -z];
/** The wing turned to the sun, as it is by day, about its line. */
function wing([x, y, z]) {
  const [dy, dz] = [y - WING.y, z - WING.z];
  return [x, WING.y + dy * Math.cos(turned) - dz * Math.sin(turned), WING.z + dy * Math.sin(turned) + dz * Math.cos(turned)];
}

const materials = [];
const [positions, material, indices] = [[], [], []];
for (const mesh of model.getRoot().listMeshes()) {
  for (const primitive of mesh.listPrimitives()) {
    const name = primitive.getMaterial().getName();
    const [, drawn] = MATERIALS.find(([word]) => name.includes(word)) ?? [];
    if (drawn === undefined) throw new Error(`no material for ${name}`);
    if (drawn === null) continue;
    let number = materials.indexOf(drawn);
    if (number < 0) number = materials.push(drawn) - 1;
    const first = material.length;
    const position = primitive.getAttribute("POSITION");
    for (let i = 0; i < position.getCount(); i++) {
      const p = position.getElement(i, []);
      positions.push(...place(p[0] > WING.from ? wing(p) : p));
      material.push(number);
    }
    for (const index of primitive.getIndices().getArray()) indices.push(first + index);
  }
}
if (material.length > 65535) throw new Error(`${material.length} vertices are too many for 16-bit triangles`);

const step = positions.reduce((most, value) => Math.max(most, Math.abs(value)), 0) / 32767;
const header = Buffer.from(JSON.stringify({ materials, vertices: material.length, indices: indices.length, step }));
const length = Buffer.alloc(4);
length.writeUInt32LE(header.length);
const padded = (bytes) => Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4)]);
await writeFile(to, Buffer.concat([
  padded(Buffer.concat([length, header])),
  padded(Buffer.from(Int16Array.from(positions, (value) => Math.round(value / step)).buffer)),
  padded(Buffer.from(Uint8Array.from(material))),
  padded(Buffer.from(Uint16Array.from(indices).buffer)),
]));
console.log(`${indices.length / 3} triangles, ${material.length} vertices`);
