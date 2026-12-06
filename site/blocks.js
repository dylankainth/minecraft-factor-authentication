/* Block textures and shapes for the full-resolution detail view.
 *
 * The textures are drawn here, in code, at 16x16 — they are not Minecraft's
 * files. Mojang's assets are not redistributable, so these are original tiles
 * painted in the same pixel idiom: dust as a cross with grain, a repeater as
 * smooth stone with two torch dots and its delay notch, wool as a weave.
 *
 * Shapes matter as much as the pixels: a repeater is a two-pixel slab, dust
 * lies flat on the ground, a torch is a thin post. Drawing all of them as full
 * cubes is what makes a voxel render read as a pile of boxes instead of a
 * redstone machine.
 */
"use strict";

export const TILE = 16;
export const ATLAS_COLS = 8;

/* Tile ids in the atlas. */
export const T = {
  STONE: 0, QUARTZ: 1, SANDSTONE: 2, WOOL: 3,
  DUST: 4, DUST_OFF: 5,
  REPEATER_TOP: 6, REPEATER_TOP_ON: 7, SLAB_SIDE: 8,
  TORCH: 9, TORCH_OFF: 10,
  LAMP_OFF: 11, LAMP_ON: 12,
  COMPARATOR_TOP: 13, OTHER: 14,
};

/* A small deterministic noise so tiles have grain without looking like static.
   Seeded per tile so the atlas is identical on every load. */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function speckle(ctx, x0, y0, base, spots, seed, amt) {
  const rand = rng(seed);
  ctx.fillStyle = base;
  ctx.fillRect(x0, y0, TILE, TILE);
  for (let i = 0; i < spots; i++) {
    const px = Math.floor(rand() * TILE), py = Math.floor(rand() * TILE);
    const d = Math.floor((rand() - 0.5) * amt);
    ctx.fillStyle = shade(base, d);
    ctx.fillRect(x0 + px, y0 + py, 1, 1);
  }
}

function shade(hex, delta) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map((v) => Math.max(0, Math.min(255, v + delta)));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}

function tileOrigin(id) {
  return [(id % ATLAS_COLS) * TILE, Math.floor(id / ATLAS_COLS) * TILE];
}

/** Paint the atlas onto a canvas and return it. */
export function buildAtlas() {
  const rows = Math.ceil((Object.keys(T).length) / ATLAS_COLS);
  const canvas = document.createElement("canvas");
  canvas.width = ATLAS_COLS * TILE;
  canvas.height = rows * TILE;
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = false;

  const at = (id) => tileOrigin(id);
  let [x, y] = at(T.STONE);
  speckle(ctx, x, y, "#7d7d7d", 150, 11, 36);

  [x, y] = at(T.QUARTZ);
  speckle(ctx, x, y, "#e3ded6", 90, 23, 18);

  [x, y] = at(T.SANDSTONE);
  speckle(ctx, x, y, "#d9cea0", 110, 31, 20);

  // wool: a woven over-under weave rather than flat colour
  [x, y] = at(T.WOOL);
  speckle(ctx, x, y, "#9a958c", 60, 47, 14);
  ctx.fillStyle = "rgba(255,255,255,0.10)";
  for (let i = 0; i < TILE; i += 4) ctx.fillRect(x, y + i, TILE, 1);
  ctx.fillStyle = "rgba(0,0,0,0.12)";
  for (let i = 2; i < TILE; i += 4) ctx.fillRect(x + i, y, 1, TILE);

  // redstone dust: a cross with grain, bright when powered
  for (const [id, lit] of [[T.DUST, true], [T.DUST_OFF, false]]) {
    const [tx, ty] = at(id);
    ctx.clearRect(tx, ty, TILE, TILE);
    ctx.fillStyle = "rgba(0,0,0,0)";
    ctx.fillRect(tx, ty, TILE, TILE);
    const core = lit ? "#e23b2a" : "#6b1f17";
    const edge = lit ? "#a8291c" : "#4a1510";
    ctx.fillStyle = edge;
    ctx.fillRect(tx + 5, ty, 6, TILE);
    ctx.fillRect(tx, ty + 5, TILE, 6);
    ctx.fillStyle = core;
    ctx.fillRect(tx + 6, ty, 4, TILE);
    ctx.fillRect(tx, ty + 6, TILE, 4);
    const rand = rng(lit ? 71 : 73);
    for (let i = 0; i < 26; i++) {
      const px = Math.floor(rand() * TILE), py = Math.floor(rand() * TILE);
      if (px > 4 && px < 11 || py > 4 && py < 11) {
        ctx.fillStyle = shade(lit ? "#e23b2a" : "#6b1f17", Math.floor((rand() - 0.5) * 50));
        ctx.fillRect(tx + px, ty + py, 1, 1);
      }
    }
  }

  // repeater top: smooth stone, two torch dots, the delay notch
  for (const [id, on] of [[T.REPEATER_TOP, false], [T.REPEATER_TOP_ON, true]]) {
    const [tx, ty] = at(id);
    speckle(ctx, tx, ty, "#b9b3ab", 70, 59, 16);
    ctx.fillStyle = "#6e6a64";                       // the channel
    ctx.fillRect(tx + 6, ty + 1, 4, 14);
    const dot = on ? "#ff4b33" : "#7a241a";
    ctx.fillStyle = "#3b3833";
    ctx.fillRect(tx + 6, ty + 3, 4, 3);
    ctx.fillRect(tx + 6, ty + 10, 4, 3);
    ctx.fillStyle = dot;
    ctx.fillRect(tx + 7, ty + 4, 2, 2);
    ctx.fillRect(tx + 7, ty + 11, 2, 2);
  }

  // comparator top: same body, a third dot
  {
    const [tx, ty] = at(T.COMPARATOR_TOP);
    speckle(ctx, tx, ty, "#b9b3ab", 70, 61, 16);
    ctx.fillStyle = "#3b3833";
    ctx.fillRect(tx + 3, ty + 3, 3, 3);
    ctx.fillRect(tx + 10, ty + 3, 3, 3);
    ctx.fillRect(tx + 6, ty + 11, 3, 3);
    ctx.fillStyle = "#7a241a";
    ctx.fillRect(tx + 4, ty + 4, 1, 1);
    ctx.fillRect(tx + 11, ty + 4, 1, 1);
    ctx.fillRect(tx + 7, ty + 12, 1, 1);
  }

  // the pale stone side of any slab-shaped component
  [x, y] = at(T.SLAB_SIDE);
  speckle(ctx, x, y, "#a9a39b", 60, 67, 14);

  // torch: wooden post, glowing head when lit
  for (const [id, lit] of [[T.TORCH, true], [T.TORCH_OFF, false]]) {
    const [tx, ty] = at(id);
    ctx.clearRect(tx, ty, TILE, TILE);
    ctx.fillStyle = "#6b5637";
    ctx.fillRect(tx + 7, ty + 6, 2, 10);
    ctx.fillStyle = lit ? "#ff5a3c" : "#5d2018";
    ctx.fillRect(tx + 6, ty + 2, 4, 4);
    if (lit) {
      ctx.fillStyle = "#ffb08a";
      ctx.fillRect(tx + 7, ty + 3, 2, 2);
    }
  }

  // lamp: dark glass with a lattice, or lit from inside
  for (const [id, lit] of [[T.LAMP_OFF, false], [T.LAMP_ON, true]]) {
    const [tx, ty] = at(id);
    speckle(ctx, tx, ty, lit ? "#e8972c" : "#4a4138", 60, 83, lit ? 26 : 12);
    ctx.fillStyle = lit ? "rgba(90,50,10,0.45)" : "rgba(20,16,12,0.55)";
    ctx.fillRect(tx, ty + 7, TILE, 2);
    ctx.fillRect(tx + 7, ty, 2, TILE);
    if (lit) {
      ctx.fillStyle = "rgba(255,226,170,0.75)";
      ctx.fillRect(tx + 3, ty + 3, 2, 2);
      ctx.fillRect(tx + 11, ty + 11, 2, 2);
    }
  }

  [x, y] = at(T.OTHER);
  speckle(ctx, x, y, "#8a8178", 70, 97, 16);

  return canvas;
}

/* Per-type geometry and tiles.
   scale/offset are in block units; a full cube is scale 1 at offset 0. */
export const BLOCK_DEFS = {
  stone:               { top: T.STONE, side: T.STONE, scale: [1, 1, 1], offset: [0, 0, 0] },
  smooth_quartz:       { top: T.QUARTZ, side: T.QUARTZ, scale: [1, 1, 1], offset: [0, 0, 0] },
  sandstone:           { top: T.SANDSTONE, side: T.SANDSTONE, scale: [1, 1, 1], offset: [0, 0, 0] },
  wool:                { top: T.WOOL, side: T.WOOL, scale: [1, 1, 1], offset: [0, 0, 0] },
  other:               { top: T.OTHER, side: T.OTHER, scale: [1, 1, 1], offset: [0, 0, 0] },
  // dust lies on the floor: one pixel of the block's height
  redstone_wire:       { top: T.DUST, side: T.DUST, scale: [1, 1 / 16, 1], offset: [0, -0.47, 0] },
  // repeaters and comparators are two-pixel slabs
  repeater:            { top: T.REPEATER_TOP, side: T.SLAB_SIDE, scale: [1, 2 / 16, 1], offset: [0, -0.44, 0] },
  comparator:          { top: T.COMPARATOR_TOP, side: T.SLAB_SIDE, scale: [1, 2 / 16, 1], offset: [0, -0.44, 0] },
  // torches are thin posts
  redstone_torch:      { top: T.TORCH, side: T.TORCH, scale: [2 / 16, 10 / 16, 2 / 16], offset: [0, -0.19, 0] },
  redstone_wall_torch: { top: T.TORCH, side: T.TORCH, scale: [2 / 16, 10 / 16, 2 / 16], offset: [0, -0.12, 0] },
  redstone_lamp:       { top: T.LAMP_OFF, side: T.LAMP_OFF, scale: [1, 1, 1], offset: [0, 0, 0] },
};
