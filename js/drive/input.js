// Drive mode input: keyboard and gamepad -> the controls the physics reads, plus one-shot actions for the session.
//
// createInput(target = window) -> { read(dt, speed) -> ctl, actions() -> [name...], device, dispose() }
//   ctl = { steer -1..1 (+ = left), throttle 0..1, brake 0..1, overtake bool, gearUp, gearDown, aeroToggle (true for one read) }
//   actions: 'camera', 'reset', 'pause', 'look-back' is a held flag on ctl.lookBack; 'hud', 'auto', 'rain', 'mirror'
//
// Keyboard steering is a rate-limited ramp whose rate falls with speed, with a faster return to centre, so a key press
// at 300 km/h asks for a small, smooth input and a hairpin still gets full lock. Throttle and brake ramp too (a key is
// not a pedal). A gamepad is read as it is, with a small dead zone and a gentle curve on the stick.
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

const KEYS = {
  left: ['ArrowLeft', 'KeyA'], right: ['ArrowRight', 'KeyD'], throttle: ['ArrowUp', 'KeyW'], brake: ['ArrowDown', 'KeyS'],
  overtake: ['Space', 'ShiftLeft', 'ShiftRight'], gearUp: ['KeyE', 'PageUp'], gearDown: ['KeyQ', 'PageDown'], aero: ['KeyX'],
  camera: ['KeyC'], reset: ['KeyR'], pit: ['KeyF'], pitwall: ['Tab'], pause: ['Escape', 'KeyP'], lookBack: ['KeyB'], hud: ['KeyH'], auto: ['KeyT'], rain: ['KeyN'], mirror: ['KeyM'],
  lookL: ['KeyZ'], lookR: ['KeyV'],
  pit1: ['Digit1', 'Numpad1'], pit2: ['Digit2', 'Numpad2'], pit3: ['Digit3', 'Numpad3'], pit4: ['Digit4', 'Numpad4'], pit5: ['Digit5', 'Numpad5'], pitConfirm: ['Enter', 'NumpadEnter'],
};
const EDGE = ['gearUp', 'gearDown', 'aero', 'camera', 'reset', 'pit', 'pitwall', 'pitPrev', 'pitNext', 'pause', 'hud', 'auto', 'rain', 'mirror', 'left', 'right', 'overtake', 'pit1', 'pit2', 'pit3', 'pit4', 'pit5', 'pitConfirm'];
export const HELP = [
  ['Steer', 'A / D or arrows', 'Left stick'], ['Throttle', 'W or up', 'Right trigger'], ['Brake', 'S or down', 'Left trigger'],
  ['Overtake boost', 'Space or Shift', 'A'], ['Shift up / down', 'E / Q', 'Right / left bumper'], ['Straight mode', 'X', 'Y'],
  ['Pit wall overlay', 'Tab', 'Left stick click'], ['Camera', 'C', 'D-pad up'], ['Look back', 'B', 'Right stick click'], ['Look left / right', 'Z / V', 'Right stick'],
  ['Back on track', 'R', 'Back'], ['Box this lap', 'F', 'X or D-pad down'], ['Pick / confirm tyre', '1-5 or arrows / Enter', 'D-pad L/R / B'],
  ['Pause', 'Esc or P', 'Start'], ['Autopilot', 'T', ''], ['HUD', 'H', ''],
];

export function hasDriveInput() {
  if (typeof window === 'undefined') return true;
  try {
    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : null;
    if (pads) for (const p of pads) if (p && p.connected) return true;
  } catch (_) {}
  const finePointer = typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (finePointer) return true;
  const maxTouch = typeof navigator !== 'undefined' ? (navigator.maxTouchPoints || 0) : 0;
  return maxTouch === 0;
}

export function createInput(target = (typeof window !== 'undefined' ? window : null)) {
  const down = new Set(), pressed = new Set();
  const state = { steer: 0, throttle: 0, brake: 0 };
  let device = 'keyboard', padPrev = [];
  const codeOf = new Map();
  for (const [name, codes] of Object.entries(KEYS)) for (const c of codes) codeOf.set(c, name);

  const onDown = e => {
    if (e.defaultPrevented) return;
    const name = codeOf.get(e.code); if (!name) return;
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName || '')) return;
    e.preventDefault();
    if (!down.has(name)) { pressed.add(name); device = 'keyboard'; }
    down.add(name);
  };
  const onUp = e => { const name = codeOf.get(e.code); if (name) { down.delete(name); e.preventDefault(); } };
  function release() {
    down.clear(); pressed.clear(); acts = [];
    state.steer = state.throttle = state.brake = 0;
  }
  const onBlur = release;
  if (target) { target.addEventListener('keydown', onDown); target.addEventListener('keyup', onUp); target.addEventListener('blur', onBlur); }

  function pad() {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
    let list;
    try { list = navigator.getGamepads(); } catch (_) { return null; }
    if (!list) return null;
    for (const p of list) if (p && p.connected && p.mapping === 'standard') return p;
    for (const p of list) if (p && p.connected) return p;
    return null;
  }
  const dead = (v, d = 0.08) => Math.abs(v) < d ? 0 : (v - Math.sign(v) * d) / (1 - d);

  const ctl = { steer: 0, throttle: 0, brake: 0, overtake: false, gearUp: false, gearDown: false, aeroToggle: false, lookBack: false, lookX: 0 };
  let acts = [];
  /** speed in m/s: sets how fast the keyboard steering ramps. */
  function read(dt, speed = 0) {
    dt = clamp(dt || 0, 0, 0.1);
    const p = pad();
    let steerT = (down.has('left') ? 1 : 0) - (down.has('right') ? 1 : 0), thrT = down.has('throttle') ? 1 : 0, brkT = down.has('brake') ? 1 : 0;
    let analog = false;
    ctl.overtake = down.has('overtake'); ctl.lookBack = down.has('lookBack'); ctl.lookX = (down.has('lookL') ? 1 : 0) - (down.has('lookR') ? 1 : 0);
    if (p) {
      const b = i => p.buttons[i] ? (p.buttons[i].value != null ? p.buttons[i].value : p.buttons[i].pressed ? 1 : 0) : 0;
      const edge = i => { const now = b(i) > 0.5, was = !!padPrev[i]; padPrev[i] = now; return now && !was; };
      const sx = dead(p.axes[0] || 0, 0.10), rt = b(7), lt = b(6);
      if (Math.abs(sx) > 0.02 || rt > 0.02 || lt > 0.02) device = 'gamepad';
      if (device === 'gamepad') {
        analog = true;
        steerT = -Math.sign(sx) * Math.pow(Math.abs(sx), 1.45); thrT = rt; brkT = lt;
        ctl.overtake = ctl.overtake || b(0) > 0.5; ctl.lookBack = ctl.lookBack || b(11) > 0.5;
        const rx = dead(p.axes[2] || 0, 0.15); if (rx) ctl.lookX = -rx;
      }
      if (edge(5)) pressed.add('gearUp'); if (edge(4)) pressed.add('gearDown'); if (edge(3)) pressed.add('aero');
      if (edge(12)) pressed.add('camera'); if (edge(8)) pressed.add('reset'); if (edge(9)) pressed.add('pause');
      if (edge(10)) pressed.add('pitwall');
      if (edge(2) || edge(13)) pressed.add('pit');
      if (edge(14)) pressed.add('pitPrev');
      if (edge(15)) pressed.add('pitNext');
      if (edge(1)) pressed.add('pitConfirm');
    }
    if (analog) {
      // Same short hand movement at 30 or 120 Hz. Release cleanly inside
      // the dead zone instead of carrying a permanent tail of stick noise.
      const response = steerT === 0 ? 46 : 32;
      state.steer += (steerT - state.steer) * (1 - Math.exp(-response * dt));
      if (steerT === 0 && Math.abs(state.steer) < 0.003) state.steer = 0;
      state.throttle = thrT; state.brake = brkT;
    } else {
      // keys: ramp towards the target. The rate falls with speed; coming back to centre is quicker than going out, and
      // pressing the opposite key (catching a slide, a quick change of direction) is quickest of all.
      const v = Math.abs(speed), out = 5.0 / (1 + v / 65), back = 9, cross = 11;
      let steerDt = dt;
      if (steerT * state.steer < 0) {
        // The fast reversal rate only applies up to centre. Spending an
        // entire long frame at that rate used to kick the opposite wheel.
        const toCentre = Math.abs(state.steer) / cross;
        if (toCentre > dt) {
          state.steer += steerT * cross * dt;
          steerDt = 0;
        } else {
          state.steer = 0;
          steerDt -= toCentre;
        }
      }
      const step = (steerT === 0 ? back : out) * steerDt;
      state.steer += clamp(steerT - state.steer, -step, step);
      state.throttle += clamp(thrT - state.throttle, -8 * dt, 5.5 * dt);
      state.brake += clamp(brkT - state.brake, -10 * dt, 7 * dt);
    }
    ctl.steer = clamp(state.steer, -1, 1); ctl.throttle = clamp(state.throttle, 0, 1); ctl.brake = clamp(state.brake, 0, 1);
    ctl.gearUp = pressed.has('gearUp'); ctl.gearDown = pressed.has('gearDown'); ctl.aeroToggle = pressed.has('aero');
    acts = []; for (const n of EDGE) if (pressed.has(n) && n !== 'gearUp' && n !== 'gearDown' && n !== 'aero') acts.push(n);
    pressed.clear();
    return ctl;
  }

  let lastRumbleSeq = 0;
  function triggerRumble(strong = 0, weak = 0, durationMs = 100) {
    const p = pad();
    if (!p || !p.vibrationActuator || typeof p.vibrationActuator.playEffect !== 'function') return false;
    const s = clamp(strong || 0, 0, 1), w = clamp(weak || 0, 0, 1);
    if (s <= 0.01 && w <= 0.01) return false;
    try {
      const res = p.vibrationActuator.playEffect('dual-rumble', {
        startDelay: 0,
        duration: clamp(Math.round(durationMs || 80), 40, 320),
        strongMagnitude: s,
        weakMagnitude: w,
      });
      if (res && typeof res.catch === 'function') res.catch(() => {});
      return true;
    } catch (_) {
      return false;
    }
  }
  function pollRumble(body) {
    const r = body && body.crashFeel && body.crashFeel.rumble;
    if (!r || !r.seq || r.seq === lastRumbleSeq) return false;
    lastRumbleSeq = r.seq;
    return triggerRumble(r.strong, r.weak, r.durationMs);
  }

  return {
    read, actions: () => acts, get device() { return device; }, state,
    triggerRumble, pollRumble,
    /** Clears held keys (used when the page pauses or loses focus). */
    release,
    dispose() { if (target) { target.removeEventListener('keydown', onDown); target.removeEventListener('keyup', onUp); target.removeEventListener('blur', onBlur); } },
  };
}
