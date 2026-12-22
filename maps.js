// Klunker.io world data: twenty-seven fresh, asymmetrical maps (24 shipped + 3 expansion VIII).
// Contract: map = { id, name, spawns:[{x,y,z,yaw}], waypoints:[{x,y,z,links:[indices]}],
//                   boxes:[{x,y,z,w,h,d,color,emissive?}] }
// Boxes are MIN-CORNER anchored (x,y,z = minimum corner), Y up, sizes w(x) h(y) d(z).
// Colors are 0xRRGGBB numbers. `emissive` (optional) is also a 0xRRGGBB glow color.
// Spawn yaw convention: yaw = atan2(dx, dz) toward map center, forward = (sin(yaw), 0, cos(yaw)).
// All climbable routes are stepped boxes (stairs), never jump gaps.

function bx(list, x, y, z, w, h, d, color, emissive) {
  const b = { x, y, z, w, h, d, color };
  if (emissive !== undefined) b.emissive = emissive;
  list.push(b);
  return b;
}

// Perimeter walls (thickness 1) around [minX..maxX] x [minZ..maxZ].
function perimeter(list, minX, maxX, minZ, maxZ, h, color) {
  bx(list, minX, 0, minZ, maxX - minX, h, 1, color);
  bx(list, minX, 0, maxZ - 1, maxX - minX, h, 1, color);
  bx(list, minX, 0, minZ, 1, h, maxZ - minZ, color);
  bx(list, maxX - 1, 0, minZ, 1, h, maxZ - minZ, color);
}

// Stepped stair: `count` treads ascending in `dir` along `axis`.
// Tread i top = base + (i+1)*rise. For axis 'z', treads span x in [fixed, fixed+width].
// For axis 'x', treads span z in [fixed, fixed+width]. `from` is the approach edge.
function stairs(list, o) {
  const { axis, dir, from, fixed, width, count, rise, run, base = 0, color } = o;
  for (let i = 0; i < count; i++) {
    const top = base + (i + 1) * rise;
    const a0 = dir > 0 ? from + i * run : from - (i + 1) * run;
    if (axis === 'z') bx(list, fixed, base, a0, width, top - base, run + 0.04, color);
    else bx(list, a0, base, fixed, run + 0.04, top - base, width, color);
  }
}

function graph(nodes, links) {
  const waypoints = nodes.map(([x, y, z]) => ({ x, y, z, links: [] }));
  for (const [a, b] of links) { waypoints[a].links.push(b); waypoints[b].links.push(a); }
  return waypoints;
}

function spawns(list) {
  return list.map(([x, y, z]) => ({ x, y, z, yaw: Math.atan2(-x, -z) }));
}

// ---------------------------------------------------------------------------
// NEONSIDE: vertical night city. Four climbable towers around a neon plaza,
// a mid-north scaffold perch, sniper lanes on the ring roads, flank alleys.
// Bounds: x,z in [-40,40].
// ---------------------------------------------------------------------------
function buildNeonside() {
  const boxes = [];
  const GROUND = 0x0a0f1e, WALL = 0x111a2e, INNER = 0x16223c;
  const BA = 0x141c33, BB = 0x182238, BC = 0x101828, BD = 0x141c33;
  const STAIR = 0x1d2a47, CRATE = 0x2a3a5f, CRATE2 = 0x33456e;
  const CYAN = 0x22d3ee, MAG = 0xff2ea6;

  bx(boxes, -40, -1, -40, 80, 1, 80, GROUND);
  perimeter(boxes, -40, 40, -40, 40, 6, WALL);

  // Inner street walls with gaps (plaza crossroads).
  bx(boxes, -0.5, 0, -40, 1, 5, 5, INNER);           // vertical north seg A (doorway gap z -35..-32)
  bx(boxes, -0.5, 0, -32, 1, 5, 16, INNER);          // vertical north seg B (gap at plaza)
  bx(boxes, -0.5, 0, 12, 1, 5, 8, INNER);            // vertical, plaza to south wall
  bx(boxes, -30, 0, -0.5, 12, 5, 1, INNER);          // horizontal west (west-lane + plaza gaps)
  bx(boxes, 18, 0, -0.5, 12, 5, 1, INNER);           // horizontal east (east-lane gap x 30..39)
  bx(boxes, -28, 0, 20, 9, 5, 1, INNER);             // south wall west seg A (west-lane gap x -40..-28)
  bx(boxes, -15, 0, 20, 9, 5, 1, INNER);             // south wall west seg B (Tower C stair gap x -19..-15)
  bx(boxes, 8, 0, 20, 22, 5, 1, INNER);              // south wall east (east-lane gap x 30..39)

  // Tower A (NW, top 8): base + roof edge trims + beacon + west-face stair.
  bx(boxes, -26, 0, -30, 12, 8, 12, BA);
  bx(boxes, -26, 8, -30, 12, 0.25, 0.5, BA, CYAN);
  bx(boxes, -26, 8, -18.5, 12, 0.25, 0.5, BA, CYAN);
  bx(boxes, -26, 8, -30, 0.5, 0.25, 12, BA, CYAN);
  bx(boxes, -14.5, 8, -30, 0.5, 0.25, 12, BA, CYAN);
  bx(boxes, -16.5, 8, -20, 2, 1.2, 2, 0x24314f);     // roof beacon block (SE corner)
  bx(boxes, -16.5, 9.2, -20, 2, 0.25, 2, 0x24314f, MAG);
  stairs(boxes, { axis: 'z', dir: -1, from: -18, fixed: -28, width: 2, count: 16, rise: 0.5, run: 0.75, color: STAIR });

  // Tower B (NE, top 10): base + trims + AC units + west-face stair.
  bx(boxes, 14, 0, -32, 14, 10, 10, BB);
  bx(boxes, 14, 10, -32, 14, 0.25, 0.5, BB, MAG);
  bx(boxes, 14, 10, -22.5, 14, 0.25, 0.5, BB, MAG);
  bx(boxes, 14, 10, -32, 0.5, 0.25, 10, BB, MAG);
  bx(boxes, 27.5, 10, -32, 0.5, 0.25, 10, BB, MAG);
  bx(boxes, 24, 10, -30, 3, 1, 2, 0x2a3852);         // AC unit
  bx(boxes, 15, 10, -23, 2, 1, 2, 0x2a3852);         // AC unit
  stairs(boxes, { axis: 'z', dir: -1, from: -22, fixed: 12, width: 2, count: 16, rise: 0.625, run: 0.625, color: STAIR });

  // Tower C (SW, top 6): base + east-face stair + roof prop.
  bx(boxes, -30, 0, 14, 12, 6, 12, BC);
  bx(boxes, -28, 6, 16, 2, 1, 2, 0x1e2a44);
  stairs(boxes, { axis: 'z', dir: 1, from: 14, fixed: -18, width: 2, count: 12, rise: 0.5, run: 1.0, color: STAIR });

  // Tower D (SE, top 5): base + west-face stair + roof prop.
  bx(boxes, 20, 0, 22, 10, 5, 10, BD);
  bx(boxes, 27, 5, 23, 2, 1, 2, 0x24314f);
  stairs(boxes, { axis: 'z', dir: 1, from: 22, fixed: 18, width: 2, count: 10, rise: 0.5, run: 1.0, color: STAIR });

  // Mid-north scaffold: platform top 5.2 on 4 legs, stair up its south side.
  bx(boxes, -10, 4.8, -28, 12, 0.4, 6, 0x22304f);
  bx(boxes, -9.6, 0, -27.6, 0.4, 4.8, 0.4, 0x2c3d5e);
  bx(boxes, 1.6, 0, -27.6, 0.4, 4.8, 0.4, 0x2c3d5e);
  bx(boxes, -9.6, 0, -22.4, 0.4, 4.8, 0.4, 0x2c3d5e);
  bx(boxes, 1.6, 0, -22.4, 0.4, 4.8, 0.4, 0x2c3d5e);
  bx(boxes, -9, 5.2, -27, 2, 1.2, 2, CRATE);
  bx(boxes, -8.8, 6.4, -26.8, 1.4, 1, 1.4, CRATE2);
  stairs(boxes, { axis: 'z', dir: -1, from: -16, fixed: 0, width: 2, count: 13, rise: 0.4, run: 6 / 13, color: STAIR });

  // Plaza kiosk + neon sign.
  bx(boxes, -3, 0, -2, 6, 2.2, 4, 0x1b2742);
  bx(boxes, -3, 2.2, -2.6, 6, 0.3, 0.6, 0x1b2742, MAG);

  // Emissive window strips on tower faces.
  bx(boxes, -14, 2.5, -27, 0.15, 1, 3, BA, CYAN);    // A east face
  bx(boxes, -14, 5, -27, 0.15, 1, 3, BA, CYAN);
  bx(boxes, 18, 3, -22, 4, 1.2, 0.15, BB, MAG);      // B south face
  bx(boxes, -18, 2.5, 18, 0.15, 1, 4, BC, CYAN);     // C east face
  bx(boxes, 22, 2, 21.85, 4, 1, 0.15, BD, MAG);      // D north face

  // Ground light strips along ring roads (h 0.06, walked over).
  bx(boxes, -36, 0, -36.5, 72, 0.06, 0.5, GROUND, MAG);
  bx(boxes, -36, 0, 36.5, 72, 0.06, 0.5, GROUND, CYAN);
  bx(boxes, -36.5, 0, -36, 0.5, 0.06, 72, GROUND, CYAN);
  bx(boxes, 36, 0, -36, 0.5, 0.06, 72, GROUND, MAG);

  // Crates / cover (kept off lanes and waypoint clearings).
  bx(boxes, -38, 0, -20, 2, 2, 2, CRATE);
  bx(boxes, -38, 0, 20, 2, 2, 2, CRATE);
  bx(boxes, -37.8, 2, 20.2, 1.6, 1.6, 1.6, CRATE2);
  bx(boxes, 28, 0, -12, 3, 2.5, 3, CRATE);
  bx(boxes, -14, 0, 30, 3, 2, 2, CRATE2);
  bx(boxes, 16, 0, 28, 2.5, 2, 2.5, CRATE);
  bx(boxes, -16, 0, -3, 2, 1.2, 2, CRATE2);
  bx(boxes, 12, 0, 6, 2, 1.2, 2, CRATE2);
  bx(boxes, 17, 0, -18, 2, 1.5, 2, CRATE);

  const nodes = [
    [-35, 0, -34], [-35, 0, -8], [-35, 0, 10], [-35, 0, 30],      // 0-3 west lane
    [-20, 0, -34], [-4, 0, -34],                                  // 4-5 north lane west
    [34, 0, -34], [34, 0, -6], [34, 0, 12], [34, 0, 34],          // 6-9 east lane
    [20, 0, 34], [4, 0, 34],                                      // 10-11 south lane east
    [-8, 0, -2], [8, 0, -2], [0, 0, -10], [0, 0, 8], [3, 0, 14],  // 12-16 plaza + exit
    [-12, 0, 24], [12, 0, 24], [0, 0, 24],                        // 17-19 south lanes
    [-20, 8, -24], [21, 10, -27], [-24, 6, 20], [25, 5, 27],      // 20-23 roofs A B C D
    [-4, 5.2, -25], [1, 0, -15], [1, 2.8, -19], [1, 5.2, -21.8],  // 24-27 scaffold
    [-27, 0, -17], [-27, 4.5, -24.4], [-27, 8, -29.6],            // 28-30 A stair
    [11, 0, -20], [13, 5.625, -27.4], [13, 10, -31.7],            // 31-33 B stair
    [-17, 0, 13], [-17, 3, 19.5], [-17, 6, 25.5],                 // 34-36 C stair
    [19, 0, 21], [19, 2.5, 26.5], [19, 5, 31.5],                  // 37-39 D stair
  ];
  const links = [
    [0, 1], [1, 2], [2, 3], [3, 11], [11, 10], [10, 9], [9, 8], [8, 7], [7, 6],
    [6, 5], [5, 4], [4, 0],
    [14, 12], [14, 13], [12, 15], [13, 15], [14, 5], [15, 16], [16, 19],
    [12, 1], [13, 7], [12, 28],
    [17, 11], [17, 19], [11, 18], [18, 19],
    [28, 29], [29, 30], [30, 20],
    [31, 32], [32, 33], [33, 21], [31, 13],
    [34, 35], [35, 36], [36, 22], [34, 15],
    [37, 38], [38, 39], [39, 23], [37, 18],
    [25, 26], [26, 27], [27, 24], [25, 14],
  ];

  return {
    id: 'neonside', name: 'NEONSIDE',
    spawns: spawns([[-35, -35], [35, -35], [-35, 35], [35, 35], [-35, -2], [36, 0], [2.5, -33.5], [0, 35.5]].map(([x, z]) => [x, 0, z])),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// DUNEWORKS: desert industrial. Central control tower, west raised yard with
// stepped ramp, north hangar, east silo field, container yards.
// Bounds: x in [-42,42], z in [-34,34].
// ---------------------------------------------------------------------------
function buildDuneworks() {
  const boxes = [];
  const GROUND = 0xc9a86a, WALL = 0xa08152, TOWER = 0xb08d57, PARAPET = 0x9a7b4f;
  const STAIR = 0x9c7c50, HANGAR = 0x9a7b4f, ROOF = 0x7d6240;
  const SILO = 0x9c8f7a, SILO2 = 0x8f8578, WOOD = 0x8a6a45, METAL = 0x6f7a72;
  const AMBER = 0xffb454;

  bx(boxes, -42, -1, -34, 84, 1, 68, GROUND);
  perimeter(boxes, -42, 42, -34, 34, 7, WALL);

  // Central control tower (top 9) + parapets (south gap at stair) + south stair.
  bx(boxes, -6, 0, -16, 10, 9, 8, TOWER);
  bx(boxes, -6, 9, -16, 10, 0.8, 0.5, PARAPET);
  bx(boxes, -6, 9, -16, 0.5, 0.8, 8, PARAPET);
  bx(boxes, 3.5, 9, -16, 0.5, 0.8, 8, PARAPET);
  bx(boxes, -6, 9, -8, 5, 0.8, 0.5, PARAPET);
  bx(boxes, 1, 9, -8, 3, 0.8, 0.5, PARAPET);
  bx(boxes, -5, 9, -15, 1.5, 1.2, 1.5, WOOD);        // roof crate
  bx(boxes, -4, 5, -8.15, 2, 1.5, 0.15, TOWER, AMBER); // lit window, south face
  stairs(boxes, { axis: 'z', dir: -1, from: 0, fixed: -1, width: 2, count: 15, rise: 0.6, run: 8 / 15, color: STAIR });

  // West raised yard (top 3) + stepped ramp up its east face + yard props.
  bx(boxes, -38, 0, -4, 16, 3, 14, 0xb5966a);
  stairs(boxes, { axis: 'x', dir: -1, from: -14, fixed: -4, width: 14, count: 10, rise: 0.3, run: 0.8, color: STAIR });
  bx(boxes, -36, 3, -2, 2, 1.5, 2, WOOD);
  bx(boxes, -24, 3, 6, 2.5, 2, 2.5, METAL);
  bx(boxes, -37.5, 3, 7, 0.5, 1, 3, PARAPET);        // yard west low wall

  // North hangar: U walls with doorway gaps, partial roof, interior crates.
  bx(boxes, -16, 0, -32, 20, 6, 1, HANGAR);          // back wall
  bx(boxes, -16, 0, -32, 1, 6, 4, HANGAR);           // west wall north
  bx(boxes, -16, 0, -23, 1, 6, 3, HANGAR);           // west wall south (door z -28..-23)
  bx(boxes, 3, 0, -32, 1, 6, 5, HANGAR);             // east wall north
  bx(boxes, 3, 0, -23, 1, 6, 3, HANGAR);             // east wall south (door z -27..-23)
  bx(boxes, -16, 5, -32, 20, 0.5, 6, ROOF);          // roof over north half
  bx(boxes, -14, 4.6, -28, 16, 0.15, 0.4, ROOF, AMBER); // hanging light strip
  bx(boxes, -13, 0, -29, 2, 1.5, 2, WOOD);
  bx(boxes, 0, 0, -29, 2, 1.5, 2, METAL);
  bx(boxes, -10, 0, -22, 2, 2, 2, WOOD);

  // East silo field (silo 3 top 4 is a playable perch via south stair).
  bx(boxes, 24, 0, -14, 6, 10, 6, SILO);
  bx(boxes, 25, 10, -13, 4, 1.5, 4, SILO2);
  bx(boxes, 30, 0, 2, 5, 8, 5, SILO2);
  bx(boxes, 22, 0, 14, 5, 4, 5, SILO);
  bx(boxes, 22.5, 4, 14.5, 1.5, 1.2, 1.5, METAL);    // silo3 roof crate
  stairs(boxes, { axis: 'z', dir: -1, from: 24, fixed: 24, width: 2, count: 8, rise: 0.5, run: 0.625, color: STAIR });

  // South-west warehouse (top 4) + east-face stair + roof crate.
  bx(boxes, -34, 0, 18, 16, 4, 8, 0xa88a5c);
  bx(boxes, -32, 4, 20, 2, 1.5, 2, WOOD);
  stairs(boxes, { axis: 'z', dir: 1, from: 18, fixed: -18, width: 2, count: 8, rise: 0.5, run: 1.0, color: STAIR });

  // Container yards NE / SE + mid barriers + scattered crates.
  bx(boxes, 14, 0, -26, 6, 2.6, 2.4, 0xa85f3d);
  bx(boxes, 14, 2.6, -26, 6, 2.6, 2.4, 0x8a6a45);
  bx(boxes, 21, 0, -24, 6, 2.6, 2.4, 0x4a7a72);
  bx(boxes, 28, 0, 22, 6, 2.6, 2.4, 0xa85f3d);
  bx(boxes, 28, 2.6, 22, 6, 2.6, 2.4, 0x4a7a72);
  bx(boxes, 18, 0, 24, 5, 2.6, 2.4, 0x8a6a45);
  bx(boxes, -4, 0, 8, 4, 1.6, 1.2, METAL);
  bx(boxes, 6, 0, -8, 4, 1.6, 1.2, 0xa85f3d);
  bx(boxes, -16, 0, -4, 3, 1.6, 1.2, METAL);
  bx(boxes, -30, 0, 16, 2, 2, 2, WOOD);
  bx(boxes, 16, 0, -18, 2, 2, 2, WOOD);

  const nodes = [
    [-38, 0, -30], [-24, 0, -30], [-14, 0, -25], [-8, 0, -28], [1, 0, -25],   // 0-4 hangar route
    [10, 0, -30], [24, 0, -30], [38, 0, -30],                                  // 5-7 north-east lane
    [38, 0, -12], [38, 0, 6], [38, 0, 24], [38, 0, 30],                       // 8-11 east lane
    [24, 0, 30], [8, 0, 30], [-8, 0, 30], [-24, 0, 30], [-38, 0, 30],         // 12-16 south lane
    [-39.5, 0, 14], [-39.5, 0, -16],                                           // 17-18 west lane
    [-20, 0, -12], [-12, 0, -2], [-13, 0, 3], [-18.4, 1.8, 3],                // 19-22 ramp approach
    [-30, 3, 3],                                                               // 23 yard top
    [0, 0, 1], [0, 4.8, -4], [0, 9, -7.7], [-1, 9, -12],                       // 24-27 tower stair + roof
    [12, 0, -2], [12, 0, 16], [0, 0, 16],                                      // 28-30 mid lanes
    [-17, 0, 17], [-17, 2, 21.5], [-17, 4, 25.5], [-26, 4, 22],                // 31-34 warehouse
    [25, 0, 25], [25, 2, 21.8], [25, 4, 19.3], [24.5, 4, 16.5],                // 35-38 silo3
    [-21.6, 3, 3],                                                             // 39 ramp top
  ];
  const links = [
    [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8], [8, 9],
    [9, 10], [10, 11], [11, 12], [12, 13], [13, 14], [14, 15], [15, 16],
    [16, 17], [17, 18], [18, 0], [18, 19], [19, 20], [20, 21], [21, 22],
    [22, 39], [39, 23], [20, 24], [24, 25], [25, 26], [26, 27], [24, 28],
    [28, 29], [29, 30], [30, 14], [30, 31], [31, 32], [32, 33], [33, 34],
    [29, 35], [35, 36], [36, 37], [37, 38], [28, 5],
  ];

  return {
    id: 'duneworks', name: 'DUNEWORKS',
    spawns: spawns([[-39, -30], [39, -30], [-39, 30], [39, 30], [20, -31], [6, 30], [-24, -14], [36, 20]].map(([x, z]) => [x, 0, z])),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// FOUNDRY: tight multi-level factory. Central conveyor lane with a mid gap,
// machine rows for shotgun corners, north + south mezzanines, furnace block
// and a raised forge platform. Bounds: x in [-30,30], z in [-26,26].
// ---------------------------------------------------------------------------
function buildFoundry() {
  const boxes = [];
  const GROUND = 0x2b2e34, WALL = 0x3a3f47, MACH = 0x4d463c, MACH2 = 0x56493a;
  const MEZZ = 0x3f4652, STAIR = 0x465062, BELT = 0x22262c, FURN = 0x5a3a30;
  const CRATE = 0x6a5a44, BARREL = 0x71502f, BARREL2 = 0x3f5a52, AMBER = 0xffb454, ORANGE = 0xff7a33;

  bx(boxes, -30, -1, -26, 60, 1, 52, GROUND);
  perimeter(boxes, -30, 30, -26, 26, 6, WALL);

  // Central conveyor: two belt segments with a walkable mid gap (x -8..8).
  bx(boxes, -24, 0, -2, 16, 0.9, 4, BELT);
  bx(boxes, 8, 0, -2, 16, 0.9, 4, BELT);
  bx(boxes, -24, 0.7, -2.15, 16, 0.25, 0.15, BELT, AMBER);
  bx(boxes, -24, 0.7, 2, 16, 0.25, 0.15, BELT, AMBER);
  bx(boxes, 8, 0.7, -2.15, 16, 0.25, 0.15, BELT, AMBER);
  bx(boxes, 8, 0.7, 2, 16, 0.25, 0.15, BELT, AMBER);

  // Machine rows (shotgun cover) north and south of the conveyor.
  bx(boxes, -20, 0, -10, 6, 3, 4, MACH);
  bx(boxes, -6, 0, -11, 5, 2.2, 4, MACH2);
  bx(boxes, 10, 0, -10, 6, 3, 4, MACH);
  bx(boxes, -18, 0, 8, 6, 2.5, 4, MACH2);
  bx(boxes, 2, 0, 9, 7, 3, 4, MACH);
  bx(boxes, 18, 0, 8, 5, 2.2, 4, MACH2);

  // North mezzanine (top 3.8) + south-side stair + deck crates.
  bx(boxes, -28, 3.4, -24, 20, 0.4, 6, MEZZ);
  bx(boxes, -27.6, 0, -23.6, 0.4, 3.4, 0.4, MEZZ);
  bx(boxes, -8.4, 0, -23.6, 0.4, 3.4, 0.4, MEZZ);
  bx(boxes, -27.6, 0, -18.4, 0.4, 3.4, 0.4, MEZZ);
  bx(boxes, -8.4, 0, -18.4, 0.4, 3.4, 0.4, MEZZ);
  bx(boxes, -26, 3.8, -22, 2, 1.5, 2, CRATE);
  bx(boxes, -12, 3.8, -23, 2, 1.2, 2, CRATE);
  stairs(boxes, { axis: 'z', dir: -1, from: -10, fixed: -12, width: 2, count: 10, rise: 0.38, run: 0.8, color: STAIR });

  // South mezzanine (top 3.8) + east-end stair + deck crate.
  bx(boxes, -28, 3.4, 18, 14, 0.4, 6, MEZZ);
  bx(boxes, -27.6, 0, 18.4, 0.4, 3.4, 0.4, MEZZ);
  bx(boxes, -14.4, 0, 18.4, 0.4, 3.4, 0.4, MEZZ);
  bx(boxes, -27.6, 0, 23.6, 0.4, 3.4, 0.4, MEZZ);
  bx(boxes, -14.4, 0, 23.6, 0.4, 3.4, 0.4, MEZZ);
  bx(boxes, -26, 3.8, 19, 2, 1.2, 2, CRATE);
  stairs(boxes, { axis: 'x', dir: -1, from: -6, fixed: 20, width: 2, count: 10, rise: 0.38, run: 0.8, color: STAIR });

  // Furnace block NE (top 5) + west-face stair + glowing door slit.
  bx(boxes, 16, 0, -14, 8, 5, 6, FURN);
  bx(boxes, 15.85, 1, -12, 0.15, 2, 2, FURN, ORANGE);
  stairs(boxes, { axis: 'z', dir: 1, from: -14, fixed: 14, width: 2, count: 10, rise: 0.5, run: 0.6, color: STAIR });

  // Raised forge platform SE (top 2) + west-face stair.
  bx(boxes, 16, 0, 14, 12, 2, 8, 0x4a4238);
  bx(boxes, 24, 2, 16, 2, 1.2, 2, MACH2);
  stairs(boxes, { axis: 'x', dir: 1, from: 8, fixed: 16, width: 2, count: 5, rise: 0.4, run: 1.6, color: STAIR });

  // Overhead pipes (visual only, headroom 5.5).
  bx(boxes, -14, 5.5, -26, 0.8, 0.4, 52, 0x39404a);
  bx(boxes, 14, 5.5, -26, 0.8, 0.4, 52, 0x39404a);

  // Corner nooks, crates and barrels.
  bx(boxes, -25, 0, -22, 0.6, 2.4, 4, MACH2);        // NW nook wall
  bx(boxes, -27, 0, -22, 2, 2, 2, CRATE);
  bx(boxes, -14, 0, 6, 2.5, 2, 2.5, CRATE);
  bx(boxes, 14, 0, 4, 2.5, 2, 2.5, CRATE);
  bx(boxes, 10, 0, 12, 1, 1.4, 1, BARREL);
  bx(boxes, 11.2, 0, 12.4, 1, 1.4, 1, BARREL2);
  bx(boxes, 10.6, 0, 13.4, 1, 1.4, 1, BARREL);
  bx(boxes, -25, 0, 8, 0.6, 2.2, 4, MACH2);          // west lane cover wall

  const nodes = [
    [-27, 0, -16], [-13.5, 0, -16], [0, 0, -16], [12, 0, -16], [27, 0, -16],   // 0-4 north lane
    [29, 0, -2], [29, 0, 10], [29, 0, 23],                                     // 5-7 east lane
    [12, 0, 23], [-2, 0, 23], [-16, 0, 23], [-27, 0, 23],                      // 8-11 south lane
    [-27, 0, 12], [-27, 0, -2],                                                // 12-13 west lane
    [-16, 0, 4], [-4, 0, 4], [6, 0, -4], [-4, 0, -4], [-16, 0, -4], [-13, 0, -4], // 14-19 conveyor sides
    [-11, 0, -9], [-11, 1.9, -13.7], [-11, 3.8, -17.6], [-18, 3.8, -21],         // 20-23 N mezzanine
    [15, 0, -15], [15, 2.5, -11.3], [15, 5, -8.3], [20, 5, -11],               // 24-27 furnace
    [7, 0, 17], [12, 1.2, 17], [15.2, 2, 17], [22, 2, 18],                     // 28-31 forge
    [-5, 0, 21], [-9.8, 1.9, 21], [-13.6, 3.8, 21], [-21, 3.8, 21],             // 32-35 S mezzanine
  ];
  const links = [
    [0, 1], [0, 13], [13, 12], [12, 11], [11, 10], [10, 9], [9, 8], [8, 7],
    [7, 6], [6, 5], [5, 4], [4, 3], [3, 2],
    [14, 15], [15, 16], [16, 17], [17, 18], [18, 19], [19, 1], [19, 20],
    [15, 9], [16, 3], [2, 24],
    [20, 21], [21, 22], [22, 23],
    [24, 25], [25, 26], [26, 27],
    [28, 29], [29, 30], [30, 31], [28, 9],
    [32, 33], [33, 34], [34, 35], [32, 9],
  ];

  return {
    id: 'foundry', name: 'FOUNDRY',
    spawns: spawns([[-26, -14], [26, -14], [-26, 13], [26, 13], [0, -22], [8, 22], [-25, 0], [27, 0]].map(([x, z]) => [x, 0, z])),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// FROSTHOLLOW: frozen basin. Raised ice terraces ring a central lake slab;
// a deep NW ice tower, an east ridge, a SW scaffold watchtower and a NE fort.
// Bounds: x in [-36,36], z in [-32,32].
// ---------------------------------------------------------------------------
function buildFrosthollow() {
  const boxes = [];
  const GROUND = 0x9db8c6, WALL = 0x6f8ca3, LAKE = 0xd7edf7;
  const TOWER = 0x5d7d99, TOWER2 = 0x86a9c4, STAIR = 0x87a5bd, RIDGE = 0xb9d2e0;
  const ICE = 0xcfe8f5, DECK = 0x7d9bb3, CRATE = 0x8a7a5f, CRATE2 = 0x6e7f8c;
  const CYAN = 0x67e8f9, AMBER = 0xffc978;

  bx(boxes, -36, -1, -32, 72, 1, 64, GROUND);
  perimeter(boxes, -36, 36, -32, 32, 6, WALL);

  bx(boxes, -12, 0, -9, 24, 0.12, 18, LAKE);
  bx(boxes, -12, 0.12, -3, 24, 0.03, 0.3, LAKE, CYAN);
  bx(boxes, -12, 0.12, 4, 24, 0.03, 0.3, LAKE, CYAN);

  bx(boxes, -28, 0, -28, 12, 7.5, 12, TOWER);
  bx(boxes, -28, 7.5, -28, 12, 0.2, 0.4, TOWER, CYAN);
  bx(boxes, -28, 7.5, -16.4, 12, 0.2, 0.4, TOWER, CYAN);
  bx(boxes, -27, 7.5, -17.5, 2, 1.2, 2, CRATE);
  bx(boxes, -17, 7.5, -27, 1.5, 1, 1.5, TOWER2);
  bx(boxes, -15.85, 3, -24, 0.15, 1, 3, TOWER, AMBER);
  stairs(boxes, { axis: 'z', dir: -1, from: -16, fixed: -30, width: 2, count: 15, rise: 0.5, run: 0.8, color: STAIR });

  bx(boxes, 18, 0, -20, 12, 3, 14, RIDGE);
  bx(boxes, 27, 3, -18, 2, 1.5, 2, ICE);
  bx(boxes, 20, 3, -8, 2.5, 1.2, 2, CRATE);
  bx(boxes, 17.85, 1.2, -14, 0.15, 0.8, 4, RIDGE, CYAN);
  stairs(boxes, { axis: 'x', dir: 1, from: 10, fixed: -18, width: 2, count: 8, rise: 0.375, run: 1, color: STAIR });

  bx(boxes, -32, 4.5, 14, 12, 0.5, 10, DECK);
  bx(boxes, -31.6, 0, 14.4, 0.4, 4.5, 0.4, DECK);
  bx(boxes, -20.4, 0, 14.4, 0.4, 4.5, 0.4, DECK);
  bx(boxes, -31.6, 0, 23.2, 0.4, 4.5, 0.4, DECK);
  bx(boxes, -20.4, 0, 23.2, 0.4, 4.5, 0.4, DECK);
  bx(boxes, -30, 5, 16, 2, 1.2, 2, CRATE);
  stairs(boxes, { axis: 'x', dir: -1, from: -12, fixed: 18, width: 2, count: 10, rise: 0.5, run: 0.8, color: STAIR });

  bx(boxes, 20, 0, 12, 12, 4, 12, TOWER2);
  bx(boxes, 29, 4, 21, 2, 1.2, 2, ICE);
  bx(boxes, 24, 1.5, 23.85, 3, 1, 0.15, TOWER2, AMBER);
  stairs(boxes, { axis: 'z', dir: -1, from: 24, fixed: 18, width: 2, count: 8, rise: 0.5, run: 0.8, color: STAIR });

  bx(boxes, -24, 0, -31, 2, 2, 1.6, ICE);
  bx(boxes, -35, 0, -20, 1.6, 2, 2, ICE);
  bx(boxes, -30, 0, 8, 2, 2, 2, ICE);
  bx(boxes, -14, 0, 22, 2, 2, 2, CRATE);
  bx(boxes, 6, 0, 22, 2.5, 2, 2.5, CRATE2);
  bx(boxes, -12, 0, -26, 2, 2, 2, ICE);
  bx(boxes, 24, 0, -2, 2, 2, 2, ICE);
  bx(boxes, -26, 0, 6, 2, 2, 2, CRATE);
  bx(boxes, 28, 0, -26, 2, 2, 2, ICE);
  bx(boxes, -35, 0, 26, 1.4, 2, 2, CRATE);
  bx(boxes, 14, 0, -24, 2, 2, 2, ICE);
  bx(boxes, -10, 0, 24, 2, 2, 2, CRATE);
  bx(boxes, 24, 0, 26, 2, 2, 2, CRATE2);
  bx(boxes, -18, 0, -4, 2, 1.5, 2, ICE);

  const nodes = [
    [-33, 0, -29], [-33, 0, -6], [-33, 0, 16], [-33, 0, 29],
    [-16, 0, -29], [2, 0, -29],
    [33, 0, -29], [33, 0, 4], [33, 0, 29],
    [16, 0, 29], [-2, 0, 29], [-20, 0, 29],
    [-11, 0.12, -6], [0, 0.12, 0], [11, 0.12, 6],
    [-16, 0, -13], [14, 0, -13], [0, 0, -16],
    [-16, 0, 13], [12, 0, 16], [16, 0, 10],
    [-29, 0, -15.5], [-29, 1.5, -17.6], [-29, 3.5, -21.18],
    [-29, 5.5, -24.38], [-29, 7.5, -27.58], [-21, 7.5, -21],
    [9, 0, -17], [13.52, 1.5, -17], [17.52, 3, -17], [24, 3, -13],
    [-10.5, 0, 19], [-14, 1.5, 19], [-17.2, 3.5, 19],
    [-19.6, 5, 19], [-25, 5, 19],
    [19, 0, 26], [19, 2, 21.22], [19, 4, 18.02], [26, 4, 18],
  ];
  const links = [
    [0, 1], [1, 2], [2, 3], [3, 11], [11, 10], [10, 9], [9, 8], [8, 7], [7, 6],
    [6, 5], [5, 4], [4, 0],
    [12, 13], [13, 14], [14, 20], [20, 7], [19, 20], [15, 12], [17, 12], [13, 17],
    [1, 15], [15, 21], [2, 18], [18, 19], [9, 19], [17, 16], [27, 17], [5, 17],
    [21, 22], [22, 23], [23, 24], [24, 25], [25, 26],
    [27, 28], [28, 29], [29, 30],
    [31, 32], [32, 33], [33, 34], [34, 35], [31, 18],
    [36, 37], [37, 38], [38, 39], [36, 9], [36, 19],
  ];

  return {
    id: 'frosthollow', name: 'FROSTHOLLOW',
    spawns: spawns([[-33, -29], [33, -29], [-33, 29], [33, 29], [-33, 8], [33, 10], [-8, 29], [10, -29]].map(([x, z]) => [x, 0, z])),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// OVERPASS: highway interchange. Elevated island deck (top 5.5) on pillars
// with twin east/west stair flights, NW toll canopy, NE service building,
// broken SE ramp stub. Bounds: x in [-40,40], z in [-28,28].
// ---------------------------------------------------------------------------
function buildOverpass() {
  const boxes = [];
  const GROUND = 0x596066, WALL = 0x3f454b, DECK = 0x767d84, DECK2 = 0x686f76;
  const PILLAR = 0x9aa1a7, STAIR = 0x848b92, RAILC = 0xa7adb3;
  const CANOPY = 0x5d6a72, BOOTH = 0x7d8a96, SVC = 0x707880;
  const BARR = 0xc7a23a, CRATE = 0x8c7a52, CRATE2 = 0x5f6a72;
  const AMBER = 0xffb020, GREEN = 0x34e07a;

  bx(boxes, -40, -1, -28, 80, 1, 56, GROUND);
  perimeter(boxes, -40, 40, -28, 28, 6, WALL);

  bx(boxes, -10, 5, -8, 20, 0.5, 16, DECK);
  bx(boxes, -8.7, 0, -6.7, 1.4, 5, 1.4, PILLAR);
  bx(boxes, 7.3, 0, -6.7, 1.4, 5, 1.4, PILLAR);
  bx(boxes, -8.7, 0, 5.3, 1.4, 5, 1.4, PILLAR);
  bx(boxes, 7.3, 0, 5.3, 1.4, 5, 1.4, PILLAR);
  bx(boxes, -8, 5.5, 7.6, 16, 0.6, 0.4, RAILC);
  bx(boxes, -10, 5.5, -8, 20, 0.6, 0.4, RAILC);
  bx(boxes, -10, 5.5, -1, 20, 0.06, 0.3, DECK, GREEN);
  bx(boxes, -11, 5, 7, 2.3, 0.5, 3.4, DECK);   // west landing slab: deck <-> top tread overlap
  bx(boxes, 8.7, 5, 7, 2.4, 0.5, 3.4, DECK);   // east landing slab: deck <-> top tread overlap
  stairs(boxes, { axis: 'x', dir: 1, from: -22, fixed: 8, width: 2.4, count: 11, rise: 0.5, run: 1.1, color: STAIR });
  stairs(boxes, { axis: 'x', dir: -1, from: 22, fixed: 8, width: 2.4, count: 11, rise: 0.5, run: 1.1, color: STAIR });

  bx(boxes, -29.4, 0, -19.4, 0.4, 3, 0.4, CANOPY);
  bx(boxes, -22.6, 0, -19.4, 0.4, 3, 0.4, CANOPY);
  bx(boxes, -29.4, 0, -14.6, 0.4, 3, 0.4, CANOPY);
  bx(boxes, -22.6, 0, -14.6, 0.4, 3, 0.4, CANOPY);
  bx(boxes, -30, 3, -20, 8, 0.3, 6, CANOPY);
  bx(boxes, -28, 0, -18, 1.4, 2.2, 1.4, BOOTH);
  bx(boxes, -24, 0, -16, 1.4, 2.2, 1.4, BOOTH);
  bx(boxes, -30, 2.6, -14.2, 8, 0.25, 0.15, CANOPY, AMBER);

  bx(boxes, 24, 0, -20, 12, 4, 10, SVC);
  bx(boxes, 32, 4, -18, 2, 1.5, 2, CRATE);
  bx(boxes, 26, 4, -12, 2, 1, 2, BOOTH);
  bx(boxes, 28, 1.5, -10.15, 3, 1, 0.15, SVC, AMBER);
  stairs(boxes, { axis: 'z', dir: 1, from: -20, fixed: 22, width: 2, count: 8, rise: 0.5, run: 0.8, color: STAIR });

  bx(boxes, 10, 5, 12, 18, 0.5, 6, DECK2);
  bx(boxes, 26, 5, 16, 8, 0.5, 3, DECK2);
  bx(boxes, 13.3, 0, 14.3, 1.4, 5, 1.4, PILLAR);
  bx(boxes, 23.3, 0, 14.3, 1.4, 5, 1.4, PILLAR);
  bx(boxes, 10, 5.5, 12, 18, 0.06, 0.25, DECK2, AMBER);

  bx(boxes, -40, 0, -0.15, 80, 0.06, 0.3, GROUND, GREEN);
  bx(boxes, -40, 0, 3, 80, 0.06, 0.25, GROUND, AMBER);

  bx(boxes, -30, 0, 8, 3, 1, 0.6, BARR);
  bx(boxes, 28, 0, -2, 3, 1, 0.6, BARR);
  bx(boxes, -36, 0, -12, 0.6, 1, 3, BARR);
  bx(boxes, 18, 0, 18, 3, 1, 0.6, BARR);
  bx(boxes, -14, 0, -20, 3, 1, 0.6, BARR);
  bx(boxes, 36, 0, 10, 0.6, 1, 3, BARR);
  bx(boxes, 30, 0, 20, 2, 2, 2, CRATE);
  bx(boxes, -34, 0, 18, 2, 2, 2, CRATE);
  bx(boxes, -20, 0, -12, 2, 2, 2, CRATE2);
  bx(boxes, 8, 0, -22, 2, 2, 2, CRATE);
  bx(boxes, -36, 0, 12, 2, 2, 2, CRATE);
  bx(boxes, 20, 0, -12, 2, 2, 2, CRATE2);
  bx(boxes, -8, 0, 18, 2, 2, 2, CRATE);
  bx(boxes, 28, 0, 24, 2, 2, 2, CRATE);

  const nodes = [
    [-36, 0, -24], [-18, 0, -24], [2, 0, -24], [18, 0, -24], [38, 0, -24],
    [38, 0, -6], [38, 0, 16],
    [20, 0, 24], [0, 0, 24], [-20, 0, 24], [-38, 0, 24],
    [-38, 0, 2], [-38, 0, -16],
    [-16, 0, 0], [16, 0, 0], [0, 0, -16], [0, 0, 16],
    [-24, 0, -8], [24, 0, 6], [-26, 0, -15],
    [0, 5.5, 0], [-6, 5.5, -4], [6, 5.5, -4], [6, 5.5, 5],
    [-24, 0, 9.2], [-19.23, 1.5, 9.2], [-14.83, 3.5, 9.2], [-10.43, 5.5, 9.2],
    [24, 0, 9.2], [19.27, 1.5, 9.2], [14.87, 3.5, 9.2], [10.47, 5.5, 9.2],
    [23, 0, -22], [23, 2, -17.18], [23, 4, -13.98], [30, 4, -15],
  ];
  const links = [
    [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 8], [8, 9],
    [9, 10], [10, 11], [11, 12], [12, 0],
    [1, 17], [17, 19], [19, 12], [2, 15], [3, 32], [13, 11], [13, 17], [15, 17],
    [13, 14], [14, 15], [14, 18], [18, 28], [13, 24],
    [8, 16], [13, 16], [14, 16],
    [27, 21], [21, 20], [20, 22], [20, 23], [22, 23], [31, 23],
    [24, 25], [25, 26], [26, 27],
    [28, 29], [29, 30], [30, 31],
    [32, 33], [33, 34], [34, 35],
  ];

  return {
    id: 'overpass', name: 'OVERPASS',
    spawns: spawns([[-36, -24], [36, -24], [-36, 24], [34, 22], [0, -25], [0, 24], [-24, 14], [32, 14]].map(([x, z]) => [x, 0, z])),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// CANALWORKS: canal district. A teal canal trench splits the map N-S;
// timber bridges (deck top 0.75, 3-step ramps) carry both towpaths across.
// NW warehouse, NE market hall, SE lock tower, SW boathouse.
// Bounds: x in [-34,34], z in [-30,30].
// ---------------------------------------------------------------------------
function buildCanalworks() {
  const boxes = [];
  const GROUND = 0x8d7c64, WALL = 0x96543f, FLOOR = 0x2e4a44, WATER = 0x2a9d8f;
  const COPING = 0xb8a888, BRIDGE = 0xa8875f, BSIDE = 0x8a6a45, STAIRC = 0x7d8a94;
  const WH = 0x7a4a3a, MK = 0x6b7a68, LK = 0x5d6d7e, BH = 0x8a5f43;
  const CRATE = 0xa08b5f, BARREL = 0x7a5a3d, BARREL2 = 0x51606e, SLATE = 0x4e6070;
  const LAMP = 0x2ee6c8, AMBER = 0xffb454;

  bx(boxes, -34, -1, -30, 31, 1, 60, GROUND);
  bx(boxes, 3, -1, -30, 31, 1, 60, GROUND);
  bx(boxes, -3, -2, -30, 6, 0.8, 60, FLOOR);
  bx(boxes, -3, -1.2, -30, 6, 0.25, 60, WATER);
  bx(boxes, -3.5, 0, -30, 0.5, 0.15, 60, COPING);
  bx(boxes, 3, 0, -30, 0.5, 0.15, 60, COPING);
  perimeter(boxes, -34, 34, -30, 30, 6, WALL);

  bx(boxes, -6, 0.35, -16, 12, 0.4, 4, BRIDGE);
  bx(boxes, -6, 0.75, -16, 12, 0.5, 0.3, BSIDE);
  bx(boxes, -6, 0.75, -12.3, 12, 0.5, 0.3, BSIDE);
  stairs(boxes, { axis: 'x', dir: 1, from: -9, fixed: -15.2, width: 2.4, count: 3, rise: 0.25, run: 1, color: BSIDE });
  stairs(boxes, { axis: 'x', dir: -1, from: 9, fixed: -15.2, width: 2.4, count: 3, rise: 0.25, run: 1, color: BSIDE });
  bx(boxes, -6, 0.35, 13, 12, 0.4, 4, BRIDGE);
  bx(boxes, -6, 0.75, 13, 12, 0.5, 0.3, BSIDE);
  bx(boxes, -6, 0.75, 16.7, 12, 0.5, 0.3, BSIDE);
  stairs(boxes, { axis: 'x', dir: 1, from: -9, fixed: 13.8, width: 2.4, count: 3, rise: 0.25, run: 1, color: BSIDE });
  stairs(boxes, { axis: 'x', dir: -1, from: 9, fixed: 13.8, width: 2.4, count: 3, rise: 0.25, run: 1, color: BSIDE });

  bx(boxes, -30, 0, -26, 16, 5, 12, WH);
  bx(boxes, -28, 5, -24, 2, 1.2, 2, CRATE);
  bx(boxes, -24, 2, -14.15, 3, 1, 0.15, WH, AMBER);
  stairs(boxes, { axis: 'z', dir: -1, from: -14, fixed: -14, width: 2, count: 10, rise: 0.5, run: 0.8, color: STAIRC });

  bx(boxes, 14, 0, -24, 16, 4, 12, MK);
  bx(boxes, 26, 4, -20, 2, 1.2, 2, CRATE);
  bx(boxes, 18, 1.5, -12.15, 3, 1, 0.15, MK, LAMP);
  stairs(boxes, { axis: 'z', dir: 1, from: -24, fixed: 12, width: 2, count: 8, rise: 0.5, run: 0.8, color: STAIRC });

  bx(boxes, 16, 0, 14, 12, 7, 12, LK);
  bx(boxes, 24, 7, 22, 2, 1.5, 2, SLATE);
  bx(boxes, 20, 3, 14.15, 3, 1, 0.15, LK, AMBER);
  stairs(boxes, { axis: 'z', dir: -1, from: 26, fixed: 14, width: 2, count: 14, rise: 0.5, run: 0.75, color: STAIRC });

  bx(boxes, -28, 0, 16, 14, 3, 10, BH);
  bx(boxes, -26, 3, 24, 2, 1.2, 2, CRATE);
  bx(boxes, -20, 1.2, 15.85, 3, 1, 0.15, BH, LAMP);
  stairs(boxes, { axis: 'z', dir: 1, from: 16, fixed: -14, width: 2, count: 6, rise: 0.5, run: 0.8, color: STAIRC });

  bx(boxes, -2, -0.95, -4, 4, 1.15, 10, 0x6e4a35);
  bx(boxes, -1.5, 0.2, 3, 3, 1.2, 2.5, 0x8a7a5f);
  bx(boxes, -0.3, 0.2, 0, 0.6, 2.5, 0.6, BSIDE);
  bx(boxes, -2.5, -0.95, 20, 5, 1.05, 8, 0x51606e);
  bx(boxes, -8.5, 0, 3.5, 1, 5, 1, LK);
  bx(boxes, -8.5, 4.6, 3.9, 7, 0.4, 0.35, LK);
  bx(boxes, -2.2, 2.5, 4, 0.15, 2.1, 0.15, SLATE);
  bx(boxes, -2.7, 1.6, 3.5, 1.1, 0.9, 1.1, CRATE);

  bx(boxes, -4.6, 0, -20, 0.25, 3, 0.25, SLATE);
  bx(boxes, -4.6, 3, -20.15, 0.25, 0.25, 0.55, SLATE, LAMP);
  bx(boxes, -4.6, 0, 8, 0.25, 3, 0.25, SLATE);
  bx(boxes, -4.6, 3, 7.85, 0.25, 0.25, 0.55, SLATE, LAMP);
  bx(boxes, 4.35, 0, -8, 0.25, 3, 0.25, SLATE);
  bx(boxes, 4.35, 3, -8.15, 0.25, 0.25, 0.55, SLATE, LAMP);
  bx(boxes, 4.35, 0, 20, 0.25, 3, 0.25, SLATE);
  bx(boxes, 4.35, 3, 19.85, 0.25, 0.25, 0.55, SLATE, LAMP);

  bx(boxes, -13, 0, -24, 2, 2, 2, CRATE);
  bx(boxes, -28, 0, 0, 2, 2, 2, CRATE);
  bx(boxes, -16, 0, -6, 1, 1.4, 1, BARREL);
  bx(boxes, -20, 0, -12, 2, 2, 2, CRATE);
  bx(boxes, -26, 0, 8, 2, 2, 2, CRATE);
  bx(boxes, 13, 0, -8, 2, 2, 2, CRATE);
  bx(boxes, 13, 0, 18, 2, 2, 2, CRATE);
  bx(boxes, 12, 0, -14, 1, 1.4, 1, BARREL);
  bx(boxes, 13.2, 0, -14.4, 1, 1.4, 1, BARREL2);
  bx(boxes, 18, 0, 10, 2, 2, 2, CRATE);
  bx(boxes, -24, 0, 12, 2, 2, 2, CRATE);
  bx(boxes, 24, 0, 8, 2, 2, 2, CRATE);

  const nodes = [
    [-10.5, 0, -26], [-10.5, 0, -14], [-10.5, 0, -2], [-10.5, 0, 15], [-10.5, 0, 27],
    [9.5, 0, -26], [9.5, 0, -14], [9.5, 0, 2], [9.5, 0, 15], [9.5, 0, 27],
    [-7.48, 0.5, -14], [0, 0.75, -14], [7.52, 0.5, -14],
    [-7.48, 0.5, 15], [0, 0.75, 15], [7.52, 0.5, 15],
    [-24, 0, -8], [-10.5, 0, 21], [-31, 0, -28],
    [24, 0, -6], [11, 0, 26], [20, 0, 28],
    [-13, 0, -11], [-13, 1.5, -16], [-13, 3.5, -19.2], [-13, 5, -21.6], [-22, 5, -20],
    [13, 0, -26], [13, 2, -21.2], [13, 4, -18], [22, 4, -18],
    [15, 0, 28], [15, 2.5, 22.65], [15, 5, 18.9], [15, 7, 15.9], [22, 7, 20],
    [-13, 0, 14], [-13, 1.5, 18], [-13, 3, 20.4], [-21, 3, 21],
  ];
  const links = [
    [0, 1], [1, 2], [2, 3], [3, 17], [17, 4],
    [5, 6], [6, 7], [7, 8], [8, 9],
    [1, 10], [10, 11], [11, 12], [12, 6],
    [3, 13], [13, 14], [14, 15], [15, 8],
    [18, 0], [2, 16], [16, 22], [16, 36], [22, 1], [3, 36],
    [22, 23], [23, 24], [24, 25], [25, 26],
    [27, 28], [28, 29], [29, 30], [27, 5],
    [31, 32], [32, 33], [33, 34], [34, 35], [20, 31],
    [36, 37], [37, 38], [38, 39],
    [7, 19], [19, 8], [9, 20], [20, 21], [9, 21],
  ];

  return {
    id: 'canalworks', name: 'CANALWORKS',
    spawns: spawns([[-31, -28], [14, -27], [-10.5, 27], [13, 27], [-24, -8], [24, -6], [-10.5, 21], [9.5, -26]].map(([x, z]) => [x, 0, z])),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// BREAKWATER: harbour. A water basin splits east/west quays; a railed bridge
// (deck top 0.75, 3-step ramps) is the only crossing. NW lighthouse (top 8),
// NE customs house (top 6) and SE ferry terminal (top 5) climb by west/east-face
// stair flights entered square-on from the top tread. Bounds: x,z in [-36,36]x[-30,30].
// ---------------------------------------------------------------------------
function buildBreakwater() {
  const boxes = [];
  const QUAY = 0x5b6b73;
  const WALL = 0x3d4a52;
  const BASINF = 0x274b52;
  const WATER = 0x177e89;
  const COPING = 0x8fa3ab;
  const BRIDGE = 0x77684c;
  const BRAIL = 0x54655f;
  const STAIR = 0x647984;
  const LIGHT = 0xcbb59a;
  const BEACON = 0x8c3b2e;
  const LAMPHEAD = 0xffd27a;
  const WARE = 0x7a5240;
  const CUST = 0x6b7f8e;
  const TERM = 0x87986a;
  const PIER = 0x9a7a55;
  const PILLAR = 0x5f5348;
  const BOAT = 0x94422e;
  const CABIN = 0xe3dcc8;
  const CRATE = 0xa68a5b;
  const BARREL = 0x4e6e5d;
  const POLE = 0x2e3a42;
  const LAMP = 0xaef2ff;
  const SIGNE = 0xff9e57;

  bx(boxes, -36, -1, -30, 28, 1, 60, QUAY);
  bx(boxes, 20, -1, -30, 16, 1, 60, QUAY);
  bx(boxes, -8, -2, -30, 28, 0.9, 60, BASINF);
  bx(boxes, -8, -1.1, -30, 28, 0.35, 60, WATER);
  bx(boxes, -8.5, 0, -30, 0.5, 0.15, 60, COPING);
  bx(boxes, 19.5, 0, -30, 0.5, 0.15, 60, COPING);
  bx(boxes, -36, 0, -30, 72, 6, 1, WALL);
  bx(boxes, -36, 0, 29, 72, 6, 1, WALL);
  bx(boxes, -36, 0, -30, 1, 6, 60, WALL);
  bx(boxes, 35, 0, -30, 1, 6, 60, WALL);
  bx(boxes, -9, 0.35, -10.4, 29.6, 0.4, 4.8, BRIDGE);
  bx(boxes, -9, 0.75, -10.4, 29.6, 0.5, 0.25, BRAIL);
  bx(boxes, -9, 0.75, -6, 29.6, 0.5, 0.25, BRAIL);
  stairs(boxes, { axis: 'x', dir: 1, from: -11, fixed: -9.2, width: 2.4, count: 3, rise: 0.25, run: 1, color: BRAIL });
  stairs(boxes, { axis: 'x', dir: -1, from: 22.6, fixed: -9.2, width: 2.4, count: 3, rise: 0.25, run: 1, color: BRAIL });
  bx(boxes, -32, 0, -26, 10, 8, 10, LIGHT);
  bx(boxes, -28, 8, -24, 2, 1.2, 2, BEACON);
  bx(boxes, -28, 9.2, -24, 2.4, 0.25, 2.4, BEACON, LAMPHEAD);
  bx(boxes, -22.15, 3, -21, 0.15, 1.2, 3, LIGHT, SIGNE);
  stairs(boxes, { axis: 'z', dir: -1, from: -4, fixed: -28, width: 2, count: 16, rise: 0.5, run: 0.75, color: STAIR });
  bx(boxes, -28, 7.5, -17, 2, 0.5, 2.2, LIGHT);
  bx(boxes, -34, 0, 14, 12, 4, 14, WARE);
  bx(boxes, -32, 4, 24, 2, 1.2, 2, CRATE);
  bx(boxes, -24, 2, 13.85, 3, 1, 0.15, WARE, SIGNE);
  bx(boxes, 24, 0, -26, 10, 6, 12, CUST);
  bx(boxes, 30, 6, -22, 2, 1, 2, POLE);
  stairs(boxes, { axis: 'z', dir: 1, from: -28, fixed: 22.4, width: 1.6, count: 12, rise: 0.5, run: 0.75, color: STAIR });
  bx(boxes, 22, 0, 16, 10, 5, 10, TERM);
  bx(boxes, 30, 5, 18, 2, 1.2, 2, CRATE);
  stairs(boxes, { axis: 'z', dir: 1, from: 12, fixed: 20.4, width: 1.6, count: 10, rise: 0.5, run: 0.9, color: STAIR });
  bx(boxes, 2, -0.75, 6, 10, 1.5, 4, BOAT);
  bx(boxes, 8, 0.75, 7, 3, 1.5, 2, CABIN);
  bx(boxes, 4, 0.75, 7.8, 0.3, 4, 0.3, POLE);
  bx(boxes, -26, 0, 2, 2, 2, 2, CRATE);
  bx(boxes, -20, 0, -16, 2, 2, 2, CRATE);
  bx(boxes, -14, 0, 16, 2, 2, 2, CRATE);
  bx(boxes, -9.5, 0, -16, 1, 1.4, 1, BARREL);
  bx(boxes, 26, 0, -2, 2, 2, 2, CRATE);
  bx(boxes, 24, 0, -14, 2, 2, 2, CRATE);
  bx(boxes, -30, 0, -24, 0.25, 3, 0.25, POLE);
  bx(boxes, -30.15, 3, -24.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -16, 0, 12, 0.25, 3, 0.25, POLE);
  bx(boxes, -16.15, 3, 11.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 28, 0, -20, 0.25, 3, 0.25, POLE);
  bx(boxes, 27.85, 3, -20.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 34.5, 0, 4, 0.25, 3, 0.25, POLE);
  bx(boxes, 34.35, 3, 3.85, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-33, 0, -27.5],  // nw
    [-24, 0, -28],  // nLane
    [-12, 0, -20],  // wQuayN
    [-12, 0, -8.2],  // bridgeW
    [-27, 0, -3.2],  // lhApp
    [-18, 0, 6],  // wMid
    [-18, 0, 20],  // wLane
    [-18, 0, 27],  // swLane
    [-12, 0, 24],  // wQuayS
    [24, 0, -8.2],  // bridgeE
    [21, 0, -20],  // eQuayN
    [21, 0, -28],  // eNorth
    [23.2, 0, -28.8],  // cuApp
    [30, 0, -28],  // neCorner
    [33, 0, -8],  // eLane
    [26, 0, 8],  // eMid
    [34, 0, 28],  // eQuayS
    [34, 0, 18],  // seLane
    [21.2, 0, 11.2],  // teApp
    [-10.48, 0.25, -8],  // rampW0
    [-8.48, 0.75, -8],  // rampWTop
    [-6, 0.75, -8.2],  // deckW
    [6, 0.75, -8.2],  // deckM
    [20.12, 0.75, -8],  // rampETop
    [22.12, 0.25, -8],  // rampE0
    [-27, 2, -6.605],  // lh3
    [-27, 4, -9.605],  // lh7
    [-27, 6, -12.605],  // lh11
    [-27, 8, -15.605],  // lhTop
    [-27, 8, -18],  // lhRoof
    [23.2, 1.5, -26.105],  // cu2
    [23.2, 3.5, -23.105],  // cu6
    [23.2, 5.5, -20.105],  // cu10
    [23.2, 6, -19.355],  // cuTop
    [29, 6, -19.355],  // cuRoof
    [21.2, 1.5, 14.27],  // te2
    [21.2, 3.5, 17.87],  // te6
    [21.2, 5, 20.57],  // teTop
    [27, 5, 20.57],  // teRoof
  ];
  const links = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 4],
    [4, 5],
    [5, 6],
    [6, 7],
    [7, 8],
    [3, 19],
    [19, 20],
    [20, 21],
    [21, 22],
    [22, 23],
    [23, 24],
    [24, 9],
    [9, 10],
    [10, 11],
    [11, 12],
    [12, 13],
    [9, 14],
    [14, 15],
    [15, 17],
    [17, 16],
    [15, 18],
    [4, 25],
    [25, 26],
    [26, 27],
    [27, 28],
    [28, 29],
    [12, 30],
    [30, 31],
    [31, 32],
    [32, 33],
    [33, 34],
    [18, 35],
    [35, 36],
    [36, 37],
    [37, 38],
  ];

  return {
    id: 'breakwater', name: 'BREAKWATER',
    spawns: spawns([[-33, -27.5], [30, -28], [-12, 24], [34, 28], [-12, -8.2], [24, -8.2], [-18, 6], [26, 8]].map(([x, z]) => [x, 0, z])),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// SKYDECK: rooftop district. Four towers (tops 9 / 6 / 6) and a SE sky deck
// (top 5 on pillars) over one slab; each roof is reached by a flight running
// parallel to its tower face, entered square-on from the top tread.
// Bounds: x,z in [-38,38]x[-30,30].
// ---------------------------------------------------------------------------
function buildSkydeck() {
  const boxes = [];
  const SLAB = 0x4b5a73;
  const WALL = 0x33415e;
  const TOWERW = 0x5c6e8f;
  const TOWERC = 0x6a7fa3;
  const TOWERE = 0x546a8a;
  const DECK = 0x7e93b5;
  const PILLAR = 0x647da0;
  const STAIR = 0x8ba6c4;
  const CRATE = 0xb39366;
  const VENT = 0x758fb2;
  const POLE = 0x2f3e57;
  const LAMP = 0x38bdf8;
  const AMBERE = 0xf59e0b;

  bx(boxes, -38, -1, -30, 76, 1, 60, SLAB);
  bx(boxes, -38, 0, -30, 76, 6, 1, WALL);
  bx(boxes, -38, 0, 29, 76, 6, 1, WALL);
  bx(boxes, -38, 0, -30, 1, 6, 60, WALL);
  bx(boxes, 37, 0, -30, 1, 6, 60, WALL);
  bx(boxes, -34, 0, -26, 14, 9, 12, TOWERW);
  bx(boxes, -32, 9, -24, 2, 1.2, 2, CRATE);
  bx(boxes, -28, 9, -16, 2.5, 1, 2, VENT);
  bx(boxes, -19.85, 4, -20, 0.15, 1.2, 4, TOWERW, LAMP);
  stairs(boxes, { axis: 'z', dir: -1, from: -3.1, fixed: -20, width: 2, count: 18, rise: 0.5, run: 0.7, color: STAIR });
  bx(boxes, -8, 0, -20, 26, 6, 14, TOWERC);
  bx(boxes, -4, 6, -18, 2, 1.2, 2, CRATE);
  bx(boxes, 6, 6, -18, 2.5, 1, 2, VENT);
  bx(boxes, 2, 2, -5.85, 4, 1, 0.15, TOWERC, AMBERE);
  stairs(boxes, { axis: 'x', dir: 1, from: 7.85, fixed: -6, width: 2.4, count: 12, rise: 0.5, run: 0.85, color: STAIR });
  bx(boxes, 16.8, 5.5, -7.2, 2.6, 0.5, 3.6, DECK);
  bx(boxes, 20, 0, -24, 14, 6, 12, TOWERE);
  bx(boxes, 22, 6, -14, 2, 1.2, 2, CRATE);
  stairs(boxes, { axis: 'z', dir: -1, from: -14.6, fixed: 34, width: 2, count: 12, rise: 0.5, run: 0.8, color: STAIR });
  bx(boxes, 14, 4.5, 10, 20, 0.5, 12, DECK);
  bx(boxes, 15, 0, 11, 1.2, 4.5, 1.2, PILLAR);
  bx(boxes, 32, 0, 11, 1.2, 4.5, 1.2, PILLAR);
  bx(boxes, 15, 0, 20.6, 1.2, 4.5, 1.2, PILLAR);
  bx(boxes, 32, 0, 20.6, 1.2, 4.5, 1.2, PILLAR);
  bx(boxes, 28, 5, 12, 2, 1.2, 2, CRATE);
  stairs(boxes, { axis: 'x', dir: -1, from: 23.3, fixed: 22, width: 2.4, count: 10, rise: 0.5, run: 0.85, color: STAIR });
  bx(boxes, -33, 0, 22, 2, 2, 2, CRATE);
  bx(boxes, -16, 0, 20, 2, 2, 2, CRATE);
  bx(boxes, 24, 0, -28, 2, 2, 2, CRATE);
  bx(boxes, 30, 0, 26, 2, 2, 2, CRATE);
  bx(boxes, -24, 0, -27, 2, 2, 2, CRATE);
  bx(boxes, -34, 0, 4, 2, 2, 2, CRATE);
  bx(boxes, 12, 0, 24, 2, 2, 2, CRATE);
  bx(boxes, -28, 0, -6, 2, 2, 2, CRATE);
  bx(boxes, -12, 0, 14, 1, 1.4, 1, VENT);
  bx(boxes, 18, 0, -28.5, 1, 1.4, 1, VENT);
  bx(boxes, 32, 0, 28, 1, 1.4, 1, VENT);
  bx(boxes, -36, 0, 20, 0.25, 3, 0.25, POLE);
  bx(boxes, -36.15, 3, 19.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 34, 0, -28, 0.25, 3, 0.25, POLE);
  bx(boxes, 33.85, 3, -28.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 8, 0, 26, 0.25, 3, 0.25, POLE);
  bx(boxes, 7.85, 3, 25.85, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-36, 0, -28],  // nw
    [-19, 0, -28],  // nW
    [0, 0, -26],  // nM
    [36, 0, -26],  // nE
    [36, 0, 0],  // eMid
    [36, 0, 24],  // seDeck
    [20, 0, 27],  // sE
    [0, 0, 27],  // sM
    [-24, 0, 27],  // sW
    [-36, 0, 8],  // wMid
    [-36, 0, -8],  // sw
    [-14, 0, -8],  // cW
    [4, 0, 4],  // cM
    [24, 0, 4],  // cE
    [-19, 0, 4],  // wAppS
    [-19, 0, -2],  // wApp
    [7, 0, -4.8],  // cApp
    [35, 0, -13.6],  // eApp
    [25, 0, 23.2],  // pApp
    [-24, 0, 10],  // midW
    [-10, 0, 18],  // midS
    [-19, 1.5, -4.83],  // W2
    [-19, 4, -8.33],  // W7
    [-19, 6.5, -11.83],  // W12
    [-19, 9, -15.33],  // Wtop
    [9.995, 1.5, -4.8],  // C2
    [13.395, 3.5, -4.8],  // C6
    [17.645, 6, -4.8],  // Ctop
    [35, 1.5, -16.58],  // E2
    [35, 3.5, -19.78],  // E6
    [35, 6, -23.78],  // Etop
    [22.895, 0.5, 23.2],  // P0
    [21.195, 1.5, 23.2],  // P2
    [17.795, 3.5, 23.2],  // P6
    [15.245, 5, 23.2],  // Ptop
    [-24, 9, -15.33],  // wRoof
    [16, 6, -9],  // cRoof
    [31, 6, -23.78],  // eRoof
    [15.245, 5, 19],  // pRoof
  ];
  const links = [
    [0, 1],
    [1, 2],
    [2, 3],
    [4, 5],
    [5, 6],
    [6, 7],
    [7, 8],
    [8, 9],
    [9, 10],
    [10, 0],
    [1, 11],
    [11, 14],
    [14, 15],
    [14, 19],
    [19, 8],
    [19, 20],
    [20, 7],
    [20, 12],
    [11, 12],
    [12, 16],
    [12, 13],
    [13, 4],
    [13, 17],
    [6, 18],
    [5, 18],
    [15, 21],
    [21, 22],
    [22, 23],
    [23, 24],
    [24, 35],
    [16, 25],
    [25, 26],
    [26, 27],
    [27, 36],
    [17, 28],
    [28, 29],
    [29, 30],
    [30, 37],
    [18, 31],
    [31, 32],
    [32, 33],
    [33, 34],
    [34, 38],
  ];

  return {
    id: 'skydeck', name: 'SKYDECK',
    spawns: spawns([[-36, 8], [36, -26], [36, 24], [-24, 27], [0, 27], [36, 0], [-19, -2], [24, 4]].map(([x, z]) => [x, 0, z])),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// REDMESA: desert canyon. Four flat-top mesas (tops 6 / 4.5 / 7.5 / 3) ring a
// central saddle of twin spires (top 1.5); every roof is reached by a flight
// running along its outer face, entered square-on from the top tread.
// Bounds: x,z in [-36,36]x[-30,30].
// ---------------------------------------------------------------------------
function buildRedmesa() {
  const boxes = [];
  const SAND = 0xc2a06e;
  const WALL = 0x8a6248;
  const MESAA = 0xb57e52;
  const MESAB = 0xa66a44;
  const MESAC = 0xc08a5e;
  const MESAD = 0x9a6248;
  const STAIR = 0xd0aa76;
  const SPIRE = 0x7a5a48;
  const ROCK = 0x6e563f;
  const CRATE = 0x8f7a52;
  const BARREL = 0x5d6e4e;
  const POLE = 0x3a3230;
  const LAMP = 0xffc46b;
  const SIGNE = 0xff8a5c;

  bx(boxes, -36, -1, -30, 72, 1, 60, SAND);
  bx(boxes, -36, 0, -30, 72, 6, 1, WALL);
  bx(boxes, -36, 0, 29, 72, 6, 1, WALL);
  bx(boxes, -36, 0, -30, 1, 6, 60, WALL);
  bx(boxes, 35, 0, -30, 1, 6, 60, WALL);
  bx(boxes, -24, 0, -28, 16, 6, 14, MESAA);
  bx(boxes, -14, 6, -24, 2, 1.2, 2, CRATE);
  bx(boxes, -16, 2, -14.15, 3, 1, 0.15, MESAA, SIGNE);
  stairs(boxes, { axis: 'z', dir: -1, from: -4, fixed: -26, width: 2, count: 12, rise: 0.5, run: 1.2, color: STAIR });
  bx(boxes, 20, 0, -26, 14, 4.5, 12, MESAB);
  bx(boxes, 30, 4.5, -22, 2, 1, 2, CRATE);
  bx(boxes, 24, 1.5, -14.15, 3, 1, 0.15, MESAB, SIGNE);
  stairs(boxes, { axis: 'z', dir: -1, from: -4, fixed: 32.8, width: 2, count: 9, rise: 0.5, run: 1.4, color: STAIR });
  bx(boxes, 16, 0, 14, 16, 7.5, 12, MESAC);
  bx(boxes, 28, 7.5, 22, 2, 1.5, 2, ROCK);
  bx(boxes, 15.85, 3, 18, 0.15, 1.2, 3, MESAC, LAMP);
  stairs(boxes, { axis: 'x', dir: 1, from: 6, fixed: 26, width: 2, count: 15, rise: 0.5, run: 0.85, color: STAIR });
  bx(boxes, -28, 0, 16, 14, 3, 10, MESAD);
  bx(boxes, -24, 3, 22, 2, 1, 2, CRATE);
  stairs(boxes, { axis: 'x', dir: -1, from: -11, fixed: 26, width: 2, count: 6, rise: 0.5, run: 1, color: STAIR });
  bx(boxes, -8, 0, -3, 6, 1.5, 6, SPIRE);
  bx(boxes, 2, 0, -3, 6, 1.5, 6, SPIRE);
  bx(boxes, -7, 1.5, 1.5, 1.5, 0.8, 1.5, ROCK);
  bx(boxes, 6, 1.5, 1.5, 1.5, 0.8, 1.5, ROCK);
  stairs(boxes, { axis: 'x', dir: 1, from: -11, fixed: -1.2, width: 2.4, count: 3, rise: 0.5, run: 1.2, color: STAIR });
  stairs(boxes, { axis: 'x', dir: 1, from: -1.6, fixed: -1.2, width: 2.4, count: 3, rise: 0.5, run: 1.4, color: STAIR });
  bx(boxes, -30, 0, -18, 2, 2, 2, CRATE);
  bx(boxes, -31, 0, 5, 2, 2, 2, CRATE);
  bx(boxes, 12, 0, 24, 2, 2, 2, CRATE);
  bx(boxes, -12, 0, 22, 2, 2, 2, CRATE);
  bx(boxes, -30, 0, 12, 1.5, 1.5, 1.5, ROCK);
  bx(boxes, 24, 0, 6, 1.5, 1.5, 1.5, ROCK);
  bx(boxes, 6, 0, -20, 1.5, 1.5, 1.5, ROCK);
  bx(boxes, -6, 0, 22, 1.5, 1.5, 1.5, ROCK);
  bx(boxes, -28, 0, -8, 1, 1.4, 1, BARREL);
  bx(boxes, 14, 0, -16, 1, 1.4, 1, BARREL);
  bx(boxes, -30, 0, -24, 0.25, 3, 0.25, POLE);
  bx(boxes, -30.15, 3, -24.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 30, 0, -28.7, 0.25, 3, 0.25, POLE);
  bx(boxes, 29.85, 3, -28.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -20, 0, 27, 0.25, 3, 0.25, POLE);
  bx(boxes, -20.15, 3, 26.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 32.8, 0, 24, 0.25, 3, 0.25, POLE);
  bx(boxes, 32.65, 3, 23.85, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-34, 0, -28],  // gNW
    [-32, 0, -2],  // gW
    [-32, 0, 28],  // gSWc
    [-9, 0, 28.7],  // gSWapp
    [0, 0, 27],  // gSMid
    [4, 0, 28.5],  // gSEapp
    [34, 0, 28],  // gSEc
    [34, 0, 10],  // gE
    [33.5, 0, -3],  // gNEapp
    [19, 0, -28],  // gNE
    [0, 0, -28.7],  // gNMid
    [-25, 0, -2],  // gNWapp
    [-10, 0, -6],  // detN
    [0, 0, -5],  // sadN
    [0, 0, 5],  // sadS
    [-12.5, 0, 0],  // westApp
    [-25, 0.5, -4.58],  // NW0
    [-25, 3.5, -11.78],  // NW6
    [-25, 6, -17.78],  // NW11
    [33.8, 0.5, -4.68],  // NE0
    [33.8, 3, -11.68],  // NE5
    [33.8, 4.5, -15.88],  // NE8
    [6.445, 0.5, 27],  // SE0
    [10.695, 3, 27],  // SE5
    [14.945, 5.5, 27],  // SE10
    [18.345, 7.5, 27],  // SE14
    [-11.48, 0.5, 27],  // SW0
    [-16.48, 3, 27],  // SW5
    [-10.38, 0.5, 0],  // sadW0
    [-7.98, 1.5, 0],  // sadW2
    [-0.88, 0.5, 0],  // sadE0
    [1.92, 1.5, 0],  // sadE2
    [-20, 6, -17.78],  // roofNW
    [30, 4.5, -15.88],  // roofNE
    [18.5, 7.5, 25],  // roofSE
    [-16.5, 3, 24],  // roofSW
    [-24, 3, 20],  // roofSW2
    [-5, 1.5, -1],  // roofSpW
    [5, 1.5, -1],  // roofSpE
  ];
  const links = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 4],
    [4, 5],
    [5, 6],
    [6, 7],
    [7, 8],
    [8, 10],
    [10, 9],
    [10, 0],
    [1, 11],
    [11, 15],
    [15, 12],
    [12, 13],
    [13, 10],
    [13, 30],
    [14, 30],
    [14, 4],
    [15, 28],
    [11, 16],
    [16, 17],
    [17, 18],
    [18, 32],
    [8, 19],
    [19, 20],
    [20, 21],
    [21, 33],
    [5, 22],
    [22, 23],
    [23, 24],
    [24, 25],
    [25, 34],
    [3, 26],
    [26, 27],
    [27, 35],
    [35, 36],
    [28, 29],
    [29, 37],
    [30, 31],
    [31, 38],
  ];

  return {
    id: 'redmesa', name: 'REDMESA',
    spawns: spawns([[-34, -28], [19, -28], [-32, 28], [34, 28], [33.5, -3], [-25, -2], [0, 27], [34, 10]].map(([x, z]) => [x, 0, z])),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// QUARRY: terraced extraction pit. A continuous haul floor carries two
// warehouses (tops 6), a NW weighbridge block (top 4.5) and a NE crusher
// (top 3), each climbed by a flight parallel to its face; a raised causeway
// (top 2) on twin flights bridges the dark pit slab on the centre line.
// Bounds: x,z in [-38,38]x[-32,32].
// ---------------------------------------------------------------------------
function buildQuarry() {
  const boxes = [];
  const GROUND = 0x6e6252, WALL = 0x3a332a, PIT = 0x2e2a24, CREST = 0x8a7a62;
  const WH1 = 0x7d7060, WH2 = 0x857763, WHNW = 0x746758, CRUSH = 0x6a5f4f;
  const STAIR = 0x97855f, PROP = 0x5f5546, PROP2 = 0x6f6452, METAL = 0x7c7668;
  const POLE = 0x3c3830, LAMP = 0xffe9a8, SIGN = 0xffb84d;

  bx(boxes, -38, -1, -32, 76, 1, 64, GROUND);
  perimeter(boxes, -38, 38, -32, 32, 5, WALL);
  bx(boxes, -24, -0.5, -20, 44, 0.54, 8, PIT);
  bx(boxes, -10, 0, -19, 20, 2, 6, CREST);
  bx(boxes, -30, 0, 16, 12, 6, 12, WH1);
  bx(boxes, 20, 0, 16, 12, 6, 12, WH2);
  bx(boxes, -28, 0, -28, 11, 4.5, 11, WHNW);
  bx(boxes, 24, 0, -26, 10, 3, 10, CRUSH);
  stairs(boxes, { axis: 'x', dir: 1, from: -10, fixed: -13.75, width: 2, count: 4, rise: 0.5, run: 0.75, color: STAIR });
  stairs(boxes, { axis: 'x', dir: -1, from: 10, fixed: -13.75, width: 2, count: 4, rise: 0.5, run: 0.75, color: STAIR });
  stairs(boxes, { axis: 'z', dir: -1, from: 28, fixed: -31.6, width: 2, count: 12, rise: 0.5, run: 0.75, color: STAIR });
  stairs(boxes, { axis: 'z', dir: 1, from: 16, fixed: 31.6, width: 2, count: 12, rise: 0.5, run: 0.75, color: STAIR });
  stairs(boxes, { axis: 'z', dir: 1, from: -28, fixed: -17.6, width: 2, count: 9, rise: 0.5, run: 0.75, color: STAIR });
  stairs(boxes, { axis: 'z', dir: -1, from: -16, fixed: 22.4, width: 2, count: 6, rise: 0.5, run: 0.75, color: STAIR });
  bx(boxes, -8, 0, 22, 2, 2, 2, PROP);
  bx(boxes, -5, 0, 24, 2, 1.5, 2, PROP2);
  bx(boxes, 6, 0, 23, 2, 2, 2, PROP);
  bx(boxes, -14, 0, 20, 5, 1.2, 3, METAL);
  bx(boxes, -13, 1.2, 20.5, 2, 1.8, 2, PROP2);
  bx(boxes, -9, 1.8, 21, 3.2, 0.6, 0.8, METAL);
  bx(boxes, -6, 0, 21.2, 1.2, 1.4, 1.4, PROP);
  bx(boxes, -20, 0, -6, 3, 1, 3, PROP2);
  bx(boxes, -19, 0, -8, 2, 2, 2, PROP);
  bx(boxes, -30, 0, -2, 2, 1.5, 2, PROP);
  bx(boxes, -16, 0, -10.5, 4, 1, 0.5, PROP2);
  bx(boxes, -2, 0, -10.5, 4, 1, 0.5, PROP2);
  bx(boxes, 10, 0, -10.5, 4, 1, 0.5, PROP2);
  bx(boxes, -34.5, 0, -20, 0.25, 3, 0.25, POLE);
  bx(boxes, -34.65, 3, -20.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 34.5, 0, -20, 0.25, 3, 0.25, POLE);
  bx(boxes, 34.35, 3, -20.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 34.5, 0, 20, 0.25, 3, 0.25, POLE);
  bx(boxes, 34.35, 3, 19.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -34.5, 0, 20, 0.25, 3, 0.25, POLE);
  bx(boxes, -34.65, 3, 19.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -24, 2, 15.8, 3, 1, 0.15, WH1, SIGN);
  bx(boxes, 24, 2, 15.8, 3, 1, 0.15, WH2, SIGN);
  bx(boxes, -24, 1.5, -16.8, 3, 1, 0.15, WHNW, SIGN);
  bx(boxes, -27, 6, 23, 2, 1.5, 2, PROP);
  bx(boxes, 28, 6, 24, 2, 1.5, 2, PROP);
  bx(boxes, 29, 3, -20, 1.2, 1.4, 1.2, PROP);
  bx(boxes, -27, 4.5, -27, 1.8, 1.4, 1.8, PROP);

  const nodes = [
    [-33, 0, -29.5],  // NW
    [-16.6, 0, -29],  // NW app
    [35, 0, -29.5],  // NE
    [35, 0, 10],  // E
    [35, 0, 29.5],  // SE
    [0, 0, 29.5],  // S
    [-33, 0, 29.5],  // SW
    [-33, 0, 10],  // W
    [-30.6, 0, 29],  // SW warehouse app
    [-9.625, 0, -10.2],  // crest W app
    [9, 0, -10.2],  // crest E app
    [-9.625, 0, 8],  // mid
    [32.6, 0, 15],  // SE warehouse app
    [23.4, 0, -14.5],  // crusher app
    [-9.625, 0.5, -12.75],  // crest W tread 0
    [-8.125, 1.5, -12.75],  // crest W tread 2
    [-7.375, 2, -12.75],  // crest W tread 3
    [-7.375, 2, -15],  // crest west
    [7.375, 2, -15],  // crest east
    [7.375, 2, -12.75],  // crest E tread 3
    [8.125, 1.5, -12.75],  // crest E tread 1
    [9.625, 0.5, -12.75],  // crest E tread 0
    [-30.6, 1.5, 26.125],  // SWH tread 2
    [-30.6, 4.5, 21.625],  // SWH tread 8
    [-30.6, 6, 19.375],  // SWH tread 11
    [-21, 6, 22],  // SW roof
    [32.6, 1.5, 17.875],  // SEH tread 2
    [32.6, 4.5, 22.375],  // SEH tread 8
    [32.6, 6, 24.625],  // SEH tread 11
    [23, 6, 22],  // SE roof
    [-16.6, 1.5, -26.125],  // NWH tread 2
    [-16.6, 4.5, -21.625],  // NWH tread 8
    [-24, 4.5, -24],  // NW roof
    [23.4, 1, -17.125],  // crush tread 1
    [23.4, 2, -18.625],  // crush tread 3
    [23.4, 3, -20.125],  // crush tread 5
    [31, 3, -22],  // crusher roof
  ];
  const links = [
    [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 0],
    [6, 8], [8, 5], [7, 11], [9, 11], [11, 10], [11, 5], [10, 3],
    [3, 12], [3, 13],
    [9, 14], [14, 15], [15, 16], [16, 17], [17, 18], [18, 19], [19, 20], [20, 21], [21, 10],
    [8, 22], [22, 23], [23, 24], [24, 25],
    [12, 26], [26, 27], [27, 28], [28, 29],
    [1, 30], [30, 31], [31, 32],
    [13, 33], [33, 34], [34, 35], [35, 36],
  ];

  return {
    id: 'quarry', name: 'QUARRY',
    spawns: spawns([[-33, 0, -29.5], [35, 0, -29.5], [35, 0, 29.5], [-33, 0, 29.5], [-33, 0, 10], [0, 0, 29.5], [35, 0, 10], [9, 0, -10.2]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// SOLAR: photovoltaic farm. Four tilted panel fields (west/east long rows,
// north/south short rows) around a centre avenue; a central inverter house
// (top 4) and a NE control tower (top 7) climb by face-parallel flights.
// Bounds: x,z in [-36,36]x[-30,30].
// ---------------------------------------------------------------------------
function buildSolar() {
  const boxes = [];
  const GROUND = 0x5c6650, WALL = 0x2f3a30, PANEL = 0x1d4e89, FRAME = 0x3d454c;
  const BLDG = 0x8a8f7a, TOWER = 0x9aa08c, STAIR = 0x6d7466, PROP = 0x4c5548;
  const POLE = 0x2e352e, LAMP = 0xd8ffa8, SIGN = 0xa3e635, BEACON = 0xff5a4d;

  bx(boxes, -36, -1, -30, 72, 1, 60, GROUND);
  perimeter(boxes, -36, 36, -30, 30, 5, WALL);
  for (const z of [-22, -14, -6, 2, 10, 18]) {
    bx(boxes, -29, 1.2, z, 4.5, 0.25, 3.2, PANEL);
    bx(boxes, -28.6, 0, z + 0.5, 0.3, 1.2, 0.3, FRAME);
    bx(boxes, -25.2, 0, z + 0.5, 0.3, 1.2, 0.3, FRAME);
  }
  for (const z of [-6, 2, 10, 18]) {
    bx(boxes, 21, 1.2, z, 4.5, 0.25, 3.2, PANEL);
    bx(boxes, 21.6, 0, z + 0.5, 0.3, 1.2, 0.3, FRAME);
    bx(boxes, 24.8, 0, z + 0.5, 0.3, 1.2, 0.3, FRAME);
  }
  for (const x of [-12, -5, 2, 9]) {
    bx(boxes, x, 1.2, -25, 3.4, 0.25, 2.6, PANEL);
    bx(boxes, x + 0.5, 0, -24.6, 0.3, 1.2, 0.3, FRAME);
    bx(boxes, x + 2.6, 0, -24.6, 0.3, 1.2, 0.3, FRAME);
  }
  for (const x of [-12, -5, 2, 9]) {
    bx(boxes, x, 1.2, 21, 3.4, 0.25, 2.6, PANEL);
    bx(boxes, x + 0.5, 0, 21.5, 0.3, 1.2, 0.3, FRAME);
    bx(boxes, x + 2.6, 0, 21.5, 0.3, 1.2, 0.3, FRAME);
  }
  bx(boxes, -14, 0, -6, 8, 4, 8, BLDG);
  stairs(boxes, { axis: 'z', dir: 1, from: -6, fixed: -6.4, width: 2, count: 8, rise: 0.5, run: 0.75, color: STAIR });
  bx(boxes, 22, 0, -25, 8, 7, 11, TOWER);
  stairs(boxes, { axis: 'z', dir: 1, from: -25, fixed: 29.6, width: 2, count: 14, rise: 0.5, run: 0.75, color: STAIR });
  bx(boxes, 26, 7, -21, 1.5, 1.2, 1.5, FRAME);
  bx(boxes, 26.15, 8.2, -20.85, 1.2, 0.25, 1.2, FRAME, BEACON);
  bx(boxes, 26, 0, 18, 4, 2.5, 3, PROP);
  bx(boxes, 27, 0, 22, 3, 2, 2.4, FRAME);
  bx(boxes, -28, 0, 22, 6, 3, 3, PROP);
  bx(boxes, -16, 0, 8, 1.5, 1.5, 1.5, FRAME);
  bx(boxes, -14.15, 2, -4, 0.15, 1.2, 3, BLDG, SIGN);
  bx(boxes, -34, 0, -28, 0.25, 3, 0.25, POLE);
  bx(boxes, -34.15, 3, -28.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 34, 0, -28, 0.25, 3, 0.25, POLE);
  bx(boxes, 33.85, 3, -28.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 34, 0, 28, 0.25, 3, 0.25, POLE);
  bx(boxes, 33.85, 3, 27.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -34, 0, 28, 0.25, 3, 0.25, POLE);
  bx(boxes, -34.15, 3, 27.85, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-33, 0, -27],  // NW
    [0, 0, -27.5],  // N mid
    [33, 0, -27],  // NE
    [33, 0, 0],  // E
    [33, 0, 27.5],  // SE
    [0, 0, 27.5],  // S mid
    [-33, 0, 27.5],  // SW
    [-33, 0, 0],  // W
    [-18, 0, -8],  // west route
    [-4.2, 0, -7],  // inverter app
    [0, 0, 0],  // centre
    [0.2, 0, -23.7],  // north gap
    [0.2, 0, 25.5],  // south gap
    [30.6, 0, -25.5],  // tower app
    [-5.4, 1, -4.875],  // inverter tread 1
    [-5.4, 2, -3.375],  // inverter tread 3
    [-5.4, 3, -1.875],  // inverter tread 5
    [-5.4, 4, -0.375],  // inverter tread 7
    [-8, 4, -0.375],  // inverter roof
    [-12, 4, -3],  // inverter roof 2
    [30.6, 1.5, -23.125],  // tower tread 2
    [30.6, 3, -20.875],  // tower tread 5
    [30.6, 4.5, -18.625],  // tower tread 8
    [30.6, 6, -16.375],  // tower tread 11
    [30.6, 7, -14.875],  // tower tread 13
    [27, 7, -14.875],  // tower roof
    [25, 7, -20],  // tower roof 2
    [-33, 0, -10],  // west detour
  ];
  const links = [
    [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 0],
    [7, 27], [27, 8], [8, 9], [9, 10], [10, 11], [11, 1], [10, 12], [12, 5], [12, 6], [10, 3],
    [1, 13], [13, 2], [13, 20],
    [9, 14], [14, 15], [15, 16], [16, 17], [17, 18], [18, 19],
    [20, 21], [21, 22], [22, 23], [23, 24], [24, 25], [25, 26],
  ];

  return {
    id: 'solar', name: 'SOLAR',
    spawns: spawns([[-33, 0, -27], [33, 0, -27], [33, 0, 27.5], [-33, 0, 27.5], [-33, 0, 0], [33, 0, 0], [0, 0, -27.5], [0, 0, 0]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// GRAIN: harvest farm. Three galvanized silos (tops 10 / 7.5 / 5, stepped
// caps offset clear of the climbing faces; silo A by a two-flight caged
// stair with a mid landing) and a SE barn (top 4.5) over one tan floor.
// Bounds: x,z in [-34,34]x[-30,30].
// ---------------------------------------------------------------------------
function buildGrain() {
  const boxes = [];
  const GROUND = 0x8a7f63, WALL = 0x4a4234, SILO = 0x9aa3a8;
  const CAP = 0x7e8894, CAP2 = 0x8b95a0, BARN = 0x8a4a3a, RIDGE = 0x6e3a2e;
  const STAIR = 0x7d7668, PROP = 0x6b5f46, HAY = 0xc2a75a, METAL = 0x5f6a72;
  const DARK = 0x3c4249, SIGN = 0xffcf5a, POLE = 0x3a3f45, LAMP = 0xffe9a8;

  bx(boxes, -34, -1, -30, 68, 1, 60, GROUND);
  perimeter(boxes, -34, 34, -30, 30, 5, WALL);
  bx(boxes, -22, 0, -18, 7, 10, 7, SILO);
  bx(boxes, -22.5, 10, -18.5, 5, 0.8, 5, CAP);
  bx(boxes, -21.5, 10.8, -17.5, 3.5, 0.8, 3.5, CAP2);
  stairs(boxes, { axis: 'z', dir: 1, from: -18, fixed: -23.4, width: 2, count: 9, rise: 0.5, run: 0.75, color: STAIR });
  bx(boxes, -23.4, 4, -11.25, 2, 0.5, 3, STAIR);
  stairs(boxes, { axis: 'x', dir: 1, from: -22.8, fixed: -11.9, width: 2, count: 12, rise: 0.5, run: 0.6, base: 4, color: STAIR });
  bx(boxes, 18, 0, -20, 6, 7.5, 6, SILO);
  bx(boxes, 20, 7.5, -20.5, 4.5, 0.7, 7, CAP);
  bx(boxes, 21, 8.2, -19, 3, 0.7, 4, CAP2);
  stairs(boxes, { axis: 'z', dir: -1, from: -14, fixed: 16.4, width: 2, count: 15, rise: 0.5, run: 0.4, color: STAIR });
  bx(boxes, -26, 0, 14, 6, 5, 6, SILO);
  bx(boxes, -26.5, 5, 13.5, 3, 0.7, 3, CAP);
  bx(boxes, -25.5, 5.7, 14.5, 1.8, 0.6, 1.8, CAP2);
  stairs(boxes, { axis: 'z', dir: 1, from: 14, fixed: -20.4, width: 2, count: 10, rise: 0.5, run: 0.6, color: STAIR });
  bx(boxes, -2, 0, 16, 14, 4.5, 9, BARN);
  bx(boxes, 2, 4.5, 21, 6, 0.8, 2, RIDGE);
  stairs(boxes, { axis: 'z', dir: -1, from: 25, fixed: -3.4, width: 2, count: 9, rise: 0.5, run: 0.75, color: STAIR });
  for (const [x, z] of [[-8, -22], [6, -18], [14, 8], [-14, 22]]) {
    bx(boxes, x, 0, z, 1.6, 1.2, 1.6, HAY);
  }
  bx(boxes, -6, 0, 12, 3.5, 1.6, 2, METAL);
  bx(boxes, -5.5, 1.6, 12.4, 1.8, 1.6, 1.6, PROP);
  bx(boxes, -6.2, 0, 11.6, 0.8, 0.8, 0.4, DARK);
  bx(boxes, 1, 2, 25.1, 4, 1.2, 0.15, BARN, SIGN);
  bx(boxes, -14.8, 6, -16, 0.15, 2, 3, SILO, SIGN);
  bx(boxes, -32, 0, -28, 0.25, 3, 0.25, POLE);
  bx(boxes, -32.15, 3, -28.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 32, 0, -28, 0.25, 3, 0.25, POLE);
  bx(boxes, 31.85, 3, -28.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 32, 0, 28, 0.25, 3, 0.25, POLE);
  bx(boxes, 31.85, 3, 27.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -32, 0, 28, 0.25, 3, 0.25, POLE);
  bx(boxes, -32.15, 3, 27.85, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-31, 0, -26],  // NW
    [0, 0, -26],  // N
    [31, 0, -26],  // NE
    [31, 0, 0],  // E
    [31, 0, 26],  // SE
    [0, 0, 26.5],  // S
    [-31, 0, 26],  // SW
    [-31, 0, 2],  // W
    [0, 0, 2],  // centre
    [-22.4, 0, -19],  // silo A app
    [17.4, 0, -13],  // silo B app
    [-19.4, 0, 13],  // silo C app
    [-2.4, 0, 26],  // barn app
    [-22.4, 1.5, -16.125],  // A flight1 tread 2
    [-22.4, 2.5, -14.625],  // A flight1 tread 4
    [-22.4, 3.5, -13.125],  // A flight1 tread 6
    [-22.4, 4.5, -11.625],  // A flight1 tread 8
    [-22.4, 4.5, -9.75],  // A landing
    [-21.3, 5.5, -10.9],  // A flight2 tread 2
    [-19.5, 7, -10.9],  // A flight2 tread 5
    [-17.7, 8.5, -10.9],  // A flight2 tread 8
    [-15.9, 10, -10.9],  // A flight2 tread 11
    [-17, 10, -13],  // A roof
    [17.4, 1.5, -15],  // B tread 2
    [17.4, 3, -16.2],  // B tread 5
    [17.4, 4.5, -17.4],  // B tread 8
    [17.4, 6, -18.6],  // B tread 11
    [17.4, 7.5, -19.8],  // B tread 14
    [19, 7.5, -19.8],  // B roof
    [19.2, 7.5, -16.5],  // B roof 2
    [-19.4, 1.5, 15.5],  // C tread 2
    [-19.4, 3, 17.3],  // C tread 5
    [-19.4, 4.5, 19.1],  // C tread 8
    [-19.4, 5, 19.7],  // C tread 9
    [-21.5, 5, 19.7],  // C roof
    [-2.4, 1.5, 23.125],  // barn tread 2
    [-2.4, 3, 20.875],  // barn tread 5
    [-2.4, 4.5, 18.625],  // barn tread 8
    [-0.5, 4.5, 18.625],  // barn roof
    [8, 4.5, 20],  // barn roof 2
  ];
  const links = [
    [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 0],
    [7, 8], [8, 1], [8, 3], [1, 9], [8, 10], [3, 10], [8, 11], [7, 11],
    [6, 12], [12, 5],
    [9, 13], [13, 14], [14, 15], [15, 16], [16, 17], [17, 18], [18, 19], [19, 20], [20, 21], [21, 22],
    [10, 23], [23, 24], [24, 25], [25, 26], [26, 27], [27, 28], [28, 29],
    [11, 30], [30, 31], [31, 32], [32, 33], [33, 34],
    [12, 35], [35, 36], [36, 37], [37, 38], [38, 39],
  ];

  return {
    id: 'grain', name: 'GRAIN',
    spawns: spawns([[-31, 0, -26], [31, 0, -26], [31, 0, 26], [-31, 0, 26], [-31, 0, 2], [31, 0, 0], [-19.4, 0, 13], [-2.4, 0, 26]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// BASTION: fortress courtyard. A loop corridor between the outer curtain
// (perimeter) and an inner wall rectangle with four gates, corner turrets
// (tops 4.5) at the courtyard corners, and a raised keep (top 6) on the
// north side reached by a south-face stair. Bounds: x in [-35,35], z in [-31,31].
// ---------------------------------------------------------------------------
function buildBastion() {
  const boxes = [];
  const GROUND = 0xa79a7d, WALL = 0x6f675a, INNER = 0x7d7466, KEEP = 0x9c927c;
  const TURRET = 0x948a74, STAIR = 0xb0a386, CRATE = 0x8a6f4d, POLE = 0x4a4438;
  const LAMP = 0xffc46b, SIGN = 0xff9f43;

  bx(boxes, -35, -1, -31, 70, 1, 62, GROUND);
  perimeter(boxes, -35, 35, -31, 31, 6, WALL);
  // Inner wall rectangle (courtyard) with gates: N x 10..16, S x -14..-10 and 10..14,
  // W z -6..-2, E z 6..10.
  bx(boxes, -28, 0, -21, 8, 4.5, 1, INNER);
  bx(boxes, -16, 0, -21, 26, 4.5, 1, INNER);
  bx(boxes, 16, 0, -21, 12, 4.5, 1, INNER);
  bx(boxes, -28, 0, 20, 14, 4.5, 1, INNER);
  bx(boxes, -10, 0, 20, 20, 4.5, 1, INNER);
  bx(boxes, 14, 0, 20, 14, 4.5, 1, INNER);
  bx(boxes, -28, 0, -20, 1, 4.5, 14, INNER);
  bx(boxes, -28, 0, -2, 1, 4.5, 22, INNER);
  bx(boxes, 27, 0, -20, 1, 4.5, 26, INNER);
  bx(boxes, 27, 0, 10, 1, 4.5, 10, INNER);
  // Keep (north, top 6) + south-face stair + roof watchtower.
  bx(boxes, -10, 0, -19, 14, 6, 10, KEEP);
  stairs(boxes, { axis: 'z', dir: -1, from: 0, fixed: -4, width: 2, count: 12, rise: 0.5, run: 0.75, color: STAIR });
  bx(boxes, -9, 6, -17, 3, 2, 3, KEEP);
  bx(boxes, -9.3, 8, -17.3, 3.6, 0.4, 3.6, KEEP, SIGN);
  bx(boxes, -8, 2, -8.85, 6, 1.2, 0.15, KEEP, SIGN);
  // Corner turrets (tops 4.5) with courtyard-face stairs and roof blocks.
  bx(boxes, -27, 0, -19, 6, 4.5, 6, TURRET);
  bx(boxes, 21, 0, -19, 6, 4.5, 6, TURRET);
  bx(boxes, -27, 0, 13, 6, 4.5, 6, TURRET);
  bx(boxes, 21, 0, 13, 6, 4.5, 6, TURRET);
  bx(boxes, -26.5, 4.5, -18.5, 2, 1, 2, TURRET);
  bx(boxes, 25, 4.5, -18.5, 2, 1, 2, TURRET);
  bx(boxes, -26.5, 4.5, 17.5, 2, 1, 2, TURRET);
  bx(boxes, 25, 4.5, 17.5, 2, 1, 2, TURRET);
  stairs(boxes, { axis: 'x', dir: -1, from: -15.44, fixed: -16.5, width: 2, count: 9, rise: 0.5, run: 0.7, color: STAIR });
  stairs(boxes, { axis: 'x', dir: 1, from: 14.66, fixed: -16.5, width: 2, count: 9, rise: 0.5, run: 0.7, color: STAIR });
  stairs(boxes, { axis: 'x', dir: -1, from: -15.44, fixed: 14.5, width: 2, count: 9, rise: 0.5, run: 0.7, color: STAIR });
  stairs(boxes, { axis: 'x', dir: 1, from: 14.66, fixed: 14.5, width: 2, count: 9, rise: 0.5, run: 0.7, color: STAIR });
  // Barracks block (SE courtyard cover) + crate stacks + corner lamps.
  bx(boxes, 12, 0, 2, 10, 3, 6, INNER);
  bx(boxes, -24, 0, 4, 2, 1.5, 2, CRATE);
  bx(boxes, -23.8, 1.5, 4.2, 1.6, 1.2, 1.6, CRATE);
  bx(boxes, 20, 0, -6, 2, 1.5, 2, CRATE);
  bx(boxes, -8, 0, 10, 2, 1.5, 2, CRATE);
  bx(boxes, 18, 0, 18, 2, 1.5, 2, CRATE);
  bx(boxes, -33, 0, -28, 0.25, 3, 0.25, POLE);
  bx(boxes, -33.15, 3, -28.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 33, 0, -28, 0.25, 3, 0.25, POLE);
  bx(boxes, 32.85, 3, -28.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 33, 0, 28, 0.25, 3, 0.25, POLE);
  bx(boxes, 32.85, 3, 27.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -33, 0, 28, 0.25, 3, 0.25, POLE);
  bx(boxes, -33.15, 3, 27.85, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-31.5, 0, -25.5],  // NW corridor
    [13, 0, -25.5],  // N corridor
    [31.5, 0, -25.5],  // NE corridor
    [31.5, 0, 0],  // E corridor
    [31.5, 0, 25.5],  // SE corridor
    [0, 0, 25.5],  // S corridor
    [-31.5, 0, 25.5],  // SW corridor
    [-31.5, 0, 0],  // W corridor
    [13, 0, -20.5],  // N gate
    [0, 0, 6],  // centre
    [13, 0, -15.5],  // NE turret foot
    [-27.5, 0, -4],  // W gate
    [27.5, 0, 8],  // E gate
    [-12, 0, 20.5],  // S gate W
    [12, 0, 20.5],  // S gate E
    [-3, 0, 2],  // keep foot
    [-3, 1, -1.125],  // keep tread 2
    [-3, 2.5, -3.375],  // keep tread 5
    [-3, 4, -5.625],  // keep tread 8
    [-3, 5.5, -7.875],  // keep tread 11
    [-3, 6, -8.625],  // keep tread 12
    [-3, 6, -11],  // keep roof
    [1, 6, -16],  // keep roof 2
    [-14, 0, -15.5],  // NW turret foot
    [-17.17, 1.5, -15.5],  // NW tread 3
    [-21.37, 4.5, -15.5],  // NW tread 9
    [-24, 4.5, -16],  // NW roof
    [16.43, 1.5, -15.5],  // NE tread 3
    [20.63, 4.5, -15.5],  // NE tread 9
    [24, 4.5, -16],  // NE roof
    [-14, 0, 15.5],  // SW turret foot
    [-17.17, 1.5, 15.5],  // SW tread 3
    [-21.37, 4.5, 15.5],  // SW tread 9
    [-24, 4.5, 16],  // SW roof
    [13, 0, 15.5],  // SE turret foot
    [16.43, 1.5, 15.5],  // SE tread 3
    [20.63, 4.5, 15.5],  // SE tread 9
    [24, 4.5, 16],  // SE roof
    [-18, 0, 8],  // court SW
    [0, 0, 14],  // south court
  ];
  const links = [
    [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 0],
    [1, 8], [8, 9], [8, 10], [9, 10], [9, 15], [9, 38], [9, 39],
    [10, 27], [27, 28], [28, 29],
    [11, 7], [11, 23], [11, 38], [23, 24], [24, 25], [25, 26], [23, 38],
    [12, 3],
    [13, 6], [13, 39], [14, 4], [14, 39], [39, 34],
    [34, 35], [35, 36], [36, 37],
    [30, 31], [31, 32], [32, 33], [38, 30],
    [15, 16], [16, 17], [17, 18], [18, 19], [19, 20], [20, 21], [21, 22],
  ];

  return {
    id: 'bastion', name: 'BASTION',
    spawns: spawns([[-31.5, 0, -25.5], [31.5, 0, -25.5], [31.5, 0, 25.5], [-31.5, 0, 25.5], [13, 0, -25.5], [0, 0, 25.5], [-31.5, 0, 0], [31.5, 0, 0]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// TIDEMARK: harbor. Three E-W pier decks (top 1.2, z = -16/0/16) in two
// segments split by a stepped cross-aisle at x -18..-14, end ramps at both
// ends, warehouses on the north quay, container stacks on the lanes between
// piers, and a crane tower (top 6) with a south-side stair and jib over the
// north lane. Bounds: x in [-37,37], z in [-29,29].
// ---------------------------------------------------------------------------
function buildTidemark() {
  const boxes = [];
  const GROUND = 0x5e7a7a, WALL = 0x33484e, DECK = 0x8a6f52, DECK2 = 0x96795a;
  const WH = 0x7a8894, CRANE = 0xd97b3f, STAIR = 0xa88a68;
  const C1 = 0x3f7fbf, C2 = 0xc25a3a, C3 = 0x4f9a6a, C4 = 0xbfa03f;
  const POLE = 0x2e3d42, LAMP = 0x9fe8ff, SIGN = 0xffd166;

  bx(boxes, -37, -1, -29, 74, 1, 58, GROUND);
  perimeter(boxes, -37, 37, -29, 29, 4, WALL);
  for (const z of [-16, 0, 16]) {
    bx(boxes, -31, 0, z - 2, 13, 1.2, 4, DECK);
    bx(boxes, -14, 0, z - 2, 46, 1.2, 4, DECK2);
    stairs(boxes, { axis: 'x', dir: 1, from: -33, fixed: z - 1, width: 2, count: 2, rise: 0.6, run: 1.0, color: STAIR });
    stairs(boxes, { axis: 'x', dir: -1, from: 33, fixed: z - 1, width: 2, count: 2, rise: 0.6, run: 1.0, color: STAIR });
    stairs(boxes, { axis: 'x', dir: 1, from: -18, fixed: z - 1, width: 2, count: 2, rise: 0.6, run: 2.0, color: STAIR });
  }
  bx(boxes, -32, 0, -26, 12, 5, 6, WH);
  bx(boxes, 20, 0, -26, 10, 5, 6, WH);
  bx(boxes, -32, 2.6, -20.15, 6, 1.2, 0.15, WH, SIGN);
  bx(boxes, 16, 0, -12, 5, 6, 5, CRANE);
  stairs(boxes, { axis: 'x', dir: 1, from: 8, fixed: -6.8, width: 2, count: 12, rise: 0.5, run: 0.65, color: STAIR });
  bx(boxes, 6, 6.5, -10.2, 20, 0.7, 1.6, CRANE);
  bx(boxes, 12, 6, -11, 3, 1.5, 2, CRANE);
  bx(boxes, 15.4, 5.5, -7.5, 1.2, 0.5, 3.4, CRANE);
  bx(boxes, -26, 0, -12.5, 2.4, 1.2, 2.4, C1);
  bx(boxes, -25.8, 1.2, -12.3, 2.0, 1.2, 2.0, C2);
  bx(boxes, 27, 0, -11, 2.4, 1.2, 2.4, C3);
  bx(boxes, -24, 0, 11, 2.4, 1.2, 2.4, C4);
  bx(boxes, -23.8, 1.2, 11.2, 2.0, 1.2, 2.0, C1);
  bx(boxes, 24, 0, 11, 2.4, 1.2, 2.4, C2);
  bx(boxes, -28, 0, 6, 1, 0.8, 1, WH);
  bx(boxes, 28, 0, -6, 1, 0.8, 1, WH);
  bx(boxes, -6, 0, -10.5, 2.4, 1.2, 2.4, C3);
  bx(boxes, 14, 0, 8, 2.4, 1.2, 2.4, C1);
  bx(boxes, 26, 0, -8, 2.4, 1.2, 2.4, C4);
  bx(boxes, -26, 0, 8, 2.4, 1.2, 2.4, C2);
  bx(boxes, 4, 0, -22, 2.4, 1.2, 2.4, C2);
  bx(boxes, -12, 0, 22, 2.4, 1.2, 2.4, C3);
  bx(boxes, 20, 0, 22, 2.4, 1.2, 2.4, C2);
  bx(boxes, 20.2, 1.2, 22.2, 2.0, 1.2, 2.0, C4);
  bx(boxes, -35, 0, -27, 0.25, 3, 0.25, POLE);
  bx(boxes, -35.15, 3, -27.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 35, 0, -27, 0.25, 3, 0.25, POLE);
  bx(boxes, 34.85, 3, -27.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 35, 0, 27, 0.25, 3, 0.25, POLE);
  bx(boxes, 34.85, 3, 26.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -35, 0, 27, 0.25, 3, 0.25, POLE);
  bx(boxes, -35.15, 3, 26.85, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-34, 0, -27.5],  // NW
    [0, 0, -27.5],  // N
    [34, 0, -27.5],  // NE
    [34, 0, 0],  // E
    [34, 0, 27.5],  // SE
    [0, 0, 27.5],  // S
    [-34, 0, 27.5],  // SW
    [-34, 0, 0],  // W
    [-32.48, 0.6, -16],  // N pier W tread 1
    [-31.48, 1.2, -16],  // N pier W top
    [-18.45, 1.2, -16],  // N pier W edge
    [-16.98, 0.6, -16],  // N gap tread 1
    [-14.98, 1.2, -16],  // N gap top
    [31.52, 1.2, -16],  // N pier E top
    [32.52, 0.6, -16],  // N pier E tread 1
    [-32.48, 0.6, 0],  // C pier W tread 1
    [-31.48, 1.2, 0],  // C pier W top
    [-18.45, 1.2, 0],  // C pier W edge
    [-16.98, 0.6, 0],  // C gap tread 1
    [-14.98, 1.2, 0],  // C gap top
    [31.52, 1.2, 0],  // C pier E top
    [32.52, 0.6, 0],  // C pier E tread 1
    [-32.48, 0.6, 16],  // S pier W tread 1
    [-31.48, 1.2, 16],  // S pier W top
    [-18.45, 1.2, 16],  // S pier W edge
    [-16.98, 0.6, 16],  // S gap tread 1
    [-14.98, 1.2, 16],  // S gap top
    [31.52, 1.2, 16],  // S pier E top
    [32.52, 0.6, 16],  // S pier E tread 1
    [-16, 0, -8],  // lane N connector
    [-16, 0, 8],  // lane S connector
    [6, 0, -5.8],  // crane foot
    [9.625, 1.5, -5.8],  // crane tread 3
    [12.225, 3.5, -5.8],  // crane tread 7
    [14.825, 5.5, -5.8],  // crane tread 11
    [15.475, 6, -5.8],  // crane tread 12
    [16.2, 6, -5.8],  // crane slab
    [16.2, 6, -4.8],  // crane roof
    [-32, 0, -8],  // west lane
    [32, 0, -8],  // east lane
  ];
  const links = [
    [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 0],
    [0, 8], [8, 9], [9, 10], [10, 11], [11, 12], [12, 13], [13, 14], [14, 2],
    [7, 15], [15, 16], [16, 17], [17, 18], [18, 19], [19, 20], [20, 21], [21, 3],
    [6, 22], [22, 23], [23, 24], [24, 25], [25, 26], [26, 27], [27, 28], [28, 4],
    [11, 29], [18, 30], [25, 30],
    [29, 31], [31, 32], [32, 33], [33, 34], [34, 35], [35, 36], [36, 37],
    [29, 38], [38, 0], [38, 7], [38, 8],
    [39, 2], [39, 3], [39, 21],
  ];

  return {
    id: 'tidemark', name: 'TIDEMARK',
    spawns: spawns([[-34, 0, -26], [34, 0, -26], [34, 0, 26], [-34, 0, 26], [-34, 0, 0], [34, 0, 0], [0, 0, -26], [0, 0, 26]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// HIGHFIELD: open ground. A west terrace (top 1.5) with N/S face stairs, a
// NE mound (top 2.5) with a west-face stair, a central ridge (top 1) with
// side steps, an office block (top 4, south-face stair), a water tower
// (top 7, south-side stair), barn/shed cover, fences and hay bales.
// Bounds: x in [-33,33], z in [-32,32].
// ---------------------------------------------------------------------------
function buildHighfield() {
  const boxes = [];
  const GROUND = 0x7d9a55, WALL = 0x4a5d3a, TER = 0x8aa862, MOUND = 0x93b06b;
  const OFFICE = 0xb8b0a0, TOWER = 0x8a8f94, BARN = 0xa84a3a, STAIR = 0xa9b48a;
  const HAY = 0xd9b95c, FENCE = 0x6e5a44, POLE = 0x3a4432, LAMP = 0xffd98a, SIGN = 0xffb84d;

  bx(boxes, -33, -1, -32, 66, 1, 64, GROUND);
  perimeter(boxes, -33, 33, -32, 32, 5, WALL);
  bx(boxes, -33, 0, -32, 14, 1.5, 64, TER);
  stairs(boxes, { axis: 'x', dir: -1, from: -16.3, fixed: -13, width: 2, count: 3, rise: 0.5, run: 0.9, color: STAIR });
  stairs(boxes, { axis: 'x', dir: -1, from: -16.3, fixed: 11, width: 2, count: 3, rise: 0.5, run: 0.9, color: STAIR });
  bx(boxes, -28, 1.5, 18, 4, 2.5, 4, BARN);
  bx(boxes, 20, 0, -16, 13, 2.5, 20, MOUND);
  stairs(boxes, { axis: 'x', dir: 1, from: 16, fixed: -8, width: 2, count: 5, rise: 0.5, run: 0.8, color: STAIR });
  bx(boxes, -2, 0, -20, 10, 4, 8, OFFICE);
  stairs(boxes, { axis: 'z', dir: -1, from: -6, fixed: -1, width: 2, count: 8, rise: 0.5, run: 0.75, color: STAIR });
  bx(boxes, -1, 2, -11.85, 4, 1.2, 0.15, OFFICE, SIGN);
  bx(boxes, 10, 0, -18, 3, 5, 3, TOWER);
  bx(boxes, 9.7, 5, -18.3, 3.6, 0.6, 3.6, TOWER);
  bx(boxes, -18, 0, 14, 9, 3, 7, BARN);
  bx(boxes, 16, 0, 22, 11, 3.5, 7, BARN);
  bx(boxes, 10, 0, -24, 5, 3, 5, OFFICE);
  bx(boxes, -6, 0, -2, 12, 1, 8, TER);
  bx(boxes, -7.2, 0, 1, 1.8, 0.5, 2, STAIR);
  bx(boxes, 5.2, 0, 1, 1.8, 0.5, 2, STAIR);
  bx(boxes, 14, 0, 12, 6, 7, 6, TOWER);
  stairs(boxes, { axis: 'x', dir: 1, from: 6, fixed: 18.5, width: 2, count: 14, rise: 0.5, run: 0.6, color: STAIR });
  bx(boxes, 14, 6.5, 17.8, 2.2, 0.5, 3.6, TOWER);
  bx(boxes, -12, 0, -22, 0.4, 6, 0.4, TOWER);
  bx(boxes, -8, 0, -22, 0.4, 6, 0.4, TOWER);
  bx(boxes, -11.5, 6, -22.4, 3.5, 2, 0.8, TOWER);
  bx(boxes, -20, 0, 27.5, 12, 1.1, 0.8, FENCE);
  bx(boxes, 31.5, 0, -24, 0.8, 1.1, 10, FENCE);
  for (const [x, z] of [[12, 16], [-14, 24], [22, 20], [-26, -20], [26, 24], [-10, -16]]) {
    bx(boxes, x, 0, z, 1.6, 1.2, 1.6, HAY);
  }
  bx(boxes, 13, 0, 24, 2, 1.5, 2, FENCE);
  bx(boxes, -31, 0, -30, 0.25, 3, 0.25, POLE);
  bx(boxes, -31.15, 3, -30.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 31, 0, -30, 0.25, 3, 0.25, POLE);
  bx(boxes, 30.85, 3, -30.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 31, 0, 30, 0.25, 3, 0.25, POLE);
  bx(boxes, 30.85, 3, 29.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -31, 0, 30, 0.25, 3, 0.25, POLE);
  bx(boxes, -31.15, 3, 29.85, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-30, 1.5, -28],  // NW terrace
    [0, 0, -29],  // N
    [30, 0, -29],  // NE
    [30, 0, 10],  // E
    [30, 0, 29],  // SE
    [0, 0, 29],  // S
    [-30, 1.5, 28],  // SW terrace
    [-30, 1.5, 0],  // W terrace
    [-24, 1.5, -12],  // terrace N interior
    [-18.53, 1.5, -12],  // stair N top
    [-17.63, 1, -12],  // stair N mid
    [-15.5, 0, -12],  // stair N foot
    [-24, 1.5, 12],  // terrace S interior
    [-18.53, 1.5, 12],  // stair S top
    [-17.63, 1, 12],  // stair S mid
    [-15.5, 0, 12],  // stair S foot
    [17.2, 1, -7],  // mound tread 2
    [18.8, 2, -7],  // mound tread 4
    [19.6, 2.5, -7],  // mound tread 5
    [24, 2.5, -7],  // mound top
    [15, 0, -7],  // mound foot
    [0, 1.5, -7.86],  // office tread 3
    [0, 3, -10.11],  // office tread 6
    [0, 4, -11.61],  // office tread 8
    [3, 4, -16],  // office roof
    [0, 0, -4],  // office foot
    [-12, 0, 0],  // centre W
    [12, 0, 0],  // centre E
    [-6.6, 0.5, 2],  // ridge W step
    [0, 1, 2],  // ridge top
    [6.6, 0.5, 2],  // ridge E step
    [4, 0, 19.5],  // tower foot
    [8.1, 2, 19.5],  // tower tread 4
    [11.1, 4.5, 19.5],  // tower tread 9
    [13.5, 6.5, 19.5],  // tower tread 13
    [14.1, 7, 19.5],  // tower tread 14
    [17, 7, 15],  // tower roof
    [-5.9, 1, 2],  // ridge W edge
    [5.9, 1, 2],  // ridge E edge
    [21, 0, 30.5],  // south lane
  ];
  const links = [
    [0, 8], [8, 7], [7, 12], [7, 6],
    [8, 9], [9, 10], [10, 11], [11, 1], [11, 26],
    [12, 13], [13, 14], [14, 15], [15, 26],
    [1, 2], [3, 4], [4, 39], [39, 5], [5, 31],
    [26, 28], [28, 37], [37, 29], [29, 38], [38, 30], [30, 27],
    [25, 21], [21, 22], [22, 23], [23, 24], [25, 20],
    [27, 20], [20, 16], [16, 17], [17, 18], [18, 19], [3, 27],
    [31, 27], [31, 32], [32, 33], [33, 34], [34, 35], [35, 36],
  ];

  return {
    id: 'highfield', name: 'HIGHFIELD',
    spawns: spawns([[-30, 1.5, -28], [30, 0, -29], [30, 0, 29], [-30, 1.5, 28], [-30, 1.5, 0], [0, 0, -29], [30, 0, 10], [-12, 0, 0]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// ASHENVALE: ash-flat gully. A sunken trench (floor top 0.12) runs north-south
// west of centre with wall gaps at its south end, a ruined tower (top 5) in the
// NW with an east-face stair, a ruined chimney (top 4) in the SE with a west-face
// stair, and a raised ridge (top 3) along the east side reached by west-face,
// north-end and south-end stairs. Bounds: x in [-36,36], z in [-32,32].
// ---------------------------------------------------------------------------
function buildAshenvale() {
  const boxes = [];
  const GROUND = 0x877d70, WALL = 0x5c5348, RUIN = 0x9a8f7d, RIDGE = 0x776652;
  const RUBBLE = 0xa08b6d, ASHDARK = 0x4e463c, STAIR = 0x8a7a63, CRATE = 0xb09a7a;
  const POLE = 0x3f382e, LAMP = 0xffb35c, EMBER = 0xff7a3c;

  bx(boxes, -36, -1, -32, 72, 1, 64, GROUND);
  perimeter(boxes, -36, 36, -32, 32, 5, WALL);
  // Ruined tower (NW, top 5) + east-face stair + roof caps.
  bx(boxes, -30, 0, -26, 10, 5, 12, RUIN);
  bx(boxes, -29.5, 5, -25.5, 3, 0.8, 3, RUBBLE);
  bx(boxes, -24, 5, -16, 2.5, 1, 2.5, RUBBLE);
  stairs(boxes, { axis: 'z', dir: -1, from: -13, fixed: -19.8, width: 2, count: 10, rise: 0.5, run: 0.75, color: STAIR });
  bx(boxes, -20.55, 4.5, -21.5, 2.75, 0.5, 2.2, RUIN);
  bx(boxes, -20, 2.5, -26, 0.15, 1, 3, RUIN, EMBER);
  // Ruined chimney (SE, top 4) + west-face stair.
  bx(boxes, 10, 0, 18, 4, 4, 8, RUIN);
  bx(boxes, 11.5, 4, 20, 2.8, 0.5, 3, RUBBLE);
  stairs(boxes, { axis: 'z', dir: 1, from: 14, fixed: 7.8, width: 2, count: 8, rise: 0.5, run: 0.7, color: STAIR });
  bx(boxes, 6, 3.5, 18.9, 4.2, 0.5, 2.2, RUIN);
  // Raised east ridge (top 3) + west-face, north-end and south-end stairs.
  bx(boxes, 18, 0, -24, 16, 3, 48, RIDGE);
  stairs(boxes, { axis: 'z', dir: -1, from: 4, fixed: 15.8, width: 2, count: 6, rise: 0.5, run: 0.9, color: STAIR });
  stairs(boxes, { axis: 'z', dir: 1, from: -29.2, fixed: 30, width: 2, count: 6, rise: 0.5, run: 0.9, color: STAIR });
  stairs(boxes, { axis: 'z', dir: -1, from: 29.4, fixed: 24, width: 2, count: 6, rise: 0.5, run: 0.9, color: STAIR });
  bx(boxes, 16.8, 2.5, -2.4, 3.2, 0.5, 2.2, RIDGE);
  bx(boxes, 17.85, 1, -18, 0.15, 0.8, 4, RIDGE, EMBER);
  // Sunken gully floor (top 0.12) + east/west walls with south gap.
  bx(boxes, -11, 0, -24, 6, 0.12, 30, ASHDARK);
  bx(boxes, -5, 0, -24, 1, 1.8, 20, RUIN);
  bx(boxes, -11, 0, 2, 1, 1.8, 18, RUIN);
  // Ruined walls and cover.
  bx(boxes, -16, 0, -20, 1, 3.5, 14, RUIN);
  bx(boxes, -14, 0, -28, 20, 2.5, 1, RUIN);
  bx(boxes, -24, 0, 24, 16, 3, 1, RUIN);
  bx(boxes, -6, 0, -6, 6, 2.2, 5, RUBBLE);
  bx(boxes, -14, 0, 20, 4, 0.3, 3, RUBBLE);
  bx(boxes, -35.4, 0, 8, 1.6, 1.6, 2, CRATE);
  bx(boxes, -35.2, 1.6, 8.2, 1.6, 1.4, 1.6, CRATE);
  bx(boxes, 24, 0, -27, 2, 1.6, 2, CRATE);
  bx(boxes, -28, 0, 10, 2, 1.6, 2, CRATE);
  bx(boxes, 12, 0, 25, 2.5, 1.8, 2, CRATE);
  bx(boxes, -20, 0, 27, 2, 1.6, 2, CRATE);
  bx(boxes, 28, 0, 10, 2, 1.6, 2, CRATE);
  bx(boxes, -35.4, 0, -12, 1.6, 1.6, 2, CRATE);
  bx(boxes, 4, 0, -20, 2, 1.4, 2, CRATE);
  bx(boxes, -12, 0, 14, 2, 1.4, 2, CRATE);
  bx(boxes, 14, 0, -8, 2, 1.4, 2, CRATE);
  bx(boxes, -26, 0, -4, 2, 1.4, 2, CRATE);
  // Ridge-top hash poles with ember caps.
  bx(boxes, 29, 3, -0.3, 0.25, 2.4, 0.25, POLE);
  bx(boxes, 28.85, 5.4, -0.45, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 29.8, 3, -17.3, 0.25, 2.4, 0.25, POLE);
  bx(boxes, 29.65, 5.4, -17.45, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 29.5, 3, 14.8, 0.25, 2.4, 0.25, POLE);
  bx(boxes, 29.35, 5.4, 14.65, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 21, 3, 8.8, 0.25, 2.4, 0.25, POLE);
  bx(boxes, 20.85, 5.4, 8.65, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-33, 0, -29],  // 0 NW
    [0, 0, -29],  // 1 N
    [33, 0, -29],  // 2 NE
    [33, 0, 29],  // 3 SE
    [0, 0, 29],  // 4 S
    [-33, 0, 29],  // 5 SW
    [-33, 0, 0],  // 6 W
    [-18.8, 0, -12.4],  // 7 tower foot
    [-18.8, 2, -15.605],  // 8 tower tread 4
    [-18.8, 4, -18.605],  // 9 tower tread 8
    [-18.8, 5, -20.105],  // 10 tower tread 10
    [-21, 5, -20.3],  // 11 tower landing
    [-27, 5, -17],  // 12 tower roof W
    [8.8, 0, 13.4],  // 13 chimney foot
    [8.8, 2, 16.47],  // 14 chimney tread 4
    [8.8, 4, 19.27],  // 15 chimney tread 8
    [9, 4, 20],  // 16 chimney landing
    [-8, 0.12, -20],  // 17 gully N
    [-8, 0.12, 0],  // 18 gully mid
    [-8, 0.12, 5],  // 19 gully S
    [16.8, 0, 4.6],  // 20 ridge W foot
    [16.8, 1.5, 1.77],  // 21 ridge W tread 3
    [16.8, 3, -0.93],  // 22 ridge W tread 6
    [19, 3, -1.3],  // 23 ridge W landing
    [31, 0, -30.4],  // 24 ridge N foot
    [31, 1.5, -26.93],  // 25 ridge N tread 3
    [31, 3, -24.23],  // 26 ridge N tread 6
    [28, 3, -20],  // 27 ridge top N
    [25, 0, 30.4],  // 28 ridge S foot
    [25, 1.5, 27.17],  // 29 ridge S tread 3
    [25, 3, 24.47],  // 30 ridge S tread 6
    [25, 3, 21],  // 31 ridge top S
    [2, 0, 0],  // 32 centre
    [8, 0, -2],  // 33 mid E
    [-13, 0, -2],  // 34 west lane interior
    [-17, 0, -4],  // 35 ruin SW gap
    [-17, 0, -28],  // 36 north gap
    [12, 0, -27],  // 37 NE gap
  ];
  const links = [
    [0, 1], [1, 2], [2, 24], [4, 5], [5, 6], [6, 0],
    [24, 25], [25, 26], [26, 27], [27, 23], [23, 31], [31, 30], [30, 29], [29, 28], [28, 3], [28, 4],
    [20, 32], [20, 33], [20, 21], [21, 22], [22, 23],
    [7, 8], [8, 9], [9, 10], [10, 11], [11, 12],
    [35, 7], [34, 35], [6, 34], [5, 34],
    [34, 18], [32, 18], [32, 19], [17, 18], [18, 19], [17, 36], [36, 0], [36, 1],
    [32, 33], [32, 37], [37, 1], [37, 24], [32, 13], [32, 4],
    [13, 14], [14, 15], [15, 16],
  ];

  return {
    id: 'ashenvale', name: 'ASHENVALE',
    spawns: spawns([[-33, 0, -29], [33, 0, -29], [33, 0, 29], [-33, 0, 29], [-33, 0, 0], [0, 0, 29], [-18.8, 0, -12.4], [8.8, 0, 13.4]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// CROSSDOCK: perpendicular loading lanes. Four dock platforms (top 1.5) face
// the centre crossroads from W/E/N/S, each with a square-on stair; a raised
// loading perch (top 3) in the NE with a south stair; container stacks line
// the ring lanes. Bounds: x in [-36,36], z in [-30,30].
// ---------------------------------------------------------------------------
function buildCrossdock() {
  const boxes = [];
  const GROUND = 0x9aa0a3, WALL = 0x64707d, DOCK = 0xb5522d, DOTEAL = 0x2e7f86;
  const STAIR = 0xc79a2e, PERCH = 0x7a4a8c, PGREEN = 0x4a7a3a;
  const C1 = 0x2e7f86, C2 = 0xb5522d, C3 = 0xc79a2e, C4 = 0x7a4a8c, C5 = 0x4a7a3a;
  const POLE = 0x39424a, LAMP = 0xffbf69, SIGN = 0xe8e0cc;

  bx(boxes, -36, -1, -30, 72, 1, 60, GROUND);
  perimeter(boxes, -36, 36, -30, 30, 5, WALL);
  // Docks (top 1.5) with square-on stairs.
  bx(boxes, -18, 0, -8, 6, 1.5, 6, DOCK);
  stairs(boxes, { axis: 'x', dir: 1, from: -22, fixed: -6, width: 2, count: 3, rise: 0.5, run: 1.4, color: STAIR });
  bx(boxes, -16, 1.5, -7.5, 2, 1.2, 2, C4);
  bx(boxes, 11, 0, 2, 7, 1.5, 5, DOTEAL);
  stairs(boxes, { axis: 'x', dir: -1, from: 22, fixed: 4, width: 2, count: 3, rise: 0.5, run: 1.4, color: STAIR });
  bx(boxes, 12, 1.5, 2.5, 2, 1.2, 2, C2);
  bx(boxes, -3, 0, -17, 8, 1.5, 5, DOCK);
  stairs(boxes, { axis: 'z', dir: 1, from: -20, fixed: 4, width: 2, count: 3, rise: 0.5, run: 1.4, color: STAIR });
  bx(boxes, -2, 1.5, -15, 2, 1.2, 2, C1);
  bx(boxes, -8, 0, 12, 8, 1.5, 5, DOTEAL);
  stairs(boxes, { axis: 'z', dir: -1, from: 20, fixed: -6, width: 2, count: 3, rise: 0.5, run: 1.4, color: STAIR });
  bx(boxes, -7, 1.5, 13, 2, 1.2, 2, C3);
  // Loading perch (NE, top 3): platform, legs, south stair.
  bx(boxes, 9, 2.5, -22, 8, 0.5, 4.6, PERCH);
  bx(boxes, 9.4, 0, -21.6, 0.4, 2.5, 0.4, PERCH);
  bx(boxes, 16.2, 0, -21.6, 0.4, 2.5, 0.4, PERCH);
  bx(boxes, 9.4, 0, -17.8, 0.4, 2.5, 0.4, PERCH);
  bx(boxes, 16.2, 0, -17.8, 0.4, 2.5, 0.4, PERCH);
  stairs(boxes, { axis: 'z', dir: -1, from: -12.4, fixed: 12, width: 2, count: 6, rise: 0.5, run: 0.9, color: STAIR });
  bx(boxes, 10, 3, -19, 2, 1, 2, PGREEN);
  // Container stacks lining the ring lanes.
  bx(boxes, -28, 0, -14, 6, 2.4, 2.4, C1);
  bx(boxes, -27.8, 2.4, -13.8, 5, 2.2, 2, C2);
  bx(boxes, -28, 0, 10, 6, 2.4, 2.4, C3);
  bx(boxes, -27.8, 2.4, 10.2, 5, 2.2, 2, C4);
  bx(boxes, 26.5, 0, -12, 6, 2.4, 2.4, C5);
  bx(boxes, 26.7, 2.4, -11.8, 5, 2.2, 2, C1);
  bx(boxes, 26.5, 0, 14, 6, 2.4, 2.4, C2);
  bx(boxes, -10, 0, -24, 2.4, 2.4, 6, C4);
  bx(boxes, -9.8, 2.4, -23.8, 2, 2.2, 5, C5);
  bx(boxes, 10, 0, 19.5, 2.4, 2.4, 6, C1);
  bx(boxes, -24, 0, 22, 2.4, 1.8, 2.4, C3);
  bx(boxes, 24, 0, -24, 2.4, 1.8, 2.4, C5);
  bx(boxes, -4, 0, -4, 2.4, 1.6, 2.4, C2);
  bx(boxes, 6, 0, 6, 2.4, 1.6, 2.4, C5);
  // Low lane barriers at the crossroads corners.
  bx(boxes, -12, 0, -12, 6, 1, 1, WALL);
  bx(boxes, 12, 0, 12, 6, 1, 1, WALL);
  bx(boxes, -12, 0, 8, 1, 1, 6, WALL);
  bx(boxes, 14, 0, -8, 1, 1, 6, WALL);
  bx(boxes, -11.85, 1, -12, 6, 0.15, 1, DOCK, SIGN);
  bx(boxes, 12, 1.5, 6.85, 4, 0.9, 0.15, DOTEAL, SIGN);
  bx(boxes, -20, 0, 20, 2.4, 1.8, 2.4, C2);
  bx(boxes, 20, 0, 20, 2.4, 1.8, 2.4, C4);
  bx(boxes, -20, 0, -24, 2.4, 1.8, 2.4, C5);
  bx(boxes, 6, 0, -14, 2, 1.4, 2, C3);
  bx(boxes, -14, 0, -20, 2, 1.4, 2, C1);
  bx(boxes, -14, 0, 14, 2, 1.4, 2, C2);
  bx(boxes, 16, 0, -20, 2, 1.4, 2, C3);
  bx(boxes, 24, 0, 20, 2, 1.4, 2, C1);
  // Corner lamps.
  bx(boxes, -34, 0, -28, 0.25, 3, 0.25, POLE);
  bx(boxes, -34.15, 3, -28.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 34, 0, -28, 0.25, 3, 0.25, POLE);
  bx(boxes, 33.85, 3, -28.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 34, 0, 28, 0.25, 3, 0.25, POLE);
  bx(boxes, 33.85, 3, 27.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -34, 0, 28, 0.25, 3, 0.25, POLE);
  bx(boxes, -34.15, 3, 27.85, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-33, 0, -27],  // 0 NW
    [0, 0, -27],  // 1 N
    [33, 0, -27],  // 2 NE
    [33, 0, 0],  // 3 E
    [33, 0, 27],  // 4 SE
    [0, 0, 27],  // 5 S
    [-33, 0, 27],  // 6 SW
    [-33, 0, 0],  // 7 W
    [-22.8, 0, -5],  // 8 dock A foot
    [-21.28, 0.5, -5],  // 9 dock A tread 1
    [-18.48, 1.5, -5],  // 10 dock A tread 3
    [-13, 1.5, -5],  // 11 dock A top
    [24, 0, 5],  // 12 dock B foot
    [21.32, 0.5, 5],  // 13 dock B tread 1
    [18.52, 1.5, 5],  // 14 dock B tread 3
    [14, 1.5, 5],  // 15 dock B top
    [5, 0, -20.8],  // 16 dock C foot
    [5, 0.5, -19.28],  // 17 dock C tread 1
    [5, 1.5, -16.48],  // 18 dock C tread 3
    [1, 1.5, -14],  // 19 dock C top
    [-5, 0, 20.8],  // 20 dock D foot
    [-5, 0.5, 19.32],  // 21 dock D tread 1
    [-5, 1.5, 16.48],  // 22 dock D tread 3
    [-4, 1.5, 14],  // 23 dock D top
    [13, 0, -11.8],  // 24 perch foot
    [13, 1, -13.73],  // 25 perch tread 2
    [13, 2.5, -16.43],  // 26 perch tread 5
    [13, 3, -17.33],  // 27 perch tread 6
    [13, 3, -19],  // 28 perch top
    [0, 0, 0],  // 29 centre crossroads
    [0, 0, -10],  // 30 lane N
    [2, 0, 10],  // 31 lane S
    [-10, 0, 0],  // 32 lane W
    [10, 0, 0],  // 33 lane E
    [-30, 0, -12],  // 34 dock A approach
  ];
  const links = [
    [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 0],
    [8, 9], [9, 10], [10, 11],
    [12, 13], [13, 14], [14, 15],
    [16, 17], [17, 18], [18, 19],
    [20, 21], [21, 22], [22, 23],
    [24, 25], [25, 26], [26, 27], [27, 28],
    [29, 30], [29, 31], [29, 32], [29, 33],
    [30, 32], [31, 32], [33, 3], [34, 8], [7, 34], [0, 34],
    [1, 16], [1, 24], [3, 12], [5, 20], [5, 31],
  ];

  return {
    id: 'crossdock', name: 'CROSSDOCK',
    spawns: spawns([[-33, 0, -27], [33, 0, -27], [33, 0, 27], [-33, 0, 27], [-33, 0, 0], [33, 0, 0], [-22.8, 0, -5], [-5, 0, 20.8]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// PINECREST: wooded hilltop terraces. A NW terrace (top 1.5) and SW terrace
// (top 1) on the west edge with east-face stairs and step-downs to the west
// lane, a summit block (top 3) north-centre with a south-face stair, two
// cabins with roof stairs (SE cabin roof top 2.5), pine trees, fences and
// rocks. Bounds: x in [-34,34], z in [-31,31].
// ---------------------------------------------------------------------------
function buildPinecrest() {
  const boxes = [];
  const GROUND = 0x6f7f4a, WALL = 0x46543a, TER = 0x8a9a58, TER2 = 0x7d8f52;
  const SUMMIT = 0x9c8a6a, CABIN = 0x7a5a3e, CABIN2 = 0x8a6a48, STAIR = 0x5d7a52;
  const TREE = 0x39543a, CANOPY = 0x4a6b3f, FENCE = 0x77583c, ROCK = 0x8a8d84;
  const POLE = 0x39402e, LAMP = 0xffe08a, SIGN = 0xffa63e;

  bx(boxes, -34, -1, -31, 68, 1, 62, GROUND);
  perimeter(boxes, -34, 34, -31, 31, 5, WALL);
  // West terraces + east-face stairs + face step-downs to the west lane.
  bx(boxes, -33, 0, -30, 14, 1.5, 20, TER);
  stairs(boxes, { axis: 'x', dir: -1, from: -16.3, fixed: -24, width: 2, count: 3, rise: 0.5, run: 0.9, color: STAIR });
  stairs(boxes, { axis: 'z', dir: -1, from: -7, fixed: -25, width: 2, count: 3, rise: 0.5, run: 1.0, color: STAIR });
  bx(boxes, -33, 0, 16, 14, 1, 14, TER2);
  stairs(boxes, { axis: 'x', dir: -1, from: -16.8, fixed: 22, width: 2, count: 2, rise: 0.5, run: 1.2, color: STAIR });
  stairs(boxes, { axis: 'z', dir: 1, from: 13, fixed: -25, width: 2, count: 2, rise: 0.5, run: 1.5, color: STAIR });
  // Summit (top 3) + south-face stair.
  bx(boxes, -2, 0, -14, 4, 3, 8, SUMMIT);
  stairs(boxes, { axis: 'z', dir: -1, from: -0.6, fixed: -1, width: 2, count: 6, rise: 0.5, run: 0.9, color: STAIR });
  bx(boxes, -1.6, 3, -12, 3.2, 0.6, 2, SUMMIT);
  // Cabin A (on NW terrace east edge, roof top 2.5) + east-face roof stair.
  bx(boxes, -19.7, 0, -28, 5, 2.5, 4, CABIN);
  stairs(boxes, { axis: 'x', dir: -1, from: -11.6, fixed: -27.2, width: 1.6, count: 5, rise: 0.5, run: 0.7, color: STAIR });
  bx(boxes, -19, 2.5, -23.85, 4, 1, 0.15, CABIN, SIGN);
  // Cabin B (SE, roof top 2.5) + west-face roof stair.
  bx(boxes, 17.8, 0, 18, 5, 2.5, 4, CABIN2);
  stairs(boxes, { axis: 'x', dir: 1, from: 14.6, fixed: 19.2, width: 1.6, count: 5, rise: 0.5, run: 0.7, color: STAIR });
  bx(boxes, 19, 1.2, 17.85, 3, 1, 0.15, CABIN2, SIGN);
  // Pine trees (trunk + canopy) on open ground.
  for (const [x, z] of [[-28, -6], [-24, 6], [-8, -24], [8, -20], [16, -8], [-8, 20], [8, 26], [20, -24], [24, 10], [-16, 26]]) {
    bx(boxes, x, 0, z, 0.6, 2.2, 0.6, TREE);
    bx(boxes, x - 0.9, 2.2, z - 0.9, 2.4, 1.8, 2.4, CANOPY);
  }
  // Fences and rocks.
  bx(boxes, -14, 0, 28, 10, 1.1, 0.8, FENCE);
  bx(boxes, 31.5, 0, -20, 0.8, 1.1, 12, FENCE);
  bx(boxes, 6, 0, 6, 8, 1.1, 0.8, FENCE);
  bx(boxes, -12, 0, -16, 1.8, 1.2, 1.8, ROCK);
  bx(boxes, 14, 0, -14, 1.8, 1.2, 1.8, ROCK);
  bx(boxes, -6, 0, 14, 1.8, 1.2, 1.8, ROCK);
  bx(boxes, 22, 0, 26, 1.8, 1.2, 1.8, ROCK);
  bx(boxes, -30, 0, 8, 1.8, 1.2, 1.8, ROCK);
  bx(boxes, 4, 0, -26, 1.8, 1.2, 1.8, ROCK);
  // Corner lamps.
  bx(boxes, -32, 0, -29, 0.25, 3, 0.25, POLE);
  bx(boxes, -32.15, 3, -29.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 32, 0, -29, 0.25, 3, 0.25, POLE);
  bx(boxes, 31.85, 3, -29.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 32, 0, 29, 0.25, 3, 0.25, POLE);
  bx(boxes, 31.85, 3, 28.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -32, 0, 29, 0.25, 3, 0.25, POLE);
  bx(boxes, -32.15, 3, 28.85, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-30, 1.5, -28],  // 0 NW terrace
    [0, 0, -28],  // 1 N
    [30, 0, -28],  // 2 NE
    [30, 0, 0],  // 3 E
    [30, 0, 28],  // 4 SE
    [0, 0, 28],  // 5 S
    [-30, 1, 28],  // 6 SW terrace
    [-30, 0, 3],  // 7 west lane
    [-24, 1.5, -12],  // 8 NW terrace interior
    [-18.53, 1.5, -23],  // 9 NW stair top
    [-17.63, 1, -23],  // 10 NW stair mid
    [-15.5, 0, -23],  // 11 NW stair foot
    [-18.58, 1, 23],  // 12 SW stair top
    [-17.38, 0.5, 23],  // 13 SW stair tread 1
    [0, 0, 0.2],  // 14 summit foot
    [0, 1, -1.93],  // 15 summit tread 2
    [0, 2, -3.73],  // 16 summit tread 4
    [0, 3, -5.53],  // 17 summit tread 6
    [0, 3, -9],  // 18 summit top
    [-11.2, 0, -26.4],  // 19 cabin A foot
    [-13.33, 1.5, -26.4],  // 20 cabin A tread 3
    [-14.73, 2.5, -26.4],  // 21 cabin A tread 5
    [-17, 2.5, -26],  // 22 cabin A roof
    [13.9, 0, 20.4],  // 23 cabin B foot
    [16.37, 1.5, 20.4],  // 24 cabin B tread 3
    [17.77, 2.5, 20.4],  // 25 cabin B tread 5
    [20, 2.5, 20],  // 26 cabin B roof
    [0, 0, 8],  // 27 centre
    [-12, 0, 8],  // 28 centre W
    [12, 0, 8],  // 29 centre E
    [-12, 0, -14],  // 30 north interior
    [-24, 1, 20],  // 31 SW terrace interior
    [-24, 0.5, -7.48],  // 32 NW face tread 1
    [-24, 0.5, 13.77],  // 33 SW face tread 1
    [-24, 1.5, -9.48],  // 34 NW face tread 3
    [-24, 1, 15.27],  // 35 SW face tread 2
  ];
  const links = [
    [0, 8], [8, 9], [9, 10], [10, 11], [11, 1], [11, 30],
    [8, 34], [34, 32], [32, 7], [7, 33], [33, 35], [35, 31], [31, 6], [31, 12], [12, 13], [13, 5],
    [1, 2], [2, 3], [3, 4], [4, 5],
    [14, 15], [15, 16], [16, 17], [17, 18], [27, 14],
    [19, 20], [20, 21], [21, 22], [1, 19],
    [23, 24], [24, 25], [25, 26], [29, 23],
    [27, 28], [27, 29], [28, 7], [28, 30], [30, 27], [29, 3],
  ];

  return {
    id: 'pinecrest', name: 'PINECREST',
    spawns: spawns([[-30, 1.5, -28], [30, 0, -28], [30, 0, 28], [-30, 1, 28], [-30, 0, 3], [30, 0, 0], [0, 0, 0.2], [0, 0, 28]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// EMBERYARD: smelter yard. A NW furnace block (top 6) with a long south stair and roof stack, twin raised crucible platforms (top 2) west/east of centre with square-on stairs, a walled N-S slag channel and an E-W slag channel in the south, deco furnace stacks SE/SW/NE and ingot cover throughout. Bounds: x in [-35,35], z in [-30,30].
// ---------------------------------------------------------------------------
function buildEmberyard() {
  const boxes = [];
  const GROUND = 0x4b3a2e, WALL = 0x2e2620, FURN = 0x714b32,
    FURN2 = 0x7d5638, STACK = 0x59443a, STAIR = 0x8b704e,
    PLAT = 0x5d4a3a, PLAT2 = 0x6b5544, SLAG = 0x3a2c26,
    INGOT = 0x9c7a52, INGOT2 = 0xa88a5f, POLE = 0x33291f,
    EMBER = 0xff9040, LAMP = 0xffcf7a;

  bx(boxes, -35, -1, -30, 70, 1, 60, GROUND);
  perimeter(boxes, -35, 35, -30, 30, 5, WALL);
  bx(boxes, -30, 0, -26, 12, 6, 12, FURN);
  bx(boxes, -28, 6, -24, 3, 2.5, 3, STACK);
  bx(boxes, -28.5, 8.5, -24.5, 4, 0.4, 4, STACK);
  bx(boxes, -21, 6, -16, 2.5, 1, 2.5, FURN2);
  stairs(boxes, { axis: 'z', dir: -1, from: -12.6, fixed: -17.8, width: 2, count: 12, rise: 0.5, run: 0.7, color: STAIR });
  bx(boxes, -18, 5.6, -22.2, 2.2, 0.4, 2.0, FURN);
  bx(boxes, -29, 1, -13.85, 8, 0.8, 0.15, FURN, EMBER);
  bx(boxes, -16, 0, -4, 8, 2, 6, PLAT);
  stairs(boxes, { axis: 'x', dir: 1, from: -20, fixed: -2, width: 2, count: 4, rise: 0.5, run: 1.0, color: STAIR });
  bx(boxes, -14, 2, -3, 2, 1.2, 2, INGOT);
  bx(boxes, 10, 0, -2, 8, 2, 6, PLAT2);
  stairs(boxes, { axis: 'x', dir: -1, from: 22, fixed: 0, width: 2, count: 4, rise: 0.5, run: 1.0, color: STAIR });
  bx(boxes, 14, 2, 2.5, 2, 1.2, 2, INGOT2);
  bx(boxes, -6, 0, -24, 4, 0.12, 20, SLAG);
  bx(boxes, -2, 0, -24, 1, 1.8, 14, STACK);
  bx(boxes, -7, 0, -24, 1, 1.8, 14, STACK);
  bx(boxes, -12, 0, 16, 16, 0.12, 3, SLAG);
  bx(boxes, -12, 0, 15, 10, 1.8, 1, STACK);
  bx(boxes, 0, 0, 19, 8, 1.8, 1, STACK);
  bx(boxes, -28, 0, 18, 4, 7, 4, STACK);
  bx(boxes, -28.5, 7, 17.5, 5, 0.4, 5, FURN2);
  bx(boxes, 24, 0, 20, 4, 8, 4, STACK);
  bx(boxes, 23.5, 8, 19.5, 5, 0.4, 5, FURN2);
  bx(boxes, 28, 0, -24, 3.5, 6, 3.5, STACK);
  bx(boxes, 28, 6, -24, 3.5, 0.4, 0.15, STACK, EMBER);
  bx(boxes, -24, 0, 6, 2.4, 1.8, 2.4, INGOT);
  bx(boxes, 20, 0, -14, 2.4, 1.8, 2.4, INGOT2);
  bx(boxes, 6, 0, -16, 2.4, 1.4, 2.4, INGOT);
  bx(boxes, -20, 0, 22, 2.4, 1.8, 2.4, INGOT2);
  bx(boxes, 14, 0, 22, 2.4, 1.8, 2.4, INGOT);
  bx(boxes, 16, 0, 24, 2.4, 1.4, 2.4, INGOT2);
  bx(boxes, 24, 0, 8, 2.4, 1.8, 2.4, INGOT);
  bx(boxes, 2, 0, 24, 2.4, 1.4, 2.4, INGOT2);
  bx(boxes, -8, 0, -26, 2, 1.2, 2, INGOT);
  bx(boxes, 12, 0, -29.5, 2, 1.2, 2, INGOT2);
  bx(boxes, -32, 0, 12, 1.8, 1.6, 1.8, INGOT);
  bx(boxes, 30, 0, -10, 1.8, 1.6, 1.8, INGOT2);
  bx(boxes, -14, 0, 27.5, 2, 1.4, 2, INGOT);
  bx(boxes, 8, 0, 12, 2, 1.4, 2, INGOT2);
  bx(boxes, -23.8, 1.8, 6.2, 2, 1.2, 2, INGOT2);
  bx(boxes, 24.2, 1.8, 8.2, 2, 1.2, 2, INGOT2);
  bx(boxes, -33.5, 0, -28.5, 0.25, 3, 0.25, POLE);
  bx(boxes, -33.65, 3, -28.65, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 33.5, 0, -28.5, 0.25, 3, 0.25, POLE);
  bx(boxes, 33.35, 3, -28.65, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 33.5, 0, 28.5, 0.25, 3, 0.25, POLE);
  bx(boxes, 33.35, 3, 28.35, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -33.5, 0, 28.5, 0.25, 3, 0.25, POLE);
  bx(boxes, -33.65, 3, 28.35, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-32, 0, -27],  // 0
    [8, 0, -27],  // 1
    [32, 0, -27],  // 2
    [32, 0, 0],  // 3
    [32, 0, 27],  // 4
    [0, 0, 27],  // 5
    [-32, 0, 27],  // 6
    [-32, 0, 0],  // 7
    [-16.8, 0, -11],  // 8
    [-16.8, 1.5, -14.33],  // 9
    [-16.8, 3.0, -16.429999999999996],  // 10
    [-16.8, 4.5, -18.529999999999998],  // 11
    [-16.8, 6.0, -20.63],  // 12
    [-16.9, 6, -20.5],  // 13
    [-24, 6, -20],  // 14
    [-21, 0, -1],  // 15
    [-18.48, 1.0, -1.0],  // 16
    [-16.48, 2.0, -1.0],  // 17
    [-12, 2, -1],  // 18
    [23, 0, 1],  // 19
    [20.52, 1.0, 1.0],  // 20
    [18.52, 2.0, 1.0],  // 21
    [14, 2, 1],  // 22
    [-4, 0.12, -20],  // 23
    [-4, 0.12, -8],  // 24
    [-4, 0, 2],  // 25
    [4, 0, 8],  // 26
    [-12, 0, 8],  // 27
    [20, 0, -22],  // 28
    [-22, 0, -8],  // 29
    [-1, 0.12, 17.5],  // 30
    [-1, 0, 24],  // 31
    [-10, 0.12, 17.5],  // 32
    [0, 0, -14],  // 33
    [-12, 0, -27],  // 34
    [26, 0, 14],  // 35
    [20, 0, 8],  // 36
    [-32, 0, -16],  // 37
    [-26, 0, -11.5],  // 38
    [-31.5, 0, -13],  // 39
  ];
  const links = [
    [0, 7], [0, 34], [0, 37], [1, 2],
    [1, 28], [1, 33], [1, 34], [2, 3],
    [2, 28], [3, 4], [3, 28], [3, 35],
    [4, 5], [4, 35], [5, 6], [6, 7],
    [6, 32], [7, 27], [7, 29], [8, 9],
    [8, 29], [8, 38], [9, 10], [10, 11],
    [11, 12], [12, 13], [13, 14], [15, 16],
    [15, 29], [16, 17], [17, 18], [19, 20],
    [19, 36], [20, 21], [21, 22], [23, 24],
    [24, 25], [25, 26], [25, 27], [26, 30],
    [26, 33], [26, 36], [30, 31], [30, 32],
    [31, 35], [37, 39], [38, 39],
  ];

  return {
    id: 'emberyard', name: 'EMBERYARD',
    spawns: spawns([[-32, 0, -27], [32, 0, -27], [32, 0, 27], [-32, 0, 27], [-32, 0, 0], [32, 0, 0], [-16.8, 0, -11], [23, 0, 1]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// HARBORLINE: quay and warehouses. A full-width water lane across the north third with twin bridges, a raised quay deck strip, four crane pillars with arms over the water, two warehouses (SW top 4, SE top 4) with square-on stairs, and container stacks lining the south lanes. Bounds: x in [-35,35], z in [-29,29].
// ---------------------------------------------------------------------------
function buildHarborline() {
  const boxes = [];
  const GROUND = 0x8d99a3, WALL = 0x4e5a66, WATER = 0x1d6f8e,
    DECK = 0x8a6a4a, WH1 = 0x7a8a99, WH2 = 0x94a3ad,
    STAIR = 0xb0a06a, C1 = 0x2f7d8c, C2 = 0xa85f3a,
    C3 = 0x5d8a4a, C4 = 0xb08830, POLE = 0x37424e,
    FOAM = 0x9fd8e8, LAMP = 0xffdf9e, SIGN = 0xf2e8ce;

  bx(boxes, -35, -1, -29, 70, 1, 58, GROUND);
  perimeter(boxes, -35, 35, -29, 29, 5, WALL);
  bx(boxes, -34, 0, -20, 68, 0.12, 5, WATER);
  bx(boxes, -34, 0.12, -15.1, 68, 0.15, 0.15, WATER, FOAM);
  bx(boxes, -34, 0.12, -20.15, 68, 0.15, 0.15, WATER, FOAM);
  bx(boxes, -34, 0, -14, 68, 0.35, 3, DECK);
  bx(boxes, -28, 0, -21, 3, 0.5, 7, DECK);
  bx(boxes, 20, 0, -21, 3, 0.5, 7, DECK);
  bx(boxes, -24, 0, -11, 1.6, 6, 1.6, WH2);
  bx(boxes, -24.3, 5.6, -19, 2.2, 0.4, 8, WH1);
  bx(boxes, -24.3, 6, -19.4, 2.2, 0.3, 0.4, WH1, SIGN);
  bx(boxes, -8, 0, -11, 1.6, 6, 1.6, WH2);
  bx(boxes, -8.3, 5.6, -19, 2.2, 0.4, 8, WH1);
  bx(boxes, -8.3, 6, -19.4, 2.2, 0.3, 0.4, WH1, SIGN);
  bx(boxes, 8, 0, -11, 1.6, 6, 1.6, WH2);
  bx(boxes, 7.7, 5.6, -19, 2.2, 0.4, 8, WH1);
  bx(boxes, 7.7, 6, -19.4, 2.2, 0.3, 0.4, WH1, SIGN);
  bx(boxes, 24, 0, -11, 1.6, 6, 1.6, WH2);
  bx(boxes, 23.7, 5.6, -19, 2.2, 0.4, 8, WH1);
  bx(boxes, 23.7, 6, -19.4, 2.2, 0.3, 0.4, WH1, SIGN);
  bx(boxes, -32, 0, 8, 14, 4, 10, WH1);
  bx(boxes, -31, 4, 9, 3, 1, 3, WH2);
  stairs(boxes, { axis: 'z', dir: -1, from: 21.5, fixed: -26, width: 2.4, count: 8, rise: 0.5, run: 0.4375, color: STAIR });
  bx(boxes, -29, 1.5, 17.85, 8, 1, 0.15, WH1, SIGN);
  bx(boxes, 14, 0, 14, 16, 4, 9, WH2);
  bx(boxes, 26, 4, 20, 2.5, 1, 2.5, WH1);
  stairs(boxes, { axis: 'z', dir: 1, from: 10, fixed: 20, width: 2.4, count: 8, rise: 0.5, run: 0.5, color: STAIR });
  bx(boxes, 18, 2, 13.85, 8, 1, 0.15, WH2, SIGN);
  bx(boxes, -14, 0, 2, 6, 2.4, 2.4, C1);
  bx(boxes, -13.8, 2.4, 2.2, 5, 2.2, 2, C3);
  bx(boxes, 4, 0, -6, 6, 2.4, 2.4, C2);
  bx(boxes, 4.2, 2.4, -5.8, 5, 2.2, 2, C4);
  bx(boxes, 22, 0, -4, 2.4, 2.4, 6, C3);
  bx(boxes, 22.2, 2.4, -3.8, 2, 2.2, 5, C1);
  bx(boxes, -24, 0, 22, 6, 2.4, 2.4, C4);
  bx(boxes, -23.8, 2.4, 22.2, 5, 2.2, 2, C2);
  bx(boxes, 6, 0, 20, 2.4, 2.4, 6, C1);
  bx(boxes, 6.2, 2.4, 20.2, 2, 2.2, 5, C3);
  bx(boxes, -6, 0, 12, 2.4, 1.8, 2.4, C2);
  bx(boxes, 16, 0, 6, 2.4, 1.8, 2.4, C4);
  bx(boxes, -30, 0, -6, 2.4, 1.8, 2.4, C3);
  bx(boxes, 28, 0, 4, 2.4, 1.8, 2.4, C1);
  bx(boxes, -10, 0, -24, 2.4, 1.8, 2.4, C2);
  bx(boxes, 12, 0, -24, 2.4, 1.8, 2.4, C4);
  bx(boxes, -32, 0, 22, 2.4, 1.8, 2.4, C2);
  bx(boxes, 28, 0, 24, 2, 1.2, 2, C2);
  bx(boxes, -33, 0, -27, 0.25, 3, 0.25, POLE);
  bx(boxes, -33.15, 3, -27.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 33, 0, -27, 0.25, 3, 0.25, POLE);
  bx(boxes, 32.85, 3, -27.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 33, 0, 27, 0.25, 3, 0.25, POLE);
  bx(boxes, 32.85, 3, 26.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -33, 0, 27, 0.25, 3, 0.25, POLE);
  bx(boxes, -33.15, 3, 26.85, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-32, 0, -27],  // 0
    [0, 0, -27],  // 1
    [32, 0, -27],  // 2
    [32, 0, 27],  // 3
    [0, 0, 27],  // 4
    [-32, 0, 27],  // 5
    [32, 0, 0],  // 6
    [-32, 0, 0],  // 7
    [-26.5, 0.35, -12.5],  // 8
    [-26.5, 0.5, -15.5],  // 9
    [-26.5, 0.5, -17.5],  // 10
    [-26.5, 0.5, -19.5],  // 11
    [-26.5, 0, -22],  // 12
    [21.5, 0.35, -12.5],  // 13
    [21.5, 0.5, -15.5],  // 14
    [21.5, 0.5, -17.5],  // 15
    [21.5, 0.5, -19.5],  // 16
    [21.5, 0, -22],  // 17
    [-26, 0, 25.5],  // 18
    [-24.8, 1.5, 20.42625],  // 19
    [-24.8, 3.0, 19.11375],  // 20
    [-24.8, 4.0, 18.23875],  // 21
    [-26, 4, 14],  // 22
    [21.2, 0, 9],  // 23
    [21.2, 1.5, 11.27],  // 24
    [21.2, 3.0, 12.77],  // 25
    [21.2, 4.0, 13.77],  // 26
    [20, 4, 18],  // 27
    [-20, 0.12, -17.5],  // 28
    [0, 0.12, -17.5],  // 29
    [14, 0.12, -17.5],  // 30
    [0, 0.35, -12.5],  // 31
    [0, 0, 4],  // 32
    [-18, 0, 7],  // 33
    [18, 0, 10],  // 34
    [-32, 0.35, -12.5],  // 35
    [32, 0.35, -12.5],  // 36
    [-24.8, 0.5, 21.30125],  // 37
    [-14, 0, 25.5],  // 38
  ];
  const links = [
    [0, 1], [0, 12], [1, 2], [2, 17],
    [3, 4], [3, 6], [4, 5], [4, 18],
    [4, 38], [5, 38], [6, 34], [6, 36],
    [7, 33], [7, 35], [8, 9], [8, 31],
    [8, 35], [9, 10], [10, 11], [11, 12],
    [12, 28], [13, 14], [13, 31], [13, 36],
    [14, 15], [15, 16], [16, 17], [17, 30],
    [18, 37], [18, 38], [19, 20], [19, 37],
    [20, 21], [21, 22], [23, 24], [23, 34],
    [24, 25], [25, 26], [26, 27], [28, 29],
    [29, 30], [31, 32], [32, 33], [32, 34],
  ];

  return {
    id: 'harborline', name: 'HARBORLINE',
    spawns: spawns([[-32, 0, -27], [32, 0, -27], [-32, 0, 27], [32, 0, 27], [-32, 0, 0], [32, 0, 0], [-26.5, 0, -22], [21.2, 0, 9]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// SEQUOIA: giant-trunk grove. A NW terrace (top 1.5) and SE terrace (top 2) with stairs, a low E terrace (top 1), NE (top 3) and SW (top 2) canopy platforms on trunk legs with stairs, seven giant trunks with canopies, fallen logs and rocks/ferns as cover. Bounds: x in [-32,32], z in [-33,33].
// ---------------------------------------------------------------------------
function buildSequoia() {
  const boxes = [];
  const GROUND = 0x5d7048, WALL = 0x3e4f36, TER = 0x718355,
    TER2 = 0x7d8f5c, TRUNK = 0x6e5138, CANOPY = 0x44683c,
    DECK = 0xa8825c, STAIR = 0x96754f, LOG = 0x7d5f42,
    ROCK = 0x8f948a, FERN = 0x4f7d3d, POLE = 0x3a4530,
    LAMP = 0xffe9a3, GLOW = 0xb7e88a;

  bx(boxes, -32, -1, -33, 64, 1, 66, GROUND);
  perimeter(boxes, -32, 32, -33, 33, 5, WALL);
  bx(boxes, -31, 0, -32, 16, 1.5, 14, TER);
  stairs(boxes, { axis: 'x', dir: -1, from: -11, fixed: -24, width: 2, count: 3, rise: 0.5, run: 1.3333333333333333, color: STAIR });
  bx(boxes, 16, 0, 18, 15, 2, 14, TER2);
  stairs(boxes, { axis: 'z', dir: 1, from: 14, fixed: 22, width: 2, count: 4, rise: 0.5, run: 1.0, color: STAIR });
  bx(boxes, 20, 0, -28, 11, 1, 12, TER);
  stairs(boxes, { axis: 'z', dir: -1, from: -12, fixed: 24, width: 2, count: 2, rise: 0.5, run: 2.0, color: STAIR });
  stairs(boxes, { axis: 'x', dir: 1, from: 17, fixed: -22, width: 2, count: 4, rise: 0.25, run: 0.75, color: STAIR });
  bx(boxes, 6, 2.5, -24, 10, 0.5, 6, DECK);
  bx(boxes, 6.4, 0, -23.6, 0.4, 2.5, 0.4, TRUNK);
  bx(boxes, 15.2, 0, -23.6, 0.4, 2.5, 0.4, TRUNK);
  bx(boxes, 6.4, 0, -18.4, 0.4, 2.5, 0.4, TRUNK);
  bx(boxes, 15.2, 0, -18.4, 0.4, 2.5, 0.4, TRUNK);
  stairs(boxes, { axis: 'z', dir: -1, from: -14, fixed: 10, width: 2, count: 6, rise: 0.5, run: 0.6666666666666666, color: STAIR });
  bx(boxes, 8, 3, -22, 2.5, 1, 2.5, FERN);
  bx(boxes, -24, 1.5, 12, 9, 0.5, 5, DECK);
  bx(boxes, -23.6, 0, 12.4, 0.4, 1.5, 0.4, TRUNK);
  bx(boxes, -15.4, 0, 12.4, 0.4, 1.5, 0.4, TRUNK);
  bx(boxes, -23.6, 0, 16.6, 0.4, 1.5, 0.4, TRUNK);
  bx(boxes, -15.4, 0, 16.6, 0.4, 1.5, 0.4, TRUNK);
  stairs(boxes, { axis: 'x', dir: -1, from: -11, fixed: 13.5, width: 2, count: 4, rise: 0.5, run: 1.0, color: STAIR });
  bx(boxes, -28, 0, -8, 2.2, 7, 2.2, TRUNK);
  bx(boxes, -29.8, 7, -9.8, 5.8, 1.2, 5.8, CANOPY);
  bx(boxes, -4, 0, -31, 2.2, 7, 2.2, TRUNK);
  bx(boxes, -5.8, 7, -32.8, 5.8, 1.2, 5.8, CANOPY);
  bx(boxes, 28, 0, 10, 2.2, 7, 2.2, TRUNK);
  bx(boxes, 26.2, 7, 8.2, 5.8, 1.2, 5.8, CANOPY);
  bx(boxes, -14, 0, 24, 2.2, 7, 2.2, TRUNK);
  bx(boxes, -15.8, 7, 22.2, 5.8, 1.2, 5.8, CANOPY);
  bx(boxes, 12, 0, -4, 2.2, 7, 2.2, TRUNK);
  bx(boxes, 10.2, 7, -5.8, 5.8, 1.2, 5.8, CANOPY);
  bx(boxes, -2, 0, 28, 2.2, 7, 2.2, TRUNK);
  bx(boxes, -3.8, 7, 26.2, 5.8, 1.2, 5.8, CANOPY);
  bx(boxes, 27, 0, -14, 2.2, 7, 2.2, TRUNK);
  bx(boxes, 25.2, 7, -15.8, 5.8, 1.2, 5.8, CANOPY);
  bx(boxes, -4.15, 3, -30.8, 0.15, 1, 1.8, TRUNK, GLOW);
  bx(boxes, -20, 0, -2, 14, 1.2, 2, LOG);
  bx(boxes, 8, 0, 10, 2, 1.2, 12, LOG);
  bx(boxes, -6, 0, 22, 12, 1.2, 2, LOG);
  bx(boxes, -24, 0, 4, 1.8, 1.2, 1.8, ROCK);
  bx(boxes, 18, 0, -18, 1.8, 1.2, 1.8, ROCK);
  bx(boxes, 2, 0, -16, 1.8, 1.2, 1.8, FERN);
  bx(boxes, -12, 0, -14, 1.8, 1.4, 1.8, ROCK);
  bx(boxes, 14, 0, 4, 1.8, 1.2, 1.8, FERN);
  bx(boxes, -28, 0, 20, 1.8, 1.2, 1.8, ROCK);
  bx(boxes, 26, 0, 24, 1.8, 1.4, 1.8, FERN);
  bx(boxes, 0, 0, 8, 1.8, 1.2, 1.8, ROCK);
  bx(boxes, -18, 0, -22, 1.6, 1, 1.6, FERN);
  bx(boxes, 4, 0, -28, 1.6, 1, 1.6, ROCK);
  bx(boxes, 18, 0, 14, 4, 1, 1.6, LOG);
  bx(boxes, 18.3, 1, 14.2, 3.4, 0.9, 1.2, LOG);
  bx(boxes, -30, 0, -31, 0.25, 3, 0.25, POLE);
  bx(boxes, -30.15, 3, -31.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 30, 0, -31, 0.25, 3, 0.25, POLE);
  bx(boxes, 29.85, 3, -31.15, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 30, 0, 31, 0.25, 3, 0.25, POLE);
  bx(boxes, 29.85, 3, 30.85, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -30, 0, 31, 0.25, 3, 0.25, POLE);
  bx(boxes, -30.15, 3, 30.85, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-24, 1.5, -25],  // 0
    [0, 0, -30],  // 1
    [28, 0, -30],  // 2
    [30, 0, 0],  // 3
    [24, 2, 30],  // 4
    [-3, 0, 30],  // 5
    [-29, 0, 30],  // 6
    [-29, 0, 0],  // 7
    [-10, 0, -24],  // 8
    [-11.646666666666667, 0.5, -23.0],  // 9
    [-14.313333333333333, 1.5, -23.0],  // 10
    [-17, 1.5, -25],  // 11
    [23, 0, 13],  // 12
    [23.0, 1.0, 15.52],  // 13
    [23.0, 2.0, 17.52],  // 14
    [24, 2, 22],  // 15
    [25, 0, -11],  // 16
    [25.0, 0.5, -12.98],  // 17
    [25.0, 1.0, -14.98],  // 18
    [25, 1, -20],  // 19
    [11, 0, -13],  // 20
    [11.0, 1.5, -15.646666666666667],  // 21
    [11.0, 3.0, -17.64666666666667],  // 22
    [11, 3, -21],  // 23
    [14, 3, -21],  // 24
    [-10, 0, 14.5],  // 25
    [-12.48, 1.0, 14.5],  // 26
    [-14.48, 2.0, 14.5],  // 27
    [-18, 2, 14.5],  // 28
    [0, 0, 0],  // 29
    [-12, 0, 2],  // 30
    [12, 0, 2],  // 31
    [-12, 0, -12],  // 32
    [0, 0, 14],  // 33
    [-20, 0, -14],  // 34
    [20, 2, 21],  // 35
    [26, 0, 12],  // 36
    [19.6, 1, -21],  // 37
    [18.1, 0.5, -21],  // 38
    [16, 0, -21],  // 39
  ];
  const links = [
    [0, 11], [1, 2], [1, 8], [1, 20],
    [3, 31], [4, 35], [5, 6], [6, 7],
    [6, 33], [7, 34], [8, 9], [8, 32],
    [9, 10], [10, 11], [12, 13], [12, 36],
    [13, 14], [14, 15], [15, 35], [16, 17],
    [16, 36], [17, 18], [18, 19], [19, 37],
    [20, 21], [20, 39], [21, 22], [22, 23],
    [23, 24], [25, 26], [25, 33], [26, 27],
    [27, 28], [29, 30], [29, 31], [29, 32],
    [29, 33], [31, 33], [32, 34], [37, 38],
    [38, 39],
  ];

  return {
    id: 'sequoia', name: 'SEQUOIA',
    spawns: spawns([[-24, 1.5, -25], [28, 0, -30], [24, 2, 30], [-29, 0, 30], [-29, 0, 0], [30, 0, 0], [-10, 0, -24], [25, 0, -11]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// CANYONWORKS: desert canyon gully. Layered mesas west (top 2) and east
// (top 3), a north plateau (top 1), a mid-canyon bridge (deck top 2.5) over
// the darker gully strip with stairs at both ends, rockfall slabs and
// boulders as cover. Bounds: x in [-36,36], z in [-31,31].
// ---------------------------------------------------------------------------
function buildCanyonworks() {
  const boxes = [];
  const GROUND = 0xc47a3d, WALL = 0x7a3b26, GULLY = 0x9c5c30,
    MESA = 0xa84f30, MESA2 = 0xb85c34, PLAT = 0xcc8348,
    STRATA = 0xe0a458, STRATA2 = 0xd98d4c, ROCK = 0x8a5a40,
    ROCK2 = 0x96684a, DECK = 0x8a6238, DECK2 = 0x744e2c,
    STAIR = 0xd9a05f, POLE = 0x5d3a24, LAMP = 0xffbe6e;

  bx(boxes, -36, -1, -31, 72, 1, 62, GROUND);
  perimeter(boxes, -36, 36, -31, 31, 5, WALL);
  bx(boxes, -5, 0, -30, 10, 0.12, 60, GULLY);
  bx(boxes, -34, 0, -27, 18, 2, 16, MESA);
  bx(boxes, -15.85, 0.7, -22, 0.15, 0.45, 7, STRATA);
  bx(boxes, -15.85, 1.35, -19, 0.15, 0.45, 5, STRATA2);
  stairs(boxes, { axis: 'z', dir: -1, from: -7.6, fixed: -24, width: 3, count: 4, rise: 0.5, run: 0.95, color: STAIR });
  bx(boxes, -30, 2, -24, 4, 1.3, 4, ROCK);
  bx(boxes, -20, 2, -14, 3, 1.1, 3, ROCK2);
  bx(boxes, 16, 0, 10, 18, 3, 18, MESA2);
  bx(boxes, 15.85, 0.8, 16, 0.15, 0.5, 8, STRATA);
  bx(boxes, 15.85, 1.7, 20, 0.15, 0.5, 6, STRATA2);
  bx(boxes, 26, 3, 22, 4, 1.2, 4, ROCK);
  bx(boxes, 20, 3, 20, 3, 1, 3, ROCK2);
  stairs(boxes, { axis: 'x', dir: 1, from: 12.4, fixed: 17, width: 3, count: 6, rise: 0.5, run: 0.65, color: STAIR });
  bx(boxes, -6, 0, -24, 20, 1, 10, PLAT);
  stairs(boxes, { axis: 'z', dir: -1, from: -11.2, fixed: 2, width: 2.5, count: 2, rise: 0.5, run: 1.4, color: STAIR });
  bx(boxes, -17, 2.15, -2, 34, 0.35, 4, DECK);
  bx(boxes, -17, 2.5, -2, 34, 0.45, 0.3, DECK2);
  bx(boxes, -17, 2.5, 1.7, 34, 0.45, 0.3, DECK2);
  bx(boxes, -12, 0, -1.4, 1.4, 2.15, 2.8, ROCK);
  bx(boxes, -4, 0, -1.4, 1.4, 2.15, 2.8, ROCK2);
  bx(boxes, 4, 0, -1.4, 1.4, 2.15, 2.8, ROCK);
  bx(boxes, 12, 0, -1.4, 1.4, 2.15, 2.8, ROCK2);
  stairs(boxes, { axis: 'x', dir: 1, from: -21.25, fixed: -1, width: 2, count: 5, rise: 0.5, run: 0.85, color: STAIR });
  stairs(boxes, { axis: 'x', dir: -1, from: 21.25, fixed: -1, width: 2, count: 5, rise: 0.5, run: 0.85, color: STAIR });
  bx(boxes, -24, 0, 22, 7, 1.1, 3.5, ROCK);
  bx(boxes, -22.5, 1.1, 22.8, 4.5, 1, 2, ROCK2);
  bx(boxes, -21, 2.1, 23.3, 2.5, 0.9, 1.4, ROCK);
  bx(boxes, 20, 0, -26, 6, 1.2, 3, ROCK2);
  bx(boxes, 21.5, 1.2, -25.2, 3.5, 1, 1.8, ROCK);
  bx(boxes, -28, 0, 6, 2.2, 1.5, 2.2, ROCK);
  bx(boxes, 24, 0, -12, 2.2, 1.4, 2.2, ROCK2);
  bx(boxes, -12, 0, 18, 2, 1.3, 2, ROCK);
  bx(boxes, 8, 0, 24, 2.2, 1.5, 2.2, ROCK);
  bx(boxes, -18, 0, -6, 1.8, 1.2, 1.8, ROCK2);
  bx(boxes, 14, 0, -16, 1.8, 1.2, 1.8, ROCK);
  bx(boxes, 28, 0, 2, 2, 1.4, 2, ROCK2);
  bx(boxes, -30, 0, -2, 1.8, 1.2, 1.8, ROCK);
  bx(boxes, 2, 0, 12, 1.8, 1.2, 1.8, ROCK2);
  bx(boxes, -27.8, 1.5, 6.2, 1.6, 1, 1.6, ROCK2);
  bx(boxes, 24.2, 1.4, -11.8, 1.6, 0.9, 1.6, ROCK);
  bx(boxes, -2, 0, 29.85, 5, 1.6, 0.15, STRATA);
  bx(boxes, 18, 0, -30, 5, 1.6, 0.15, STRATA2);
  bx(boxes, 18, 3, 24, 2, 1, 2, ROCK);
  bx(boxes, -28, 0, 12.5, 2, 1, 2, ROCK2);
  bx(boxes, 10, 0, -8, 2.2, 1.4, 2.2, ROCK);
  bx(boxes, -13, 0, 23.5, 2, 1.2, 2, ROCK2);
  bx(boxes, 30, 0, -20, 2, 1.4, 2, ROCK);
  bx(boxes, -8, 0, 8, 2.2, 1.5, 2.2, ROCK2);
  bx(boxes, 6, 1, -22, 2, 1, 2, ROCK);
  bx(boxes, -30, 2, -14, 1.8, 1, 1.8, ROCK);
  bx(boxes, 24, 0, 6, 1.8, 1.2, 1.8, ROCK2);
  bx(boxes, -18, 2, -24, 2, 1, 2, ROCK);
  bx(boxes, -20, 0, 25.5, 2.2, 1.4, 2.2, ROCK2);
  bx(boxes, -34.6, 0, -29.6, 0.25, 3.2, 0.25, POLE);
  bx(boxes, -34.75, 3.2, -29.75, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 34.6, 0, -29.6, 0.25, 3.2, 0.25, POLE);
  bx(boxes, 34.45, 3.2, -29.75, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 34.6, 0, 29.6, 0.25, 3.2, 0.25, POLE);
  bx(boxes, 34.45, 3.2, 29.45, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -34.6, 0, 29.6, 0.25, 3.2, 0.25, POLE);
  bx(boxes, -34.75, 3.2, 29.45, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-33, 0, -28],  // 0
    [20, 0, -28],  // 1
    [33, 0, -28],  // 2
    [33, 0, 0],  // 3
    [30, 3, 12],  // 4
    [0, 0.12, 28],  // 5
    [-33, 0, 28],  // 6
    [-33, 0, 10],  // 7
    [-22.5, 0, -6.2],  // 8
    [-22.5, 0.5, -8.055],  // 9
    [-22.5, 1.0, -9.005],  // 10
    [-22.5, 1.5, -9.955],  // 11
    [-22.5, 2.0, -10.905],  // 12
    [-25, 2, -19],  // 13
    [11.5, 0, 18.5],  // 14
    [12.745, 0.5, 18.5],  // 15
    [13.395, 1.0, 18.5],  // 16
    [14.045, 1.5, 18.5],  // 17
    [14.695, 2.0, 18.5],  // 18
    [15.345, 2.5, 18.5],  // 19
    [15.995, 3.0, 18.5],  // 20
    [25, 3, 19],  // 21
    [3.25, 0.12, -10],  // 22
    [3.25, 0.5, -11.8],  // 23
    [3.25, 1.0, -13.28],  // 24
    [3.25, 1, -16],  // 25
    [-22.8, 0, 0],  // 26
    [-20.805, 0.5, 0],  // 27
    [-19.955, 1.0, 0],  // 28
    [-19.105, 1.5, 0],  // 29
    [-17.405, 2.5, 0],  // 30
    [-16.5, 2.5, 0],  // 31
    [0, 2.5, 0],  // 32
    [16.5, 2.5, 0],  // 33
    [17.445, 2.5, 0],  // 34
    [19.105, 1.5, 0],  // 35
    [19.955, 1.0, 0],  // 36
    [20.805, 0.5, 0],  // 37
    [22.8, 0, 0],  // 38
    [14, 0, 26],  // 39
  ];
  const links = [
    [0, 1], [1, 2], [2, 3], [3, 38],
    [4, 20], [5, 6], [5, 39], [6, 7],
    [7, 8], [8, 9], [8, 22], [8, 26],
    [9, 10], [10, 11], [11, 12], [12, 13],
    [14, 15], [14, 39], [15, 16], [16, 17],
    [17, 18], [18, 19], [19, 20], [20, 21],
    [21, 4], [22, 23], [23, 24], [24, 25],
    [26, 27], [27, 28], [28, 29], [29, 30],
    [30, 31], [31, 32], [32, 33], [33, 34],
    [34, 35], [35, 36], [36, 37], [37, 38],
  ];

  return {
    id: 'canyonworks', name: 'CANYONWORKS',
    spawns: spawns([[-33, 0, -28], [33, 0, -28], [33, 0, 0], [-33, 0, 28], [-22.5, 0, -6.2], [22.8, 0, 0], [3.25, 0.12, -10], [14, 0, 26]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// LOCKYARD: canal lock yard. A central canal strip with low side walls and
// two deck bridges (top 1) with square-on end stairs, raised west/east lock
// chambers (top 2) with water inset and perpendicular stairs, sluice gate
// frames north and south, two gatehouses (top 3) with stairs, towpaths.
// Bounds: x in [-35,35], z in [-29,29].
// ---------------------------------------------------------------------------
function buildLockyard() {
  const boxes = [];
  const GROUND = 0x5f7263, WALL = 0x3d4a42, WATER = 0x1f6f7a,
    CHAMBER = 0x82907e, CHAMBER2 = 0x6e7d6a, DECK = 0x8a7a5c,
    GATE = 0x4a5d58, GATE2 = 0x5d7268, GH = 0x8f7f63,
    GHROOF = 0x634e3d, STAIR = 0xb3a67f, TOW = 0xa39a7d,
    BARREL = 0x77664e, BARREL2 = 0x69808a, POLE = 0x35423c,
    FOAM = 0xbfe8e0, LAMP = 0xffd9a0;

  bx(boxes, -35, -1, -29, 70, 1, 58, GROUND);
  perimeter(boxes, -35, 35, -29, 29, 5, WALL);
  bx(boxes, -3, 0, -29, 6, 0.12, 58, WATER);
  bx(boxes, -3, 0.12, -28, 0.15, 0.15, 56, WATER, FOAM);
  bx(boxes, 2.85, 0.12, -28, 0.15, 0.15, 56, WATER, FOAM);
  bx(boxes, 4, 0, -28, 2, 0.08, 56, TOW);
  bx(boxes, -6, 0, -28, 2, 0.08, 56, TOW);
  bx(boxes, 3, 0, -29, 1, 1.2, 15.5, GATE);
  bx(boxes, -4, 0, -29, 1, 1.2, 15.5, GATE);
  bx(boxes, 3, 0, -10.5, 1, 1.2, 21, GATE);
  bx(boxes, -4, 0, -10.5, 1, 1.2, 21, GATE);
  bx(boxes, 3, 0, 13.5, 1, 1.2, 15.5, GATE);
  bx(boxes, -4, 0, 13.5, 1, 1.2, 15.5, GATE);
  bx(boxes, -7, 0, -13.5, 14, 1, 3, DECK);
  bx(boxes, -7, 0, 10.5, 14, 1, 3, DECK);
  stairs(boxes, { axis: 'x', dir: 1, from: -11, fixed: -13, width: 2, count: 2, rise: 0.5, run: 2, color: STAIR });
  stairs(boxes, { axis: 'x', dir: -1, from: 11, fixed: -13, width: 2, count: 2, rise: 0.5, run: 2, color: STAIR });
  stairs(boxes, { axis: 'x', dir: 1, from: -11, fixed: 11.5, width: 2, count: 2, rise: 0.5, run: 2, color: STAIR });
  stairs(boxes, { axis: 'x', dir: -1, from: 11, fixed: 11.5, width: 2, count: 2, rise: 0.5, run: 2, color: STAIR });
  bx(boxes, -28, 0, -24, 14, 2, 16, CHAMBER);
  bx(boxes, -26, 2, -22, 10, 0.12, 12, WATER);
  stairs(boxes, { axis: 'z', dir: -1, from: -4.4, fixed: -22, width: 2, count: 4, rise: 0.5, run: 0.9, color: STAIR });
  bx(boxes, 14, 0, 8, 14, 2, 16, CHAMBER2);
  bx(boxes, 16, 2, 10, 10, 0.12, 12, WATER);
  stairs(boxes, { axis: 'z', dir: 1, from: 4.4, fixed: 20, width: 2, count: 4, rise: 0.5, run: 0.9, color: STAIR });
  bx(boxes, -26, 0, 14, 12, 3, 9, GH);
  bx(boxes, -26, 3, 14, 12, 0.6, 0.5, GHROOF);
  bx(boxes, -26, 3, 22.5, 12, 0.6, 0.5, GHROOF);
  bx(boxes, -24, 3, 20, 1.5, 1.2, 1.5, GHROOF);
  stairs(boxes, { axis: 'x', dir: -1, from: -9.5, fixed: 17, width: 2, count: 6, rise: 0.5, run: 0.75, color: STAIR });
  bx(boxes, 16, 0, -24, 12, 3, 9, GH);
  bx(boxes, 16, 3, -24, 12, 0.6, 0.5, GHROOF);
  bx(boxes, 16, 3, -15.5, 12, 0.6, 0.5, GHROOF);
  bx(boxes, 25, 3, -21, 1.5, 1.2, 1.5, GHROOF);
  stairs(boxes, { axis: 'x', dir: 1, from: 11.5, fixed: -21, width: 2, count: 6, rise: 0.5, run: 0.75, color: STAIR });
  bx(boxes, -4.6, 0, -22.4, 1.2, 3.6, 1.2, GATE2);
  bx(boxes, 3.4, 0, -22.4, 1.2, 3.6, 1.2, GATE2);
  bx(boxes, -4.6, 3.6, -23, 10.4, 0.5, 2.2, GATE);
  bx(boxes, -3.4, 2.8, -22, 6.8, 0.4, 0.5, GATE2);
  bx(boxes, -4.6, 0, 21.2, 1.2, 3.6, 1.2, GATE2);
  bx(boxes, 3.4, 0, 21.2, 1.2, 3.6, 1.2, GATE2);
  bx(boxes, -4.6, 3.6, 20.9, 10.4, 0.5, 2.2, GATE);
  bx(boxes, -3.4, 2.8, 21.9, 6.8, 0.4, 0.5, GATE2);
  bx(boxes, -18, 0, -4, 2.2, 1.3, 2.2, BARREL);
  bx(boxes, 26, 0, 4, 2.2, 1.3, 2.2, BARREL2);
  bx(boxes, -12, 0, 24, 2, 1.2, 2, BARREL);
  bx(boxes, 12, 0, -26, 2, 1.2, 2, BARREL2);
  bx(boxes, -30, 0, 6, 2, 1.4, 2, BARREL);
  bx(boxes, 28.5, 0, -14, 2, 1.4, 2, BARREL2);
  bx(boxes, -14, 0, -18, 2.2, 1.3, 2.2, BARREL);
  bx(boxes, 14, 0, 26, 2, 1.2, 2, BARREL2);
  bx(boxes, -6, 0, -26, 2, 1.2, 2, BARREL);
  bx(boxes, 8, 0, 24, 2.2, 1.4, 2.2, BARREL2);
  bx(boxes, -24, 0, 26, 2, 1.2, 2, BARREL);
  bx(boxes, 25, 0, 6, 2.2, 1.4, 2.2, BARREL2);
  bx(boxes, -18, 0, 24, 1.6, 1.4, 1.6, BARREL2);
  bx(boxes, -17.8, 1.4, 24.2, 1.2, 1, 1.2, BARREL);
  bx(boxes, 18, 0, -12, 1.6, 1.4, 1.6, BARREL);
  bx(boxes, 18.2, 1.4, -11.8, 1.2, 1, 1.2, BARREL2);
  bx(boxes, -9, 0, -24, 2, 1.2, 2, BARREL2);
  bx(boxes, -33.5, 0, -27.5, 0.25, 3, 0.25, POLE);
  bx(boxes, -33.65, 3, -27.65, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 33.5, 0, -27.5, 0.25, 3, 0.25, POLE);
  bx(boxes, 33.35, 3, -27.65, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 33.5, 0, 27.5, 0.25, 3, 0.25, POLE);
  bx(boxes, 33.35, 3, 27.35, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -33.5, 0, 27.5, 0.25, 3, 0.25, POLE);
  bx(boxes, -33.65, 3, 27.35, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-32, 0, -26],  // 0
    [32, 0, -26],  // 1
    [32, 0, 26],  // 2
    [-32, 0, 26],  // 3
    [-31, 0, -4],  // 4
    [31, 0, -6],  // 5
    [-5, 0.08, -20],  // 6
    [-5, 0.08, 5],  // 7
    [-5, 0.08, 20],  // 8
    [5, 0.08, -20],  // 9
    [5, 0.08, 5],  // 10
    [5, 0.08, 20],  // 11
    [-12.5, 0, -12],  // 12
    [-7.98, 1, -12],  // 13
    [-5.5, 1, -12],  // 14
    [5.5, 1, -12],  // 15
    [8.02, 1, -12],  // 16
    [12.5, 0, -12],  // 17
    [-12.5, 0, 12.5],  // 18
    [-7.98, 1, 12.5],  // 19
    [-5.5, 1, 12.5],  // 20
    [5.5, 1, 12.5],  // 21
    [8.02, 1, 12.5],  // 22
    [12.5, 0, 12.5],  // 23
    [-21, 0, -3],  // 24
    [-21, 1, -5.73],  // 25
    [-21, 2, -7.53],  // 26
    [-21, 2, -9],  // 27
    [21, 0, 3],  // 28
    [21, 1, 5.77],  // 29
    [21, 2, 7.57],  // 30
    [21, 2, 9],  // 31
    [-8.5, 0, 18],  // 32
    [-11.355, 1.5, 18],  // 33
    [-13.605, 3, 18],  // 34
    [10.5, 0, -20],  // 35
    [13.395, 1.5, -20],  // 36
    [15.645, 3, -20],  // 37
    [-17, 3, 18],  // 38
    [18, 3, -20],  // 39
  ];
  const links = [
    [0, 4], [1, 5], [2, 5], [3, 4],
    [4, 24], [5, 17], [5, 28],
    [6, 12], [7, 12], [7, 18], [7, 24],
    [8, 18], [8, 32],
    [9, 17], [9, 35],
    [10, 17], [10, 23], [10, 28],
    [11, 23],
    [12, 13], [13, 14], [14, 15], [15, 16], [16, 17],
    [18, 19], [19, 20], [20, 21], [21, 22], [22, 23],
    [24, 25], [25, 26], [26, 27],
    [28, 29], [29, 30], [30, 31],
    [32, 18], [32, 33], [33, 34], [34, 38],
    [35, 36], [36, 37], [37, 39],
  ];

  return {
    id: 'lockyard', name: 'LOCKYARD',
    spawns: spawns([[-32, 0, -26], [32, 0, -26], [32, 0, 26], [-32, 0, 26], [-21, 0, -3], [21, 0, 3], [-8.5, 0, 18], [10.5, 0, -20]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// WINDSPIRE: hilltop windmill clearing. NW terrace (top 1.5) and SE terrace
// (top 2) with perpendicular stairs, a central stone spire platform (top 3)
// with square-on stairs and a same-top slab, NE raised tower deck (top 4)
// whose south edge meets the top tread, stone walls, hay bales and rocks.
// Bounds: x in [-33,33], z in [-30,30].
// ---------------------------------------------------------------------------
function buildWindspire() {
  const boxes = [];
  const GROUND = 0x7e9a5a, WALL = 0x5d6e52, TER = 0x93aa6b,
    TER2 = 0xa3b878, STONE = 0x9aa08f, STONE2 = 0x8b8f83,
    SPIRE = 0xb8bfae, SPIRE2 = 0xa8a894, DECK = 0xa67c52,
    STAIR = 0xc0ac7e, HAY = 0xd9be6e, HAY2 = 0xc9a958,
    ROCK = 0x909684, POLE = 0x4a5a44, BLADE = 0xe8e2d2,
    LAMP = 0xffdc8a;

  bx(boxes, -33, -1, -30, 66, 1, 60, GROUND);
  perimeter(boxes, -33, 33, -30, 30, 5, WALL);
  bx(boxes, -32, 0, -29, 16, 1.5, 14, TER);
  stairs(boxes, { axis: 'x', dir: -1, from: -13, fixed: -23, width: 2, count: 3, rise: 0.5, run: 1.0, color: STAIR });
  bx(boxes, -32, 1.5, -26, 3, 1.2, 3, HAY);
  bx(boxes, 15, 0, 16, 16, 2, 13, TER2);
  stairs(boxes, { axis: 'z', dir: 1, from: 12, fixed: 21, width: 2, count: 4, rise: 0.5, run: 1.0, color: STAIR });
  bx(boxes, 26, 2, 24, 3, 1.2, 3, HAY2);
  bx(boxes, -4, 0, -6, 9, 3, 7.55, SPIRE);
  bx(boxes, -2.5, 2.5, -4.5, 6, 0.5, 6.05, SPIRE2);
  bx(boxes, -1.2, 3, -3.2, 2.4, 1.8, 2.4, STONE);
  bx(boxes, -1.2, 4.8, -3.2, 2.4, 0.4, 2.4, STONE2);
  bx(boxes, -1.8, 3.2, -2.2, 3.2, 1.1, 0.3, BLADE);
  bx(boxes, -1.9, 3.65, -2.2, 0.3, 0.2, 0.3, BLADE);
  stairs(boxes, { axis: 'z', dir: -1, from: 6.4, fixed: -1, width: 2.4, count: 6, rise: 0.5, run: 0.8333333333333333, color: STAIR });
  bx(boxes, 18, 3.5, -26, 10, 0.5, 4.9, DECK);
  bx(boxes, 18.4, 0, -25.6, 0.4, 3.5, 0.4, STONE2);
  bx(boxes, 27.2, 0, -25.6, 0.4, 3.5, 0.4, STONE2);
  bx(boxes, 18.4, 0, -21.8, 0.4, 3.5, 0.4, STONE2);
  bx(boxes, 27.2, 0, -21.8, 0.4, 3.5, 0.4, STONE2);
  stairs(boxes, { axis: 'z', dir: -1, from: -16.4, fixed: 21, width: 2, count: 8, rise: 0.5, run: 0.6666666666666667, color: STAIR });
  bx(boxes, 24, 4, -24, 2.5, 0.3, 2.5, BLADE);
  bx(boxes, 18.5, 4, -25, 2, 1, 2, STONE);
  bx(boxes, -18, 0, -18, 2.2, 1.4, 2.2, STONE2);
  bx(boxes, 6, 0, -16, 2, 1.4, 2, STONE);
  bx(boxes, -10, 0, 10, 2.2, 1.3, 2.2, STONE);
  bx(boxes, 12, 0, 6, 1.8, 1.2, 1.8, STONE2);
  bx(boxes, -28, 0, 2, 1.8, 1.3, 1.8, ROCK);
  bx(boxes, 28, 0, -8, 1.8, 1.3, 1.8, ROCK);
  bx(boxes, -2, 0, 18, 1.8, 1.2, 1.8, STONE);
  bx(boxes, 26, 0, 26, 1.8, 1.4, 1.8, ROCK);
  bx(boxes, -24, 0, 23, 2, 1.4, 2, STONE2);
  bx(boxes, 6, 0, 24, 2, 1.3, 2, STONE);
  bx(boxes, -14, 0, -26, 2.2, 1.5, 2.2, STONE2);
  bx(boxes, 14, 0, -8, 2.2, 1.4, 2.2, STONE);
  bx(boxes, -22, 0, -6, 1.8, 1.2, 1.8, HAY2);
  bx(boxes, -6, 0, 12, 2, 1.3, 2, HAY);
  bx(boxes, 18, 0, 12, 1.8, 1.2, 1.8, HAY2);
  bx(boxes, -28, 0, 15, 2, 1.5, 2, STONE);
  bx(boxes, 30, 0, 8, 2, 1.4, 2, STONE2);
  bx(boxes, -18, 0, 20, 2, 1.2, 2, HAY);
  bx(boxes, 4, 0, -20, 2.2, 1.5, 2.2, STONE2);
  bx(boxes, 24, 0, -16, 1.6, 1.2, 1.6, HAY);
  bx(boxes, -13, 0, 4, 6, 1.1, 1.4, DECK);
  bx(boxes, 10, 0, 20, 5, 1.1, 1.4, DECK);
  bx(boxes, -31.5, 0, -28.5, 0.25, 3, 0.25, POLE);
  bx(boxes, -31.65, 3, -28.65, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 31.5, 0, -28.5, 0.25, 3, 0.25, POLE);
  bx(boxes, 31.35, 3, -28.65, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 31.5, 0, 28.5, 0.25, 3, 0.25, POLE);
  bx(boxes, 31.35, 3, 28.35, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -31.5, 0, 28.5, 0.25, 3, 0.25, POLE);
  bx(boxes, -31.65, 3, 28.35, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-29, 1.5, -22],  // 0
    [4, 0, -27],  // 1
    [30, 0, -27],  // 2
    [30, 0, 0],  // 3
    [24, 2, 26],  // 4
    [-1, 0, 27],  // 5
    [-30, 0, 27],  // 6
    [-30, 0, 0],  // 7
    [-12, 0, -22],  // 8
    [-13.48, 0.5, -22],  // 9
    [-14.48, 1.0, -22],  // 10
    [-15.48, 1.5, -22],  // 11
    [-20, 1.5, -22],  // 12
    [22, 0, 11],  // 13
    [22, 1, 13.52],  // 14
    [22, 2, 15.52],  // 15
    [22, 2, 19],  // 16
    [21, 1, -17.38],  // 17
    [21, 2, -18.72],  // 18
    [21, 3, -20.05],  // 19
    [21, 4, -21.38],  // 20
    [0.2, 0, 7.5],  // 21
    [0.2, 1.5, 4.34],  // 22
    [0.2, 3, 1.83],  // 23
    [0.2, 3, 0.5],  // 24
    [-20, 0, 2],  // 25
    [-16, 0, 14],  // 26
    [8, 0, -12],  // 27
    [14, 0, 4],  // 28
    [-8, 0, -18],  // 29
    [2, 0, 14],  // 30
    [18, 0, -18],  // 31
    [-28, 0, -8],  // 32
    [10, 0, -22],  // 33
    [-29, 0, 14],  // 34
    [14, 0, 26],  // 35
    [28, 0, 14],  // 36
    [-12, 0, 20],  // 37
    [22, 0, -15.5],  // 38
  ];
  const links = [
    [0, 12], [1, 8], [1, 29], [1, 33], [2, 3],
    [3, 31], [3, 36], [4, 16], [5, 6],
    [5, 35], [6, 7], [7, 25], [7, 32], [8, 9],
    [9, 10], [10, 11], [11, 12], [13, 14], [13, 36],
    [14, 15], [15, 16], [17, 18], [18, 19], [19, 20],
    [21, 22], [22, 23], [23, 24], [25, 26], [25, 29],
    [27, 29], [27, 31], [28, 30], [30, 37], [31, 38], [38, 17],
    [32, 29], [26, 37], [21, 30], [34, 26],
  ];

  return {
    id: 'windspire', name: 'WINDSPIRE',
    spawns: spawns([[-29, 1.5, -22], [30, 0, -27], [24, 2, 26], [-30, 0, 27], [-30, 0, 0], [22, 0, -15.5], [-12, 0, -22], [22, 0, 11]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// SILOWORKS: grain silo yard. Two tall silo towers (NW/SE, top 8) and a low
// NE silo (top 5) with emissive bands, a central N-S auger gallery (top 3)
// reached by a south stair and bridged east to a loading-bay platform
// (top 3) with its own south stair, a SW loading dock (top 1), a central
// hopper, grain piles, a bin row and south wall segments with gaps.
// Bounds: x in [-39,39], z in [-33,33].
// ---------------------------------------------------------------------------
function buildSiloworks() {
  const boxes = [];
  const GROUND = 0x9a855c, WALL = 0x6e5a3c,
    SILO_A = 0xcbb27a, SILO_B = 0xbfae7d, SILO_C = 0xd8c48e, SILOCAP = 0x8f7a4e,
    GAL = 0xa8895a, GAL2 = 0x77603c, LEG = 0x5f4c30, STAIR = 0xd9b877,
    BAY = 0xb59a68, DOCK = 0xa38a5e, HOPPER = 0x7d6a45, HOPPER2 = 0x6b5a3a,
    PILE = 0xe3c078, PILE2 = 0xd4ae62, BIN = 0xbfa26b, BIN2 = 0xab9259,
    WALLSEG = 0x8f7a50, CRATE = 0x8a6f42, CRATE2 = 0x9c814f, POLE = 0x4c3f28,
    EMIS = 0xffc45e, LAMP = 0xffe1a0;

  bx(boxes, -39, -1, -33, 78, 1, 66, GROUND);
  perimeter(boxes, -39, 39, -33, 33, 5, WALL);
  // NW silo tower (top 8) with cap, bands and roof block.
  bx(boxes, -38, 0, -32, 9, 8, 9, SILO_A);
  bx(boxes, -38.5, 8, -32.5, 10, 0.5, 10, SILOCAP);
  bx(boxes, -37, 6.2, -23.15, 7, 0.45, 0.15, SILO_A, EMIS);
  bx(boxes, -28.85, 6.2, -30, 0.15, 0.45, 5, SILO_A, EMIS);
  bx(boxes, -38.15, 6.2, -30, 0.15, 0.45, 5, SILO_A, EMIS);
  bx(boxes, -35, 8.5, -29, 3, 1.2, 3, SILOCAP);
  // SE silo tower (top 8) with cap, bands and roof block.
  bx(boxes, 30, 0, 23, 8, 8, 9, SILO_B);
  bx(boxes, 29.5, 8, 22.5, 9, 0.5, 10, SILOCAP);
  bx(boxes, 29.85, 6.2, 24, 0.15, 0.45, 7, SILO_B, EMIS);
  bx(boxes, 31, 6.2, 22.85, 6, 0.45, 0.15, SILO_B, EMIS);
  bx(boxes, 32, 8.5, 26, 2.5, 1.2, 3, SILOCAP);
  // NE low silo (top 5) with cap and bands.
  bx(boxes, 25, 0, -31, 7, 5, 8, SILO_C);
  bx(boxes, 24.5, 5, -31.5, 8, 0.4, 9, SILOCAP);
  bx(boxes, 32.15, 3.8, -29, 0.15, 0.4, 4, SILO_C, EMIS);
  bx(boxes, 26, 3.8, -22.85, 5, 0.4, 0.15, SILO_C, EMIS);
  // Auger gallery: N-S deck (top 3) on legs with rails, south stair.
  bx(boxes, -2, 2.6, -20, 3, 0.4, 30, GAL);
  bx(boxes, -2, 3, -20, 0.3, 0.5, 30, GAL2);
  bx(boxes, 0.7, 3, -20, 0.3, 0.5, 30, GAL2);
  bx(boxes, -1.7, 0, -17, 0.45, 2.6, 0.45, LEG);
  bx(boxes, 0.25, 0, -17, 0.45, 2.6, 0.45, LEG);
  bx(boxes, -1.7, 0, -5, 0.45, 2.6, 0.45, LEG);
  bx(boxes, 0.25, 0, -5, 0.45, 2.6, 0.45, LEG);
  bx(boxes, -1.7, 0, 7, 0.45, 2.6, 0.45, LEG);
  bx(boxes, 0.25, 0, 7, 0.45, 2.6, 0.45, LEG);
  stairs(boxes, { axis: 'z', dir: -1, from: 14.4, fixed: -2, width: 3, count: 6, rise: 0.5, run: 0.8, color: STAIR });
  // East bridge (top 3) from gallery to loading bay, one leg.
  bx(boxes, 1, 2.6, -9, 9, 0.4, 3, GAL);
  bx(boxes, 1, 3, -9, 9, 0.5, 0.3, GAL2);
  bx(boxes, 1, 3, -6.3, 9, 0.5, 0.3, GAL2);
  bx(boxes, 5, 0, -8.2, 0.5, 2.6, 0.5, LEG);
  // Loading bay platform (top 3) with crates and a south-face stair.
  bx(boxes, 10, 0, -14, 14, 3, 12, BAY);
  bx(boxes, 20, 3, -12, 2.2, 1.3, 2.2, CRATE);
  bx(boxes, 21, 3, -5, 2, 1.1, 2, CRATE2);
  stairs(boxes, { axis: 'z', dir: -1, from: 1.8, fixed: 12.5, width: 2.5, count: 6, rise: 0.5, run: 0.7, color: STAIR });
  // SW loading dock (top 1) with east-face stair and sacks.
  bx(boxes, -22, 0, 17, 17, 1, 9, DOCK);
  stairs(boxes, { axis: 'x', dir: -1, from: -2.8, fixed: 20.5, width: 2.5, count: 2, rise: 0.5, run: 1.3, color: STAIR });
  bx(boxes, -19, 1, 18.5, 2, 1.1, 2, CRATE);
  bx(boxes, -9, 1, 24, 2, 1.1, 2, CRATE2);
  // Central hopper with chute, grain piles, bin row with caps.
  bx(boxes, -12, 0, -4, 6, 2.5, 6, HOPPER);
  bx(boxes, -10, 2.5, -1, 2, 1.2, 2, HOPPER2);
  bx(boxes, -25, 0, 5, 4, 1, 4, PILE);
  bx(boxes, -24, 1, 6, 2, 1, 2, PILE2);
  bx(boxes, 17, 0, -25, 4, 1, 4, PILE);
  bx(boxes, 18, 1, -24, 2, 1, 2, PILE2);
  bx(boxes, -14, 0, -30, 4, 3, 4, BIN);
  bx(boxes, -8, 0, -30, 4, 3, 4, BIN2);
  bx(boxes, -2, 0, -30, 4, 3, 4, BIN);
  bx(boxes, -14, 3, -30, 4, 0.3, 4, SILOCAP);
  bx(boxes, -8, 3, -30, 4, 0.3, 4, SILOCAP);
  bx(boxes, -2, 3, -30, 4, 0.3, 4, SILOCAP);
  // South wall segments with a gap at x 16..20.
  bx(boxes, 6, 0, 20, 10, 1.4, 1.2, WALLSEG);
  bx(boxes, 20, 0, 20, 8, 1.4, 1.2, WALLSEG);
  // Cover crates off the lanes.
  bx(boxes, -20, 0, -18, 2.2, 1.3, 2.2, CRATE);
  bx(boxes, -19.8, 1.3, -17.8, 1.6, 1, 1.6, CRATE2);
  bx(boxes, 28, 0, -4, 2.2, 1.3, 2.2, CRATE2);
  bx(boxes, 28.2, 1.3, -3.8, 1.6, 1, 1.6, CRATE);
  bx(boxes, -8, 0, 8, 2, 1.25, 2, CRATE);
  bx(boxes, 22, 0, 6, 2.2, 1.4, 2.2, CRATE);
  bx(boxes, -28, 0, 20, 2, 1.3, 2, CRATE2);
  bx(boxes, 8, 0, -18, 2, 1.2, 2, CRATE2);
  bx(boxes, -18, 0, -24, 2, 1.2, 2, CRATE);
  bx(boxes, 30, 0, 10, 2.2, 1.35, 2.2, CRATE);
  // Corner / edge lamp poles.
  bx(boxes, 36.5, 0, -31.5, 0.25, 3, 0.25, POLE);
  bx(boxes, 36.35, 3, -31.65, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -20, 0, -31.5, 0.25, 3, 0.25, POLE);
  bx(boxes, -20.15, 3, -31.65, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -37.5, 0, 31.5, 0.25, 3, 0.25, POLE);
  bx(boxes, -37.65, 3, 31.35, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 24, 0, 31.5, 0.25, 3, 0.25, POLE);
  bx(boxes, 23.85, 3, 31.35, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-33, 0, -14],  // 0
    [-33, 0, 14],  // 1
    [-33, 0, 28],  // 2
    [26, 0, 28],  // 3
    [33, 0, -14],  // 4
    [34, 0, -27],  // 5
    [-24, 0, -27],  // 6
    [-8, 0, -23],  // 7
    [8, 0, -23],  // 8
    [-28, 0, 6],  // 9
    [-0.5, 0.5, 14.0],  // 10
    [-0.5, 1.0, 13.2],  // 11
    [-0.5, 1.5, 12.4],  // 12
    [-0.5, 2.0, 11.6],  // 13
    [-0.5, 2.5, 10.8],  // 14
    [-0.5, 3.0, 10.0],  // 15
    [-0.5, 3, 2],  // 16
    [-0.5, 3, -7.5],  // 17
    [5.5, 3, -7.5],  // 18
    [11, 3, -7.5],  // 19
    [18, 3, -7.5],  // 20
    [13.75, 0, 3.2],  // 21
    [13.75, 0.5, 1.45],  // 22
    [13.75, 1.0, 0.75],  // 23
    [13.75, 1.5, 0.05],  // 24
    [13.75, 2.0, -0.65],  // 25
    [13.75, 2.5, -1.35],  // 26
    [13.75, 3.0, -2.05],  // 27
    [13.75, 3, -4.5],  // 28
    [-1.8, 0, 21.75],  // 29
    [-3.45, 0.5, 21.75],  // 30
    [-4.75, 1, 21.75],  // 31
    [-9, 1, 21.75],  // 32
    [-18, 1, 21.75],  // 33
    [4, 0, 16],  // 34
    [18, 0, 24],  // 35
    [-16, 0, -10],  // 36
    [18, 0, 19],  // 37
    [26, 0, 18],  // 38
    [29, 0, 21],  // 39
  ];
  const links = [
    [0, 6], [0, 9], [0, 36],
    [1, 9], [2, 1], [1, 34],
    [3, 39], [3, 35],
    [4, 5], [4, 8], [4, 38],
    [6, 7], [7, 8], [7, 36],
    [10, 11], [10, 34],
    [11, 12], [12, 13], [13, 14], [14, 15], [15, 16],
    [16, 17], [17, 18], [18, 19], [19, 20], [19, 28],
    [21, 22], [21, 34],
    [22, 23], [23, 24], [24, 25], [25, 26], [26, 27], [27, 28],
    [29, 30], [29, 34],
    [30, 31], [31, 32], [32, 33],
    [34, 37], [37, 35],
    [36, 9], [38, 39],
  ];

  return {
    id: 'siloworks', name: 'SILOWORKS',
    spawns: spawns([[-33, 0, 28], [34, 0, -27], [-33, 0, -14], [33, 0, -14], [8, 0, -23], [13.75, 0, 3.2], [-18, 1, 21.75], [4, 0, 16]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// MARSHGATE: marsh sluice-gate delta. A N-S central channel (top 0.12) with
// sluice walls and foam edges, twin gate platforms (top 1) at the channel
// bends crossed by square-on deck bridges (top 1.5) with perpendicular
// end stairs, a NW gatehouse platform (top 2) by a south stair, a SE
// boardwalk deck (top 2) reached by a west stair, reed beds and tow slabs.
// Bounds: x in [-38,38], z in [-31,31].
// ---------------------------------------------------------------------------
function buildMarshgate() {
  const boxes = [];
  const GROUND = 0x66785a, WALL = 0x47523f, WATER = 0x2f7d74, FOAM = 0xb8e6d4,
    SLUICE = 0x7c8a6d, SLUICE2 = 0x6a7a5c, DECK = 0xa89168, DECK2 = 0x8a7452,
    STAIR = 0xc4ab7c, GH = 0x9c9478, GHROOF = 0x5e5642, NW = 0x8fae9c,
    REED = 0x7a9a5c, REED2 = 0x687c4c, TOW = 0xa8a184, POLE = 0x3c4a3a,
    NW2 = 0x7d9c8c, LAMP = 0xd8f2c0;

  bx(boxes, -38, -1, -31, 76, 1, 62, GROUND);
  perimeter(boxes, -38, 38, -31, 31, 5, WALL);
  // Central channel with foam edges and tow slabs.
  bx(boxes, -3, 0, -31, 6, 0.12, 62, WATER);
  bx(boxes, -3, 0.12, -30, 0.15, 0.15, 60, WATER, FOAM);
  bx(boxes, 2.85, 0.12, -30, 0.15, 0.15, 60, WATER, FOAM);
  bx(boxes, 3.6, 0, -30, 2, 0.08, 60, TOW);
  bx(boxes, -5.6, 0, -30, 2, 0.08, 60, TOW);
  bx(boxes, -11, 0, -30, 2, 0.12, 60, TOW);
  bx(boxes, 9, 0, -30, 2, 0.12, 60, TOW);
  // Sluice low walls flanking the channel (gaps at both bridges).
  bx(boxes, 3, 0, -30.8, 0.9, 1.2, 16.3, SLUICE);
  bx(boxes, -3.9, 0, -30.8, 0.9, 1.2, 16.3, SLUICE);
  bx(boxes, 3, 0, -11.5, 0.9, 1.2, 22, SLUICE);
  bx(boxes, -3.9, 0, -11.5, 0.9, 1.2, 22, SLUICE);
  bx(boxes, 3, 0, 13.5, 0.9, 1.2, 17.3, SLUICE);
  bx(boxes, -3.9, 0, 13.5, 0.9, 1.2, 17.3, SLUICE);
  // Gate platforms (top 1) at the bends + deck bridges (top 1.5) across.
  bx(boxes, -9.5, 0, -16, 18, 1, 3.2, DECK);
  bx(boxes, -9.5, 0, 10.5, 18, 1, 3.2, DECK);
  bx(boxes, -9.5, 1, -15.8, 18, 0.5, 0.3, DECK2);
  bx(boxes, -9.5, 1, 10.7, 18, 0.5, 0.3, DECK2);
  stairs(boxes, { axis: 'x', dir: 1, from: -12.3, fixed: -15.2, width: 2, count: 2, rise: 0.5, run: 1.4, color: STAIR });
  stairs(boxes, { axis: 'x', dir: -1, from: 11.3, fixed: -15.2, width: 2, count: 2, rise: 0.5, run: 1.4, color: STAIR });
  stairs(boxes, { axis: 'x', dir: 1, from: -12.3, fixed: 11.3, width: 2, count: 2, rise: 0.5, run: 1.4, color: STAIR });
  stairs(boxes, { axis: 'x', dir: -1, from: 11.3, fixed: 11.3, width: 2, count: 2, rise: 0.5, run: 1.4, color: STAIR });
  bx(boxes, 3.4, 0, -11, 1.2, 1.5, 1.2, NW2);
  bx(boxes, 3.4, 1.5, -10.6, 1.2, 0.4, 0.4, NW2, FOAM);
  bx(boxes, -4.6, 0, 6.5, 1.2, 1.5, 1.2, NW2);
  bx(boxes, -4.6, 1.5, 6.9, 1.2, 0.4, 0.4, NW2, FOAM);
  // NW gatehouse platform (top 2) with roof trim and a south stair.
  bx(boxes, -34, 0, -28, 13, 2, 9, GH);
  bx(boxes, -34, 2, -28, 13, 0.5, 0.5, GHROOF);
  bx(boxes, -34, 2, -19.5, 13, 0.5, 0.5, GHROOF);
  bx(boxes, -29, 2, -24, 2, 1.2, 2, GHROOF);
  bx(boxes, -32, 2, -21, 1.5, 1.1, 1.5, REED2);
  stairs(boxes, { axis: 'z', dir: -1, from: -15.4, fixed: -26.5, width: 2.5, count: 4, rise: 0.5, run: 0.9, color: STAIR });
  // SE boardwalk deck (top 2) on posts, west stair, crates.
  bx(boxes, 18, 1.6, 16, 15, 0.4, 10, DECK);
  bx(boxes, 18.4, 0, 16.4, 0.45, 1.6, 0.45, SLUICE2);
  bx(boxes, 32.1, 0, 16.4, 0.45, 1.6, 0.45, SLUICE2);
  bx(boxes, 18.4, 0, 25.1, 0.45, 1.6, 0.45, SLUICE2);
  bx(boxes, 32.1, 0, 25.1, 0.45, 1.6, 0.45, SLUICE2);
  bx(boxes, 18, 2, 16, 15, 0.45, 0.3, DECK2);
  bx(boxes, 18, 2, 25.7, 15, 0.45, 0.3, DECK2);
  stairs(boxes, { axis: 'x', dir: 1, from: 10.6, fixed: 19.5, width: 2.5, count: 4, rise: 0.5, run: 1.85, color: STAIR });
  bx(boxes, 29, 2, 19, 2.2, 1.2, 2.2, REED2);
  // Reed beds, fallen lock beams and towpath slabs off the lanes.
  bx(boxes, -18, 0, -8, 2.2, 1.35, 2.2, REED);
  bx(boxes, -17.8, 1.35, -7.8, 1.6, 1, 1.6, REED2);
  bx(boxes, 20, 0, -20, 2.2, 1.3, 2.2, REED);
  bx(boxes, -14, 0, 18, 2, 1.25, 2, REED2);
  bx(boxes, 12, 0, -4, 2.2, 1.35, 2.2, REED);
  bx(boxes, 28, 0, 6, 2, 1.3, 2, REED2);
  bx(boxes, -28, 0, 4, 2, 1.4, 2, REED);
  bx(boxes, 24, 0, -8, 2, 1.25, 2, REED2);
  bx(boxes, -32, 0, -10, 2.2, 1.3, 2.2, REED);
  bx(boxes, 28, 0, -28, 2, 1.35, 2, REED);
  bx(boxes, -18, 0, 26, 2.2, 1.4, 2.2, REED2);
  bx(boxes, 6, 0, 20, 2, 1.2, 2, REED);
  bx(boxes, -8, 0, -26, 2, 1.2, 2.05, SLUICE2);
  bx(boxes, 14, 0, 26, 2.2, 1.3, 2.2, REED2);
  bx(boxes, -22, 0, -18, 5, 0.5, 1.2, SLUICE2);
  bx(boxes, 16, 0, -17, 5, 0.5, 1.2, SLUICE2);
  // Lamp poles.
  bx(boxes, -36.5, 0, -29.5, 0.25, 3, 0.25, POLE);
  bx(boxes, -36.65, 3, -29.65, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 36.5, 0, -29.5, 0.25, 3, 0.25, POLE);
  bx(boxes, 36.35, 3, -29.65, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, 36.5, 0, 29.5, 0.25, 3, 0.25, POLE);
  bx(boxes, 36.35, 3, 29.35, 0.55, 0.25, 0.55, POLE, LAMP);
  bx(boxes, -36.5, 0, 29.5, 0.25, 3, 0.25, POLE);
  bx(boxes, -36.65, 3, 29.35, 0.55, 0.25, 0.55, POLE, LAMP);

  const nodes = [
    [-34, 0, -4],  // 0
    [-34, 0, 26],  // 1
    [34, 0, -26],  // 2
    [34, 0, -4],  // 3
    [34, 0, 26],  // 4
    [-25.25, 2, -23.5],  // 5
    [-13.8, 0, -14.2],  // 6
    [-11.6, 0.5, -14.2],  // 7
    [-10.2, 1, -14.2],  // 8
    [-5.5, 1, -14.2],  // 9
    [5.5, 1, -14.2],  // 10
    [9.2, 1, -14.2],  // 11
    [10.6, 0.5, -14.2],  // 12
    [12.5, 0, -14.2],  // 13
    [-25.25, 0, -14.5],  // 14
    [-25.25, 0.5, -15.85],  // 15
    [-25.25, 1.0, -16.75],  // 16
    [-25.25, 1.5, -17.65],  // 17
    [-25.25, 2, -18.55],  // 18
    [-24, 0, -4],  // 19
    [-10, 0.12, -4],  // 20
    [-10, 0.12, 20],  // 21
    [10, 0.12, -20],  // 22
    [10, 0.12, 4],  // 23
    [-13.8, 0, 12.3],  // 24
    [-11.6, 0.5, 12.3],  // 25
    [-10.2, 1, 12.3],  // 26
    [-5.5, 1, 12.3],  // 27
    [9.2, 1, 12.3],  // 28
    [12, 0, 12.3],  // 29
    [11.5, 0.5, 20.75],  // 30
    [13.4, 1.0, 20.75],  // 31
    [15.2, 1.5, 20.75],  // 32
    [17.1, 2.0, 20.75],  // 33
    [25, 2, 21],  // 34
    [8, 0, 16],  // 35
    [-20, 0, 20],  // 36
    [20, 0, -12],  // 37
    [22, 0, -24],  // 38
    [34, 0, 12],  // 39
  ];
  const links = [
    [0, 19], [1, 36], [2, 38], [3, 37], [4, 39],
    [5, 18],
    [6, 7], [6, 20],
    [7, 8], [8, 9], [9, 10], [10, 11], [11, 12], [12, 13],
    [13, 37],
    [14, 15], [14, 19],
    [15, 16], [16, 17], [17, 18],
    [19, 20],
    [20, 24],
    [21, 24],
    [22, 23], [22, 37], [22, 38],
    [24, 25], [24, 36],
    [25, 26], [26, 27], [27, 28], [28, 29],
    [29, 30], [29, 35],
    [30, 31], [31, 32], [32, 33], [33, 34],
    [35, 39],
  ];

  return {
    id: 'marshgate', name: 'MARSHGATE',
    spawns: spawns([[34, 0, 26], [-34, 0, -4], [-25.25, 0, -14.5], [34, 0, -26], [10, 0.12, 4], [12.5, 0, -14.2], [-10, 0.12, 20], [8, 0, 16]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

// ---------------------------------------------------------------------------
// BASALT: dark basalt flow field. A NW hex-column cluster (top 2) and a SE
// column rise (top 1.5) with perpendicular stairs, a central raised flow
// lobe (top 3) between stepped gully strips, a NE flow lobe (top 1.5), a
// raised west ridge (top 1) and a central stone causeway with pillars.
// Bounds: x in [-41,41], z in [-32,32].
// ---------------------------------------------------------------------------
function buildBasalt() {
  const boxes = [];
  const GROUND = 0x343942, WALL = 0x23262b, COL = 0x565d66, COL2 = 0x454b53,
    COL3 = 0x626a73, LOBE = 0x6b5a4a, LOBE2 = 0x5b4c3e, GULLY = 0x2e3238,
    GULLY2 = 0x3d434b, RIDGE = 0x4e555e, RIDGE2 = 0x5c645e, STAIR = 0x8c8474,
    CAUSE = 0x7a7568, PILLAR = 0x4a4f57, CAP = 0x2b2f36, EMBER = 0xff8a46,
    LAMP = 0xffb36e;

  bx(boxes, -41, -1, -32, 82, 1, 64, GROUND);
  perimeter(boxes, -41, 41, -32, 32, 5, WALL);
  // NW hex-column cluster (top 2) with cap blocks and an east stair.
  bx(boxes, -38, 0, -30, 12, 2, 12, COL);
  bx(boxes, -39, 0, -28, 2.5, 3, 3, COL2);
  bx(boxes, -35.5, 0, -24, 2.5, 2.6, 2.5, COL3);
  bx(boxes, -31, 0, -29, 3, 2.4, 3, COL2);
  bx(boxes, -34, 2, -26, 2, 0.8, 2, COL3);
  bx(boxes, -37, 1.5, -26.5, 2.5, 0.6, 2.5, COL);
  stairs(boxes, { axis: 'x', dir: -1, from: -22.2, fixed: -25.5, width: 2.2, count: 4, rise: 0.5, run: 0.95, color: STAIR });
  // SE column rise (top 1.5) with columns and a west stair.
  bx(boxes, 24, 0, 18, 13, 1.5, 11, COL2);
  bx(boxes, 30, 1.5, 23, 2.5, 1.1, 2.5, COL3);
  bx(boxes, 24.5, 0, 29.5, 2.5, 2.2, 2.5, COL);
  stairs(boxes, { axis: 'x', dir: 1, from: 15.9, fixed: 27, width: 2.2, count: 3, rise: 0.5, run: 0.7, color: STAIR });
  bx(boxes, 37, 0, 27, 0.7, 1.5, 2.2, COL);
  bx(boxes, 37.7, 0, 27, 0.7, 1, 2.2, COL2);
  bx(boxes, 38.4, 0, 27, 0.7, 0.5, 2.2, COL3);
  bx(boxes, 17.9, 1, 27, 6.1, 0.5, 2.2, COL3);
  // Central raised flow lobe (top 3) with cap stones.
  bx(boxes, -5, 0, -6, 11, 3, 8, LOBE);
  bx(boxes, -3, 3, -4, 2.5, 1.1, 2.5, LOBE2);
  bx(boxes, 3, 3, -3, 2, 1, 2, LOBE2);
  stairs(boxes, { axis: 'z', dir: -1, from: 5.6, fixed: -1, width: 2, count: 6, rise: 0.5, run: 0.6, color: STAIR });
  // Gully strips (top 0.12) flanking the lobe with ember seams.
  bx(boxes, -16, 0, -30, 8, 0.12, 60, GULLY);
  bx(boxes, 7, 0, -30, 8, 0.12, 60, GULLY);
  bx(boxes, -9.9, 0.12, -30, 0.15, 0.15, 60, GULLY, EMBER);
  bx(boxes, 6.85, 0.12, -30, 0.15, 0.15, 60, GULLY, EMBER);
  bx(boxes, -15.85, 0.12, -30, 0.15, 0.15, 60, GULLY, EMBER);
  bx(boxes, 14.85, 0.12, -30, 0.15, 0.15, 60, GULLY, EMBER);
  // NE raised flow lobe (top 1.5) with a south stair.
  bx(boxes, 20, 0, -30, 14, 1.5, 12, LOBE2);
  bx(boxes, 24, 1.5, -26, 2.5, 1, 2.5, LOBE);
  stairs(boxes, { axis: 'z', dir: -1, from: -14.4, fixed: 26.5, width: 2.4, count: 3, rise: 0.5, run: 1.2, color: STAIR });
  // West ridge (top 1) with caps and a north stair.
  bx(boxes, -40, 0, 6, 9, 1, 16, RIDGE);
  bx(boxes, -37, 1, 12, 2, 1.1, 2, RIDGE2);
  bx(boxes, -39, 1, 18, 2, 1, 2, RIDGE2);
  stairs(boxes, { axis: 'z', dir: 1, from: 1.6, fixed: -35.5, width: 2.2, count: 2, rise: 0.5, run: 2.2, color: STAIR });
  // Central stone causeway (top 1) with pillars between gully strips.
  bx(boxes, -8, 0, 16, 17, 1, 3, CAUSE);
  bx(boxes, -6, 1, 16.5, 0.6, 1, 0.6, PILLAR);
  bx(boxes, 0.5, 1, 16.5, 0.6, 1, 0.6, PILLAR);
  bx(boxes, 7, 1, 16.5, 0.6, 1, 0.6, PILLAR);
  stairs(boxes, { axis: 'z', dir: -1, from: 21.3, fixed: -2, width: 4.5, count: 2, rise: 0.5, run: 1.15, color: STAIR });
  bx(boxes, -0.75, 0, 15, 1.5, 0.5, 1, CAUSE);
  // Scattered basalt blocks off the lanes.
  bx(boxes, -23, 0, -20, 2.2, 1.35, 2.2, CAP);
  bx(boxes, -25, 0, -16, 2.6, 1.6, 2.2, COL2);
  bx(boxes, 12, 0, 8, 2.2, 1.3, 2.2, CAP);
  bx(boxes, -18, 0, 14, 2, 1.25, 2, COL3);
  bx(boxes, 30, 0, -8, 2.2, 1.4, 2.2, CAP);
  bx(boxes, -15, 0, 23, 2, 1.3, 2, COL2);
  bx(boxes, 18, 0, 12, 2, 1.25, 2, CAP);
  bx(boxes, -30, 0, -8, 2.2, 1.45, 2.2, CAP);
  bx(boxes, 34, 0, 8, 2, 1.3, 2, COL3);
  bx(boxes, -24, 0, -24, 2, 1.3, 2, CAP);
  bx(boxes, 8, 0, -20, 2.2, 1.35, 2.2, COL2);
  bx(boxes, -36, 0, 16, 2, 1.3, 2, CAP);
  bx(boxes, 34.5, 0, -20, 2.2, 1.4, 2.2, CAP);
  bx(boxes, -6, 0, -20, 2, 1.25, 2, COL3);
  bx(boxes, 14, 0, -12, 2, 1.3, 2, CAP);
  bx(boxes, -28, 0, 26, 2.2, 1.35, 2.2, COL2);
  // Corner lamp poles with ember heads.
  bx(boxes, 38.5, 0, -30.5, 0.25, 3, 0.25, CAP);
  bx(boxes, 38.35, 3, -30.65, 0.55, 0.25, 0.55, CAP, LAMP);
  bx(boxes, -12, 0, -30.5, 0.25, 3, 0.25, CAP);
  bx(boxes, -12.15, 3, -30.65, 0.55, 0.25, 0.55, CAP, LAMP);
  bx(boxes, -39.5, 0, 29.5, 0.25, 3, 0.25, CAP);
  bx(boxes, -39.65, 3, 29.35, 0.55, 0.25, 0.55, CAP, LAMP);
  bx(boxes, 22, 0, 29.5, 0.25, 3, 0.25, CAP);
  bx(boxes, 21.85, 3, 29.35, 0.55, 0.25, 0.55, CAP, LAMP);

  const nodes = [
    [-29, 2, -24],  // 0
    [-21.2, 0, -24.4],  // 1
    [-22.675, 0.5, -24.4],  // 2
    [-23.625, 1.0, -24.4],  // 3
    [-24.575, 1.5, -24.4],  // 4
    [-25.525, 2.0, -24.4],  // 5
    [14.2, 0.12, 28.1],  // 6
    [16.25, 0.5, 28.1],  // 7
    [16.95, 1.0, 28.1],  // 8
    [17.65, 1.5, 28.1],  // 9
    [27, 1.5, 28.1],  // 10
    [37.35, 1.5, 28.1],  // 11
    [38, 0, -28],  // 12
    [27.7, 1.5, -17.38],  // 13
    [27.7, 1.0, -16.18],  // 14
    [27.7, 0.5, -14.98],  // 15
    [27.7, 0, -13.2],  // 16
    [-34.4, 0, 0.5],  // 17
    [-34.4, 0.5, 2.7],  // 18
    [-34.4, 1.0, 4.9],  // 19
    [-33, 1, 14],  // 20
    [0.5, 0, 22.45],  // 21
    [0.25, 0.5, 20.75],  // 22
    [0.25, 1.0, 19.6],  // 23
    [-12, 0.12, 12],  // 24
    [-12, 0.12, -14],  // 25
    [11, 0.12, -14],  // 26
    [11, 0.12, 12],  // 27
    [-20, 0, 0],  // 28
    [-20, 0, -26],  // 29
    [20, 0, -14],  // 30
    [39.5, 0, 28.1],  // 31
    [38.05, 1.0, 28.1],  // 32
    [-12, 0.12, 28],  // 33
    [38.75, 0.5, 28.1],  // 34
    [38, 0, -8],  // 35
    [0, 3, 2.3],  // 36
    [0, 2, 3.5],  // 37
    [0, 1, 4.7],  // 38
    [0, 0, 6.2],  // 39
  ];
  const links = [
    [0, 5],
    [1, 2], [1, 29],
    [2, 3], [3, 4], [4, 5],
    [6, 7], [6, 27],
    [7, 8], [8, 9], [9, 10], [10, 11], [11, 32], [32, 34], [34, 31],
    [12, 35],
    [13, 14], [14, 15], [15, 16], [16, 30], [16, 35],
    [17, 18], [17, 28],
    [18, 19], [19, 20],     [21, 22], [21, 33],
    [22, 23],
    [24, 25], [24, 28], [24, 33], [25, 26], [25, 29],
    [26, 27], [26, 30],
    [27, 39],
    [28, 29],
    [30, 35],
    [31, 35],
    [36, 37], [37, 38], [38, 39],
  ];

  return {
    id: 'basalt', name: 'BASALT',
    spawns: spawns([[38, 0, -28], [-34.4, 0, 0.5], [27.7, 0, -13.2], [0.5, 0, 22.45], [14.2, 0.12, 28.1], [-29, 2, -24], [39.5, 0, 28.1], [-12, 0.12, -14]]),
    waypoints: graph(nodes, links),
    boxes,
  };
}

export const MAPS = [buildNeonside(), buildDuneworks(), buildFoundry(), buildFrosthollow(), buildOverpass(), buildCanalworks(), buildBreakwater(), buildSkydeck(), buildRedmesa(), buildQuarry(), buildSolar(), buildGrain(), buildBastion(), buildTidemark(), buildHighfield(), buildAshenvale(), buildCrossdock(), buildPinecrest(), buildEmberyard(), buildHarborline(), buildSequoia(), buildCanyonworks(), buildLockyard(), buildWindspire(), buildSiloworks(), buildMarshgate(), buildBasalt()];


// ---------------------------------------------------------------------------
// Validation. Checks, per map:
//  - spec counts: 8 spawns, 20-40 waypoints, 60-140 boxes
//  - spawn yaw is a finite number; link indices in range, symmetric, no self/dup
//  - no spawn/waypoint inside a box (0.15 shrink), every spawn/waypoint floor-supported
//  - perimeter enclosure (sampled at y=2 along the union bounds)
//  - link clearance: sampled points must not enter a box shrunk by 0.28
//    (shrink tolerance absorbs stair-chord grazing of tread corners; deep
//    wall/block penetration still fails)
//  - waypoint graph fully connected; every spawn reaches every spawn (BFS)
// ---------------------------------------------------------------------------
function insideShrunk(b, p, m, topShrink) {
  return p.x > b.x + m && p.x < b.x + b.w - m &&
         p.y > b.y - 0.05 && p.y < b.y + b.h - topShrink &&
         p.z > b.z + m && p.z < b.z + b.d - m;
}

function supported(boxes, p) {
  return boxes.some(b =>
    p.x >= b.x - 0.25 && p.x <= b.x + b.w + 0.25 &&
    p.z >= b.z - 0.25 && p.z <= b.z + b.d + 0.25 &&
    Math.abs(b.y + b.h - p.y) <= 0.6);
}

function insideAny(boxes, p) {
  return boxes.some(b => p.x > b.x && p.x < b.x + b.w && p.y > b.y && p.y < b.y + b.h && p.z > b.z && p.z < b.z + b.d);
}

function bfsReachable(waypoints, seeds) {
  const seen = new Set(seeds);
  const queue = [...seeds];
  while (queue.length) {
    const i = queue.shift();
    for (const j of waypoints[i].links) {
      if (!seen.has(j)) { seen.add(j); queue.push(j); }
    }
  }
  return seen;
}

function validateOne(map) {
  const errors = [], warnings = [];
  const boxes = map.boxes || [], wps = map.waypoints || [], spawns = map.spawns || [];
  const res = {
    id: map.id, name: map.name, boxes: boxes.length, waypoints: wps.length,
    spawns: spawns.length, links: 0, connected: false, spawnPairs: 0, errors, warnings,
  };

  if (spawns.length !== 8) errors.push(`spawns=${spawns.length}, expected 8`);
  if (wps.length < 20 || wps.length > 40) errors.push(`waypoints=${wps.length}, expected 20..40`);
  if (boxes.length < 60 || boxes.length > 140) errors.push(`boxes=${boxes.length}, expected 60..140`);

  // Links: range, symmetry, duplicates, self-links.
  let badLinks = false;
  wps.forEach((w, i) => {
    if (new Set(w.links).size !== w.links.length) warnings.push(`wp ${i} has duplicate links`);
    for (const j of w.links) {
      if (j === i) { errors.push(`wp ${i} self-link`); badLinks = true; }
      else if (!Number.isInteger(j) || j < 0 || j >= wps.length) { errors.push(`wp ${i} link out of range: ${j}`); badLinks = true; }
      else if (!wps[j].links.includes(i)) { errors.push(`wp ${i}->${j} not symmetric`); badLinks = true; }
    }
  });
  res.links = wps.reduce((s, w) => s + w.links.length, 0) / 2;

  // Points inside boxes / unsupported.
  const checkPoint = (p, label) => {
    const hit = boxes.findIndex(b => insideShrunk(b, p, 0.15, 0.15));
    if (hit >= 0) errors.push(`${label} (${p.x},${p.y},${p.z}) inside box #${hit}`);
    if (!supported(boxes, p)) errors.push(`${label} (${p.x},${p.y},${p.z}) has no floor support`);
  };
  wps.forEach((w, i) => checkPoint(w, `waypoint ${i}`));
  spawns.forEach((s, i) => {
    checkPoint(s, `spawn ${i}`);
    if (!Number.isFinite(s.yaw)) errors.push(`spawn ${i} yaw not finite`);
  });

  // Perimeter enclosure sampled along union bounds at y=2.
  if (boxes.length) {
    const minX = Math.min(...boxes.map(b => b.x)), maxX = Math.max(...boxes.map(b => b.x + b.w));
    const minZ = Math.min(...boxes.map(b => b.z)), maxZ = Math.max(...boxes.map(b => b.z + b.d));
    const span = (a, b) => { const out = []; for (let v = a; v <= b; v += 2) out.push(v); return out; };
    for (const x of span(minX + 0.5, maxX - 0.5)) {
      if (!insideAny(boxes, { x, y: 2, z: minZ + 0.5 })) errors.push(`perimeter gap north at x=${x}`);
      if (!insideAny(boxes, { x, y: 2, z: maxZ - 0.5 })) errors.push(`perimeter gap south at x=${x}`);
    }
    for (const z of span(minZ + 0.5, maxZ - 0.5)) {
      if (!insideAny(boxes, { x: minX + 0.5, y: 2, z })) errors.push(`perimeter gap west at z=${z}`);
      if (!insideAny(boxes, { x: maxX - 0.5, y: 2, z })) errors.push(`perimeter gap east at z=${z}`);
    }
  }

  // Link clearance sampling (step 0.4u, shrunk-box test).
  for (let i = 0; i < wps.length; i++) {
    for (const j of wps[i].links) {
      if (j <= i || j >= wps.length) continue;
      const a = wps[i], b = wps[j];
      if (Math.abs(a.y - b.y) > 6) warnings.push(`link ${i}-${j} vertical rise ${Math.abs(a.y - b.y).toFixed(1)} (check stairs)`);
      const dist = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const n = Math.max(2, Math.ceil(dist / 0.4));
      let blocked = -1;
      for (let s = 1; s < n; s++) {
        const t = s / n;
        const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
        blocked = boxes.findIndex(bx2 => insideShrunk(bx2, p, 0.28, 0.28));
        if (blocked >= 0) break;
      }
      if (blocked >= 0) { errors.push(`link ${i}-${j} blocked by box #${blocked}`); badLinks = true; }
    }
  }

  // Connectivity + spawn-to-spawn BFS.
  if (!badLinks && wps.length) {
    const reach = bfsReachable(wps, [0]);
    res.connected = reach.size === wps.length;
    if (!res.connected) errors.push(`waypoint graph disconnected: reached ${reach.size}/${wps.length} from wp 0`);

    const seeds = spawns.map((s, si) => {
      const cand = wps.map((w, wi) => wi).filter(wi => {
        const w = wps[wi];
        return Math.hypot(w.x - s.x, w.z - s.z) <= 8 && Math.abs(w.y - s.y) <= 3;
      });
      if (!cand.length) errors.push(`spawn ${si} has no waypoint within 8u`);
      return cand;
    });
    let pairs = 0;
    for (let a = 0; a < spawns.length; a++) {
      if (!seeds[a].length) continue;
      const r = bfsReachable(wps, seeds[a]);
      for (let b = 0; b < spawns.length; b++) {
        if (seeds[b].some(wi => r.has(wi))) pairs++;
      }
    }
    res.spawnPairs = pairs;
    const total = spawns.length * spawns.length;
    if (pairs !== total) errors.push(`spawn reachability ${pairs}/${total} pairs`);
  }

  return res;
}

export function validateMaps(maps = MAPS) {
  const report = { ok: true, maps: [], errors: [] };
  for (const map of maps) {
    let r;
    try {
      r = validateOne(map);
    } catch (e) {
      r = { id: map && map.id, name: map && map.name, boxes: 0, waypoints: 0, spawns: 0, links: 0, connected: false, spawnPairs: 0, errors: [`exception: ${e.message}`], warnings: [] };
    }
    report.maps.push(r);
    report.errors.push(...r.errors.map(e => `[${r.id}] ${e}`));
  }
  report.ok = report.errors.length === 0;
  return report;
}

export default MAPS;
