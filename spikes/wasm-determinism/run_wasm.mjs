// Node side: load the raw .wasm, run seeds 0..n, print SHA-256 of the record bytes
// and the float-probe hash. Usage: node run_wasm.mjs <file.wasm> [n] [probe_n]
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

const [file, n = "100", probeN = "100000"] = process.argv.slice(2);
const { instance } = await WebAssembly.instantiate(readFileSync(file), {});
const { run, record_bytes, probe, memory } = instance.exports;
const ptr = run(Number(n));
const bytes = new Uint8Array(memory.buffer, ptr, Number(n) * record_bytes());
console.log("records_sha256", createHash("sha256").update(bytes).digest("hex"));
for (const w of [15, 1, 2, 4, 8])
  console.log(`probe[${w}]`, BigInt.asUintN(64, probe(Number(probeN), w)).toString(16).padStart(16, "0"));

// Same float probe with JS Math.* (what a browser would give if rules used JS floats).
const dv = new DataView(new ArrayBuffer(8));
for (const w of [15, 1, 2, 4, 8]) {
  let h = 0xcbf29ce484222325n;
  const eat = (v) => {
    dv.setFloat64(0, v, true);
    for (let i = 0; i < 8; i++) h = BigInt.asUintN(64, (h ^ BigInt(dv.getUint8(i))) * 0x100000001b3n);
  };
  for (let i = 0; i < Number(probeN); i++) {
    const x = i * 0.001234567 - 7.0;
    if (w & 1) eat(Math.exp(x));
    if (w & 2) eat(Math.sin(x));
    if (w & 4) eat(Math.abs(x) ** 1.7);
    if (w & 8) eat(Math.sqrt(Math.abs(x)));
  }
  console.log(`probe_js_math[${w}]`, h.toString(16).padStart(16, "0"));
}
