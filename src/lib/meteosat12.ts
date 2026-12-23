/**
 * Meteosat-12, built from its published size: 2.3 × 2.8 × 5.2 m folded for
 * launch and 10.7 m² of solar cells (ESA and eoPortal), one panel a wing.
 * Where the parts stand and how big each is was estimated from ESA's pictures
 * of the satellite; none of them is in here. There is no model of it that
 * may be used freely.
 *
 * y is to the earth, x north, along the wings. The body's north and south
 * sides are its radiators, the rest is in black insulation. On the deck that
 * faces the earth stand the imager, with its white baffle, and the lightning
 * imager's four telescopes; at the other end is the engine that took it up.
 */
import { MeshBuilder, add, frame, times, type Mesh, type Vec3 } from "./satelliteMesh";

/** Half the body, metres: north to south, to the earth, east to west. */
const BODY: Vec3 = [1, 1.35, 1.15];
/** A wing's panel, metres: 5.35 m² of the 10.7. */
const PANEL = { length: 2.83, width: 1.89, from: 2.48 };
/** How far the wings are turned to the sun about their own axis. */
const WING_TURN = (28 * Math.PI) / 180;

export function meteosat12(): Mesh {
  const mesh = new MeshBuilder();
  const black = mesh.paint("foil", [0.03, 0.03, 0.036]);
  const dark = mesh.paint("paint", [0.022, 0.022, 0.026]);
  const radiator = mesh.paint("mirror", [0.52, 0.58, 0.62]);
  const white = mesh.paint("paint", [0.8, 0.76, 0.69]);
  const metal = mesh.paint("mirror", [0.46, 0.45, 0.43]);
  const grey = mesh.paint("paint", [0.34, 0.36, 0.38]);
  const cells = mesh.paint("cells", [0.016, 0.022, 0.07]);
  const copper = mesh.paint("paint", [0.42, 0.2, 0.09]);

  const [bx, by, bz] = BODY;
  mesh.box(black, [2 * bx, 2 * by, 2 * bz], frame([0, 0, 0]));
  mesh.box(dark, [2 * bx + 0.05, 0.05, 2 * bz + 0.05], frame([0, by, 0]));
  mesh.box(dark, [2 * bx + 0.05, 0.05, 2 * bz + 0.05], frame([0, -by, 0]));

  // The radiators on the north and south sides: middle (along z, y), then size.
  const radiators: [number, number, number, number][] = [
    [-0.78, 0.82, 0.46, 0.8], [-0.24, 0.98, 0.46, 0.5], [0.52, 0.82, 0.86, 0.8],
    [-0.52, -0.22, 0.98, 1.02], [0.52, -0.22, 0.86, 1.02],
    [-0.82, -1.02, 0.4, 0.34], [-0.3, -1.02, 0.48, 0.34], [0.24, -1.02, 0.44, 0.34], [0.76, -1.02, 0.42, 0.34],
  ];
  for (const side of [1, -1]) {
    for (const [z, y, width, height] of radiators) {
      mesh.box(radiator, [0.03, height, width], frame([side * (bx + 0.01), y, z]));
    }
  }

  // The brackets at the corners, with the small thrusters that hold its place.
  for (const x of [1, -1]) {
    for (const y of [1, -1]) {
      for (const z of [1, -1]) {
        mesh.box(metal, [0.14, 0.12, 0.14], frame([x * (bx + 0.02), y * (by - 0.02), z * (bz + 0.02)]));
        mesh.tube(metal, 0.02, 0.045, 0.1, frame([x * (bx + 0.05), y * (by + 0.02), z * (bz + 0.05)], [x * 0.4, y, z * 0.4]), { sides: 12, inside: dark });
      }
    }
  }
  // Fittings on the east and west sides.
  for (const [x, y, side] of [[-0.55, 0.75, 1], [0.5, 0.9, 1], [0.62, -0.2, 1], [-0.6, -0.5, 1], [0.4, 0.5, -1], [-0.5, -0.4, -1], [0.55, -0.7, -1]]) {
    mesh.tube(metal, 0.06, 0.05, 0.09, frame([x, y, side * bz], [0, 0, side]), { sides: 14 });
  }

  // The imager (FCI): its housing, leaning in to the baffle it looks out of.
  const deck = by + 0.02;
  mesh.block(
    black,
    [[-0.86, deck, 0.12], [0.86, deck, 0.12], [0.86, deck, -1.12], [-0.86, deck, -1.12]],
    [[-0.62, deck + 0.95, -0.08], [0.62, deck + 0.95, -0.08], [0.7, deck + 0.8, -1.06], [-0.7, deck + 0.8, -1.06]],
  );
  mesh.box(radiator, [0.03, 0.42, 0.5], { ...frame([0.83, deck + 0.38, -0.55]), x: [0.98, 0.2, 0], y: [-0.2, 0.98, 0], z: [0, 0, 1] });
  mesh.box(radiator, [0.03, 0.42, 0.5], { ...frame([-0.83, deck + 0.38, -0.55]), x: [0.98, -0.2, 0], y: [0.2, 0.98, 0], z: [0, 0, 1] });
  const baffle = frame([0, deck + 0.78, -0.52]);
  mesh.tube(white, 0.4, 0.5, 0.92, baffle, { sides: 48, inside: dark });
  mesh.tube(grey, 0.51, 0.51, 0.04, frame([0, deck + 1.62, -0.52]), { sides: 48, inside: dark });
  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * 2 * Math.PI;
    mesh.box(metal, [0.05, 0.09, 0.05], frame([Math.cos(angle) * 0.52, deck + 1.66, -0.52 + Math.sin(angle) * 0.52]));
  }
  // The shades that keep the sun off the imager's cooler, folded out to the west.
  mesh.box(black, [1.1, 0.04, 1.05], frame([0, deck + 0.5, -1.72]));
  mesh.bar(metal, [0, deck + 0.5, -2.2], [0, deck + 0.5, -2.42], 0.03);
  mesh.box(black, [0.3, 0.03, 0.3], frame([0, deck + 0.5, -2.55]));

  // The lightning imager (LI): four telescopes, each on a quarter of the earth.
  mesh.block(
    black,
    [[-0.62, deck, 1.1], [0.62, deck, 1.1], [0.62, deck, 0.2], [-0.62, deck, 0.2]],
    [[-0.44, deck + 0.62, 0.96], [0.44, deck + 0.62, 0.96], [0.44, deck + 0.62, 0.24], [-0.44, deck + 0.62, 0.24]],
  );
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      const foot: Vec3 = [x * 0.19, deck + 0.58, 0.6 + z * 0.18];
      const out: Vec3 = [x * 0.07, 1, z * 0.07];
      mesh.tube(dark, 0.15, 0.15, 0.3, frame(foot, out), { inside: dark });
      mesh.tube(white, 0.16, 0.16, 0.1, frame(add(foot, times(out, 0.26)), out), { inside: dark });
    }
  }

  // The dish that sends the pictures down, on its arm to the east.
  const dish: Vec3 = [0, -1, 2.45];
  mesh.bar(metal, [0, -1.05, bz], [0, -1.12, 2.4], 0.07);
  mesh.dish(grey, dark, 0.5, 0.11, frame(dish), 48);
  mesh.bar(metal, dish, add(dish, [0, 0.34, 0]), 0.03);
  mesh.tube(dark, 0.05, 0.07, 0.07, frame(add(dish, [0, 0.32, 0])), { sides: 16 });

  // The ring it stood on the rocket with, and its engine.
  mesh.tube(metal, 0.6, 0.6, 0.1, frame([0, -by, 0], [0, -1, 0]), { sides: 48, inside: dark });
  mesh.tube(metal, 0.09, 0.2, 0.46, frame([0, -by - 0.02, 0], [0, -1, 0]), { sides: 32, inside: dark });

  // The wings: a bar out from the body, a fork to the panel's corners, the panel.
  const across: Vec3 = [0, Math.cos(WING_TURN), -Math.sin(WING_TURN)];
  const sunward: Vec3 = [0, Math.sin(WING_TURN), Math.cos(WING_TURN)];
  for (const side of [1, -1]) {
    const out = (x: number, y = 0): Vec3 => add([side * x, 0, 0], times(across, y));
    const wing = (x: number, y = 0, lift = 0) => ({ at: add(out(x, y), times(sunward, lift)), x: [1, 0, 0] as Vec3, y: across, z: sunward });
    mesh.tube(metal, 0.12, 0.12, 0.12, frame([side * bx, 0, 0], [side, 0, 0]));
    mesh.bar(grey, out(bx), out(1.72), 0.07);
    for (const edge of [1, -1]) mesh.bar(grey, out(1.7), out(PANEL.from + 0.03, edge * (PANEL.width / 2 - 0.08)), 0.055);
    const middle = PANEL.from + PANEL.length / 2;
    mesh.box(copper, [PANEL.length, PANEL.width, 0.03], wing(middle));
    mesh.box(cells, [PANEL.length - 0.05, PANEL.width - 0.05, 0.012], wing(middle, 0, 0.016));
    mesh.box(dark, [PANEL.length - 0.05, PANEL.width - 0.05, 0.012], wing(middle, 0, -0.016));
    // Where it was held to the body for the launch.
    for (const along of [-0.92, 0, 0.92]) {
      for (const edge of [-0.55, 0.55]) mesh.box(grey, [0.2, 0.1, 0.012], wing(middle + along, edge, 0.018));
    }
  }
  return mesh.build();
}
