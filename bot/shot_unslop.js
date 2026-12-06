const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch({ args: ['--no-sandbox', '--use-gl=swiftshader', '--enable-unsafe-swiftshader'] });
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 } });
  // Draw N instanced cubes offscreen and time one frame. Same shape of work as
  // the viewer, so the ratio between counts is meaningful even though
  // SwiftShader's absolute numbers are not.
  const out = await p.evaluate(async () => {
    const c = document.createElement('canvas'); c.width = 1280; c.height = 800;
    const gl = c.getContext('webgl2'); if (!gl) return 'no webgl2';
    const vs = `#version 300 es
      layout(location=0) in vec3 aPos; layout(location=1) in vec3 aOff;
      void main(){ gl_Position = vec4((aPos*0.01 + aOff*0.002), 1.0); }`;
    const fs = `#version 300 es
      precision highp float; out vec4 o; void main(){ o = vec4(0.4,0.2,0.2,1.0); }`;
    const prog = gl.createProgram();
    for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(t); gl.shaderSource(sh, src); gl.compileShader(sh); gl.attachShader(prog, sh);
    }
    gl.linkProgram(prog); gl.useProgram(prog);
    const verts = new Float32Array(24 * 3), idx = new Uint16Array(36);
    for (let i = 0; i < 24; i++) { verts[i*3] = (i%2)-0.5; verts[i*3+1] = ((i>>1)%2)-0.5; verts[i*3+2] = ((i>>2)%2)-0.5; }
    for (let i = 0; i < 36; i++) idx[i] = i % 24;
    const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    const eb = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, eb);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    const results = {};
    for (const n of [112769, 1361942]) {
      const off = new Float32Array(n * 3);
      for (let i = 0; i < n * 3; i++) off[i] = (i % 211) - 105;
      const ob = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, ob);
      gl.bufferData(gl.ARRAY_BUFFER, off, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
      gl.vertexAttribDivisor(1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawElementsInstanced(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0, n);
      gl.finish();
      const t = performance.now();
      gl.drawElementsInstanced(gl.TRIANGLES, 36, gl.UNSIGNED_SHORT, 0, n);
      gl.finish();
      results[n] = Math.round(performance.now() - t);
      gl.deleteBuffer(ob);
    }
    return results;
  });
  console.log(JSON.stringify(out));
  await b.close();
})();
