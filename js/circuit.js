(() => {
  const GF = (globalThis.GradientForge = globalThis.GradientForge || {});

  function mapNeuronColor(val, isOutput) {
    const p = isOutput ? val : 0.5 + 0.5 * Math.tanh(val);
    return GF.Renderer.sampleFieldColor(p);
  }

  class CircuitView {
    constructor(containerEl, callbacks = {}) {
      this.container = containerEl;
      this.callbacks = callbacks;
      this.net = null;
      this.selection = null; // { type: 'neuron', layerIdx, neuronIdx } | { type: 'wire', layerIdx, toIdx, fromIdx }
      this.miniCanvases = [];
      this.wirePaths = [];
      this.topologyKey = '';
      this.flowing = false;
    }

    setFlowing(isFlowing) {
      this.flowing = Boolean(isFlowing);
      this.container.classList.toggle('is-flowing', this.flowing);
    }

    render(net, selection) {
      this.net = net;
      this.selection = selection;

      const key = net.layerSizes.join('-');
      if (key !== this.topologyKey) {
        this.rebuildDOM(net);
        this.topologyKey = key;
      }

      this.updateWires(net, selection);
      this.updateNodes(net, selection);
    }

    rebuildDOM(net) {
      this.container.innerHTML = '';
      this.miniCanvases = [];
      this.wirePaths = [];

      const cols = net.layerSizes.length;
      const width = 420;
      const maxNodes = Math.max(...net.layerSizes);
      const height = Math.max(220, maxNodes * 54 + 34);

      const stage = document.createElement('div');
      stage.className = 'circuit-stage';
      stage.style.aspectRatio = `${width} / ${height}`;

      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
      svg.setAttribute('class', 'circuit-svg');
      svg.setAttribute('aria-label', 'Neural network synapses');

      // Compute node centers in viewBox coordinates
      const colPositions = [];
      const padX = 48;
      const spanX = width - padX * 2;

      for (let c = 0; c < cols; c++) {
        const count = net.layerSizes[c];
        const x = cols === 1 ? width / 2 : padX + (c / (cols - 1)) * spanX;
        const nodes = [];
        const padY = 34;
        const availY = height - padY * 2;
        for (let i = 0; i < count; i++) {
          const y = count === 1 ? height / 2 : padY + (i / (count - 1)) * availY;
          nodes.push({ x, y });
        }
        colPositions.push(nodes);
      }

      // Create wire paths between columns
      for (let l = 0; l < net.layers.length; l++) {
        const layer = net.layers[l];
        const fromCols = colPositions[l];
        const toCols = colPositions[l + 1];

        for (let toIdx = 0; toIdx < layer.fanOut; toIdx++) {
          for (let fromIdx = 0; fromIdx < layer.fanIn; fromIdx++) {
            const p0 = fromCols[fromIdx];
            const p1 = toCols[toIdx];
            const dx = (p1.x - p0.x) * 0.48;
            const d = `M ${p0.x} ${p0.y} C ${p0.x + dx} ${p0.y}, ${p1.x - dx} ${p1.y}, ${p1.x} ${p1.y}`;

            const group = document.createElementNS('http://www.w3.org/2000/svg', 'g');
            group.setAttribute('class', 'wire-group');

            // Visible wire
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            path.setAttribute('d', d);
            path.setAttribute('class', 'wire-path');
            path.setAttribute('fill', 'none');

            // Animated flow overlay
            const flowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            flowPath.setAttribute('d', d);
            flowPath.setAttribute('class', 'wire-flow');
            flowPath.setAttribute('fill', 'none');

            // Wide clickable hit area
            const hit = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            hit.setAttribute('d', d);
            hit.setAttribute('class', 'wire-hit');
            hit.setAttribute('fill', 'none');
            hit.addEventListener('click', (e) => {
              e.stopPropagation();
              this.callbacks.onSelectWire?.(l, toIdx, fromIdx);
            });

            group.appendChild(path);
            group.appendChild(flowPath);
            group.appendChild(hit);
            svg.appendChild(group);

            this.wirePaths.push({ layerIdx: l, toIdx, fromIdx, path, flowPath, group });
          }
        }
      }

      stage.appendChild(svg);

      // Node HTML layer positioned by percentages so mini canvases stay crisp
      const nodeOverlay = document.createElement('div');
      nodeOverlay.className = 'circuit-nodes';

      for (let c = 0; c < cols; c++) {
        const isInput = c === 0;
        const isOutput = c === cols - 1;
        const count = net.layerSizes[c];

        for (let i = 0; i < count; i++) {
          const pos = colPositions[c][i];
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `circuit-node ${isInput ? 'is-input' : isOutput ? 'is-output' : 'is-hidden'}`;
          btn.style.left = `${(pos.x / width) * 100}%`;
          btn.style.top = `${(pos.y / height) * 100}%`;

          const mini = document.createElement('canvas');
          mini.width = 24;
          mini.height = 24;
          mini.className = 'node-mini-canvas';
          btn.appendChild(mini);

          const label = document.createElement('span');
          label.className = 'node-label';
          if (isInput) {
            label.textContent = i === 0 ? 'x' : 'y';
            btn.disabled = true;
            btn.setAttribute('aria-label', i === 0 ? 'Input X' : 'Input Y');
          } else if (isOutput) {
            label.textContent = 'OUT';
            btn.setAttribute('aria-label', 'Output neuron');
            const layerIdx = c - 1;
            btn.addEventListener('click', () => this.callbacks.onSelectNeuron?.(layerIdx, 0));
          } else {
            const layerIdx = c - 1;
            label.textContent = net.layers.length > 2 ? `H${c}.${i + 1}` : `H${i + 1}`;
            btn.setAttribute('aria-label', `Hidden layer ${c} neuron ${i + 1}`);
            btn.addEventListener('click', () => this.callbacks.onSelectNeuron?.(layerIdx, i));
          }

          const badge = document.createElement('span');
          badge.className = 'node-badge';
          if (!isInput) {
            badge.textContent = isOutput ? 'σ' : net.layers[c - 1].activations[i];
          }

          btn.appendChild(label);
          if (!isInput) btn.appendChild(badge);
          nodeOverlay.appendChild(btn);

          this.miniCanvases.push({
            col: c,
            layerIdx: c - 1,
            neuronIdx: i,
            isInput,
            isOutput,
            canvas: mini,
            ctx: mini.getContext('2d'),
            btn,
            badge,
          });
        }
      }

      stage.appendChild(nodeOverlay);
      this.container.appendChild(stage);
      this.drawInputMiniMaps();
    }

    drawInputMiniMaps() {
      for (const item of this.miniCanvases) {
        if (!item.isInput) continue;
        const N = 24;
        const img = item.ctx.createImageData(N, N);
        for (let gy = 0; gy < N; gy++) {
          const wy = 1.5 - ((gy + 0.5) / N) * 3.0;
          for (let gx = 0; gx < N; gx++) {
            const wx = -1.5 + ((gx + 0.5) / N) * 3.0;
            const v = item.neuronIdx === 0 ? wx : wy;
            const [r, g, b] = mapNeuronColor(v, false);
            const off = (gy * N + gx) * 4;
            img.data[off] = r;
            img.data[off + 1] = g;
            img.data[off + 2] = b;
            img.data[off + 3] = 255;
          }
        }
        item.ctx.putImageData(img, 0, 0);
      }
    }

    updateWires(net, selection) {
      for (const item of this.wirePaths) {
        const w = net.layers[item.layerIdx].weights[item.toIdx][item.fromIdx];
        const mag = Math.abs(w);
        const isSelected =
          selection?.type === 'wire' &&
          selection.layerIdx === item.layerIdx &&
          selection.toIdx === item.toIdx &&
          selection.fromIdx === item.fromIdx;

        const isConnectedToSelectedNeuron =
          selection?.type === 'neuron' &&
          ((selection.layerIdx === item.layerIdx && selection.neuronIdx === item.toIdx) ||
            (selection.layerIdx === item.layerIdx - 1 && selection.neuronIdx === item.fromIdx));

        const strokeW = Math.max(1.1, Math.min(5.2, 0.9 + mag * 1.15));
        let strokeColor;
        if (mag < 0.04) {
          strokeColor = 'rgba(243, 237, 226, 0.14)';
        } else if (w > 0) {
          const alpha = Math.min(0.95, 0.35 + mag * 0.25);
          strokeColor = `rgba(235, 130, 60, ${alpha})`;
        } else {
          const alpha = Math.min(0.95, 0.35 + mag * 0.25);
          strokeColor = `rgba(46, 196, 182, ${alpha})`;
        }

        item.path.setAttribute('stroke', isSelected ? '#f3ede2' : strokeColor);
        item.path.setAttribute('stroke-width', (isSelected ? strokeW + 1.4 : strokeW).toFixed(2));
        item.path.setAttribute('stroke-dasharray', mag < 0.04 ? '3 4' : 'none');

        item.group.classList.toggle('is-selected', isSelected);
        item.group.classList.toggle('is-related', Boolean(isConnectedToSelectedNeuron && !isSelected));
        item.flowPath.style.opacity = mag > 0.08 ? '0.65' : '0';
      }
    }

    updateNodes(net, selection) {
      const N = 24;
      for (const item of this.miniCanvases) {
        if (item.isInput) continue;

        const isSelected =
          selection?.type === 'neuron' &&
          selection.layerIdx === item.layerIdx &&
          selection.neuronIdx === item.neuronIdx;
        item.btn.classList.toggle('is-selected', isSelected);

        if (!item.isOutput) {
          const actName = net.layers[item.layerIdx].activations[item.neuronIdx];
          item.badge.textContent = GF.Neural.ACTIVATIONS[actName]?.label || actName;
        }

        // Render live mini 2D activation map
        const img = item.ctx.createImageData(N, N);
        for (let gy = 0; gy < N; gy++) {
          const wy = 1.5 - ((gy + 0.5) / N) * 3.0;
          for (let gx = 0; gx < N; gx++) {
            const wx = -1.5 + ((gx + 0.5) / N) * 3.0;
            const v = net.evalNeuron(item.layerIdx, item.neuronIdx, wx, wy);
            const [r, g, b] = mapNeuronColor(v, item.isOutput);
            const off = (gy * N + gx) * 4;
            img.data[off] = r;
            img.data[off + 1] = g;
            img.data[off + 2] = b;
            img.data[off + 3] = 255;
          }
        }
        item.ctx.putImageData(img, 0, 0);
      }
    }
  }

  GF.Circuit = { CircuitView };
})();
