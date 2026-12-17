(() => {
  const GF = (globalThis.GradientForge = globalThis.GradientForge || {});

  const WORLD_MIN = -1.5;
  const WORLD_MAX = 1.5;
  const WORLD_SPAN = WORLD_MAX - WORLD_MIN;

  // Color palette — Obsidian Foundry (Ember vs Cobalt)
  const COLOR = {
    ember: { r: 235, g: 130, b: 60 },
    emberDeep: { r: 62, g: 31, b: 18 },
    midSlate: { r: 24, g: 27, b: 32 },
    cobaltDeep: { r: 16, g: 47, b: 50 },
    cobalt: { r: 43, g: 184, b: 172 },
    ivory: '#f3ede2',
    brass: '#dfb04f',
  };

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function sampleFieldColor(p) {
    // Smooth painterly ramp: Ember (p=0) -> Obsidian Slate (p=0.5) -> Cobalt (p=1)
    if (p < 0.5) {
      const t = 1 - p * 2; // 0 at boundary, 1 at pure Ember
      const ease = Math.pow(t, 0.78);
      return [
        Math.round(lerp(COLOR.midSlate.r, 128, ease)),
        Math.round(lerp(COLOR.midSlate.g, 62, ease)),
        Math.round(lerp(COLOR.midSlate.b, 28, ease)),
      ];
    }
    const t = (p - 0.5) * 2; // 0 at boundary, 1 at pure Cobalt
    const ease = Math.pow(t, 0.78);
    return [
      Math.round(lerp(COLOR.midSlate.r, 20, ease)),
      Math.round(lerp(COLOR.midSlate.g, 102, ease)),
      Math.round(lerp(COLOR.midSlate.b, 98, ease)),
    ];
  }

  class FieldRenderer {
    constructor(canvas, callbacks = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.callbacks = callbacks;

      this.gridRes = 92;
      this.fieldGrid = new Float32Array(this.gridRes * this.gridRes);
      this.offscreen = document.createElement('canvas');
      this.offscreen.width = this.gridRes;
      this.offscreen.height = this.gridRes;
      this.offCtx = this.offscreen.getContext('2d');
      this.imgData = this.offCtx.createImageData(this.gridRes, this.gridRes);

      this.size = 500;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      // Ambient drifting sparks
      this.ambient = Array.from({ length: 26 }, (_, i) => ({
        x: ((i * 73) % 100) / 100 * WORLD_SPAN + WORLD_MIN,
        y: ((i * 41) % 100) / 100 * WORLD_SPAN + WORLD_MIN,
        vx: (((i * 29) % 20) - 10) * 0.0022,
        vy: (((i * 17) % 20) - 10) * 0.0022,
        r: 1.1 + (i % 3) * 0.5,
        phase: i * 0.7,
      }));

      // Active Forge Wave particles and hit ripples
      this.waveParticles = [];
      this.ripples = [];
      this.waveActive = false;
      this.waveOnComplete = null;
      this.waveCombo = 0;

      // Direct hyperplane dragging state
      this.dragMode = null; // 'center' | 'normal' | null
      this.dragNeuronIdx = null;
      this.hoverHandle = null;
      this.activeHyperplaneNeuron = null;
      this.sandboxMode = false;
      this.sandboxBrush = 0; // 0 = Ember, 1 = Cobalt, -1 = Erase

      // Cached state references
      this.net = null;
      this.points = [];
      this.evalResult = null;
      this.fieldDirty = true;

      this.bindPointerEvents();
      this.resize();
    }

    resize() {
      const rect = this.canvas.parentElement.getBoundingClientRect();
      const availWidth = Math.max(260, rect.width - 24);
      const isDesktop = window.innerWidth > 960;
      const heightReserve = this.sandboxMode ? 360 : 318;
      const maxByHeight = isDesktop ? Math.max(300, window.innerHeight - heightReserve) : 500;
      const dim = Math.max(260, Math.floor(Math.min(availWidth, maxByHeight, 520)));
      this.size = dim;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(dim * this.dpr);
      this.canvas.height = Math.round(dim * this.dpr);
      this.canvas.style.width = `${dim}px`;
      this.canvas.style.height = `${dim}px`;
    }

    worldToScreen(wx, wy) {
      const sx = ((wx - WORLD_MIN) / WORLD_SPAN) * this.size;
      const sy = ((WORLD_MAX - wy) / WORLD_SPAN) * this.size;
      return { x: sx, y: sy };
    }

    screenToWorld(sx, sy) {
      const wx = WORLD_MIN + (sx / this.size) * WORLD_SPAN;
      const wy = WORLD_MAX - (sy / this.size) * WORLD_SPAN;
      return { x: wx, y: wy };
    }

    setState({ net, points, evalResult, activeHyperplaneNeuron, sandboxMode, sandboxBrush }) {
      this.net = net;
      this.points = points;
      this.evalResult = evalResult;
      this.activeHyperplaneNeuron = activeHyperplaneNeuron;
      this.sandboxMode = Boolean(sandboxMode);
      if (sandboxBrush !== undefined) this.sandboxBrush = sandboxBrush;
      this.fieldDirty = true;
    }

    markFieldDirty() {
      this.fieldDirty = true;
    }

    recomputeField() {
      if (!this.net) return;
      const N = this.gridRes;
      const data = this.imgData.data;

      for (let gy = 0; gy < N; gy++) {
        const wy = WORLD_MAX - ((gy + 0.5) / N) * WORLD_SPAN;
        for (let gx = 0; gx < N; gx++) {
          const wx = WORLD_MIN + ((gx + 0.5) / N) * WORLD_SPAN;
          const p = this.net.predict(wx, wy);
          const idx = gy * N + gx;
          this.fieldGrid[idx] = p;

          const [r, g, b] = sampleFieldColor(p);
          const off = idx * 4;
          data[off] = r;
          data[off + 1] = g;
          data[off + 2] = b;
          data[off + 3] = 255;
        }
      }

      this.offCtx.putImageData(this.imgData, 0, 0);
      this.fieldDirty = false;
    }

    /**
     * Launch an animated Forge Wave of energy particles across all crystals.
     */
    launchWave(onStep, onComplete) {
      if (!this.points || this.points.length === 0) {
        if (onComplete) onComplete();
        return;
      }
      this.waveParticles = [];
      this.waveActive = true;
      this.waveCombo = 0;
      this.waveOnStep = onStep;
      this.waveOnComplete = onComplete;

      // Sort left-to-right for a sweeping musical wave
      const indexed = this.points
        .map((pt, i) => ({ pt, i, res: this.evalResult?.perPoint?.[i] }))
        .sort((a, b) => a.pt.x - b.pt.x);

      const now = performance.now();
      const totalStagger = Math.min(1150, Math.max(480, indexed.length * 22));

      indexed.forEach((item, order) => {
        const delay = (order / Math.max(1, indexed.length - 1)) * totalStagger;
        const angle = Math.atan2(item.pt.y, item.pt.x);
        const startR = 1.62;
        const sx = Math.cos(angle) * startR;
        const sy = Math.sin(angle) * startR;

        this.waveParticles.push({
          idx: item.i,
          label: item.pt.label,
          ok: Boolean(item.res?.ok),
          startX: sx,
          startY: sy,
          targetX: item.pt.x,
          targetY: item.pt.y,
          launchAt: now + delay,
          duration: 340,
          hit: false,
          x: sx,
          y: sy,
        });
      });
    }

    cancelWave() {
      this.waveParticles = [];
      this.waveActive = false;
      this.waveOnComplete = null;
      this.waveOnStep = null;
    }

    getHyperplaneHandles() {
      if (this.sandboxMode) return null;
      if (this.activeHyperplaneNeuron === null || this.activeHyperplaneNeuron === undefined || !this.net) {
        return null;
      }
      const hp = this.net.getHyperplane(this.activeHyperplaneNeuron);
      if (!hp) return null;

      // Clamp visual anchor inside the visible viewport so handle never escapes off-screen
      let ax = hp.cx;
      let ay = hp.cy;
      const limit = 1.2;
      if (Math.abs(ax) > limit || Math.abs(ay) > limit) {
        // Project (0, 0) onto the line clipped to [-1.1, 1.1]
        const tx = -hp.ny;
        const ty = hp.nx;
        // Find t that minimizes distance to origin within box, fallback to clamped
        ax = Math.max(-limit, Math.min(limit, ax));
        ay = Math.max(-limit, Math.min(limit, ay));
        // Snap onto line if possible
        if (hp.norm > 0.05) {
          const dist = (hp.wx * ax + hp.wy * ay + hp.b) / (hp.norm * hp.norm);
          const px = ax - dist * hp.wx;
          const py = ay - dist * hp.wy;
          if (Math.abs(px) <= 1.38 && Math.abs(py) <= 1.38) {
            ax = px;
            ay = py;
          }
        }
        void tx;
        void ty;
      }

      const normalLen = Math.max(0.28, Math.min(0.62, hp.norm * 0.16 + 0.16));
      const nxEnd = ax + hp.nx * normalLen;
      const nyEnd = ay + hp.ny * normalLen;

      return {
        hp,
        anchorWorld: { x: ax, y: ay },
        normalWorld: { x: nxEnd, y: nyEnd },
        anchorScreen: this.worldToScreen(ax, ay),
        normalScreen: this.worldToScreen(nxEnd, nyEnd),
      };
    }

    bindPointerEvents() {
      const getCoords = (e) => {
        const rect = this.canvas.getBoundingClientRect();
        return {
          sx: e.clientX - rect.left,
          sy: e.clientY - rect.top,
        };
      };

      this.canvas.addEventListener('contextmenu', (e) => {
        if (this.sandboxMode) e.preventDefault();
      });

      this.canvas.addEventListener('pointerdown', (e) => {
        const { sx, sy } = getCoords(e);
        const world = this.screenToWorld(sx, sy);

        if (this.sandboxMode) {
          if (e.button === 2 || this.sandboxBrush === -1) {
            this.callbacks.onSandboxErase?.(world.x, world.y);
          } else {
            this.callbacks.onSandboxAdd?.(world.x, world.y, this.sandboxBrush);
          }
          return;
        }

        const handles = this.getHyperplaneHandles();
        if (!handles) return;

        const dNormal = Math.hypot(sx - handles.normalScreen.x, sy - handles.normalScreen.y);
        const dCenter = Math.hypot(sx - handles.anchorScreen.x, sy - handles.anchorScreen.y);

        if (dNormal <= 18) {
          this.dragMode = 'normal';
          this.dragNeuronIdx = this.activeHyperplaneNeuron;
          this.dragAnchorWorld = handles.anchorWorld;
          this.canvas.setPointerCapture(e.pointerId);
          e.preventDefault();
        } else if (dCenter <= 18) {
          this.dragMode = 'center';
          this.dragNeuronIdx = this.activeHyperplaneNeuron;
          this.dragNormal = { nx: handles.hp.nx, ny: handles.hp.ny, norm: Math.max(0.8, handles.hp.norm) };
          this.canvas.setPointerCapture(e.pointerId);
          e.preventDefault();
        }
      });

      this.canvas.addEventListener('pointermove', (e) => {
        const { sx, sy } = getCoords(e);
        const world = this.screenToWorld(sx, sy);

        if (this.dragMode && this.net && this.dragNeuronIdx !== null) {
          const clampedX = Math.max(-1.35, Math.min(1.35, world.x));
          const clampedY = Math.max(-1.35, Math.min(1.35, world.y));

          if (this.dragMode === 'center') {
            this.net.setHyperplaneFromPointAndNormal(
              this.dragNeuronIdx,
              clampedX,
              clampedY,
              this.dragNormal.nx,
              this.dragNormal.ny,
              this.dragNormal.norm
            );
          } else if (this.dragMode === 'normal') {
            const dx = clampedX - this.dragAnchorWorld.x;
            const dy = clampedY - this.dragAnchorWorld.y;
            const len = Math.hypot(dx, dy);
            if (len > 0.06) {
              const mag = Math.max(0.5, Math.min(5.0, (len - 0.12) / 0.15));
              this.net.setHyperplaneFromPointAndNormal(
                this.dragNeuronIdx,
                this.dragAnchorWorld.x,
                this.dragAnchorWorld.y,
                dx / len,
                dy / len,
                mag
              );
            }
          }
          this.fieldDirty = true;
          this.callbacks.onDirectWeightChange?.(this.dragNeuronIdx);
          return;
        }

        if (this.sandboxMode) {
          this.canvas.style.cursor = this.sandboxBrush === -1 ? 'not-allowed' : 'crosshair';
          return;
        }

        const handles = this.getHyperplaneHandles();
        if (handles) {
          const dNormal = Math.hypot(sx - handles.normalScreen.x, sy - handles.normalScreen.y);
          const dCenter = Math.hypot(sx - handles.anchorScreen.x, sy - handles.anchorScreen.y);
          if (dNormal <= 18) {
            this.hoverHandle = 'normal';
            this.canvas.style.cursor = 'grab';
          } else if (dCenter <= 18) {
            this.hoverHandle = 'center';
            this.canvas.style.cursor = 'move';
          } else {
            this.hoverHandle = null;
            this.canvas.style.cursor = 'default';
          }
        } else {
          this.hoverHandle = null;
          this.canvas.style.cursor = 'default';
        }
      });

      const endDrag = () => {
        if (this.dragMode) {
          this.dragMode = null;
          this.dragNeuronIdx = null;
          this.canvas.style.cursor = 'default';
        }
      };

      this.canvas.addEventListener('pointerup', endDrag);
      this.canvas.addEventListener('pointercancel', endDrag);
    }

    /**
     * Draw crisp isoline contours using marching squares on fieldGrid.
     */
    drawContours(ctx, levels) {
      const N = this.gridRes;
      const step = this.size / N;

      for (const { threshold, stroke, width, dash } of levels) {
        ctx.save();
        ctx.strokeStyle = stroke;
        ctx.lineWidth = width;
        ctx.lineCap = 'round';
        if (dash) ctx.setLineDash(dash);
        ctx.beginPath();

        for (let gy = 0; gy < N - 1; gy++) {
          const y0 = (gy + 0.5) * step;
          const y1 = (gy + 1.5) * step;
          for (let gx = 0; gx < N - 1; gx++) {
            const v00 = this.fieldGrid[gy * N + gx];
            const v10 = this.fieldGrid[gy * N + gx + 1];
            const v11 = this.fieldGrid[(gy + 1) * N + gx + 1];
            const v01 = this.fieldGrid[(gy + 1) * N + gx];

            const b0 = v00 >= threshold ? 1 : 0;
            const b1 = v10 >= threshold ? 1 : 0;
            const b2 = v11 >= threshold ? 1 : 0;
            const b3 = v01 >= threshold ? 1 : 0;
            const mask = b0 | (b1 << 1) | (b2 << 2) | (b3 << 3);
            if (mask === 0 || mask === 15) continue;

            const x0 = (gx + 0.5) * step;
            const x1 = (gx + 1.5) * step;

            const interp = (va, vb) => {
              const denom = vb - va;
              if (Math.abs(denom) < 1e-6) return 0.5;
              return (threshold - va) / denom;
            };

            const pts = [];
            if (b0 !== b1) pts.push([x0 + interp(v00, v10) * step, y0]);
            if (b1 !== b2) pts.push([x1, y0 + interp(v10, v11) * step]);
            if (b2 !== b3) pts.push([x0 + interp(v01, v11) * step, y1]);
            if (b3 !== b0) pts.push([x0, y0 + interp(v00, v01) * step]);

            if (pts.length === 2) {
              ctx.moveTo(pts[0][0], pts[0][1]);
              ctx.lineTo(pts[1][0], pts[1][1]);
            } else if (pts.length === 4) {
              ctx.moveTo(pts[0][0], pts[0][1]);
              ctx.lineTo(pts[1][0], pts[1][1]);
              ctx.moveTo(pts[2][0], pts[2][1]);
              ctx.lineTo(pts[3][0], pts[3][1]);
            }
          }
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    drawAxes(ctx) {
      const origin = this.worldToScreen(0, 0);
      ctx.save();
      ctx.strokeStyle = 'rgba(243, 237, 226, 0.11)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, origin.y);
      ctx.lineTo(this.size, origin.y);
      ctx.moveTo(origin.x, 0);
      ctx.lineTo(origin.x, this.size);
      ctx.stroke();

      // Subtle axis labels
      ctx.fillStyle = 'rgba(243, 237, 226, 0.34)';
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.fillText('+x', this.size - 22, origin.y - 6);
      ctx.fillText('+y', origin.x + 6, 14);
      ctx.restore();
    }

    drawHyperplaneOverlay(ctx) {
      const handles = this.getHyperplaneHandles();
      if (!handles) return;
      const { hp, anchorScreen, normalScreen } = handles;
      if (hp.norm < 1e-3) return;

      // Tangent direction along the hyperplane wx*x + wy*y + b = 0
      const tx = -hp.ny;
      const ty = hp.nx;
      const p1 = this.worldToScreen(handles.anchorWorld.x - tx * 3.2, handles.anchorWorld.y - ty * 3.2);
      const p2 = this.worldToScreen(handles.anchorWorld.x + tx * 3.2, handles.anchorWorld.y + ty * 3.2);

      ctx.save();
      // Dashed hyperplane line
      ctx.strokeStyle = 'rgba(223, 176, 79, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Normal vector stem
      ctx.strokeStyle = 'rgba(243, 237, 226, 0.85)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(anchorScreen.x, anchorScreen.y);
      ctx.lineTo(normalScreen.x, normalScreen.y);
      ctx.stroke();

      // Center drag handle (slides bias)
      const isCenterHot = this.dragMode === 'center' || this.hoverHandle === 'center';
      ctx.beginPath();
      ctx.arc(anchorScreen.x, anchorScreen.y, isCenterHot ? 8.5 : 7, 0, Math.PI * 2);
      ctx.fillStyle = '#14171b';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = COLOR.brass;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(anchorScreen.x, anchorScreen.y, 2.4, 0, Math.PI * 2);
      ctx.fillStyle = COLOR.brass;
      ctx.fill();

      // Normal rotation handle (rotates weights)
      const isNormalHot = this.dragMode === 'normal' || this.hoverHandle === 'normal';
      ctx.beginPath();
      ctx.arc(normalScreen.x, normalScreen.y, isNormalHot ? 8 : 6.5, 0, Math.PI * 2);
      ctx.fillStyle = COLOR.ivory;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#14171b';
      ctx.stroke();

      ctx.restore();
    }

    drawCrystals(ctx, now) {
      if (!this.points) return;
      const pulse = 0.5 + 0.5 * Math.sin(now * 0.006);

      for (let i = 0; i < this.points.length; i++) {
        const pt = this.points[i];
        const pos = this.worldToScreen(pt.x, pt.y);
        const info = this.evalResult?.perPoint?.[i];
        const isCorrect = info ? info.ok : true;

        ctx.save();
        ctx.translate(pos.x, pos.y);

        // Warning halo for misclassified points
        if (!isCorrect) {
          ctx.beginPath();
          ctx.arc(0, 0, 11.5 + pulse * 2.5, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(243, 237, 226, ${0.42 + pulse * 0.35})`;
          ctx.lineWidth = 1.4;
          ctx.setLineDash([3, 3]);
          ctx.stroke();
          ctx.setLineDash([]);
        }

        if (pt.label === 0) {
          // Ember orb (Circle)
          const r = 6.6;
          const grad = ctx.createRadialGradient(-2, -2, 1, 0, 0, r + 2);
          grad.addColorStop(0, '#ffd4a6');
          grad.addColorStop(0.45, '#f08c42');
          grad.addColorStop(1, '#a94816');

          ctx.beginPath();
          ctx.arc(0, 0, r, 0, Math.PI * 2);
          ctx.fillStyle = grad;
          ctx.fill();
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = isCorrect ? 'rgba(20, 22, 26, 0.85)' : '#fff4e6';
          ctx.stroke();
        } else {
          // Cobalt diamond (Faceted square rotated 45deg)
          const r = 7.4;
          ctx.beginPath();
          ctx.moveTo(0, -r);
          ctx.lineTo(r, 0);
          ctx.lineTo(0, r);
          ctx.lineTo(-r, 0);
          ctx.closePath();

          const grad = ctx.createLinearGradient(-r, -r, r, r);
          grad.addColorStop(0, '#9ff7ee');
          grad.addColorStop(0.5, '#2ec4b6');
          grad.addColorStop(1, '#126b68');
          ctx.fillStyle = grad;
          ctx.fill();
          ctx.lineWidth = 1.6;
          ctx.strokeStyle = isCorrect ? 'rgba(18, 22, 26, 0.85)' : '#e6fffc';
          ctx.stroke();
        }

        ctx.restore();
      }
    }

    drawAmbient(ctx, now) {
      ctx.save();
      for (const sp of this.ambient) {
        sp.x += sp.vx;
        sp.y += sp.vy;
        if (sp.x < WORLD_MIN) sp.x = WORLD_MAX;
        if (sp.x > WORLD_MAX) sp.x = WORLD_MIN;
        if (sp.y < WORLD_MIN) sp.y = WORLD_MAX;
        if (sp.y > WORLD_MAX) sp.y = WORLD_MIN;

        const pos = this.worldToScreen(sp.x, sp.y);
        const alpha = 0.08 + 0.08 * Math.sin(now * 0.002 + sp.phase);
        ctx.fillStyle = `rgba(243, 237, 226, ${alpha})`;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, sp.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    updateAndDrawWave(ctx, now) {
      // Draw expanding impact ripples
      for (let i = this.ripples.length - 1; i >= 0; i--) {
        const rip = this.ripples[i];
        const age = (now - rip.start) / rip.duration;
        if (age >= 1) {
          this.ripples.splice(i, 1);
          continue;
        }
        const pos = this.worldToScreen(rip.x, rip.y);
        const rad = 6 + age * 26;
        ctx.save();
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, rad, 0, Math.PI * 2);
        ctx.strokeStyle = rip.ok
          ? rip.label === 0
            ? `rgba(246, 173, 109, ${(1 - age) * 0.85})`
            : `rgba(95, 224, 212, ${(1 - age) * 0.85})`
          : `rgba(240, 82, 82, ${(1 - age) * 0.9})`;
        ctx.lineWidth = 2.4 * (1 - age * 0.5);
        ctx.stroke();
        ctx.restore();
      }

      if (!this.waveActive) return;

      let allDone = true;
      for (const p of this.waveParticles) {
        if (p.hit) continue;
        allDone = false;
        if (now < p.launchAt) continue;

        const t = Math.min(1, (now - p.launchAt) / p.duration);
        const ease = 1 - Math.pow(1 - t, 3);
        const cx = lerp(p.startX, p.targetX, ease);
        const cy = lerp(p.startY, p.targetY, ease);
        const cur = this.worldToScreen(cx, cy);
        const prevT = Math.max(0, t - 0.14);
        const prevEase = 1 - Math.pow(1 - prevT, 3);
        const prev = this.worldToScreen(
          lerp(p.startX, p.targetX, prevEase),
          lerp(p.startY, p.targetY, prevEase)
        );

        ctx.save();
        ctx.strokeStyle = p.label === 0 ? 'rgba(255, 196, 128, 0.9)' : 'rgba(128, 245, 236, 0.9)';
        ctx.lineWidth = 2.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.lineTo(cur.x, cur.y);
        ctx.stroke();

        ctx.fillStyle = '#fff9f0';
        ctx.beginPath();
        ctx.arc(cur.x, cur.y, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        if (t >= 1) {
          p.hit = true;
          this.ripples.push({
            x: p.targetX,
            y: p.targetY,
            label: p.label,
            ok: p.ok,
            start: now,
            duration: 480,
          });
          if (p.ok) {
            GF.Audio.playHit(this.waveCombo++);
          } else {
            this.waveCombo = 0;
            GF.Audio.playMiss();
          }
          this.waveOnStep?.(p.ok);
        }
      }

      if (allDone) {
        this.waveActive = false;
        const doneCb = this.waveOnComplete;
        this.waveOnComplete = null;
        this.waveOnStep = null;
        if (doneCb) {
          setTimeout(() => doneCb(), 260);
        }
      }
    }

    render(now = performance.now()) {
      if (this.fieldDirty) {
        this.recomputeField();
      }

      const ctx = this.ctx;
      ctx.save();
      ctx.scale(this.dpr, this.dpr);

      // Draw smooth upscaled probability field
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.offscreen, 0, 0, this.size, this.size);

      // Draw subtle coordinate axes
      this.drawAxes(ctx);

      // Draw topographic contour lines + crisp ivory decision boundary at p=0.5
      this.drawContours(ctx, [
        { threshold: 0.25, stroke: 'rgba(246, 173, 109, 0.24)', width: 1.0, dash: [3, 4] },
        { threshold: 0.75, stroke: 'rgba(95, 224, 212, 0.24)', width: 1.0, dash: [3, 4] },
        { threshold: 0.5, stroke: COLOR.ivory, width: 2.3, dash: null },
      ]);

      // Ambient drifting micro-sparks
      this.drawAmbient(ctx, now);

      // Direct manipulation hyperplane overlay (if Layer-0 neuron selected)
      this.drawHyperplaneOverlay(ctx);

      // Data crystals
      this.drawCrystals(ctx, now);

      // Active Forge Wave particles + ripples
      this.updateAndDrawWave(ctx, now);

      ctx.restore();
    }
  }

  GF.Renderer = { FieldRenderer, sampleFieldColor };
})();
