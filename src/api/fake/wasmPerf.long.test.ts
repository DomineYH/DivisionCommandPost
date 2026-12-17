// WASM 경계의 호출 비용(#49 H9: 측정만, 실패 조건 없음). PERF_OUT=<파일>일 때만 돈다: CI에 넣지 않는다.
// 다부동 36시간, 국군 공격 130 대 북한군 방어 100, 내장 AI 대 내장 AI, 시드 12345. 가짜 서버가 접속 하나를 따라잡을 때 부르는 순서 그대로다.
import { appendFileSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { Live, Replay as Player } from "@/api/core";

const out = process.env.PERF_OUT;
const log = (s: string) => appendFileSync(out!, s + "\n");
const record = JSON.parse(readFileSync("crates/replay/fixtures/replay-orders-core-2.json", "utf8"));
const setup = JSON.stringify({ ...record, seed: 12345, commanders: { attacker: "builtin", defender: "builtin" }, inputs: [] });
const SIDES = ["attacker", "defender"];
const RUNS = 3;

type Calls = Record<string, { n: number; empty: number; bytes: number; max: number }>;
// refreshEvery: 갱신 경계 사이의 분. 0이면 step만 부른다
function battle(refreshEvery: number) {
  const b = new Live(setup), calls: Calls = {};
  const count = (name: string, json: string) => {
    const c = (calls[name] ??= { n: 0, empty: 0, bytes: 0, max: 0 });
    c.n++;
    if (!json) c.empty++;
    const bytes = Buffer.byteLength(json);
    c.bytes += bytes;
    c.max = Math.max(c.max, bytes);
    return json && JSON.parse(json);
  };
  const t0 = performance.now();
  while (!b.ended()) {
    b.step();
    if (!refreshEvery) continue;
    count("takeAiOrders", b.takeAiOrders());
    for (const side of SIDES) count("takeEvents", b.takeEvents(side));
    if (b.minute() % refreshEvery === 0) for (const side of SIDES) count("refresh", b.refresh(side, "[]"));
  }
  if (refreshEvery) for (const side of SIDES) count("view", b.view(side, "[]"));
  return { ms: performance.now() - t0, minutes: b.minute(), hash: b.hash(), calls };
}
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1];

test.skipIf(!out)("cost of the calls that catch up one 36-hour battle", () => {
  log(`# WASM 호출 비용 — node ${process.version}, ${RUNS}회`);
  battle(0); // 예열
  const hashes = new Set<string>();
  for (const [name, every] of [["step만", 0], ["따라잡기, 경계 2분(L=1)", 2], ["따라잡기, 경계 1분(L=0)", 1]] as const) {
    const runs = Array.from({ length: RUNS }, () => battle(every));
    for (const r of runs) hashes.add(r.hash);
    log(`${name}: ${runs.map((r) => r.ms.toFixed(0)).join(", ")} ms, 중앙값 ${median(runs.map((r) => r.ms)).toFixed(0)} ms | ${runs[0].minutes}분`);
    for (const [call, c] of Object.entries(runs[0].calls)) log(`  ${call}: ${c.n}회, 빈 응답 ${c.empty}회, 합계 ${c.bytes} B, 최대 ${c.max} B`);
  }
  expect(hashes.size).toBe(1); // 갱신과 사건을 가져가는 일은 전투를 바꾸지 않는다
}, 60_000);

test.skipIf(!out)("cost of walking a 36-hour replay to its end and of one frame", () => {
  const text = readFileSync("crates/replay/fixtures/replay-baek-core-2.json", "utf8");
  const time = (f: () => unknown) => {
    const t0 = performance.now();
    f();
    return performance.now() - t0;
  };
  const walk = Array.from({ length: RUNS }, () => time(() => Player.open(text).hash()));
  const p = Player.open(text);
  p.hash();
  const back = Array.from({ length: 30 }, (_, i) => time(() => p.frame(2159 - i * 71, "all"))); // 저장점 사이의 뒤로 가기
  log(`열어서 끝까지 걷기 2,160분(백마고지): ${walk.map((x) => x.toFixed(0)).join(", ")} ms | 뒤로 가는 프레임 30개 중앙값 ${median(back).toFixed(1)} ms, 최대 ${Math.max(...back).toFixed(1)} ms`);
}, 60_000);
