// Technical data of the two vehicle types used by MHD Ružomberok.
// Sources: Mercedes-Benz Citaro (O 530 C2) facts sheet, Iveco Bus / Otokar Streetway 12M
// data sheet, imhd.sk fleet list (see research_notes/…/autobusy.md). All lengths in metres.

export const BUS_SPECS = {
  citaro: {
    key: 'citaro',
    name: 'Mercedes-Benz Citaro C2',
    shortName: 'Citaro',
    length: 12.135,
    width: 2.55,
    height: 3.12,
    wheelbase: 5.9,
    overhangFront: 2.805,
    overhangRear: 3.43,
    trackFront: 2.12,
    trackRear: 1.84,
    tyreRadius: 0.478, // 275/70 R22.5
    tyreWidth: 0.275,
    floorHeight: 0.32,
    groundClearance: 0.2,
    massEmpty: 11300,
    maxSteer: 0.72, // rad, front-axle centre turning radius ≈ 9 m
    engine: {
      name: 'OM 936 h', powerKw: 220, idleRpm: 600, maxRpm: 2200, stallRpm: 1500,
      // torque curve [rpm, Nm]
      torque: [[600, 750], [900, 1050], [1200, 1200], [1600, 1200], [1900, 1100], [2200, 950]],
    },
    gearbox: { name: 'ZF EcoLife 6AP', ratios: [3.36, 1.91, 1.42, 1.0, 0.72, 0.62], reverse: 4.24, finalDrive: 5.74, up: 1750, down: 900 },
    topSpeed: 80, // km/h, governed
    doors: [
      { center: 0.95, width: 1.25, leaves: 2 },
      { center: 5.65, width: 1.25, leaves: 2 },
    ],
    seats: 28,
    capacity: 100,
    livery: { body: '#c8161d', lower: '#c8161d', roof: '#f1f1ef', band: '#121314', stripe: '#ffffff', bumper: '#2a2b2e', wheel: '#c9ccd0' },
    liveryNote: 'Farby ex-viedenských Citarov (Wiener Linien), v RK jazdia bez prelakovania.',
    display: { front: [2.0, 0.26], side: [1.45, 0.2], rear: [0.62, 0.22] },
  },
  streetway: {
    key: 'streetway',
    name: 'Iveco Streetway 12M',
    shortName: 'Streetway',
    length: 12.0,
    width: 2.54,
    height: 3.245,
    wheelbase: 5.9,
    overhangFront: 2.7,
    overhangRear: 3.4,
    trackFront: 2.1,
    trackRear: 1.84,
    tyreRadius: 0.478,
    tyreWidth: 0.275,
    floorHeight: 0.33,
    groundClearance: 0.2,
    massEmpty: 11600,
    maxSteer: 0.74,
    engine: {
      name: 'FPT Cursor 9', powerKw: 228, idleRpm: 600, maxRpm: 2300, stallRpm: 1550,
      torque: [[600, 800], [900, 1150], [1100, 1300], [1600, 1300], [1900, 1180], [2300, 950]],
    },
    gearbox: { name: 'Voith DIWA.6', ratios: [3.36, 1.9, 1.38, 1.0, 0.82], reverse: 4.0, finalDrive: 5.57, up: 1800, down: 950 },
    topSpeed: 80,
    doors: [
      { center: 0.92, width: 1.2, leaves: 2 },
      { center: 5.45, width: 1.2, leaves: 2 },
      { center: 10.45, width: 1.2, leaves: 2 },
    ],
    seats: 29,
    capacity: 95,
    livery: { body: '#f4f5f3', lower: '#1d4f9a', roof: '#f4f5f3', band: '#101214', stripe: '#e30613', bumper: '#26282b', wheel: '#c9ccd0' },
    liveryNote: 'Biela s modrým spodkom (dopravca Umbrella City Lines / predtým Blaguss).',
    display: { front: [1.95, 0.25], side: [1.4, 0.2], rear: [0.62, 0.22] },
  },
};

export function axlePositions(spec) {
  // Distances from the FRONT of the bus.
  return { front: spec.overhangFront, rear: spec.overhangFront + spec.wheelbase };
}
