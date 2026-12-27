import type { CarPhysicsState } from './RallyCarPhysics.ts';

const CAR_COLLISION_RADIUS = 1.48;
const MIN_SEPARATION = CAR_COLLISION_RADIUS * 2;

/**
 * Resolves soft elastic + frictional car-to-car collisions across all active vehicles
 * (player + 5 AI rivals) so cars rub doors cleanly instead of overlapping or exploding.
 *
 * Returns the number of colliding pairs resolved on this step.
 */
export function resolveCarToCarCollisions(cars: readonly CarPhysicsState[]): number {
  let contacts = 0;
  const count = cars.length;

  for (let i = 0; i < count; i++) {
    const a = cars[i]!;
    for (let j = i + 1; j < count; j++) {
      const b = cars[j]!;

      // Skip if vertically separated by significant elevation (e.g. stacked bridge, safeguard)
      if (Math.abs(a.y - b.y) > 2.6) continue;

      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const distSq = dx * dx + dz * dz;

      if (distSq >= MIN_SEPARATION * MIN_SEPARATION || distSq < 1e-8) continue;

      const dist = Math.sqrt(distSq);
      const nx = dx / dist;
      const nz = dz / dist;
      const overlap = MIN_SEPARATION - dist;

      // 1. Symmetric positional separation
      const push = overlap * 0.52;
      a.x -= nx * push;
      a.z -= nz * push;
      b.x += nx * push;
      b.z += nz * push;

      // 2. Relative velocity along collision normal
      const rvx = b.vx - a.vx;
      const rvz = b.vz - a.vz;
      const velAlongNormal = rvx * nx + rvz * nz;

      if (velAlongNormal < 0) {
        const restitution = 0.28;
        const impulse = -(1 + restitution) * velAlongNormal * 0.5;
        a.vx -= nx * impulse;
        a.vz -= nz * impulse;
        b.vx += nx * impulse;
        b.vz += nz * impulse;

        // Mild contact energy damping so door-to-door nudges feel heavy & grounded
        a.vx *= 0.96;
        a.vz *= 0.96;
        b.vx *= 0.96;
        b.vz *= 0.96;

        // Recompute local forward/lateral speed projections
        syncLocalVelocity(a);
        syncLocalVelocity(b);
      }

      contacts++;
    }
  }

  return contacts;
}

function syncLocalVelocity(s: CarPhysicsState): void {
  const sinH = Math.sin(s.heading);
  const cosH = Math.cos(s.heading);
  s.forwardSpeed = s.vx * -sinH + s.vz * -cosH;
  s.lateralSpeed = s.vx * cosH + s.vz * -sinH;
  s.speedKmh = Math.hypot(s.vx, s.vz) * 3.6;
}
