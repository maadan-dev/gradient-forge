import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const ctx = { Math, Float64Array, Array, Object, Number, console };
ctx.globalThis = ctx;

vm.runInNewContext(fs.readFileSync(new URL('../js/neural.js', import.meta.url), 'utf8'), ctx);
vm.runInNewContext(fs.readFileSync(new URL('../js/levels.js', import.meta.url), 'utf8'), ctx);

const { NeuralNet } = ctx.GradientForge.Neural;
const { CAMPAIGN_LEVELS } = ctx.GradientForge.Levels;

// 1. Finite-difference gradient check across all activations
console.log('1. Running analytic vs. numerical gradient check...');
const testPts = [
  { x: -0.7, y: 0.4, label: 0 },
  { x: 0.8, y: -0.5, label: 1 },
  { x: 0.2, y: 0.9, label: 1 },
  { x: -0.3, y: -0.8, label: 0 },
];

for (const act of ['tanh', 'relu', 'sin', 'linear']) {
  const net = new NeuralNet([3, 2], act, 77);
  const l2 = 0.001;
  const { dW, dB } = net.computeGradients(testPts, l2);
  const eps = 1e-6;
  let maxErr = 0;

  for (let l = 0; l < net.layers.length; l++) {
    const layer = net.layers[l];
    for (let i = 0; i < layer.fanOut; i++) {
      // Bias check
      const origB = layer.biases[i];
      layer.biases[i] = origB + eps;
      const lp = net.computeGradients(testPts, l2).loss;
      layer.biases[i] = origB - eps;
      const lm = net.computeGradients(testPts, l2).loss;
      layer.biases[i] = origB;
      const numB = (lp - lm) / (2 * eps);
      maxErr = Math.max(maxErr, Math.abs(numB - dB[l][i]));

      // Weight check
      for (let j = 0; j < layer.fanIn; j++) {
        const origW = layer.weights[i][j];
        layer.weights[i][j] = origW + eps;
        const lwp = net.computeGradients(testPts, l2).loss;
        layer.weights[i][j] = origW - eps;
        const lwm = net.computeGradients(testPts, l2).loss;
        layer.weights[i][j] = origW;
        const numW = (lwp - lwm) / (2 * eps);
        maxErr = Math.max(maxErr, Math.abs(numW - dW[l][i][j]));
      }
    }
  }
  console.log(`   [${act}] max gradient error = ${maxErr.toExponential(3)}`);
  assert.ok(maxErr < 1e-5, `Gradient check failed for ${act}: ${maxErr}`);
}

// 2. Verify every campaign level converges from its exact default starting seed at Par
console.log('\n2. Verifying all 10 campaign levels converge from exact default state at Par...');
for (const lvl of CAMPAIGN_LEVELS) {
  const seed = lvl.seed ?? lvl.id * 137 + 42;
  const net = new NeuralNet(lvl.startHidden, lvl.defaultAct, seed);
  if (lvl.initialState) net.applyState(lvl.initialState);
  const epochs = lvl.id >= 9 ? 500 : 280;
  net.trainStep(lvl.points, { lr: 0.075, steps: epochs, l2: 0.0003 });
  const ev = net.evaluateDataset(lvl.points);

  console.log(
    `   L${String(lvl.id).padStart(2, '0')} ${lvl.name.padEnd(16)} | arch=[2,${lvl.startHidden.join(',') || '-'},1] (${lvl.defaultAct}) | seed=${seed} | acc=${(ev.accuracy * 100).toFixed(1)}% | loss=${ev.loss.toFixed(3)}`
  );
  assert.ok(
    ev.accuracy >= lvl.passAccuracy,
    `Level ${lvl.id} (${lvl.name}) default seed only reached ${(ev.accuracy * 100).toFixed(1)}% < ${(lvl.passAccuracy * 100).toFixed(0)}%`
  );
  assert.ok(
    ev.loss < lvl.star3MaxLoss,
    `Level ${lvl.id} (${lvl.name}) default seed loss ${ev.loss.toFixed(3)} did not beat 3-star target ${lvl.star3MaxLoss}`
  );
}

console.log('\nALL CHECKS PASSED!');
