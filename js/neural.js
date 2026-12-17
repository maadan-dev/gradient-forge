(() => {
  const GF = (globalThis.GradientForge = globalThis.GradientForge || {});

  const ACTIVATIONS = {
    tanh: {
      label: 'tanh',
      fn: (z) => Math.tanh(z),
      df: (z, a) => 1 - a * a,
    },
    relu: {
      label: 'ReLU',
      fn: (z) => (z > 0 ? z : 0),
      df: (z) => (z > 0 ? 1 : 0),
    },
    sin: {
      label: 'sin',
      fn: (z) => Math.sin(z),
      df: (z) => Math.cos(z),
    },
    linear: {
      label: 'lin',
      fn: (z) => z,
      df: () => 1,
    },
  };

  function sigmoid(z) {
    if (z >= 0) {
      const e = Math.exp(-z);
      return 1 / (1 + e);
    }
    const e = Math.exp(z);
    return e / (1 + e);
  }

  function bceLoss(z, y) {
    // Numerically stable binary cross-entropy from logit z
    const maxZ = z > 0 ? z : 0;
    return maxZ - z * y + Math.log1p(Math.exp(-Math.abs(z)));
  }

  function createRng(seed = 42) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  class NeuralNet {
    /**
     * @param {number[]} hiddenSizes - e.g. [], [2], [3], [6, 4]
     * @param {string} defaultActivation - 'tanh' | 'relu' | 'sin' | 'linear'
     * @param {number} seed
     */
    constructor(hiddenSizes = [2], defaultActivation = 'tanh', seed = 1337) {
      this.defaultActivation = defaultActivation;
      this.seed = seed;
      this.layers = [];
      this.epoch = 0;
      this.adamT = 0;
      this.build(hiddenSizes, defaultActivation, seed);
    }

    build(hiddenSizes = [], defaultActivation = this.defaultActivation, seed = this.seed) {
      this.hiddenSizes = hiddenSizes.filter((n) => n > 0).map((n) => Math.min(6, Math.max(1, n)));
      this.defaultActivation = defaultActivation;
      this.layerSizes = [2, ...this.hiddenSizes, 1];
      this.epoch = 0;
      this.adamT = 0;

      const rng = createRng(seed);
      this.layers = [];

      for (let l = 1; l < this.layerSizes.length; l++) {
        const fanIn = this.layerSizes[l - 1];
        const fanOut = this.layerSizes[l];
        const isOutput = l === this.layerSizes.length - 1;
        const scale = isOutput
          ? Math.sqrt(1.5 / fanIn)
          : defaultActivation === 'relu'
            ? Math.sqrt(2.2 / fanIn)
            : Math.sqrt(2.0 / fanIn);

        const weights = [];
        const biases = [];
        const activations = [];
        const mW = [];
        const vW = [];
        const mB = [];
        const vB = [];

        for (let i = 0; i < fanOut; i++) {
          const row = [];
          const mRow = [];
          const vRow = [];
          for (let j = 0; j < fanIn; j++) {
            const u = (rng() * 2 - 1) * scale;
            row.push(Math.abs(u) < 0.2 ? (u >= 0 ? 0.35 : -0.35) : u);
            mRow.push(0);
            vRow.push(0);
          }
          weights.push(row);
          mW.push(mRow);
          vW.push(vRow);
          biases.push((rng() * 2 - 1) * 0.25);
          mB.push(0);
          vB.push(0);
          activations.push(isOutput ? 'sigmoid' : defaultActivation);
        }

        this.layers.push({
          fanIn,
          fanOut,
          isOutput,
          weights,
          biases,
          activations,
          mW,
          vW,
          mB,
          vB,
        });
      }
    }

    resetAdam() {
      this.adamT = 0;
      for (const layer of this.layers) {
        for (let i = 0; i < layer.fanOut; i++) {
          layer.mB[i] = 0;
          layer.vB[i] = 0;
          for (let j = 0; j < layer.fanIn; j++) {
            layer.mW[i][j] = 0;
            layer.vW[i][j] = 0;
          }
        }
      }
    }

    cloneWeights() {
      return this.layers.map((l) => ({
        weights: l.weights.map((r) => [...r]),
        biases: [...l.biases],
        activations: [...l.activations],
      }));
    }

    applyState(spec) {
      if (!spec || !spec.layers) return;
      for (let l = 0; l < this.layers.length && l < spec.layers.length; l++) {
        const src = spec.layers[l];
        const dst = this.layers[l];
        if (src.weights) {
          for (let i = 0; i < dst.fanOut && i < src.weights.length; i++) {
            for (let j = 0; j < dst.fanIn && j < src.weights[i].length; j++) {
              dst.weights[i][j] = src.weights[i][j];
            }
          }
        }
        if (src.biases) {
          for (let i = 0; i < dst.fanOut && i < src.biases.length; i++) {
            dst.biases[i] = src.biases[i];
          }
        }
        if (src.activations && !dst.isOutput) {
          for (let i = 0; i < dst.fanOut && i < src.activations.length; i++) {
            dst.activations[i] = src.activations[i];
          }
        }
      }
      this.resetAdam();
    }

    get hiddenNeuronCount() {
      return this.hiddenSizes.reduce((acc, n) => acc + n, 0);
    }

    get activeWireCount() {
      let count = 0;
      for (const layer of this.layers) {
        for (let i = 0; i < layer.fanOut; i++) {
          for (let j = 0; j < layer.fanIn; j++) {
            if (Math.abs(layer.weights[i][j]) > 0.02) count++;
          }
        }
      }
      return count;
    }

    /**
     * Resize a hidden layer while preserving existing weights where possible.
     */
    setHiddenLayerSize(hiddenIndex, newSize) {
      const clamped = Math.max(0, Math.min(6, newSize));
      const oldLayers = this.layers;
      const oldHidden = [...this.hiddenSizes];

      const nextHidden = [...oldHidden];
      if (hiddenIndex >= nextHidden.length) {
        if (clamped > 0) nextHidden.push(clamped);
      } else if (clamped === 0) {
        nextHidden.splice(hiddenIndex, 1);
      } else {
        nextHidden[hiddenIndex] = clamped;
      }

      const prevSeed = (this.seed + this.epoch * 17 + nextHidden.join('').length * 31 + clamped * 7) | 0;
      this.build(nextHidden, this.defaultActivation, prevSeed);

      // Preserve overlapping weights/biases when hidden layer count stays the same
      if (oldHidden.length === this.hiddenSizes.length) {
        for (let l = 0; l < this.layers.length; l++) {
          const dst = this.layers[l];
          const src = oldLayers[l];
          if (!src) continue;
          const outMin = Math.min(dst.fanOut, src.fanOut);
          const inMin = Math.min(dst.fanIn, src.fanIn);
          for (let i = 0; i < outMin; i++) {
            dst.biases[i] = src.biases[i];
            if (!dst.isOutput && src.activations[i]) {
              dst.activations[i] = src.activations[i];
            }
            for (let j = 0; j < inMin; j++) {
              dst.weights[i][j] = src.weights[i][j];
            }
          }
        }
      }
      this.resetAdam();
    }

    setAllActivations(actName) {
      if (!ACTIVATIONS[actName]) return;
      this.defaultActivation = actName;
      for (const layer of this.layers) {
        if (layer.isOutput) continue;
        for (let i = 0; i < layer.fanOut; i++) {
          layer.activations[i] = actName;
        }
      }
      this.resetAdam();
    }

    setNeuronActivation(layerIdx, neuronIdx, actName) {
      const layer = this.layers[layerIdx];
      if (!layer || layer.isOutput || !ACTIVATIONS[actName]) return;
      layer.activations[neuronIdx] = actName;
      this.resetAdam();
    }

    setWeight(layerIdx, toIdx, fromIdx, value) {
      const layer = this.layers[layerIdx];
      if (!layer) return;
      layer.weights[toIdx][fromIdx] = Math.max(-8, Math.min(8, value));
      this.resetAdam();
    }

    setBias(layerIdx, neuronIdx, value) {
      const layer = this.layers[layerIdx];
      if (!layer) return;
      layer.biases[neuronIdx] = Math.max(-6, Math.min(6, value));
      this.resetAdam();
    }

    /**
     * Forward pass returning output probability p in (0, 1).
     * Fast path for heatmap rendering.
     */
    predict(x, y) {
      let prev0 = x;
      let prev1 = y;
      let prev = null;

      for (let l = 0; l < this.layers.length; l++) {
        const layer = this.layers[l];
        const W = layer.weights;
        const B = layer.biases;
        const acts = layer.activations;
        const fanOut = layer.fanOut;
        const fanIn = layer.fanIn;

        if (layer.isOutput) {
          let z = B[0];
          const row = W[0];
          if (l === 0) {
            z += row[0] * prev0 + row[1] * prev1;
          } else {
            for (let j = 0; j < fanIn; j++) {
              z += row[j] * prev[j];
            }
          }
          return sigmoid(z);
        }

        const next = new Float64Array(fanOut);
        if (l === 0) {
          for (let i = 0; i < fanOut; i++) {
            const row = W[i];
            const z = B[i] + row[0] * prev0 + row[1] * prev1;
            next[i] = ACTIVATIONS[acts[i]].fn(z);
          }
        } else {
          for (let i = 0; i < fanOut; i++) {
            const row = W[i];
            let z = B[i];
            for (let j = 0; j < fanIn; j++) {
              z += row[j] * prev[j];
            }
            next[i] = ACTIVATIONS[acts[i]].fn(z);
          }
        }
        prev = next;
      }
      return 0.5;
    }

    /**
     * Forward pass returning full activations and pre-activations for backprop or inspection.
     */
    forwardDetailed(x, y) {
      const a = [[x, y]];
      const z = [];

      for (let l = 0; l < this.layers.length; l++) {
        const layer = this.layers[l];
        const prev = a[l];
        const zl = new Array(layer.fanOut);
        const al = new Array(layer.fanOut);

        for (let i = 0; i < layer.fanOut; i++) {
          let sum = layer.biases[i];
          const row = layer.weights[i];
          for (let j = 0; j < layer.fanIn; j++) {
            sum += row[j] * prev[j];
          }
          zl[i] = sum;
          al[i] = layer.isOutput ? sigmoid(sum) : ACTIVATIONS[layer.activations[i]].fn(sum);
        }
        z.push(zl);
        a.push(al);
      }

      return { a, z, p: a[a.length - 1][0], logit: z[z.length - 1][0] };
    }

    /**
     * Evaluate a specific neuron's output at (x, y) for mini-heatmap preview.
     * layerIdx: 0-based index into this.layers (0 = first hidden or output if no hidden).
     */
    evalNeuron(layerIdx, neuronIdx, x, y) {
      let prev = [x, y];
      for (let l = 0; l <= layerIdx && l < this.layers.length; l++) {
        const layer = this.layers[l];
        const next = new Array(layer.fanOut);
        for (let i = 0; i < layer.fanOut; i++) {
          let sum = layer.biases[i];
          const row = layer.weights[i];
          for (let j = 0; j < layer.fanIn; j++) {
            sum += row[j] * prev[j];
          }
          next[i] = layer.isOutput ? sigmoid(sum) : ACTIVATIONS[layer.activations[i]].fn(sum);
        }
        prev = next;
      }
      return prev[neuronIdx] ?? 0;
    }

    evaluateDataset(points) {
      if (!points || points.length === 0) {
        return { loss: 0, accuracy: 1, correct: 0, total: 0, perPoint: [] };
      }
      let totalLoss = 0;
      let correct = 0;
      const perPoint = new Array(points.length);

      for (let idx = 0; idx < points.length; idx++) {
        const pt = points[idx];
        const res = this.forwardDetailed(pt.x, pt.y);
        const p = res.p;
        const pred = p >= 0.5 ? 1 : 0;
        const ok = pred === pt.label;
        if (ok) correct++;
        totalLoss += bceLoss(res.logit, pt.label);
        perPoint[idx] = { p, pred, ok };
      }

      return {
        loss: totalLoss / points.length,
        accuracy: correct / points.length,
        correct,
        total: points.length,
        perPoint,
      };
    }

    /**
     * Compute exact analytic gradients of mean BCE + L2 regularization over points.
     */
    computeGradients(points, l2 = 0.0004) {
      const L = this.layers.length;
      const dW = this.layers.map((layer) =>
        Array.from({ length: layer.fanOut }, () => new Float64Array(layer.fanIn))
      );
      const dB = this.layers.map((layer) => new Float64Array(layer.fanOut));

      if (!points || points.length === 0) {
        return { dW, dB, loss: 0 };
      }

      let totalLoss = 0;
      const n = points.length;

      for (let idx = 0; idx < n; idx++) {
        const pt = points[idx];
        const { a, z, p, logit } = this.forwardDetailed(pt.x, pt.y);
        totalLoss += bceLoss(logit, pt.label);

        // Output layer delta: dL/dz = p - y
        let delta = [p - pt.label];

        for (let l = L - 1; l >= 0; l--) {
          const layer = this.layers[l];
          const prevA = a[l];
          const gW = dW[l];
          const gB = dB[l];

          for (let i = 0; i < layer.fanOut; i++) {
            const di = delta[i];
            gB[i] += di;
            const rowGrad = gW[i];
            for (let j = 0; j < layer.fanIn; j++) {
              rowGrad[j] += di * prevA[j];
            }
          }

          if (l > 0) {
            const prevLayer = this.layers[l - 1];
            const prevDelta = new Array(layer.fanIn).fill(0);
            for (let j = 0; j < layer.fanIn; j++) {
              let sum = 0;
              for (let i = 0; i < layer.fanOut; i++) {
                sum += layer.weights[i][j] * delta[i];
              }
              const actType = prevLayer.activations[j];
              prevDelta[j] = sum * ACTIVATIONS[actType].df(z[l - 1][j], a[l][j]);
            }
            delta = prevDelta;
          }
        }
      }

      const invN = 1 / n;
      let regLoss = 0;
      for (let l = 0; l < L; l++) {
        const layer = this.layers[l];
        for (let i = 0; i < layer.fanOut; i++) {
          dB[l][i] *= invN;
          for (let j = 0; j < layer.fanIn; j++) {
            const w = layer.weights[i][j];
            dW[l][i][j] = dW[l][i][j] * invN + l2 * w;
            regLoss += 0.5 * l2 * w * w;
          }
        }
      }

      return { dW, dB, loss: totalLoss * invN + regLoss };
    }

    /**
     * Perform `steps` full-batch Adam optimization steps.
     */
    trainStep(points, { lr = 0.08, steps = 1, l2 = 0.0004 } = {}) {
      if (!points || points.length === 0) return 0;
      const beta1 = 0.9;
      const beta2 = 0.999;
      const eps = 1e-8;
      let lastLoss = 0;

      for (let s = 0; s < steps; s++) {
        const { dW, dB, loss } = this.computeGradients(points, l2);
        lastLoss = loss;
        this.adamT += 1;
        this.epoch += 1;

        const bc1 = 1 - Math.pow(beta1, this.adamT);
        const bc2 = 1 - Math.pow(beta2, this.adamT);

        for (let l = 0; l < this.layers.length; l++) {
          const layer = this.layers[l];
          for (let i = 0; i < layer.fanOut; i++) {
            const gb = Math.max(-5, Math.min(5, dB[l][i]));
            layer.mB[i] = beta1 * layer.mB[i] + (1 - beta1) * gb;
            layer.vB[i] = beta2 * layer.vB[i] + (1 - beta2) * gb * gb;
            const mbHat = layer.mB[i] / bc1;
            const vbHat = layer.vB[i] / bc2;
            layer.biases[i] = Math.max(
              -6,
              Math.min(6, layer.biases[i] - (lr * mbHat) / (Math.sqrt(vbHat) + eps))
            );

            for (let j = 0; j < layer.fanIn; j++) {
              const gw = Math.max(-5, Math.min(5, dW[l][i][j]));
              layer.mW[i][j] = beta1 * layer.mW[i][j] + (1 - beta1) * gw;
              layer.vW[i][j] = beta2 * layer.vW[i][j] + (1 - beta2) * gw * gw;
              const mwHat = layer.mW[i][j] / bc1;
              const vwHat = layer.vW[i][j] / bc2;
              layer.weights[i][j] = Math.max(
                -8,
                Math.min(8, layer.weights[i][j] - (lr * mwHat) / (Math.sqrt(vwHat) + eps))
              );
            }
          }
        }
      }

      return lastLoss;
    }

    /**
     * Get the 2D hyperplane geometry (w0*x + w1*y + b = 0) of a Layer-0 neuron
     * so users can directly drag its boundary line on the canvas.
     */
    getHyperplane(neuronIdx) {
      const layer = this.layers[0];
      if (!layer || neuronIdx < 0 || neuronIdx >= layer.fanOut) return null;
      const wx = layer.weights[neuronIdx][0];
      const wy = layer.weights[neuronIdx][1];
      const b = layer.biases[neuronIdx];
      const normSq = wx * wx + wy * wy;
      const norm = Math.sqrt(normSq);
      if (norm < 1e-4) {
        return { wx, wy, b, cx: 0, cy: 0, nx: 1, ny: 0, norm: 0 };
      }
      // Closest point to origin on wx*x + wy*y + b = 0 is (-b*wx/normSq, -b*wy/normSq)
      return {
        wx,
        wy,
        b,
        cx: (-b * wx) / normSq,
        cy: (-b * wy) / normSq,
        nx: wx / norm,
        ny: wy / norm,
        norm,
      };
    }

    /**
     * Update a Layer-0 neuron's hyperplane from a point on the line and normal angle/magnitude.
     */
    setHyperplaneFromPointAndNormal(neuronIdx, px, py, nx, ny, magnitude) {
      const layer = this.layers[0];
      if (!layer || neuronIdx < 0 || neuronIdx >= layer.fanOut) return;
      const mag = Math.max(0.4, Math.min(6, magnitude));
      const wx = nx * mag;
      const wy = ny * mag;
      const b = -(wx * px + wy * py);
      layer.weights[neuronIdx][0] = Math.max(-8, Math.min(8, wx));
      layer.weights[neuronIdx][1] = Math.max(-8, Math.min(8, wy));
      layer.biases[neuronIdx] = Math.max(-6, Math.min(6, b));
      this.resetAdam();
    }
  }

  GF.Neural = {
    ACTIVATIONS,
    NeuralNet,
    sigmoid,
    bceLoss,
    createRng,
  };
})();
