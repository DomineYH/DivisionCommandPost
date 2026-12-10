// 결정론(수용 기준 1·3): 같은 시드와 입력이면 같은 해시, 읽기는 결과를 바꾸지 않는다, 저장점, 금지 의존 없이 한 판.
import { expect, test, vi } from "vitest";
import { createBattle, type Battle, type BattleSetup, type EngineOrder } from "./index";
import { knownAt, portSetup, type Cmd } from "./testkit/demo";

vi.setConfig({ testTimeout: 60_000 });

const at = (q: number, r: number) => r * 44 + q;
// 백마고지 240분. 이동·공격·사격·정찰대·정지, 거부되는 명령, 지휘 방식 변경, 수동 지정을 섞는다.
const inputs: Cmd[] = [
  { at: 0, side: "attacker", n: 5, kind: "move", to: at(20, 8) },
  { at: 0, side: "attacker", n: 16, kind: "patrol", to: at(22, 7) },
  { at: 0, side: "attacker", n: 11, kind: "fire", to: at(20, 9) },
  { at: 0, side: "attacker", n: 15, kind: "fire", to: at(12, 20) },
  { at: 0, side: "defender", n: 0, kind: "commander", mode: "builtin" },
  { at: 5, side: "attacker", n: 21, kind: "move", to: at(21, 9) },
  { at: 10, side: "attacker", n: 2, kind: "attack", target: 31 },
  { at: 15, side: "attacker", n: 9, kind: "patrol", to: at(6, 12) },
  { at: 20, side: "attacker", n: 3, kind: "move", to: at(23, 7) },
  { at: 30, side: "attacker", n: 0, kind: "commander", mode: "builtin" },
  { at: 31, side: "attacker", n: 3, kind: "manual", on: true },
  { at: 40, side: "attacker", n: 3, kind: "move", to: at(24, 8) },
  { at: 50, side: "defender", n: 28, kind: "manual", on: true },
  { at: 50, side: "defender", n: 28, kind: "move", to: at(19, 6) },
  { at: 70, side: "attacker", n: 5, kind: "attack", target: 28 },
  { at: 80, side: "attacker", n: 0, kind: "commander", mode: "external" },
  { at: 90, side: "attacker", n: 13, kind: "fire", to: at(20, 9) },
  { at: 100, side: "attacker", n: 4, kind: "stop" },
  { at: 110, side: "defender", n: 35, kind: "fire", to: at(21, 3) },
  { at: 120, side: "attacker", n: 3, kind: "manual", on: false },
  { at: 130, side: "attacker", n: 0, kind: "commander", mode: "manual" },
  { at: 150, side: "attacker", n: 21, kind: "attack", target: 40 },
  { at: 160, side: "defender", n: 37, kind: "patrol", to: at(12, 3) },
  { at: 200, side: "defender", n: 0, kind: "commander", mode: "manual" },
  { at: 210, side: "attacker", n: 10, kind: "move", to: at(6, 11) },
];
const MINUTES = 240;
const setupFor = (seed: number): BattleSetup =>
  portSetup({ map: "baek", attacker: "rok", defender: "pva", seed, credits: 100, commanders: { attacker: "manual", defender: "manual" }, minutes: MINUTES });

function feed(b: Battle, c: Cmd) {
  const id = `u${c.n}`;
  if (c.kind === "commander") b.setCommander(c.side, c.mode);
  else if (c.kind === "manual") b.setManual(id, c.on);
  else { const o = orderOf(b, c); if (o) b.apply(c.side, id, o); }
}
// 공격의 toward는 명령 시점 진영 장부의 칸. 장부에 없는 대상에게는 내지 않는다(O4).
const orderOf = (b: Battle, c: Cmd): EngineOrder | null => {
  if (c.kind === "attack") { const at = knownAt(b.save(), c.side, c.target, null); return at === null ? null : { kind: "attack", target: `u${c.target}`, toward: at }; }
  return c.kind === "move" || c.kind === "fire" || c.kind === "patrol" ? { kind: c.kind, to: c.to } : { kind: "stop" };
};

// 60분마다와 끝의 해시. read가 있으면 분마다 읽기 함수를 여러 번 부른다.
function play(setup: BattleSetup, cmds: Cmd[], read?: (b: Battle) => void) {
  const b = createBattle(setup), hashes: string[] = [];
  for (let m = 0; m < MINUTES && !b.ended(); m++) {
    for (const c of cmds) if (c.at === m) feed(b, c);
    read?.(b);
    b.step();
    read?.(b);
    if (b.minute % 60 === 0) hashes.push(b.hash());
  }
  hashes.push(b.hash());
  return hashes;
}

const base = play(setupFor(7), inputs);

test("같은 시드·같은 입력이면 60분마다와 끝의 해시가 같다(두 번, 그리고 JSON 왕복한 입력으로 세 번째)", () => {
  expect(base).toHaveLength(5);
  expect(play(setupFor(7), inputs)).toEqual(base);
  const round = JSON.parse(JSON.stringify({ setup: setupFor(7), inputs }));
  expect(play(round.setup, round.inputs)).toEqual(base);
});

test("시드를 바꾸면 해시가 달라진다", () => {
  const other = play(setupFor(8), inputs);
  expect(other.at(-1)).not.toBe(base.at(-1));
});

test("시드 0은 데모처럼 12345로 돈다", () => {
  expect(createBattle(setupFor(0)).hash()).toBe(createBattle(setupFor(12345)).hash());
});

test("읽기 함수(check·save·score·ended·hash)를 분마다 불러도 해시가 같다", () => {
  const probes: EngineOrder[] = [{ kind: "move", to: at(22, 15) }, { kind: "attack", target: "u31", toward: at(21, 9) }, { kind: "fire", to: at(21, 11) }, { kind: "patrol", to: at(20, 6) }, { kind: "stop" }];
  const read = (b: Battle) => {
    for (const n of [2, 11, 16, 23, 33]) for (const o of probes) b.check(n < 22 ? "attacker" : "defender", `u${n}`, o);
    b.save(); b.score(); b.ended(); b.hash(); b.hash();
  };
  expect(play(setupFor(7), inputs, read)).toEqual(base);
});

test("save → 진행 → restore → 다시 진행한 해시가 곧장 진행한 해시와 같다", () => {
  const b = createBattle(setupFor(7));
  for (let m = 0; m < 120; m++) { for (const c of inputs) if (c.at === m) feed(b, c); b.step(); }
  const s = b.save();
  const run = () => { for (let m = 120; m < 180; m++) { for (const c of inputs) if (c.at === m) feed(b, c); b.step(); } return b.hash(); };
  const first = run();
  b.restore(s);
  expect(b.minute).toBe(120);
  expect(run()).toBe(first);
  expect(first).toBe(base[2]);
});

test("Math.random·Date·performance를 던지게 바꾼 채 한 판이 돌고 결과가 같다", () => {
  const saved = { random: Math.random, Date: globalThis.Date, performance: globalThis.performance };
  const boom = () => { throw new Error("금지된 의존"); };
  Math.random = boom;
  globalThis.Date = new Proxy(saved.Date, { construct: boom, apply: boom, get: boom });
  Object.defineProperty(globalThis, "performance", { value: new Proxy(saved.performance, { get: boom }), configurable: true });
  let hashes: string[];
  try {
    hashes = play(setupFor(7), inputs);
  } finally {
    Math.random = saved.random;
    globalThis.Date = saved.Date;
    Object.defineProperty(globalThis, "performance", { value: saved.performance, configurable: true });
  }
  expect(hashes).toEqual(base);
});
