import type { Vec3 } from "./view";

/**
 * The ground's depths in this frame, and how they are undone (`depthUndone`),
 * for the haze over it, which the clear sky is drawn with after all that
 * lies on the ground (layers/skyPass.ts); null where the ground takes no
 * light. Taken once, by whoever draws it.
 */
export interface GroundDepths {
  texture: WebGLTexture;
  range: [number, number];
  far: [number, number];
  ray: Vec3;
  right: Vec3;
  up: Vec3;
  /** How high the eye is, metres as drawn, and how many of those a Mercator unit upwards is. */
  eyeUp: [number, number];
}
export const groundDepths: { now: GroundDepths | null } = { now: null };
