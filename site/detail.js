/* Full-resolution, textured view of the display wall and the logic behind it.
 *
 * Every block here is a real block from the litematic, at 1:1, with the shape
 * and orientation its blockstate says it has. The decimated whole-machine view
 * is a different thing entirely: one cube there is 64 mixed blocks, so putting
 * a repeater texture on it would be a lie.
 */
"use strict";

import { buildAtlas, BLOCK_DEFS, T, TILE, ATLAS_COLS } from "./blocks.js";

const VERT = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUV;
layout(location=3) in vec3 iOffset;
layout(location=4) in vec3 iScale;
layout(location=5) in vec2 iTiles;     // x: top tile, y: side tile
layout(location=6) in float iYaw;      // quarter turns, for oriented tops
uniform mat4 uViewProj;
out vec3 vNormal;
out vec2 vUV;
flat out vec2 vTiles;
flat out float vYaw;
void main() {
  vNormal = aNormal;
  vUV = aUV;
  vTiles = iTiles;
  vYaw = iYaw;
  gl_Position = uViewProj * vec4(iOffset + aPos * iScale, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec3 vNormal;
in vec2 vUV;
flat in vec2 vTiles;
flat in float vYaw;
out vec4 outColor;
uniform sampler2D uAtlas;
uniform vec2 uAtlasDims;   // columns, rows

vec2 tileUV(float tile, vec2 uv) {
  float col = mod(tile, uAtlasDims.x);
  float row = floor(tile / uAtlasDims.x);
  // stay a hair inside the tile so neighbours never bleed in
  vec2 inset = clamp(uv, 0.004, 0.996);
  return (vec2(col, row) + inset) / uAtlasDims;
}

void main() {
  vec3 n = normalize(vNormal);
  bool isTop = n.y > 0.5;
  float tile = isTop ? vTiles.x : vTiles.y;

  vec2 uv = vUV;
  if (isTop && vYaw > 0.5) {               // rotate the top face to match facing
    float a = vYaw * 1.5707963;
    vec2 c = uv - 0.5;
    uv = vec2(c.x * cos(a) - c.y * sin(a), c.x * sin(a) + c.y * cos(a)) + 0.5;
  }

  vec4 tex = texture(uAtlas, tileUV(tile, uv));
  if (tex.a < 0.35) discard;               // dust and torches are cut-outs

  // Minecraft-style flat face shading: each axis a fixed brightness.
  float f = isTop ? 1.0 : (n.y < -0.5 ? 0.55 : (abs(n.x) > 0.5 ? 0.68 : 0.82));
  outColor = vec4(tex.rgb * f, 1.0);
}`;

function cubeGeometry() {
  const faces = [
    [[0, 0, 1], [[0,0,1],[1,0,1],[1,1,1],[0,1,1]]],
    [[0, 0, -1], [[1,0,0],[0,0,0],[0,1,0],[1,1,0]]],
    [[1, 0, 0], [[1,0,1],[1,0,0],[1,1,0],[1,1,1]]],
    [[-1, 0, 0], [[0,0,0],[0,0,1],[0,1,1],[0,1,0]]],
    [[0, 1, 0], [[0,1,1],[1,1,1],[1,1,0],[0,1,0]]],
    [[0, -1, 0], [[0,0,0],[1,0,0],[1,0,1],[0,0,1]]],
  ];
  const uvs = [[0,1],[1,1],[1,0],[0,0]];
  const verts = [];
  const idx = [];
  let base = 0;
  for (const [normal, quad] of faces) {
    quad.forEach((p, i) => {
      verts.push(p[0] - 0.5, p[1] - 0.5, p[2] - 0.5, ...normal, ...uvs[i]);
    });
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    base += 4;
  }
  return { verts: new Float32Array(verts), idx: new Uint16Array(idx) };
}

const perspective = (fovy, aspect, near, far) => {
  const f = 1 / Math.tan(fovy / 2);
  return new Float32Array([
    f / aspect, 0, 0, 0, 0, f, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0,
  ]);
};
const sub = (a, b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0]/l, a[1]/l, a[2]/l]; };
function lookAt(eye, c, up) {
  const z = norm(sub(eye, c)), x = norm(cross(up, z)), y = cross(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0,
    -dot(x, eye), -dot(y, eye), -dot(z, eye), 1,
  ]);
}
function mul(a, b) {
  const o = new Float32Array(16);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    o[i*4+j] = a[j]*b[i*4] + a[4+j]*b[i*4+1] + a[8+j]*b[i*4+2] + a[12+j]*b[i*4+3];
  }
  return o;
}

export async function mountDetailViewer(canvas, opts) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false });
  if (!gl) return { ok: false, reason: "WebGL2 is not available in this browser" };

  const doc = await (await fetch(opts.url)).json();
  const n = doc.count;
  const typeNames = doc.types;
  const [X0, Y0, Z0, X1, Y1, Z1] = doc.box;
  const mid = [(X0 + X1) / 2, (Y0 + Y1) / 2, (Z0 + Z1) / 2];

  const offs = new Float32Array(n * 3);
  const scales = new Float32Array(n * 3);
  const tiles = new Float32Array(n * 2);
  const yaws = new Float32Array(n);
  const lampIndex = new Map();

  const src = doc.blocks;
  for (let i = 0; i < n; i++) {
    const x = src[i*6], y = src[i*6+1], z = src[i*6+2];
    const name = typeNames[src[i*6+3]];
    const facing = src[i*6+4];
    const on = src[i*6+5];
    const def = BLOCK_DEFS[name] || BLOCK_DEFS.other;

    offs[i*3]     = x - mid[0] + def.offset[0];
    offs[i*3 + 1] = y - mid[1] + def.offset[1];
    offs[i*3 + 2] = z - mid[2] + def.offset[2];
    scales[i*3]     = def.scale[0];
    scales[i*3 + 1] = def.scale[1];
    scales[i*3 + 2] = def.scale[2];

    let top = def.top, side = def.side;
    if (name === "repeater" && on) top = T.REPEATER_TOP_ON;
    if ((name === "redstone_torch" || name === "redstone_wall_torch") && !on) {
      top = side = T.TORCH_OFF;
    }
    if (name === "redstone_wire" && !on) { top = side = T.DUST_OFF; }
    tiles[i*2] = top;
    tiles[i*2 + 1] = side;
    // facing 0..3 are the compass directions; only the top face shows it
    yaws[i] = (name === "repeater" || name === "comparator") ? facing % 4 : 0;

    if (name === "redstone_lamp") lampIndex.set(`${x},${y},${z}`, i);
  }

  const segInstances = {};
  for (const [name, [ax, ay, az]] of Object.entries(doc.segments || {})) {
    const list = [];
    for (let dx = 0; dx < 3; dx++) for (let dy = 0; dy < 3; dy++) {
      const i = lampIndex.get(`${ax + dx},${ay + dy},${az}`);
      if (i !== undefined) list.push(i);
    }
    segInstances[name] = list;
  }

  // Centre of the lit wall, so "face on" frames the display rather than the
  // middle of the box -- the wall sits at the near edge, so targeting the box
  // centre puts the camera inside the blocks.
  let wallCenter = [0, 0, 0], wallWidth = 0;
  {
    const idxs = Object.values(segInstances).flat();
    if (idxs.length) {
      const acc = [0, 0, 0];
      let minX = Infinity, maxX = -Infinity;
      for (const i of idxs) {
        acc[0] += offs[i * 3]; acc[1] += offs[i * 3 + 1]; acc[2] += offs[i * 3 + 2];
        minX = Math.min(minX, offs[i * 3]); maxX = Math.max(maxX, offs[i * 3]);
      }
      wallCenter = [acc[0] / idxs.length, acc[1] / idxs.length, acc[2] / idxs.length];
      wallWidth = maxX - minX;
    }
  }

  /* ---- GL ---- */
  const prog = gl.createProgram();
  for (const [type, srcTxt] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, srcTxt);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      return { ok: false, reason: gl.getShaderInfoLog(sh) };
    }
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    return { ok: false, reason: gl.getProgramInfoLog(prog) };
  }
  gl.useProgram(prog);

  const geo = cubeGeometry();
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  const vbo = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, geo.verts, gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0);
  gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12);
  gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24);
  const ebo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.idx, gl.STATIC_DRAW);

  function inst(loc, data, size) {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(loc, 1);
    return b;
  }
  inst(3, offs, 3);
  inst(4, scales, 3);
  const tileBuf = inst(5, tiles, 2);
  inst(6, yaws, 1);

  // atlas, painted in code -- see blocks.js on why these are not Mojang's files
  const atlasCanvas = buildAtlas();
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasCanvas);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.uniform1i(gl.getUniformLocation(prog, "uAtlas"), 0);
  gl.uniform2f(gl.getUniformLocation(prog, "uAtlasDims"),
               ATLAS_COLS, atlasCanvas.height / TILE);
  const uViewProj = gl.getUniformLocation(prog, "uViewProj");

  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);

  const extent = Math.max(X1 - X0, Y1 - Y0, Z1 - Z0);
  const cam = { az: Math.PI * 0.8, el: 0.45, dist: extent * 0.9, target: [0, 0, 0], fov: 0.7 };
  let needsDraw = true;
  const invalidate = () => { needsDraw = true; };

  function render() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    const bg = opts.background || [0.106, 0.102, 0.098];
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const eye = [
      cam.target[0] + cam.dist * Math.cos(cam.el) * Math.sin(cam.az),
      cam.target[1] + cam.dist * Math.sin(cam.el),
      cam.target[2] + cam.dist * Math.cos(cam.el) * Math.cos(cam.az),
    ];
    gl.uniformMatrix4fv(uViewProj, false,
      mul(perspective(cam.fov, (w / h) || 1, 0.5, extent * 8), lookAt(eye, cam.target, [0, 1, 0])));
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.bindVertexArray(vao);
    gl.drawElementsInstanced(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0, n);
  }
  (function frame() {
    if (needsDraw) { render(); needsDraw = false; }
    requestAnimationFrame(frame);
  })();

  let dragging = null, lastX = 0, lastY = 0;
  canvas.addEventListener("pointerdown", (e) => {
    dragging = (e.button === 2 || e.shiftKey) ? "pan" : "orbit";
    lastX = e.clientX; lastY = e.clientY;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    lastX = e.clientX; lastY = e.clientY;
    if (dragging === "orbit") {
      cam.az -= dx * 0.006;
      cam.el = Math.max(-1.45, Math.min(1.45, cam.el + dy * 0.006));
    } else {
      const k = cam.dist * 0.0016;
      const right = [Math.cos(cam.az), 0, -Math.sin(cam.az)];
      cam.target[0] -= right[0] * dx * k;
      cam.target[2] -= right[2] * dx * k;
      cam.target[1] += dy * k;
    }
    invalidate();
  });
  const end = (e) => {
    dragging = null;
    if (canvas.hasPointerCapture?.(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
  };
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointercancel", end);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    cam.dist = Math.max(4, Math.min(extent * 4, cam.dist * Math.exp(e.deltaY * 0.0012)));
    invalidate();
  }, { passive: false });
  window.addEventListener("resize", invalidate);

  return {
    ok: true,
    stats: { blocks: n, box: [X1 - X0 + 1, Y1 - Y0 + 1, Z1 - Z0 + 1] },
    setSegments(segOn) {
      for (const [name, list] of Object.entries(segInstances)) {
        const on = !!segOn[name];
        for (const i of list) tiles[i * 2] = tiles[i * 2 + 1] = on ? T.LAMP_ON : T.LAMP_OFF;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, tileBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, tiles);
      invalidate();
    },
    view(preset) {
      if (preset === "front") {
        cam.az = Math.PI; cam.el = 0.02; cam.fov = 0.5;
        // frame the full six digits with a little air either side
        cam.dist = (wallWidth * 1.08) / (2 * Math.tan(cam.fov / 2)) + 2;
        cam.target = wallCenter.slice();
      } else if (preset === "behind") {
        cam.az = 0; cam.el = 0.3; cam.dist = extent * 0.8; cam.fov = 0.7;
        cam.target = [0, 0, 0];
      } else {
        cam.az = Math.PI * 0.8; cam.el = 0.45; cam.fov = 0.7;
        cam.dist = extent * 0.9;
        cam.target = [wallCenter[0], wallCenter[1], 0];
      }
      invalidate();
    },
  };
}
