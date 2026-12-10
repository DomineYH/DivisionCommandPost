// 테스트 전용 오라클: Demo/사단지휘소.html의 엔진 블록을 node:vm으로 그대로 돌린다.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";

export const DEMO_PATH = fileURLToPath(new URL("../../../Demo/사단지휘소.html", import.meta.url));
export const DEMO_SHA256 = "117336413553c01a6d8aa84a09efe1dc25bfd1757426ab09c1766a3bda0c6cc2";

export type Patch = { id: string; decision: string; find: string; replace: string };

// 관측 전용 패치: mulberry32의 내부 상태를 읽게 한다. 반환값과 호출 순서는 그대로다.
export const RNG_PROBE: Patch[] = [
  { id: "H-rng-1", decision: "harness", find: "function mulberry32(a) { return function () {", replace: "function mulberry32(a) { const f = function () {" },
  {
    id: "H-rng-2",
    decision: "harness",
    find: "return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }",
    replace: "return ((t ^ t >>> 14) >>> 0) / 4294967296; }; f.state = () => a | 0; return f; }",
  },
];

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 데모는 타입 없는 JS다
export type Demo = { WG: any; maps: any[] };

function between(text: string, start: string, end: string): string {
  const a = text.indexOf(start);
  const b = text.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw new Error(`오라클 블록을 찾지 못했다: ${start}`);
  return text.slice(a, b);
}

export function applyPatches(source: string, patches: Patch[]): string {
  for (const p of patches) {
    const count = source.split(p.find).length - 1;
    if (count !== 1) throw new Error(`패치 ${p.id}의 find가 ${count}번 나온다(정확히 1번이어야 한다)`);
    source = source.replace(p.find, () => p.replace);
  }
  return source;
}

export function loadDemo(patches: Patch[] = []): Demo {
  const html = readFileSync(DEMO_PATH);
  const sha = createHash("sha256").update(html).digest("hex");
  if (sha !== DEMO_SHA256) throw new Error(`오라클이 바뀌었다: ${DEMO_PATH} sha256 ${sha} (기대 ${DEMO_SHA256})`);
  const text = html.toString("utf8");
  const maps = between(text, "window.WG_MAPS=[", "</script>");
  const engine = applyPatches(between(text, "/* 사단 지휘소 — 게임 엔진", "</script>"), [...RNG_PROBE, ...patches]);
  const ctx = createContext({});
  runInContext(
    "globalThis.window = globalThis; Math.random = () => { throw new Error('Math.random'); }; Date.now = () => { throw new Error('Date.now'); };",
    ctx,
  );
  runInContext(maps, ctx);
  runInContext(engine, ctx);
  return { WG: ctx.WG, maps: ctx.WG_MAPS };
}
