const TURN = 2 * Math.PI;
const LOG_EPSILON = 1e-7;
const DISTANCE_RESPONSE = 8.8;
const MAX_LOG_SPEED = 5.2;

export function flightLoadingFloor(
  bayReady: boolean,
  walkReady: boolean,
  near: number,
  streetFloor = 720,
  bayFloor = 12500,
): number {
  if (!bayReady) return bayFloor;
  return walkReady ? near : streetFloor;
}

/** Approach the available target without overshooting or discarding the requested distance. */
export function advanceLogDistance(current: number, goal: number, dt: number, loadingFloor: number): number {
  const validCurrent = Number.isFinite(current) && current > 0;
  const floor = Number.isFinite(loadingFloor) && loadingFloor > 0 ? loadingFloor : Number.MIN_VALUE;
  const requested = Number.isFinite(goal) && goal > 0 ? goal : (validCurrent ? current : floor);
  const target = Math.max(requested, floor);
  if (!validCurrent) return target;
  if (!Number.isFinite(dt) || dt <= 0 || current === target) return current;

  const currentLog = Math.log(current);
  const error = Math.log(target) - currentLog;
  const maxStep = MAX_LOG_SPEED * dt;
  const step = Math.min(Math.abs(error) * -Math.expm1(-DISTANCE_RESPONSE * dt), maxStep);
  if (Math.abs(error) <= maxStep && Math.abs(error) - step <= LOG_EPSILON) return target;

  const next = Math.exp(currentLog + Math.sign(error) * step);
  return target > current
    ? Math.min(target, Math.max(current, next))
    : Math.max(target, Math.min(current, next));
}

/** Canonical heading in [-period/2, period/2), in the caller's units. */
export function normalizeHeading(angle: number, period = TURN): number {
  if (!Number.isFinite(angle)) return 0;
  const turn = Number.isFinite(period) && period / 2 > 0 ? period : TURN;
  const remainder = angle % turn;
  if (remainder >= turn / 2) return remainder - turn;
  if (remainder < -turn / 2) return remainder + turn;
  return remainder === 0 ? 0 : remainder;
}

/** Blend physical orientations over the shortest arc, taking the negative arc at an exact half-turn. */
export function interpolateHeading(from: number, to: number, fraction: number, period = TURN): number {
  const start = normalizeHeading(from, period);
  const end = normalizeHeading(to, period);
  const weight = Number.isFinite(fraction) ? Math.max(0, Math.min(1, fraction)) : 0;
  if (weight === 0) return start;
  if (weight === 1) return end;
  const arc = normalizeHeading(end - start, period);
  return normalizeHeading(start + arc * weight, period);
}

/** Convert wheel units to pixels, then return a bounded multiplicative range change. */
export function wheelZoomFactor(
  event: Pick<WheelEvent, 'deltaY' | 'deltaMode' | 'ctrlKey'>,
  viewportHeight = 800,
): number {
  const { deltaMode, deltaY, ctrlKey } = event;
  if (!Number.isFinite(deltaY)) return 1;
  const page = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  const pixelsPerUnit = deltaMode === 1 ? 16 : deltaMode === 2 ? page : 1;
  const zoom = deltaY * pixelsPerUnit * (ctrlKey ? .021 : .0036);
  return Math.exp(Math.max(-.85, Math.min(.85, zoom)));
}
