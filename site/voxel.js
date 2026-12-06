/* Voxel viewer for the redstone TOTP machine.
 *
 * Hand-rolled WebGL2 rather than a library: the artifact CSP blocks CDN
 * scripts, and inlining a whole engine to draw axis-aligned cubes would be a
 * lot of bytes for one geometry type. Everything here is instanced cubes.
 *
 * The model is decimated (see scripts_build_voxel_model.py): the bulk is
 * downsampled 4x and surface-culled, while the lamp wall is kept at full
 * resolution so the real lamps can light with whatever code the page shows.
 */
"use strict";

const VERT = `#version 300 es
layout(location=0) in vec3 aPos;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec3 aOffset;
layout(location=3) in float aClass;
layout(location=4) in float aLit;
uniform mat4 uViewProj;
uniform float uScale;
out vec3 vNormal;
out float vClass;
out float vLit;
void main() {
  vNormal = aNormal;
  vClass = aClass;
  vLit = aLit;
  vec3 world = aOffset + aPos * uScale;
  gl_Position = uViewProj * vec4(world, 1.0);
}`;

const FRAG = `#version 300 es
precision highp float;
in vec3 vNormal;
in float vClass;
in float vLit;
out vec4 outColor;

uniform vec3 uLampOn;
uniform float uBulkDim;

// Palette stays inside the page's world: redstone red for wire, slate for the
// repeaters that set the clock, warm grey for the wool and stone that hold it
// together, amber only where a lamp is actually lit.
vec3 classColor(float c) {
  if (c < 0.5) return vec3(0.447, 0.161, 0.149);   // wire
  if (c < 1.5) return vec3(0.561, 0.573, 0.588);   // repeater / comparator
  if (c < 2.5) return vec3(0.667, 0.278, 0.212);   // torch / lever
  if (c < 3.5) return vec3(0.380, 0.376, 0.365);   // stone, quartz
  if (c < 4.5) return vec3(0.298, 0.290, 0.278);   // wool, concrete
  return vec3(0.141, 0.137, 0.133);                // lamp, unlit glass
}

void main() {
  vec3 base = classColor(vClass);
  if (vLit > 0.5) {
    outColor = vec4(uLampOn, 1.0);                 // emissive: no shading
    return;
  }
  // One key light from above-front plus a little sky fill, so faces read apart.
  vec3 n = normalize(vNormal);
  float key = max(dot(n, normalize(vec3(0.45, 0.85, 0.3))), 0.0);
  float fill = 0.35 + 0.25 * (n.y * 0.5 + 0.5);
  outColor = vec4(base * (fill + key * 0.65) * uBulkDim, 1.0);
}`;

/* unit cube, 6 faces, position + normal */
function cubeGeometry() {
  const f = [
    [[0,0,1],[[0,0,1],[1,0,1],[1,1,1],[0,1,1]]],
    [[0,0,-1],[[1,0,0],[0,0,0],[0,1,0],[1,1,0]]],
    [[1,0,0],[[1,0,1],[1,0,0],[1,1,0],[1,1,1]]],
    [[-1,0,0],[[0,0,0],[0,0,1],[0,1,1],[0,1,0]]],
    [[0,1,0],[[0,1,1],[1,1,1],[1,1,0],[0,1,0]]],
    [[0,-1,0],[[0,0,0],[1,0,0],[1,0,1],[0,0,1]]],
  ];
  const verts = [];
  const idx = [];
  let base = 0;
  for (const [normal, quad] of f) {
    for (const p of quad) verts.push(p[0] - 0.5, p[1] - 0.5, p[2] - 0.5, ...normal);
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    base += 4;
  }
  return { verts: new Float32Array(verts), idx: new Uint16Array(idx) };
}

/* ---- tiny mat4 helpers ---- */
function perspective(fovy, aspect, near, far) {
  const f = 1 / Math.tan(fovy / 2);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) / (near - far), -1,
    0, 0, (2 * far * near) / (near - far), 0,
  ]);
}
function lookAt(eye, center, up) {
  const z = norm(sub(eye, center));
  const x = norm(cross(up, z));
  const y = cross(z, x);
  return new Float32Array([
    x[0], y[0], z[0], 0,
    x[1], y[1], z[1], 0,
    x[2], y[2], z[2], 0,
    -dot(x, eye), -dot(y, eye), -dot(z, eye), 1,
  ]);
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
function norm(a) { const l = Math.hypot(...a) || 1; return [a[0]/l, a[1]/l, a[2]/l]; }
function mul(a, b) {
  const o = new Float32Array(16);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    o[i * 4 + j] = a[j] * b[i * 4] + a[4 + j] * b[i * 4 + 1] +
                   a[8 + j] * b[i * 4 + 2] + a[12 + j] * b[i * 4 + 3];
  }
  return o;
}

export async function mountVoxelViewer(canvas, opts) {
  const gl = canvas.getContext("webgl2", { antialias: true, alpha: false });
  if (!gl) return { ok: false, reason: "WebGL2 is not available in this browser" };

  // The voxel payload rides inside the JSON as base64 rather than a separate
  // binary: only standard web media types are servable where this page is
  // published, and application/octet-stream is not one of them.
  const meta = await (await fetch(opts.metaUrl)).json();

  const b64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  async function gunzip(bytes) {
    if (typeof DecompressionStream !== "function") {
      throw new Error("this browser cannot inflate the model (no DecompressionStream)");
    }
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  /* Two payload formats:
       packed-v1  full resolution, one 32-bit word per block (x:9 y:9 z:10
                  class:3), gzipped — 1.36M blocks is too much at 7 bytes each
       (legacy)   the decimated export, 7 bytes per cell plus a lamp list    */
  const packed = meta.format === "packed-v1";
  let raw, cellCount, lampCount, step;

  if (packed) {
    const words = new Uint32Array((await gunzip(b64(meta.gzipBase64))).buffer);
    raw = words;
    cellCount = meta.count;
    lampCount = 0;                       // lamps live inline, found below
    step = meta.step || 1;
  } else {
    const bin = b64(meta.data);
    raw = new DataView(bin.buffer);
    cellCount = meta.cellCount;
    lampCount = meta.lampCount;
    step = meta.step;
  }

  const mid = [
    (meta.min[0] + meta.max[0]) / 2,
    (meta.min[1] + meta.max[1]) / 2,
    (meta.min[2] + meta.max[2]) / 2,
  ];

  // Lamps are drawn as their own instanced pass so they can be lit without
  // touching the rest, so the bulk goes first and the lamps after it.
  let offsets, classes, lampAt = new Map();

  if (packed) {
    const n = cellCount;
    const [ox, oy, oz] = meta.origin;
    let lamps = 0;
    for (let i = 0; i < n; i++) if ((raw[i] >>> 28 & 0x7) === 5) lamps++;
    lampCount = lamps;
    cellCount = n - lamps;
    offsets = new Float32Array(n * 3);
    classes = new Float32Array(n);
    let b = 0, l = cellCount;            // bulk fills forward, lamps after it
    for (let i = 0; i < n; i++) {
      const w = raw[i];
      const x = (w & 0x1FF) + ox;
      const y = (w >>> 9 & 0x1FF) + oy;
      const z = (w >>> 18 & 0x3FF) + oz;
      const cls = w >>> 28 & 0x7;
      const slot = cls === 5 ? l++ : b++;
      classes[slot] = cls;
      offsets[slot * 3]     = x - mid[0];
      offsets[slot * 3 + 1] = y - mid[1];
      offsets[slot * 3 + 2] = z - mid[2];
      if (cls === 5) lampAt.set(`${x},${y},${z}`, slot);
    }
  } else {
    const total = cellCount + lampCount;
    offsets = new Float32Array(total * 3);
    classes = new Float32Array(total);
    let p = 0;
    for (let i = 0; i < cellCount; i++) {
      const gx = raw.getInt16(p, true), gy = raw.getInt16(p + 2, true), gz = raw.getInt16(p + 4, true);
      classes[i] = raw.getUint8(p + 6);
      p += 7;
      offsets[i * 3]     = gx * step + step / 2 - mid[0];
      offsets[i * 3 + 1] = gy * step + step / 2 - mid[1];
      offsets[i * 3 + 2] = gz * step + step / 2 - mid[2];
    }
    for (let i = 0; i < lampCount; i++) {
      const x = raw.getInt16(p, true), y = raw.getInt16(p + 2, true), z = raw.getInt16(p + 4, true);
      p += 6;
      const inst = cellCount + i;
      classes[inst] = 5;
      offsets[inst * 3]     = x - mid[0];
      offsets[inst * 3 + 1] = y - mid[1];
      offsets[inst * 3 + 2] = z - mid[2];
      lampAt.set(`${x},${y},${z}`, inst);
    }
  }
  const lit = new Float32Array(cellCount + lampCount);

  // Each segment drives its 3x3 tile, anchored at the lower-left lamp.
  const segInstances = {};
  for (const [name, [ax, ay, az]] of Object.entries(meta.lamps || meta.segments || {})) {
    const list = [];
    for (let dx = 0; dx < 3; dx++) {
      for (let dy = 0; dy < 3; dy++) {
        const inst = lampAt.get(`${ax + dx},${ay + dy},${az}`);
        if (inst !== undefined) list.push(inst);
      }
    }
    segInstances[name] = list;
  }

  // Centroid of the lit wall, in model space, for the wall preset.
  let wallCenter = [0, 0, 0];
  const segNames = Object.keys(segInstances);
  if (segNames.length) {
    let n = 0;
    const acc = [0, 0, 0];
    for (const name of segNames) {
      for (const inst of segInstances[name]) {
        acc[0] += offsets[inst * 3];
        acc[1] += offsets[inst * 3 + 1];
        acc[2] += offsets[inst * 3 + 2];
        n++;
      }
    }
    if (n) wallCenter = [acc[0] / n, acc[1] / n, acc[2] / n];
  }

  /* ---- GL setup ---- */
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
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
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);

  const ebo = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, geo.idx, gl.STATIC_DRAW);

  function instanceAttr(loc, data, size) {
    const b = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, b);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(loc, 1);
    return b;
  }
  instanceAttr(2, offsets, 3);
  instanceAttr(3, classes, 1);
  const litBuf = instanceAttr(4, lit, 1);

  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.CULL_FACE);

  const uViewProj = gl.getUniformLocation(prog, "uViewProj");
  const uScale = gl.getUniformLocation(prog, "uScale");
  const uLampOn = gl.getUniformLocation(prog, "uLampOn");
  const uBulkDim = gl.getUniformLocation(prog, "uBulkDim");

  /* ---- the logic cells, lit by the simulator ----
     These are the real gate positions from component_layout: each cube sits
     where that cell's output actually leaves in the world. */
  let gateVao = null, gateLitBuf = null, gateCount = 0, gateLit = null;
  function loadGates(positions) {
    gateCount = positions.length / 3;
    const off = new Float32Array(gateCount * 3);
    for (let i = 0; i < gateCount; i++) {
      off[i * 3]     = positions[i * 3]     - mid[0];
      off[i * 3 + 1] = positions[i * 3 + 1] - mid[1];
      off[i * 3 + 2] = positions[i * 3 + 2] - mid[2];
    }
    gateLit = new Float32Array(gateCount);
    gateVao = gl.createVertexArray();
    gl.bindVertexArray(gateVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
    instanceAttr(2, off, 3);
    instanceAttr(3, new Float32Array(gateCount).fill(0), 1);
    gateLitBuf = instanceAttr(4, gateLit, 1);
    invalidate();
  }

  /* ---- camera ---- */
  const extent = Math.max(
    meta.max[0] - meta.min[0], meta.max[1] - meta.min[1], meta.max[2] - meta.min[2]);
  const cam = { az: -0.75, el: 0.42, dist: extent * 1.05, target: [0, 0, 0], fov: 0.9, bulkDim: 1.0 };
  const minDist = 12, maxDist = extent * 3;

  let needsDraw = true;
  let gatesVisible = true;
  const invalidate = () => { needsDraw = true; };

  // WebGL2 has no baseInstance, so lamps get their own buffers and draw call.
  const lampVao = gl.createVertexArray();
  gl.bindVertexArray(lampVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
  const lampOffsets = offsets.subarray(cellCount * 3);
  const lampClasses = classes.subarray(cellCount);
  const lampLit = new Float32Array(lampCount);
  instanceAttr(2, lampOffsets, 3);
  instanceAttr(3, lampClasses, 1);
  const lampLitBuf = instanceAttr(4, lampLit, 1);

  function render() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    const bg = opts.background || [0.105, 0.102, 0.098];
    gl.clearColor(bg[0], bg[1], bg[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const eye = [
      cam.target[0] + cam.dist * Math.cos(cam.el) * Math.sin(cam.az),
      cam.target[1] + cam.dist * Math.sin(cam.el),
      cam.target[2] + cam.dist * Math.cos(cam.el) * Math.cos(cam.az),
    ];
    const proj = perspective(cam.fov, (w / h) || 1, 1, extent * 6);
    const vp = mul(proj, lookAt(eye, cam.target, [0, 1, 0]));
    gl.uniformMatrix4fv(uViewProj, false, vp);
    const on = opts.lampColor || [0.91, 0.59, 0.17];
    gl.uniform3f(uLampOn, on[0], on[1], on[2]);

    gl.bindVertexArray(vao);
    gl.uniform1f(uBulkDim, cam.bulkDim);
    gl.uniform1f(uScale, step > 1 ? step * 0.92 : 1.0);
    gl.drawElementsInstanced(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0, cellCount);

    if (gateVao && gatesVisible) {
      gl.bindVertexArray(gateVao);
      gl.uniform1f(uBulkDim, cam.bulkDim);
      gl.uniform3f(uLampOn, 0.98, 0.33, 0.22);   // powered logic reads as redstone
      gl.uniform1f(uScale, 2.4);
      gl.drawElementsInstanced(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0, gateCount);
    }

    gl.bindVertexArray(lampVao);
    gl.uniform1f(uBulkDim, 1.0);
    gl.uniform3f(uLampOn, on[0], on[1], on[2]);
    gl.uniform1f(uScale, 1.0);
    gl.drawElementsInstanced(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0, lampCount);
  }

  function frame() {
    if (needsDraw) { render(); needsDraw = false; }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  /* ---- controls: drag to orbit, wheel to zoom, shift or right drag to pan ---- */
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
  const endDrag = (e) => {
    dragging = null;
    if (canvas.hasPointerCapture?.(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    cam.dist = Math.max(minDist, Math.min(maxDist, cam.dist * Math.exp(e.deltaY * 0.0012)));
    invalidate();
  }, { passive: false });

  window.addEventListener("resize", invalidate);

  return {
    ok: true,
    stats: { cells: cellCount, lamps: lampCount, blocks: meta.totalBlocks || (cellCount + lampCount), step },
    /* Light the wall from a six digit code, using the same mirrored patterns
       main.v drives: port segN is the Nth column from the left. */
    setSegments(segOn) {
      lampLit.fill(0);
      for (const [name, on] of Object.entries(segOn)) {
        if (!on) continue;
        for (const inst of segInstances[name] || []) lampLit[inst - cellCount] = 1;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, lampLitBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, lampLit);
      invalidate();
    },
    loadGates,
    setGateStates(states) {
      if (!gateLit) return;
      for (let i = 0; i < gateCount; i++) gateLit[i] = states[i] ? 1 : 0;
      gl.bindBuffer(gl.ARRAY_BUFFER, gateLitBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, gateLit);
      invalidate();
    },
    showGates(on) { gatesVisible = !!on; invalidate(); },
    view(preset) {
      if (preset === "wall") {
        // Stand where a player stands: outside the z-min face, looking +z, which
        // is what puts east (+x) on the left and makes the glyphs read correctly.
        cam.az = Math.PI;
        cam.el = 0.0;
        cam.dist = 190;
        cam.fov = 0.32;
        cam.bulkDim = 0.38;
        cam.target = [wallCenter[0], wallCenter[1], wallCenter[2]];
      } else if (preset === "top") {
        cam.az = -0.75; cam.el = 1.15; cam.dist = extent * 1.1; cam.fov = 0.9; cam.bulkDim = 1.0;
        cam.target = [0, 0, 0];
      } else {
        cam.az = -0.75; cam.el = 0.42; cam.dist = extent * 1.05; cam.fov = 0.9; cam.bulkDim = 1.0;
        cam.target = [0, 0, 0];
      }
      invalidate();
    },
  };
}
