/* A simulator for the synthesized netlist -- the same 9,819 cells MineRTL
 * placed in the world, evaluated one clock cycle at a time.
 *
 * This is the real netlist, not a model of it: cell types, connections and
 * ROM contents all come straight out of the synthesis artifacts. What it does
 * NOT reproduce is redstone propagation. The machine needs 1,302 redstone
 * ticks for a signal to cross one clock cycle, and nothing records the state
 * in between, so a frame here is the state at a clock edge.
 */
"use strict";

const AND = 0, OR = 1, XOR = 2, NOT = 3, MUX = 4, DFF = 5, DFFE = 6, FA = 7, ROM = 8;
const C0 = -2, C1 = -3;

export class NetlistSim {
  constructor(doc) {
    this.doc = doc;
    this.n = doc.cellCount;
    this.types = Int8Array.from(doc.types);
    this.ins = Int32Array.from(doc.ins);
    this.outs = Int32Array.from(doc.outs);
    this.order = Int32Array.from(doc.order);
    this.seq = Int32Array.from(doc.seq);
    this.roms = doc.roms;
    this.ports = doc.ports;
    this.val = new Uint8Array(doc.netCount);
    this.q = new Uint8Array(this.n);        // flip-flop state, by cell
    this.cycles = 0;
  }

  read(net) {
    if (net >= 0) return this.val[net];
    return net === C1 ? 1 : 0;
  }
  write(net, v) { if (net >= 0) this.val[net] = v; }

  /* Drive a named port with an unsigned integer, LSB first (yosys bit order). */
  setPort(name, value) {
    const bits = this.ports[name];
    if (!bits) return false;
    for (let i = 0; i < bits.length; i++) {
      this.write(bits[i], Number((BigInt(value) >> BigInt(i)) & 1n));
    }
    return true;
  }
  getPort(name) {
    const bits = this.ports[name];
    if (!bits) return 0;
    let v = 0n;
    for (let i = 0; i < bits.length; i++) if (this.read(bits[i])) v |= 1n << BigInt(i);
    return Number(v);
  }

  evalComb() {
    const { types, ins, outs, order, val } = this;
    for (let k = 0; k < order.length; k++) {
      const i = order[k];
      const t = types[i];
      if (t === ROM) continue;                       // handled below, in bulk
      const a = this.read(ins[i * 3]);
      const b = this.read(ins[i * 3 + 1]);
      const c = this.read(ins[i * 3 + 2]);
      let y;
      switch (t) {
        case AND: y = a & b; break;
        case OR:  y = a | b; break;
        case XOR: y = a ^ b; break;
        case NOT: y = a ? 0 : 1; break;
        case MUX: y = c ? b : a; break;              // yosys $_MUX_: S picks B
        case FA: {
          const s = a ^ b ^ c;
          const cout = (a & b) | (b & c) | (a & c);
          this.write(outs[i * 2], s);
          this.write(outs[i * 2 + 1], cout);
          continue;
        }
        default: continue;                           // DFF/DFFE hold their Q
      }
      this.write(outs[i * 2], y);
    }
    // ROMs are pure lookups; their inputs are settled by the pass above.
    for (const rom of this.roms) {
      let addr = 0;
      for (let i = 0; i < rom.addr.length; i++) if (this.read(rom.addr[i])) addr |= 1 << i;
      const word = rom.words[addr] | 0;
      for (let i = 0; i < rom.data.length; i++) this.write(rom.data[i], (word >> i) & 1);
    }
  }

  /* One rising clock edge: sample D from the settled state, update Q, settle. */
  step() {
    const { types, ins, outs, seq } = this;
    const next = new Uint8Array(seq.length);
    for (let k = 0; k < seq.length; k++) {
      const i = seq[k];
      const d = this.read(ins[i * 3]);
      const en = types[i] === DFFE ? this.read(ins[i * 3 + 2]) : 1;
      next[k] = en ? d : this.q[i];
    }
    for (let k = 0; k < seq.length; k++) {
      const i = seq[k];
      this.q[i] = next[k];
      this.write(outs[i * 2], next[k]);
    }
    this.evalComb();
    this.cycles++;
  }

  reset() {
    this.val.fill(0);
    this.q.fill(0);
    this.cycles = 0;
    this.evalComb();
  }

  /* Output value of every cell, for lighting the gates in the world. */
  cellStates(into) {
    const out = into && into.length === this.n ? into : new Uint8Array(this.n);
    for (let i = 0; i < this.n; i++) {
      const o = this.outs[i * 2];
      out[i] = o >= 0 ? this.val[o] : 0;
    }
    return out;
  }
}

/* Drive a whole code the way the circuit is driven in game: pulse rst, set the
 * key states and the counter, raise start, then clock until done. */
export function runCode(sim, { sin, sout, counter, maxCycles = 400 }) {
  sim.reset();
  sim.setPort("rst", 1);
  sim.setPort("start", 0);
  sim.evalComb();
  sim.step();
  sim.step();
  sim.setPort("rst", 0);
  for (let i = 0; i < 5; i++) sim.setPort(`sin${i}`, sin[i] >>> 0);
  for (let i = 0; i < 5; i++) sim.setPort(`sout${i}`, sout[i] >>> 0);
  sim.setPort("counter", counter >>> 0);
  sim.setPort("start", 1);
  sim.evalComb();
  for (let c = 0; c < maxCycles; c++) {
    sim.step();
    if (sim.getPort("done")) {
      return { done: true, code: sim.getPort("code"), cycles: sim.cycles };
    }
  }
  return { done: false, code: sim.getPort("code"), cycles: sim.cycles };
}
