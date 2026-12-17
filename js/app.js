(() => {
  const GF = (globalThis.GradientForge = globalThis.GradientForge || {});
  const STORAGE_KEY = 'gradient-forge-progress-v1';

  class GradientForgeApp {
    constructor() {
      this.progress = this.loadProgress();
      this.currentLevelIdx = this.pickStartingLevel();
      this.isSandbox = false;
      this.sandboxPoints = GF.Levels.SANDBOX_LEVEL.points.map((p) => ({ ...p }));
      this.sandboxBrush = 0;

      this.net = null;
      this.selection = null;
      this.evalResult = null;
      this.pulsesUsed = 0;
      this.autoTraining = false;
      this.hintOpen = false;
      this.waveRunning = false;
      this.lastCircuitUpdate = 0;

      this.cacheElements();
      this.renderer = new GF.Renderer.FieldRenderer(this.el.fieldCanvas, {
        onDirectWeightChange: () => {
          GF.Audio.playTick(1.05);
          this.syncAfterNetworkChange({ skipCircuitHeavy: false });
        },
        onSandboxAdd: (x, y, label) => {
          if (Math.abs(x) > 1.42 || Math.abs(y) > 1.42) return;
          this.sandboxPoints.push({ x, y, label });
          GF.Audio.playTick(label === 0 ? 0.9 : 1.25);
          this.syncAfterNetworkChange();
        },
        onSandboxErase: (x, y) => {
          let bestIdx = -1;
          let bestD = 0.28;
          this.sandboxPoints.forEach((p, idx) => {
            const d = Math.hypot(p.x - x, p.y - y);
            if (d < bestD) {
              bestD = d;
              bestIdx = idx;
            }
          });
          if (bestIdx !== -1) {
            this.sandboxPoints.splice(bestIdx, 1);
            GF.Audio.playTick(0.7);
            this.syncAfterNetworkChange();
          }
        },
      });

      this.circuit = new GF.Circuit.CircuitView(this.el.circuitMount, {
        onSelectNeuron: (layerIdx, neuronIdx) => {
          GF.Audio.playSwitch();
          this.selection = { type: 'neuron', layerIdx, neuronIdx };
          this.updateRendererState();
          this.circuit.render(this.net, this.selection);
          this.renderInspector();
        },
        onSelectWire: (layerIdx, toIdx, fromIdx) => {
          GF.Audio.playSwitch();
          this.selection = { type: 'wire', layerIdx, toIdx, fromIdx };
          this.updateRendererState();
          this.circuit.render(this.net, this.selection);
          this.renderInspector();
        },
      });

      GF.Audio.setMuted(Boolean(this.progress.muted));
      this.updateSoundButton();
      this.bindControls();
      this.loadLevel(this.currentLevelIdx, false);
      this.startLoop();
    }

    cacheElements() {
      const $ = (id) => document.getElementById(id);
      this.el = {
        fieldCanvas: $('field-canvas'),
        circuitMount: $('circuit-mount'),
        inspectorMount: $('inspector-mount'),

        levelPillBtn: $('level-pill-btn'),
        levelPillNumber: $('level-pill-number'),
        levelPillName: $('level-pill-name'),
        prevLevelBtn: $('prev-level-btn'),
        nextLevelBtn: $('next-level-btn'),
        totalStarsBadge: $('total-stars-badge'),
        sandboxToggleBtn: $('sandbox-toggle-btn'),
        hintToggleBtn: $('hint-toggle-btn'),
        soundToggleBtn: $('sound-toggle-btn'),

        levelTitle: $('level-title'),
        levelSubtitle: $('level-subtitle'),
        levelConcept: $('level-concept'),
        hintBanner: $('hint-banner'),
        hintText: $('hint-text'),
        sandboxBar: $('sandbox-bar'),

        statAccuracy: $('stat-accuracy'),
        statLoss: $('stat-loss'),
        statNeuronsLabel: $('stat-neurons-label'),
        statNeurons: $('stat-neurons'),
        statPulses: $('stat-pulses'),
        statProjectedLabel: $('stat-projected-label'),
        statCrystals: $('stat-crystals'),
        starGoalText: $('star-goal-text'),
        starPreview: $('star-preview'),

        forgeWaveBtn: $('forge-wave-btn'),
        backpropBtn: $('backprop-btn'),
        autoTrainBtn: $('auto-train-btn'),
        resetBtn: $('reset-btn'),

        layer1Count: $('layer1-count'),
        layer1Minus: $('layer1-minus'),
        layer1Plus: $('layer1-plus'),
        layer2Group: $('layer2-group'),
        layer2Count: $('layer2-count'),
        layer2Minus: $('layer2-minus'),
        layer2Plus: $('layer2-plus'),
        globalActGroup: $('global-act-group'),
        archControls: $('arch-controls'),

        levelDrawer: $('level-drawer'),
        levelDrawerClose: $('level-drawer-close'),
        levelGrid: $('level-grid'),

        victoryModal: $('victory-modal'),
        victoryStars: $('victory-stars'),
        victoryHeadline: $('victory-headline'),
        victorySubline: $('victory-subline'),
        victoryMetrics: $('victory-metrics'),
        victoryRetryBtn: $('victory-retry-btn'),
        victoryNextBtn: $('victory-next-btn'),
        victoryCloseBtn: $('victory-close-btn'),
      };
    }

    loadProgress() {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) return JSON.parse(raw);
      } catch {
        // ignore storage errors
      }
      return { stars: {}, muted: false };
    }

    saveProgress() {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.progress));
      } catch {
        // ignore storage errors
      }
    }

    pickStartingLevel() {
      const levels = GF.Levels.CAMPAIGN_LEVELS;
      for (let i = 0; i < levels.length; i++) {
        if (!this.progress.stars[levels[i].id]) return i;
      }
      return 0;
    }

    get activeLevel() {
      return this.isSandbox ? GF.Levels.SANDBOX_LEVEL : GF.Levels.CAMPAIGN_LEVELS[this.currentLevelIdx];
    }

    get activePoints() {
      return this.isSandbox ? this.sandboxPoints : this.activeLevel.points;
    }

    loadLevel(idx, sandbox = false) {
      this.stopAutoTrain();
      this.renderer.cancelWave();
      this.waveRunning = false;
      this.hideVictoryModal();

      this.isSandbox = sandbox;
      if (!sandbox) {
        const max = GF.Levels.CAMPAIGN_LEVELS.length - 1;
        this.currentLevelIdx = Math.max(0, Math.min(max, idx));
      }

      const lvl = this.activeLevel;
      this.pulsesUsed = 0;
      this.hintOpen = false;
      this.el.hintBanner.hidden = true;
      this.el.hintToggleBtn.setAttribute('aria-pressed', 'false');

      const seed = lvl.seed ?? lvl.id * 137 + 42;
      this.net = new GF.Neural.NeuralNet(lvl.startHidden, lvl.defaultAct, seed);
      if (lvl.initialState) {
        this.net.applyState(lvl.initialState);
      }

      // Select the first hidden neuron (or output neuron on 0-hidden levels) so direct handle is immediately ready!
      this.selection = { type: 'neuron', layerIdx: 0, neuronIdx: 0 };

      this.updateLevelHeader();
      this.updateArchControls();
      this.renderer.sandboxMode = this.isSandbox;
      this.renderer.resize();
      this.syncAfterNetworkChange();
      this.renderLevelGrid();
    }

    resetCurrentLevel() {
      GF.Audio.playSwitch();
      this.stopAutoTrain();
      this.renderer.cancelWave();
      this.waveRunning = false;
      this.hideVictoryModal();

      const lvl = this.activeLevel;
      this.pulsesUsed = 0;
      const seed = (Date.now() & 0xffff) + lvl.id * 31;
      this.net = new GF.Neural.NeuralNet(lvl.startHidden, lvl.defaultAct, seed);
      if (lvl.initialState) {
        this.net.applyState(lvl.initialState);
      }
      this.selection = { type: 'neuron', layerIdx: 0, neuronIdx: 0 };
      this.updateArchControls();
      this.syncAfterNetworkChange();
    }

    computeEarnedStars() {
      const lvl = this.activeLevel;
      const ev = this.evalResult;
      if (!ev || this.isSandbox) return 0;
      if (ev.accuracy < lvl.passAccuracy) return 0;

      let stars = 1;
      const withinPar = this.net.hiddenNeuronCount <= lvl.parNeurons;
      if (withinPar) stars = 2;

      if (withinPar) {
        if (lvl.star3Mode === 'manual') {
          if (this.pulsesUsed <= (lvl.star3MaxPulses ?? 0)) stars = 3;
        } else if (lvl.star3Mode === 'pulses') {
          if (this.pulsesUsed <= (lvl.star3MaxPulses ?? 2)) stars = 3;
        } else {
          if (ev.loss <= lvl.star3MaxLoss) stars = 3;
        }
      }
      return stars;
    }

    syncAfterNetworkChange({ skipCircuitHeavy = false } = {}) {
      this.evalResult = this.net.evaluateDataset(this.activePoints);
      this.updateRendererState();
      this.updateTelemetry();
      if (!skipCircuitHeavy) {
        this.circuit.render(this.net, this.selection);
        this.renderInspector();
      }
    }

    updateRendererState() {
      let activeHyperplaneNeuron = null;
      if (!this.isSandbox && this.selection?.type === 'neuron' && this.selection.layerIdx === 0) {
        activeHyperplaneNeuron = this.selection.neuronIdx;
      }
      this.renderer.setState({
        net: this.net,
        points: this.activePoints,
        evalResult: this.evalResult,
        activeHyperplaneNeuron,
        sandboxMode: this.isSandbox,
        sandboxBrush: this.sandboxBrush,
      });
    }

    updateLevelHeader() {
      const lvl = this.activeLevel;
      this.el.levelPillNumber.textContent = this.isSandbox ? 'FREE' : `L${String(lvl.id).padStart(2, '0')}`;
      this.el.levelPillName.textContent = lvl.name;
      this.el.levelTitle.textContent = this.isSandbox ? 'Free Forge' : `${String(lvl.id).padStart(2, '0')} · ${lvl.name}`;
      this.el.levelSubtitle.textContent = lvl.subtitle;
      this.el.levelConcept.textContent = lvl.concept;
      this.el.hintText.textContent = lvl.hint;
      this.el.starGoalText.textContent = this.isSandbox
        ? 'Sandbox mode — click canvas to place crystals, right-click to erase'
        : `3★ Goal: ${lvl.star3Desc}`;

      this.el.sandboxBar.hidden = !this.isSandbox;
      this.el.sandboxToggleBtn.classList.toggle('is-active', this.isSandbox);
      this.el.prevLevelBtn.disabled = this.isSandbox || this.currentLevelIdx === 0;
      this.el.nextLevelBtn.disabled =
        this.isSandbox || this.currentLevelIdx === GF.Levels.CAMPAIGN_LEVELS.length - 1;

      const total = Object.values(this.progress.stars).reduce((a, b) => a + b, 0);
      const maxStars = GF.Levels.CAMPAIGN_LEVELS.length * 3;
      this.el.totalStarsBadge.textContent = `${total} / ${maxStars} ★`;
    }

    updateTelemetry() {
      const ev = this.evalResult;
      const lvl = this.activeLevel;
      const accPct = Math.round(ev.accuracy * 100);
      const passPct = Math.round(lvl.passAccuracy * 100);

      this.el.statAccuracy.textContent = `${accPct}%`;
      this.el.statAccuracy.classList.toggle('is-ready', ev.accuracy >= lvl.passAccuracy);
      this.el.statLoss.textContent = ev.loss.toFixed(3);

      const used = this.net.hiddenNeuronCount;
      this.el.statNeuronsLabel.textContent = this.isSandbox ? 'Hidden' : 'Hidden / Par';
      this.el.statNeurons.textContent = this.isSandbox ? `${used}` : `${used} / ${lvl.parNeurons}`;
      this.el.statNeurons.classList.toggle('is-over-par', !this.isSandbox && used > lvl.parNeurons);

      this.el.statPulses.textContent = `${this.pulsesUsed}`;

      // Live star preview (campaign) vs crystal counter (sandbox)
      this.el.statProjectedLabel.textContent = this.isSandbox ? 'Crystals' : 'Projected';
      this.el.starPreview.hidden = this.isSandbox;
      this.el.statCrystals.hidden = !this.isSandbox;
      if (this.isSandbox) {
        this.el.statCrystals.textContent = `${this.activePoints.length}`;
      } else {
        const stars = this.computeEarnedStars();
        const spans = this.el.starPreview.querySelectorAll('.star-dot');
        spans.forEach((s, idx) => {
          s.classList.toggle('is-lit', idx < stars);
        });
      }

      this.el.forgeWaveBtn.classList.toggle('is-ready', !this.isSandbox && ev.accuracy >= lvl.passAccuracy);
      this.el.forgeWaveBtn.dataset.readyLabel = `${accPct}% / ${passPct}%`;
    }

    updateArchControls() {
      const lvl = this.activeLevel;
      const h1 = this.net.hiddenSizes[0] || 0;
      const h2 = this.net.hiddenSizes[1] || 0;

      this.el.archControls.classList.toggle('is-locked', !lvl.allowHidden);
      this.el.layer1Count.textContent = `${h1}`;
      this.el.layer1Minus.disabled = !lvl.allowHidden || h1 <= 0;
      this.el.layer1Plus.disabled = !lvl.allowHidden || h1 >= 6;

      this.el.layer2Group.hidden = !lvl.allowSecondLayer;
      this.el.layer2Count.textContent = `${h2}`;
      this.el.layer2Minus.disabled = !lvl.allowSecondLayer || h2 <= 0;
      this.el.layer2Plus.disabled = !lvl.allowSecondLayer || h1 === 0 || h2 >= 6;

      // Highlight active global activation pill if uniform
      const actBtns = this.el.globalActGroup.querySelectorAll('button[data-act]');
      actBtns.forEach((b) => {
        b.disabled = h1 === 0;
        b.classList.toggle('is-active', h1 > 0 && b.dataset.act === this.net.defaultActivation);
      });
    }

    renderInspector() {
      const mount = this.el.inspectorMount;
      const sel = this.selection;
      if (!sel || !this.net) {
        mount.innerHTML = '<p class="inspector-empty">Select any neuron or wire in the circuit above to tune it.</p>';
        return;
      }

      if (sel.type === 'neuron') {
        const layer = this.net.layers[sel.layerIdx];
        if (!layer || sel.neuronIdx >= layer.fanOut) {
          this.selection = { type: 'neuron', layerIdx: 0, neuronIdx: 0 };
          return this.renderInspector();
        }

        const isOutput = layer.isOutput;
        const name = isOutput
          ? 'Output Neuron'
          : this.net.layers.length > 2
            ? `Hidden H${sel.layerIdx + 1}.${sel.neuronIdx + 1}`
            : `Hidden Neuron H${sel.neuronIdx + 1}`;
        const bias = layer.biases[sel.neuronIdx];
        const act = layer.activations[sel.neuronIdx];

        const actButtonsHtml = isOutput
          ? '<span class="inspector-chip is-static">σ sigmoid</span>'
          : ['tanh', 'relu', 'sin', 'linear']
              .map((a) => {
                const label = GF.Neural.ACTIVATIONS[a].label;
                return `<button type="button" class="act-chip ${act === a ? 'is-active' : ''}" data-neuron-act="${a}">${label}</button>`;
              })
              .join('');

        const weightsHtml = layer.weights[sel.neuronIdx]
          .map((w, fromIdx) => {
            const fromName =
              sel.layerIdx === 0
                ? fromIdx === 0
                  ? 'x'
                  : 'y'
                : this.net.layers.length > 2
                  ? `H${sel.layerIdx}.${fromIdx + 1}`
                  : `H${fromIdx + 1}`;
            return `
              <div class="slider-row">
                <label class="slider-label" for="w-slider-${fromIdx}">w<sub>${fromName}</sub></label>
                <input
                  id="w-slider-${fromIdx}"
                  class="forge-slider"
                  type="range"
                  min="-6"
                  max="6"
                  step="0.05"
                  value="${w.toFixed(2)}"
                  data-weight-from="${fromIdx}"
                />
                <span class="slider-val" id="w-val-${fromIdx}">${formatSigned(w)}</span>
              </div>
            `;
          })
          .join('');

        const dragTip =
          sel.layerIdx === 0 && !this.isSandbox
            ? '<span class="inspector-tip">Tip: drag handles on the canvas to move this cut</span>'
            : '';

        mount.innerHTML = `
          <div class="inspector-head">
            <div>
              <div class="inspector-title">${name}</div>
              ${dragTip}
            </div>
            <div class="inspector-acts">${actButtonsHtml}</div>
          </div>

          <div class="inspector-sliders">
            <div class="slider-row">
              <label class="slider-label" for="bias-slider">bias b</label>
              <input
                id="bias-slider"
                class="forge-slider is-bias"
                type="range"
                min="-5"
                max="5"
                step="0.05"
                value="${bias.toFixed(2)}"
              />
              <span class="slider-val" id="bias-val">${formatSigned(bias)}</span>
            </div>
            ${weightsHtml}
          </div>
        `;

        // Bind activation toggles
        mount.querySelectorAll('[data-neuron-act]').forEach((btn) => {
          btn.addEventListener('click', () => {
            GF.Audio.playSwitch();
            this.net.setNeuronActivation(sel.layerIdx, sel.neuronIdx, btn.dataset.neuronAct);
            this.syncAfterNetworkChange();
          });
        });

        // Bind bias slider
        const biasSlider = mount.querySelector('#bias-slider');
        const biasVal = mount.querySelector('#bias-val');
        biasSlider?.addEventListener('input', (e) => {
          const v = parseFloat(e.target.value);
          this.net.setBias(sel.layerIdx, sel.neuronIdx, v);
          biasVal.textContent = formatSigned(v);
          GF.Audio.playTick(1.0);
          this.syncAfterNetworkChange({ skipCircuitHeavy: true });
          this.circuit.updateWires(this.net, this.selection);
          this.circuit.updateNodes(this.net, this.selection);
        });

        // Bind incoming weight sliders
        mount.querySelectorAll('[data-weight-from]').forEach((slider) => {
          const fromIdx = parseInt(slider.dataset.weightFrom, 10);
          const valEl = mount.querySelector(`#w-val-${fromIdx}`);
          slider.addEventListener('input', (e) => {
            const v = parseFloat(e.target.value);
            this.net.setWeight(sel.layerIdx, sel.neuronIdx, fromIdx, v);
            valEl.textContent = formatSigned(v);
            GF.Audio.playTick(v >= 0 ? 1.15 : 0.85);
            this.syncAfterNetworkChange({ skipCircuitHeavy: true });
            this.circuit.updateWires(this.net, this.selection);
            this.circuit.updateNodes(this.net, this.selection);
          });
        });
      } else if (sel.type === 'wire') {
        const layer = this.net.layers[sel.layerIdx];
        if (!layer || sel.toIdx >= layer.fanOut || sel.fromIdx >= layer.fanIn) {
          this.selection = { type: 'neuron', layerIdx: 0, neuronIdx: 0 };
          return this.renderInspector();
        }
        const w = layer.weights[sel.toIdx][sel.fromIdx];
        const fromLabel =
          sel.layerIdx === 0 ? (sel.fromIdx === 0 ? 'x' : 'y') : `H${sel.layerIdx}.${sel.fromIdx + 1}`;
        const toLabel = layer.isOutput ? 'OUT' : `H${sel.layerIdx + 1}.${sel.toIdx + 1}`;

        mount.innerHTML = `
          <div class="inspector-head">
            <div>
              <div class="inspector-title">Synapse ${fromLabel} → ${toLabel}</div>
              <span class="inspector-tip">Amber = positive weight · Teal = negative · 0 = pruned</span>
            </div>
          </div>
          <div class="inspector-sliders">
            <div class="slider-row">
              <label class="slider-label" for="wire-weight-slider">weight</label>
              <input
                id="wire-weight-slider"
                class="forge-slider"
                type="range"
                min="-6"
                max="6"
                step="0.05"
                value="${w.toFixed(2)}"
              />
              <span class="slider-val" id="wire-weight-val">${formatSigned(w)}</span>
            </div>
          </div>
          <div class="wire-quick-actions">
            <button type="button" class="mini-btn" data-wire-op="neg">-1.0</button>
            <button type="button" class="mini-btn" data-wire-op="zero">0 (Prune)</button>
            <button type="button" class="mini-btn" data-wire-op="flip">± Flip</button>
            <button type="button" class="mini-btn" data-wire-op="pos">+1.0</button>
          </div>
        `;

        const slider = mount.querySelector('#wire-weight-slider');
        const valEl = mount.querySelector('#wire-weight-val');
        const applyW = (v) => {
          this.net.setWeight(sel.layerIdx, sel.toIdx, sel.fromIdx, v);
          slider.value = v.toFixed(2);
          valEl.textContent = formatSigned(v);
          this.syncAfterNetworkChange({ skipCircuitHeavy: true });
          this.circuit.updateWires(this.net, this.selection);
          this.circuit.updateNodes(this.net, this.selection);
        };

        slider.addEventListener('input', (e) => {
          const v = parseFloat(e.target.value);
          GF.Audio.playTick(v >= 0 ? 1.15 : 0.85);
          applyW(v);
        });

        mount.querySelectorAll('[data-wire-op]').forEach((btn) => {
          btn.addEventListener('click', () => {
            GF.Audio.playSwitch();
            const cur = layer.weights[sel.toIdx][sel.fromIdx];
            const op = btn.dataset.wireOp;
            if (op === 'zero') applyW(0);
            else if (op === 'flip') applyW(-cur);
            else if (op === 'neg') applyW(-1);
            else if (op === 'pos') applyW(1);
          });
        });
      }
    }

    runBackpropPulse() {
      this.stopAutoTrain();
      this.pulsesUsed += 1;
      GF.Audio.playPulse();
      this.circuit.setFlowing(true);

      let remaining = 18;
      const stepBurst = () => {
        if (remaining <= 0) {
          this.circuit.setFlowing(false);
          this.syncAfterNetworkChange();
          return;
        }
        const batch = Math.min(3, remaining);
        this.net.trainStep(this.activePoints, { lr: 0.085, steps: batch, l2: 0.0003 });
        remaining -= batch;
        this.syncAfterNetworkChange();
        requestAnimationFrame(stepBurst);
      };
      requestAnimationFrame(stepBurst);
    }

    toggleAutoTrain() {
      if (this.autoTraining) {
        this.stopAutoTrain();
      } else {
        this.pulsesUsed += 5;
        this.autoTraining = true;
        this.el.autoTrainBtn.classList.add('is-active');
        this.el.autoTrainBtn.textContent = '⏸ Pause Train';
        this.circuit.setFlowing(true);
        GF.Audio.playSwitch();
      }
    }

    stopAutoTrain() {
      if (!this.autoTraining) return;
      this.autoTraining = false;
      this.el.autoTrainBtn.classList.remove('is-active');
      this.el.autoTrainBtn.textContent = '▶ Auto-Train';
      this.circuit.setFlowing(false);
      this.syncAfterNetworkChange();
    }

    launchForgeWave() {
      if (this.waveRunning) return;
      this.stopAutoTrain();
      this.evalResult = this.net.evaluateDataset(this.activePoints);
      this.updateRendererState();
      this.waveRunning = true;
      this.circuit.setFlowing(true);
      this.el.forgeWaveBtn.disabled = true;

      this.renderer.launchWave(
        () => {},
        () => {
          this.waveRunning = false;
          this.circuit.setFlowing(false);
          this.el.forgeWaveBtn.disabled = false;

          if (!this.isSandbox) {
            const stars = this.computeEarnedStars();
            if (stars > 0) {
              const lvl = this.activeLevel;
              const prev = this.progress.stars[lvl.id] || 0;
              if (stars > prev) {
                this.progress.stars[lvl.id] = stars;
                this.saveProgress();
              }
              this.updateLevelHeader();
              this.renderLevelGrid();
              GF.Audio.playVictory(stars);
              this.showVictoryModal(stars);
            }
          }
        }
      );
    }

    showVictoryModal(stars) {
      const lvl = this.activeLevel;
      const ev = this.evalResult;
      const isLast = this.currentLevelIdx >= GF.Levels.CAMPAIGN_LEVELS.length - 1;

      this.el.victoryStars.innerHTML = [1, 2, 3]
        .map((n) => `<span class="v-star ${n <= stars ? 'is-earned' : ''}">★</span>`)
        .join('');

      this.el.victoryHeadline.textContent =
        stars === 3
          ? 'Masterfully Forged'
          : stars === 2
            ? 'Clean Architecture'
            : 'Manifold Cleared';

      this.el.victorySubline.textContent =
        stars === 3
          ? `You nailed Level ${lvl.id} (${lvl.name}) with all 3 stars.`
          : `Level ${lvl.id} cleared! For 3★: ${lvl.star3Desc}.`;

      this.el.victoryMetrics.innerHTML = `
        <div class="v-metric"><span>Accuracy</span><strong>${Math.round(ev.accuracy * 100)}%</strong></div>
        <div class="v-metric"><span>Loss</span><strong>${ev.loss.toFixed(3)}</strong></div>
        <div class="v-metric"><span>Hidden</span><strong>${this.net.hiddenNeuronCount} / ${lvl.parNeurons}</strong></div>
        <div class="v-metric"><span>Pulses</span><strong>${this.pulsesUsed}</strong></div>
      `;

      this.el.victoryNextBtn.textContent = isLast ? 'Open Free Forge →' : 'Next Level →';
      this.el.victoryModal.hidden = false;
    }

    hideVictoryModal() {
      this.el.victoryModal.hidden = true;
    }

    renderLevelGrid() {
      const levels = GF.Levels.CAMPAIGN_LEVELS;
      this.el.levelGrid.innerHTML = levels
        .map((lvl, idx) => {
          const earned = this.progress.stars[lvl.id] || 0;
          const active = !this.isSandbox && idx === this.currentLevelIdx;
          const starsHtml = [1, 2, 3]
            .map((n) => `<span class="${n <= earned ? 'is-lit' : ''}">★</span>`)
            .join('');
          return `
            <button type="button" class="level-card ${active ? 'is-active' : ''}" data-pick-level="${idx}">
              <div class="level-card-top">
                <span class="level-card-num">L${String(lvl.id).padStart(2, '0')}</span>
                <span class="level-card-stars">${starsHtml}</span>
              </div>
              <div class="level-card-name">${lvl.name}</div>
              <div class="level-card-sub">${lvl.subtitle} · Par ${lvl.parNeurons}</div>
            </button>
          `;
        })
        .join('');

      this.el.levelGrid.querySelectorAll('[data-pick-level]').forEach((btn) => {
        btn.addEventListener('click', () => {
          GF.Audio.playSwitch();
          const idx = parseInt(btn.dataset.pickLevel, 10);
          this.el.levelDrawer.hidden = true;
          this.loadLevel(idx, false);
        });
      });
    }

    updateSoundButton() {
      const muted = GF.Audio.muted;
      this.el.soundToggleBtn.textContent = muted ? 'Muted' : 'Sound';
      this.el.soundToggleBtn.classList.toggle('is-muted', muted);
      this.el.soundToggleBtn.setAttribute('aria-pressed', String(!muted));
    }

    bindControls() {
      // Navigation & header
      this.el.levelPillBtn.addEventListener('click', () => {
        GF.Audio.playSwitch();
        this.renderLevelGrid();
        this.el.levelDrawer.hidden = false;
      });
      this.el.levelDrawerClose.addEventListener('click', () => {
        this.el.levelDrawer.hidden = true;
      });
      this.el.levelDrawer.addEventListener('click', (e) => {
        if (e.target === this.el.levelDrawer) this.el.levelDrawer.hidden = true;
      });

      this.el.prevLevelBtn.addEventListener('click', () => {
        if (this.currentLevelIdx > 0) {
          GF.Audio.playSwitch();
          this.loadLevel(this.currentLevelIdx - 1, false);
        }
      });

      this.el.nextLevelBtn.addEventListener('click', () => {
        if (this.currentLevelIdx < GF.Levels.CAMPAIGN_LEVELS.length - 1) {
          GF.Audio.playSwitch();
          this.loadLevel(this.currentLevelIdx + 1, false);
        }
      });

      this.el.sandboxToggleBtn.addEventListener('click', () => {
        GF.Audio.playSwitch();
        this.loadLevel(this.currentLevelIdx, !this.isSandbox);
      });

      this.el.hintToggleBtn.addEventListener('click', () => {
        GF.Audio.playSwitch();
        this.hintOpen = !this.hintOpen;
        this.el.hintBanner.hidden = !this.hintOpen;
        this.el.hintToggleBtn.setAttribute('aria-pressed', String(this.hintOpen));
      });

      this.el.soundToggleBtn.addEventListener('click', () => {
        const nextMuted = !GF.Audio.muted;
        GF.Audio.setMuted(nextMuted);
        this.progress.muted = nextMuted;
        this.saveProgress();
        this.updateSoundButton();
        if (!nextMuted) GF.Audio.playSwitch();
      });

      // Primary action dock
      this.el.forgeWaveBtn.addEventListener('click', () => this.launchForgeWave());
      this.el.backpropBtn.addEventListener('click', () => this.runBackpropPulse());
      this.el.autoTrainBtn.addEventListener('click', () => this.toggleAutoTrain());
      this.el.resetBtn.addEventListener('click', () => this.resetCurrentLevel());

      // Architecture controls
      this.el.layer1Minus.addEventListener('click', () => {
        const cur = this.net.hiddenSizes[0] || 0;
        if (cur <= 0) return;
        GF.Audio.playSwitch();
        this.net.setHiddenLayerSize(0, cur - 1);
        this.selection = { type: 'neuron', layerIdx: 0, neuronIdx: 0 };
        this.updateArchControls();
        this.syncAfterNetworkChange();
      });

      this.el.layer1Plus.addEventListener('click', () => {
        const cur = this.net.hiddenSizes[0] || 0;
        if (cur >= 6) return;
        GF.Audio.playSwitch();
        this.net.setHiddenLayerSize(0, cur + 1);
        this.selection = { type: 'neuron', layerIdx: 0, neuronIdx: Math.max(0, cur) };
        this.updateArchControls();
        this.syncAfterNetworkChange();
      });

      this.el.layer2Minus.addEventListener('click', () => {
        const cur = this.net.hiddenSizes[1] || 0;
        if (cur <= 0) return;
        GF.Audio.playSwitch();
        this.net.setHiddenLayerSize(1, cur - 1);
        this.selection = { type: 'neuron', layerIdx: 0, neuronIdx: 0 };
        this.updateArchControls();
        this.syncAfterNetworkChange();
      });

      this.el.layer2Plus.addEventListener('click', () => {
        const h1 = this.net.hiddenSizes[0] || 0;
        const cur = this.net.hiddenSizes[1] || 0;
        if (h1 === 0 || cur >= 6) return;
        GF.Audio.playSwitch();
        this.net.setHiddenLayerSize(1, cur + 1);
        this.selection = { type: 'neuron', layerIdx: 1, neuronIdx: Math.max(0, cur) };
        this.updateArchControls();
        this.syncAfterNetworkChange();
      });

      this.el.globalActGroup.querySelectorAll('button[data-act]').forEach((btn) => {
        btn.addEventListener('click', () => {
          GF.Audio.playSwitch();
          this.net.setAllActivations(btn.dataset.act);
          this.updateArchControls();
          this.syncAfterNetworkChange();
        });
      });

      // Sandbox controls
      this.el.sandboxBar.querySelectorAll('[data-brush]').forEach((btn) => {
        btn.addEventListener('click', () => {
          GF.Audio.playSwitch();
          this.sandboxBrush = parseInt(btn.dataset.brush, 10);
          this.el.sandboxBar.querySelectorAll('[data-brush]').forEach((b) => {
            b.classList.toggle('is-active', b === btn);
          });
          this.updateRendererState();
        });
      });

      this.el.sandboxBar.querySelectorAll('[data-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          GF.Audio.playSwitch();
          const key = btn.dataset.preset;
          if (key === 'clear') {
            this.sandboxPoints = [];
          } else if (GF.Levels.presets[key]) {
            this.sandboxPoints = GF.Levels.presets[key]();
          }
          this.syncAfterNetworkChange();
        });
      });

      // Victory modal controls
      this.el.victoryRetryBtn.addEventListener('click', () => {
        this.hideVictoryModal();
        this.resetCurrentLevel();
      });
      this.el.victoryCloseBtn.addEventListener('click', () => this.hideVictoryModal());
      this.el.victoryNextBtn.addEventListener('click', () => {
        GF.Audio.playSwitch();
        const isLast = this.currentLevelIdx >= GF.Levels.CAMPAIGN_LEVELS.length - 1;
        this.hideVictoryModal();
        if (isLast) {
          this.loadLevel(0, true);
        } else {
          this.loadLevel(this.currentLevelIdx + 1, false);
        }
      });

      // Responsive canvas resize
      window.addEventListener('resize', () => {
        this.renderer.resize();
        this.renderer.markFieldDirty();
      });

      // Keyboard shortcuts
      window.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
        if (e.code === 'Space') {
          e.preventDefault();
          this.launchForgeWave();
        } else if (e.key === 'b' || e.key === 'B') {
          this.runBackpropPulse();
        } else if (e.key === 't' || e.key === 'T') {
          this.toggleAutoTrain();
        } else if (e.key === 'r' || e.key === 'R') {
          this.resetCurrentLevel();
        } else if (e.key === 'Escape') {
          this.el.levelDrawer.hidden = true;
          this.hideVictoryModal();
        }
      });
    }

    startLoop() {
      const tick = (now) => {
        if (this.autoTraining && this.activePoints.length > 0) {
          this.net.trainStep(this.activePoints, { lr: 0.075, steps: 4, l2: 0.0003 });
          this.evalResult = this.net.evaluateDataset(this.activePoints);
          this.updateRendererState();
          this.updateTelemetry();

          if (now - this.lastCircuitUpdate > 90) {
            this.lastCircuitUpdate = now;
            this.circuit.updateWires(this.net, this.selection);
            this.circuit.updateNodes(this.net, this.selection);
            this.renderInspector();
          }

          // Smoothly pause auto-train once deeply converged
          if (this.evalResult.accuracy >= 0.999 && this.evalResult.loss < 0.025) {
            this.stopAutoTrain();
          }
        }

        this.renderer.render(now);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }
  }

  function formatSigned(v) {
    return `${v >= 0 ? '+' : ''}${v.toFixed(2)}`;
  }

  document.addEventListener('DOMContentLoaded', () => {
    GF.app = new GradientForgeApp();
  });
})();
