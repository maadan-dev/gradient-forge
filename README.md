# Gradient Forge

A tactile visual puzzle game where you wire neurons, tune weights and activations, and bend live 2D decision boundaries to classify glowing particle streams across 10 escalating geometric manifolds.

**Play Live (GitHub Pages):** https://maadan-dev.github.io/gradient-forge/

## How to Play

1. **Sculpt the Decision Boundary** — Drag the glowing hyperplane handles directly on the canvas (on Layer 1 cuts), or click any neuron or synapse wire in the **Neural Circuit** to adjust weights, biases, and activations (`tanh`, `ReLU`, `sin`, `linear`).
2. **Watch Every Neuron Think** — Each hidden neuron displays its own live miniature 2D feature map so you can see exactly how simple linear cuts compose into bands, wedges, rings, waves, crescents, and spirals.
3. **Pulse Backprop or Hand-Forge** — Nudge weights down the loss landscape with **⚡ Backprop Pulse** or run live full-batch Adam with **▶ Auto-Train**, or hand-tune within Par for a **3★** clear.
4. **Launch the Forge Wave** — Press **Launch Forge Wave** (or `Space`) to fire energy packets across the field and score your architecture.
5. **Free Forge Sandbox** — Paint your own Ember and Cobalt crystals onto the canvas and build custom 1–2 hidden-layer networks freely.

## Campaign Levels

| # | Level | Concept | Par Hidden |
|---|---|---|---|
| 01 | **First Cut** | Single hyperplane orientation | 0 |
| 02 | **Off-Center** | Bias translation off the origin | 0 |
| 03 | **The Corridor** | Two-wall space folding | 2 |
| 04 | **Corner Vault** | Geometric AND gate | 2 |
| 05 | **The XOR Gate** | Non-linear saddle separation | 2 |
| 06 | **Solar Halo** | Triangular radial enclosure | 3 |
| 07 | **Sine Front** | Periodic activation inductive bias (`sin`) | 2 |
| 08 | **Twin Crescents** | Curved interlocking manifold | 3 |
| 09 | **Lattice 3×3** | Deep 2-layer / periodic composition | 6 |
| 10 | **Forge Spiral** | Dual intertwined spiral final boss | 10 |

## Run Locally & Verify Engine

Zero build step required — open `index.html` directly in any browser or serve locally:

```bash
python3 -m http.server 8080
```

Run the automated numerical gradient check and 10-level solvability verification:

```bash
node tests/verify-engine.mjs
```
