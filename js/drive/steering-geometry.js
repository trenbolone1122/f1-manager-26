// Shared geometric alignment for rendered hubs and simulated contact patches.
// No physics imports: the showroom also needs to turn the wheels.
export const ACKERMANN = 0.12;

export function ackermannOffset(delta, left) {
  const ack = ACKERMANN * delta * Math.abs(delta);
  return (left ? delta > 0 : delta < 0) ? ack : -ack * 0.5;
}
