// Longitudinal + lateral bus dynamics: engine with torque curve, torque converter,
// automatic gearbox, service brake / retarder / parking brake, door brake,
// two compressed-air circuits, kinematic bicycle steering and a spring–damper
// body (pitch/roll/heave). Reference point = centre of the rear axle on the ground.

const G = 9.81;

function interp(curve, x) {
  if (x <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    if (x <= curve[i][0]) {
      const [x0, y0] = curve[i - 1], [x1, y1] = curve[i];
      return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
    }
  }
  return curve[curve.length - 1][1];
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class BusPhysics {
  constructor(spec) {
    this.spec = spec;
    this.x = 0; this.z = 0; this.y = 0;
    this.yaw = 0; // forward = (-sin yaw, -cos yaw)
    this.v = 0; // m/s, signed (negative = reversing)
    this.accel = 0;
    this.latAccel = 0;
    this.steer = 0; // front wheel angle (rad)
    this.steerInput = 0;
    this.gear = 1; // 1..n in D, 0 = N, -1 = R
    this.selector = 'N';
    this.rpm = spec.engine.idleRpm;
    this.engineOn = true;
    this.air = [10.0, 10.0]; // bar, circuit 1 (front) / 2 (rear)
    this.compressorOn = false;
    this.parkingBrake = true;
    this.brakeForce = 0;
    this.pitch = 0; this.pitchV = 0;
    this.roll = 0; this.rollV = 0;
    this.heave = 0; this.heaveV = 0;
    this.kneel = 0; // 0..1
    this.wheelRot = 0;
    this.passengers = 0;
    this.odometer = 0;
    this.lastBrake = 0;
    this.shiftTimer = 0;
    this.groundPitch = 0;
    this.groundRoll = 0;
    this.warnings = new Set();
  }

  get mass() { return this.spec.massEmpty + this.passengers * 72; }
  get speedKmh() { return Math.abs(this.v) * 3.6; }
  get forward() { return { x: -Math.sin(this.yaw), z: -Math.cos(this.yaw) }; }

  place(x, z, yaw) {
    this.x = x; this.z = z; this.yaw = yaw; this.v = 0; this.accel = 0;
  }

  /** Engine torque available at rpm for throttle (0..1). */
  engineTorque(rpm, throttle) {
    const e = this.spec.engine;
    const max = interp(e.torque, rpm);
    // engine braking / friction when off-throttle
    const drag = 60 + rpm * 0.05;
    return max * throttle - drag * (1 - throttle);
  }

  totalRatio(gear) {
    const gb = this.spec.gearbox;
    if (gear === -1) return gb.reverse * gb.finalDrive;
    if (gear <= 0) return 0;
    return gb.ratios[gear - 1] * gb.finalDrive;
  }

  /**
   * Advance the simulation.
   * controls: {throttle 0..1, brake 0..1, steer -1..1 (target, + = right), retarder 0..1,
   *            selector 'D'|'N'|'R', parkingBrake bool, doorsOpen bool, kneel bool}
   * ground: {slope: grade along forward (+ = uphill), lateral: grade to the right}
   */
  step(dt, c, ground = { slope: 0, lateral: 0 }) {
    const s = this.spec;
    const m = this.mass;
    const r = s.tyreRadius;
    this.warnings.clear();

    // ---- air system
    const need = this.air[0] < 8.6 || this.air[1] < 8.6;
    if (need) this.compressorOn = true;
    if (this.air[0] >= 10 && this.air[1] >= 10) this.compressorOn = false;
    if (this.compressorOn && this.engineOn) {
      const rate = 0.05 + (this.rpm / s.engine.maxRpm) * 0.35; // bar/s
      this.air[0] = Math.min(10.2, this.air[0] + rate * dt);
      this.air[1] = Math.min(10.2, this.air[1] + rate * dt);
    }
    const brakeIn = clamp(c.brake || 0, 0, 1);
    const dBrake = Math.max(0, brakeIn - this.lastBrake);
    this.air[0] -= dBrake * 0.32;
    this.air[1] -= dBrake * 0.36;
    this.lastBrake = brakeIn;
    if (c.kneel && this.kneel < 1) this.air[1] -= 0.25 * dt;
    if (c.doorsOpenChanged) { this.air[0] -= 0.05; }
    this.air[0] = Math.max(0, this.air[0]); this.air[1] = Math.max(0, this.air[1]);
    const lowAir = Math.min(this.air[0], this.air[1]) < 5.5;
    if (lowAir) this.warnings.add('Nízky tlak vzduchu');

    this.kneel += ((c.kneel ? 1 : 0) - this.kneel) * Math.min(1, dt * 1.2);

    // ---- selector / gearbox
    const sel = c.selector || 'N';
    this.selector = sel;
    const vAbs = Math.abs(this.v);
    if (sel === 'N') this.gear = 0;
    else if (sel === 'R') {
      if (this.v > 0.5) this.warnings.add('Zastavte pred zaradením R');
      else this.gear = -1;
    } else if (sel === 'D') {
      if (this.v < -0.5) this.warnings.add('Zastavte pred zaradením D');
      else {
        if (this.gear <= 0) this.gear = 1;
        this.shiftTimer -= dt;
        const wheelRpm = (vAbs / r) * 60 / (2 * Math.PI);
        const rpmIn = wheelRpm * this.totalRatio(this.gear);
        const thr = clamp(c.throttle || 0, 0, 1);
        const upAt = s.gearbox.up * (0.82 + 0.25 * thr);
        if (this.shiftTimer <= 0 && rpmIn > upAt && this.gear < s.gearbox.ratios.length) { this.gear++; this.shiftTimer = 0.9; }
        else if (this.shiftTimer <= 0 && this.gear > 1 && rpmIn < s.gearbox.down * (0.9 + 0.3 * thr)) { this.gear--; this.shiftTimer = 0.7; }
      }
    }

    // ---- engine + torque converter
    let throttle = clamp(c.throttle || 0, 0, 1);
    const doorBrake = !!c.doorsOpen;
    if (doorBrake) { throttle = 0; this.warnings.add('Dverová brzda'); }
    if (c.parkingBrake && throttle > 0.05) this.warnings.add('Ručná brzda');
    const ratio = this.totalRatio(this.gear);
    const wheelOmega = this.v / r;
    let drive = 0;
    if (this.engineOn) {
      const pumpRpm = Math.abs(wheelOmega * ratio) * 60 / (2 * Math.PI);
      const e = s.engine;
      const freeRpm = e.idleRpm + throttle * (ratio ? e.stallRpm - e.idleRpm : e.maxRpm - e.idleRpm);
      const targetRpm = ratio ? Math.max(freeRpm, pumpRpm, e.idleRpm) : freeRpm;
      this.rpm += (clamp(targetRpm, e.idleRpm * 0.95, e.maxRpm + 100) - this.rpm) * Math.min(1, dt * 6);
      if (ratio) {
        const slip = clamp(pumpRpm / Math.max(this.rpm, 1), 0, 1);
        const conv = slip < 0.85 ? 2.1 - (1.1 * slip) / 0.85 : 1.0; // torque multiplication
        let T = this.engineTorque(this.rpm, throttle) * conv;
        if (this.rpm > e.maxRpm) T = Math.min(T, 0);
        drive = (T * ratio * 0.9) / r * (this.gear === -1 ? -1 : 1);
        // governed top speed / reverse speed limit
        if (this.gear > 0 && this.v * 3.6 > s.topSpeed) drive = Math.min(drive, 0);
        if (this.gear === -1 && this.v < -8 / 3.6) drive = Math.max(drive, 0);
      }
    }

    // ---- resistances
    const rolling = 0.0085 * m * G;
    const aero = 0.5 * 1.2 * 0.65 * (s.width * s.height * 0.92) * this.v * this.v;
    const grade = m * G * Math.sin(Math.atan(ground.slope || 0));
    // Acceleration limiter (passenger comfort, standard on city buses): ≈1.05 m/s².
    const limit = m * 1.05 + rolling + Math.max(0, grade * Math.sign(drive || 1)) + aero;
    if (Math.abs(drive) > limit) drive = Math.sign(drive) * limit;

    // ---- brakes
    const pressureFactor = clamp((Math.min(this.air[0], this.air[1]) - 1.5) / 5, 0, 1);
    let brakeN = brakeIn * 0.62 * m * G * pressureFactor;
    if (doorBrake) brakeN = Math.max(brakeN, 0.25 * m * G);
    const parking = c.parkingBrake || lowAir; // spring brakes engage when pressure is lost
    if (parking) brakeN = Math.max(brakeN, 0.45 * m * G);
    const retarder = clamp(c.retarder || 0, 0, 1) * Math.min(1, vAbs / 3) * 0.12 * m * G;
    this.brakeForce = brakeN;

    // ---- integrate longitudinal
    const sign = Math.sign(this.v);
    let F = drive - grade - (aero + rolling + retarder) * sign;
    const vPrev = this.v;
    const staticLimit = brakeN + rolling;
    if (Math.abs(this.v) < 0.05 && Math.abs(F) <= staticLimit) {
      this.v = 0; F = 0;
    } else {
      F -= brakeN * (Math.abs(this.v) > 0.05 ? sign : Math.sign(F));
      this.v += (F / m) * dt;
      if (vPrev !== 0 && Math.sign(this.v) !== Math.sign(vPrev) && Math.abs(drive) < brakeN + rolling) this.v = 0;
    }
    this.accel = (this.v - vPrev) / dt;

    // ---- steering (rate limited, speed sensitive)
    const target = clamp(c.steer || 0, -1, 1) * s.maxSteer;
    const rate = 0.9; // rad/s at the wheels
    const ds = target - this.steer;
    this.steer += clamp(ds, -rate * dt, rate * dt);

    // ---- kinematic bicycle (rear axle reference)
    const yawRate = (this.v / s.wheelbase) * Math.tan(this.steer);
    this.yaw -= yawRate * dt; // positive steer = right turn = clockwise seen from above
    const f = this.forward;
    this.x += f.x * this.v * dt;
    this.z += f.z * this.v * dt;
    this.latAccel = this.v * yawRate;
    this.odometer += Math.abs(this.v) * dt;
    this.wheelRot += wheelOmega * dt;

    // ---- body motion (spring–damper)
    const k = 18, d = 6.5;
    const pitchT = clamp(-this.accel * 0.0065, -0.035, 0.035);
    const rollT = clamp(this.latAccel * 0.012, -0.05, 0.05) + this.kneel * 0.018;
    this.pitchV += (k * (pitchT - this.pitch) - d * this.pitchV) * dt;
    this.pitch += this.pitchV * dt;
    this.rollV += (k * (rollT - this.roll) - d * this.rollV) * dt;
    this.roll += this.rollV * dt;
    const heaveT = -this.kneel * 0.075;
    this.heaveV += (30 * (heaveT - this.heave) - 9 * this.heaveV) * dt;
    this.heave += this.heaveV * dt;

    return this;
  }

  /** Minimum turning radius at the front axle centre (m). */
  minTurningRadius() {
    return this.spec.wheelbase / Math.sin(this.spec.maxSteer);
  }
}
