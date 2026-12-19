// Keyboard, mouse and gamepad input for driving. Produces smoothed analogue controls and
// discrete actions (doors, gears, lights …) consumed by the game loop.

export const KEY_HELP = [
  ['W / ↑', 'plyn'], ['S / ↓', 'brzda'], ['A D / ← →', 'riadenie'], ['X', 'retardér'],
  ['1 2 3', 'dvere 1–3'], ['0', 'všetky dvere'], ['Q / E', 'smerovky'], ['H', 'výstražné svetlá'],
  ['L', 'svetlá'], ['P', 'parkovacia brzda'], ['G / B / V', 'D / N / R'], ['K', 'kneeling'],
  ['C', 'pohľad (kabína / zvonku)'], ['M', 'mapa riaditeľa'], ['Myš', 'rozhliadanie (ťahaj)'], ['F1', 'pomoc'],
];

const ACTION_KEYS = {
  Digit1: 'door0', Digit2: 'door1', Digit3: 'door2', Digit0: 'doorsAll', Numpad1: 'door0', Numpad2: 'door1', Numpad3: 'door2', Numpad0: 'doorsAll',
  KeyQ: 'indL', KeyE: 'indR', KeyH: 'hazard', KeyL: 'lights', KeyP: 'parkingBrake', KeyG: 'gearD', KeyB: 'gearN', KeyV: 'gearR',
  KeyK: 'kneel', KeyC: 'camera', KeyM: 'map', F1: 'help', Escape: 'escape', KeyI: 'interior',
};

export function createInput(target) {
  const down = new Set();
  const actions = [];
  const state = { throttle: 0, brake: 0, steer: 0, retarder: 0, look: { yaw: 0, pitch: 0 } };
  let enabled = true;
  let dragging = false, lx = 0, ly = 0, dragMoved = 0;

  const isTyping = (e) => {
    const t = e.target;
    return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
  };

  window.addEventListener('keydown', (e) => {
    if (isTyping(e)) return;
    if (e.code === 'F1') e.preventDefault();
    if (!enabled && e.code !== 'KeyM' && e.code !== 'F1' && e.code !== 'Escape') return;
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    if (!e.repeat && ACTION_KEYS[e.code]) actions.push(ACTION_KEYS[e.code]);
    down.add(e.code);
  });
  window.addEventListener('keyup', (e) => down.delete(e.code));
  window.addEventListener('blur', () => down.clear());

  target.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    dragging = true; lx = e.clientX; ly = e.clientY; dragMoved = 0;
  });
  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lx, dy = e.clientY - ly;
    lx = e.clientX; ly = e.clientY;
    dragMoved += Math.abs(dx) + Math.abs(dy);
    state.look.yaw = Math.max(-2.6, Math.min(2.6, state.look.yaw - dx * 0.004));
    state.look.pitch = Math.max(-1.0, Math.min(0.6, state.look.pitch - dy * 0.004));
  });
  window.addEventListener('pointerup', () => { dragging = false; });
  target.addEventListener('contextmenu', (e) => e.preventDefault());
  target.addEventListener('dblclick', () => { state.look.yaw = 0; state.look.pitch = 0; });

  const has = (...codes) => codes.some((c) => down.has(c));

  function readGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p || !p.connected) continue;
      const ax = p.axes[0] || 0;
      const rt = p.buttons[7] ? p.buttons[7].value : 0;
      const lt = p.buttons[6] ? p.buttons[6].value : 0;
      if (Math.abs(ax) > 0.08 || rt > 0.02 || lt > 0.02) return { steer: Math.sign(ax) * Math.pow(Math.max(0, Math.abs(ax) - 0.08) / 0.92, 1.4), throttle: rt, brake: lt };
    }
    return null;
  }

  /** Update analogue controls; speed in m/s scales keyboard steering rate. */
  function update(dt, speed) {
    const pad = readGamepad();
    if (pad) {
      state.throttle = pad.throttle; state.brake = pad.brake; state.steer = pad.steer;
    } else {
      const up = enabled && has('KeyW', 'ArrowUp');
      const dn = enabled && has('KeyS', 'ArrowDown', 'Space');
      state.throttle += ((up ? 1 : 0) - state.throttle) * Math.min(1, dt * (up ? 1.6 : 5));
      state.brake += ((dn ? (has('ShiftLeft', 'ShiftRight') ? 1 : 0.55) : 0) - state.brake) * Math.min(1, dt * (dn ? 2.5 : 6));
      if (state.throttle < 0.01) state.throttle = 0;
      if (state.brake < 0.01) state.brake = 0;
      const l = enabled && has('KeyA', 'ArrowLeft'), r = enabled && has('KeyD', 'ArrowRight');
      const rate = 1.1 / (1 + Math.abs(speed) / 9); // slower steering at speed
      if (l !== r) state.steer = Math.max(-1, Math.min(1, state.steer + (r ? 1 : -1) * rate * dt));
      else state.steer -= Math.sign(state.steer) * Math.min(Math.abs(state.steer), dt * (0.25 + Math.abs(speed) * 0.05));
    }
    state.retarder = enabled && has('KeyX') ? 1 : 0;
    return state;
  }

  return {
    state, update,
    takeActions: () => actions.splice(0),
    setEnabled: (v) => { enabled = v; if (!v) { state.throttle = 0; state.brake = 0; } },
    get dragMoved() { return dragMoved; },
    resetLook: () => { state.look.yaw = 0; state.look.pitch = 0; },
  };
}
