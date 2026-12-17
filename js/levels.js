(() => {
  const GF = (globalThis.GradientForge = globalThis.GradientForge || {});

  function seeded(seed) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function gaussian(rng) {
    const u1 = Math.max(1e-7, rng());
    const u2 = rng();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }

  function genLinearDiagonal() {
    const rng = seeded(101);
    const pts = [];
    for (let i = 0; i < 16; i++) {
      const cx = -0.62 + gaussian(rng) * 0.25;
      const cy = 0.56 + gaussian(rng) * 0.25;
      if (cx - cy < -0.25) pts.push({ x: clamp(cx), y: clamp(cy), label: 0 });
    }
    for (let i = 0; i < 16; i++) {
      const cx = 0.62 + gaussian(rng) * 0.25;
      const cy = -0.56 + gaussian(rng) * 0.25;
      if (cx - cy > 0.25) pts.push({ x: clamp(cx), y: clamp(cy), label: 1 });
    }
    return pts;
  }

  function genOffCenter() {
    const rng = seeded(202);
    const pts = [];
    // Split line: 0.9*x + 0.7*y - 0.65 = 0
    while (pts.length < 34) {
      const x = (rng() * 2 - 1) * 1.25;
      const y = (rng() * 2 - 1) * 1.25;
      const val = 0.9 * x + 0.7 * y - 0.65;
      if (Math.abs(val) < 0.22) continue;
      const label = val > 0 ? 1 : 0;
      const countLabel = pts.filter((p) => p.label === label).length;
      if (countLabel >= 17) continue;
      pts.push({ x, y, label });
    }
    return pts;
  }

  function genCorridor() {
    const rng = seeded(303);
    const pts = [];
    // Cobalt band: |y - 0.3*x| < 0.38; Ember outside |y - 0.3*x| > 0.62
    let c0 = 0;
    let c1 = 0;
    while (c0 < 22 || c1 < 18) {
      const x = (rng() * 2 - 1) * 1.25;
      const y = (rng() * 2 - 1) * 1.25;
      const d = Math.abs(y - 0.3 * x);
      if (d < 0.34 && c1 < 18) {
        pts.push({ x, y, label: 1 });
        c1++;
      } else if (d > 0.62 && c0 < 22) {
        // Ensure both sides of corridor have Ember crystals
        const side = y - 0.3 * x > 0 ? 1 : -1;
        const sideCount = pts.filter((p) => p.label === 0 && (p.y - 0.3 * p.x > 0 ? 1 : -1) === side).length;
        if (sideCount < 11) {
          pts.push({ x, y, label: 0 });
          c0++;
        }
      }
    }
    return pts;
  }

  function genCornerVault() {
    const rng = seeded(404);
    const pts = [];
    // Upper-right quadrant x > 0.12 && y > 0.12 is Cobalt (1), rest Ember (0)
    let c0 = 0;
    let c1 = 0;
    while (c0 < 24 || c1 < 16) {
      const x = (rng() * 2 - 1) * 1.25;
      const y = (rng() * 2 - 1) * 1.25;
      if (x > 0.24 && y > 0.24 && c1 < 16) {
        pts.push({ x, y, label: 1 });
        c1++;
      } else if ((x < -0.05 || y < -0.05) && c0 < 24) {
        pts.push({ x, y, label: 0 });
        c0++;
      }
    }
    return pts;
  }

  function genXOR() {
    const rng = seeded(505);
    const pts = [];
    const centers = [
      { cx: 0.72, cy: 0.72, label: 1 },
      { cx: -0.72, cy: -0.72, label: 1 },
      { cx: -0.72, cy: 0.72, label: 0 },
      { cx: 0.72, cy: -0.72, label: 0 },
    ];
    for (const q of centers) {
      let added = 0;
      while (added < 10) {
        const x = q.cx + gaussian(rng) * 0.22;
        const y = q.cy + gaussian(rng) * 0.22;
        if (Math.abs(x) < 0.24 || Math.abs(y) < 0.24) continue;
        if (Math.sign(x) !== Math.sign(q.cx) || Math.sign(y) !== Math.sign(q.cy)) continue;
        pts.push({ x: clamp(x), y: clamp(y), label: q.label });
        added++;
      }
    }
    return pts;
  }

  function genHalo() {
    const rng = seeded(606);
    const pts = [];
    // Inner Ember disk r < 0.52, Outer Cobalt ring 0.86 < r < 1.26
    for (let i = 0; i < 20; i++) {
      const r = Math.sqrt(rng()) * 0.5;
      const theta = rng() * Math.PI * 2;
      pts.push({ x: r * Math.cos(theta), y: r * Math.sin(theta), label: 0 });
    }
    for (let i = 0; i < 26; i++) {
      const r = 0.88 + rng() * 0.36;
      const theta = (i / 26) * Math.PI * 2 + (rng() - 0.5) * 0.18;
      pts.push({ x: r * Math.cos(theta), y: r * Math.sin(theta), label: 1 });
    }
    return pts;
  }

  function genSineWave() {
    const rng = seeded(707);
    const pts = [];
    let c0 = 0;
    let c1 = 0;
    while (c0 < 24 || c1 < 24) {
      const x = (rng() * 2 - 1) * 1.3;
      const y = (rng() * 2 - 1) * 1.25;
      const wave = 0.55 * Math.sin(2.5 * x);
      const diff = y - wave;
      if (diff > 0.24 && c1 < 24) {
        pts.push({ x, y, label: 1 });
        c1++;
      } else if (diff < -0.24 && c0 < 24) {
        pts.push({ x, y, label: 0 });
        c0++;
      }
    }
    return pts;
  }

  function genTwinMoons() {
    const rng = seeded(808);
    const pts = [];
    const perMoon = 26;
    for (let i = 0; i < perMoon; i++) {
      const t = (i / (perMoon - 1)) * Math.PI;
      const noiseX = gaussian(rng) * 0.06;
      const noiseY = gaussian(rng) * 0.06;
      // Upper moon (Ember)
      pts.push({
        x: clamp(Math.cos(t) * 0.78 - 0.34 + noiseX),
        y: clamp(Math.sin(t) * 0.78 - 0.15 + noiseY),
        label: 0,
      });
      // Lower moon (Cobalt)
      pts.push({
        x: clamp(0.34 - Math.cos(t) * 0.78 + gaussian(rng) * 0.06),
        y: clamp(0.15 - Math.sin(t) * 0.78 + gaussian(rng) * 0.06),
        label: 1,
      });
    }
    return pts;
  }

  function genLattice3x3() {
    const rng = seeded(909);
    const pts = [];
    const centers = [-0.88, 0, 0.88];
    for (let ix = 0; ix < 3; ix++) {
      for (let iy = 0; iy < 3; iy++) {
        const label = (ix + iy) % 2 === 0 ? 1 : 0;
        const cx = centers[ix];
        const cy = centers[iy];
        for (let k = 0; k < 6; k++) {
          const angle = (k / 6) * Math.PI * 2 + rng() * 0.4;
          const r = 0.08 + rng() * 0.16;
          pts.push({
            x: clamp(cx + Math.cos(angle) * r),
            y: clamp(cy + Math.sin(angle) * r),
            label,
          });
        }
      }
    }
    return pts;
  }

  function genSpiral() {
    const rng = seeded(1010);
    const pts = [];
    const perArm = 34;
    for (let i = 0; i < perArm; i++) {
      const frac = (i + 1) / (perArm + 1);
      const r = 0.14 + frac * 1.12;
      const theta = frac * 2.55 * Math.PI;
      const jx0 = gaussian(rng) * 0.03;
      const jy0 = gaussian(rng) * 0.03;
      pts.push({
        x: clamp(r * Math.cos(theta) + jx0),
        y: clamp(r * Math.sin(theta) + jy0),
        label: 0,
      });
      const jx1 = gaussian(rng) * 0.03;
      const jy1 = gaussian(rng) * 0.03;
      pts.push({
        x: clamp(r * Math.cos(theta + Math.PI) + jx1),
        y: clamp(r * Math.sin(theta + Math.PI) + jy1),
        label: 1,
      });
    }
    return pts;
  }

  function clamp(v) {
    return Math.max(-1.35, Math.min(1.35, v));
  }

  const CAMPAIGN_LEVELS = [
    {
      id: 1,
      slug: 'first-cut',
      name: 'First Cut',
      subtitle: 'Single Hyperplane',
      concept: 'Weights rotate your decision boundary; one linear cut splits separable clusters.',
      hint: 'Drag the glowing handle right on the canvas—or dial wx positive and wy negative.',
      points: genLinearDiagonal(),
      startHidden: [],
      allowHidden: false,
      allowSecondLayer: false,
      defaultAct: 'tanh',
      initialState: {
        layers: [{ weights: [[-1.1, 1.4]], biases: [0.05] }],
      },
      passAccuracy: 0.96,
      parNeurons: 0,
      star3Mode: 'manual',
      star3MaxPulses: 0,
      star3MaxLoss: 0.45,
      star3Desc: '0 hidden neurons, hand-tuned (0 backprop)',
    },
    {
      id: 2,
      slug: 'off-center',
      name: 'Off-Center',
      subtitle: 'The Power of Bias',
      concept: 'Without bias b, a linear cut is pinned to the origin (0, 0). Bias slides it free.',
      hint: 'Rotate the normal toward the top-right Cobalt cluster, then slide the center point or dial bias b negative.',
      points: genOffCenter(),
      startHidden: [],
      allowHidden: false,
      allowSecondLayer: false,
      defaultAct: 'tanh',
      initialState: {
        layers: [{ weights: [[1.2, 0.9]], biases: [0.4] }],
      },
      passAccuracy: 0.96,
      parNeurons: 0,
      star3Mode: 'manual',
      star3MaxPulses: 0,
      star3MaxLoss: 0.45,
      star3Desc: '0 hidden neurons, hand-tuned (0 backprop)',
    },
    {
      id: 3,
      slug: 'corridor',
      name: 'The Corridor',
      subtitle: 'Two-Wall Folding',
      concept: 'A single line cannot trap a stripe. Two hidden neurons fold space into a band.',
      hint: 'Align H1 and H2 parallel on opposite borders of the Cobalt stripe, then combine them at the Output.',
      points: genCorridor(),
      startHidden: [2],
      allowHidden: true,
      allowSecondLayer: false,
      defaultAct: 'tanh',
      initialState: {
        layers: [
          { weights: [[0.5, 1.6], [0.5, -1.6]], biases: [0.5, 0.5] },
          { weights: [[1.2, 1.2]], biases: [-0.8] },
        ],
      },
      passAccuracy: 0.95,
      parNeurons: 2,
      star3Mode: 'pulses',
      star3MaxPulses: 2,
      star3MaxLoss: 0.35,
      star3Desc: '≤ 2 hidden neurons & ≤ 2 Backprop pulses',
    },
    {
      id: 4,
      slug: 'corner-vault',
      name: 'Corner Vault',
      subtitle: 'Geometric AND Gate',
      concept: 'Intersect two perpendicular cuts to carve out a single quadrant.',
      hint: 'Set one hidden neuron to cut vertically (x) and one horizontally (y), then raise the Output bias threshold.',
      points: genCornerVault(),
      startHidden: [2],
      allowHidden: true,
      allowSecondLayer: false,
      defaultAct: 'tanh',
      initialState: {
        layers: [
          { weights: [[1.5, -0.3], [-0.3, 1.5]], biases: [-0.4, -0.4] },
          { weights: [[1.3, 1.3]], biases: [0.3] },
        ],
      },
      passAccuracy: 0.95,
      parNeurons: 2,
      star3Mode: 'pulses',
      star3MaxPulses: 2,
      star3MaxLoss: 0.35,
      star3Desc: '≤ 2 hidden neurons & ≤ 2 Backprop pulses',
    },
    {
      id: 5,
      slug: 'xor-gate',
      name: 'The XOR Gate',
      subtitle: 'Non-Linear Classic',
      concept: 'Linear cuts fail on alternating quadrants. Two nonlinear neurons bend the plane into a saddle.',
      hint: 'Place two parallel diagonal walls bracketing the Cobalt diagonal, or use a quick Backprop pulse to watch it snap.',
      points: genXOR(),
      startHidden: [2],
      allowHidden: true,
      allowSecondLayer: false,
      defaultAct: 'tanh',
      seed: 42,
      passAccuracy: 0.95,
      parNeurons: 2,
      star3Mode: 'pulses',
      star3MaxPulses: 3,
      star3MaxLoss: 0.3,
      star3Desc: '≤ 2 hidden neurons & ≤ 3 Backprop pulses',
    },
    {
      id: 6,
      slug: 'solar-halo',
      name: 'Solar Halo',
      subtitle: 'Polygon Enclosure',
      concept: 'Three hidden cuts surround a core like a triangle—the foundation of radial boundaries.',
      hint: 'Use 3 hidden neurons angled ~120° apart around the Ember core (or experiment with sin!).',
      points: genHalo(),
      startHidden: [3],
      allowHidden: true,
      allowSecondLayer: false,
      defaultAct: 'tanh',
      passAccuracy: 0.95,
      parNeurons: 3,
      star3Mode: 'loss',
      star3MaxLoss: 0.22,
      star3Desc: '≤ 3 hidden neurons & Loss < 0.22',
    },
    {
      id: 7,
      slug: 'sine-front',
      name: 'Sine Front',
      subtitle: 'Activation Inductive Bias',
      concept: 'Choosing the right activation function shrinks a complex curve into a tiny network.',
      hint: 'Try switching a hidden neuron to sin activation—periodic geometry matches a wavefront with only 2 neurons!',
      points: genSineWave(),
      startHidden: [2],
      allowHidden: true,
      allowSecondLayer: false,
      defaultAct: 'tanh',
      passAccuracy: 0.95,
      parNeurons: 2,
      star3Mode: 'loss',
      star3MaxLoss: 0.22,
      star3Desc: '≤ 2 hidden neurons & Loss < 0.22',
    },
    {
      id: 8,
      slug: 'twin-crescents',
      name: 'Twin Crescents',
      subtitle: 'Curved Manifold',
      concept: 'Interlocking moons require an S-shaped boundary woven from multiple cooperating neurons.',
      hint: 'Three tanh neurons can weave an S-curve cleanly between the crescents. Watch their mini-maps!',
      points: genTwinMoons(),
      startHidden: [3],
      allowHidden: true,
      allowSecondLayer: true,
      defaultAct: 'tanh',
      passAccuracy: 0.96,
      parNeurons: 3,
      star3Mode: 'loss',
      star3MaxLoss: 0.2,
      star3Desc: '≤ 3 hidden neurons & Loss < 0.20',
    },
    {
      id: 9,
      slug: 'lattice-matrix',
      name: 'Lattice 3×3',
      subtitle: 'Deep Composition',
      concept: 'Repeating islands reward either periodic sin features or composing cuts across 2 hidden layers.',
      hint: 'Enable Layer 2 or flip hidden neurons to sin so wave crests align with the 3×3 checkerboard!',
      points: genLattice3x3(),
      startHidden: [4, 2],
      allowHidden: true,
      allowSecondLayer: true,
      defaultAct: 'sin',
      passAccuracy: 0.94,
      parNeurons: 6,
      star3Mode: 'loss',
      star3MaxLoss: 0.25,
      star3Desc: '≤ 6 hidden neurons & Loss < 0.25',
    },
    {
      id: 10,
      slug: 'forge-spiral',
      name: 'Forge Spiral',
      subtitle: 'Final Boss Manifold',
      concept: 'Dual intertwined spirals demand depth, width, and coordinated nonlinear features.',
      hint: 'Use 2 hidden layers (e.g. 6 → 4) with tanh or sin activations and let Adam sculpt the spiral arms.',
      points: genSpiral(),
      startHidden: [6, 4],
      allowHidden: true,
      allowSecondLayer: true,
      defaultAct: 'tanh',
      passAccuracy: 0.94,
      parNeurons: 10,
      star3Mode: 'loss',
      star3MaxLoss: 0.24,
      star3Desc: '≤ 10 hidden neurons & Loss < 0.24',
    },
  ];

  const SANDBOX_LEVEL = {
    id: 0,
    slug: 'sandbox',
    name: 'Free Forge',
    subtitle: 'Open Sandbox',
    concept: 'Click the canvas to place Ember or Cobalt crystals, build any architecture, and forge custom manifolds.',
    hint: 'Left-click places the selected class crystal; right-click removes the nearest crystal.',
    points: genTwinMoons(),
    startHidden: [4, 2],
    allowHidden: true,
    allowSecondLayer: true,
    defaultAct: 'tanh',
    passAccuracy: 0.95,
    parNeurons: 12,
    star3Mode: 'loss',
    star3MaxLoss: 0.2,
    star3Desc: 'Sandbox — experiment freely',
    isSandbox: true,
  };

  GF.Levels = {
    CAMPAIGN_LEVELS,
    SANDBOX_LEVEL,
    presets: {
      xor: genXOR,
      halo: genHalo,
      moons: genTwinMoons,
      spiral: genSpiral,
      lattice: genLattice3x3,
    },
  };
})();
