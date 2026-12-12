// 테스트 전용 오라클: Demo/사단지휘소.html의 엔진 블록을 node:vm으로 그대로 돌린다.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";
import { createBattle, type BattleSetup } from "../battle";
import { MAPS } from "../data/maps";
import { aiPick, autoDeploy, buildRoster } from "../deploy";
import type { Commander, MapId, NationId, Side } from "../types";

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
export type Demo = { WG: any; maps: any[]; prepared: Record<string, any> };

function between(text: string, start: string, end: string): string {
  const a = text.indexOf(start);
  const b = text.indexOf(end, a + start.length);
  if (a < 0 || b < 0) throw new Error(`오라클 블록을 찾지 못했다: ${start}`);
  return text.slice(a, b);
}

const BUILTINS = "Math, Map, Set, Object, Array, Float64Array, Int32Array, Int16Array, Uint8Array, String, Number, JSON";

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
  // 데모가 쓰는 내장 객체를 지역 변수로 넘긴다: vm 문맥의 전역 조회가 느릴 뿐 같은 객체다.
  runInContext(`(function (${BUILTINS}) {\n${engine}\n})(${BUILTINS});`, ctx);
  return { WG: ctx.WG, maps: ctx.WG_MAPS, prepared: {} };
}

// ───────── 각본과 추적 ─────────
// 규약: 데모는 role 'atk'(B = 공격측)로만 돌린다. 진영 순회는 B→R = 공격측→방어측.
// 부대 번호 n = 데모 u.id = 투입 순서(공격측 편제표 항목 순서 → 방어측). 편성은 양쪽 모두 aiPick(진영, 크레딧; 공격측 ×1.3 반올림).
// 배치는 양쪽 모두 autoDeploy(방어측 먼저), 배치 중 시야 계산은 하지 않는다(D4, 이식 엔진과 같은 조건).

export type Cmd = { at: number; side: Side; n: number } & (
  | { kind: "move" | "fire" | "patrol"; to: number }
  | { kind: "attack"; target: number; toward?: number } // toward가 없으면 명령 시점 진영 장부의 칸. 장부에 없으면 내지 않는다("unseen", O4)
  | { kind: "aim"; toward?: number | null } // 장부 갱신 흉내. toward가 없으면 지금 진영 지식의 칸, 못 보면 null
  | { kind: "stop" }
  | { kind: "manual"; on: boolean }
  | { kind: "commander"; mode: Commander }
);
export type Script = {
  map: MapId; attacker: NationId; defender: NationId; seed: number; credits: number;
  commanders: Record<Side, Commander>; minutes: number; commands?: Cmd[];
};

const CTL: Record<Commander, string> = { manual: "", builtin: "algo", external: "llm" };
const COMMANDER: Record<string, Commander> = { "": "manual", algo: "builtin", llm: "external" };

// 미래 동작에 쓰이는 필드 전부. 화면 전용(log, fx, visVer, occ, credits, men0, lastAI)만 뺀다.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 데모 g와 이식 Game을 같은 이름으로 읽는다
export function traceOf(g: any, keys: [string, string], rng: number, score: Record<Side, number>, cmd: string[]) {
  const side = (s: string): Side => (s === keys[0] ? "attacker" : "defender");
  const per = <T>(f: (k: string) => T) => ({ attacker: f(keys[0]), defender: f(keys[1]) });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const unit = (u: any) => ({
    n: u.n ?? u.id, side: side(u.side), item: u.t.id, name: u.name, grp: u.grp, q: u.q, r: u.r, idx: u.idx,
    str: u.str, org: u.org, ent: u.ent, ammo: u.ammo, nextIdx: u.nextIdx, prog: u.prog, stepMin: u.stepMin, path: [...u.path],
    order: u.order && (u.order.k === "move" ? { k: "move", dest: u.order.dest } : { k: "attack", tid: u.order.tid, since: u.order.since, on: !!u.order.on, toward: u.order.toward ?? null, ai: !!u.order.ai }),
    delay: u.delay, emplaced: u.emplaced, setupLeft: u.setupLeft,
    mission: u.mission && { ...u.mission, hit: Object.entries(u.mission.hit) },
    cool: u.cool, patrol: u.patrol && { ...u.patrol }, auto: !!u.auto, manual: !!u.manual, alive: u.alive, wait: u.wait, post: u.post,
    firedAt: u.firedAt, hitAt: u.hitAt, fightAt: u.fightAt, retreatAt: u.retreatAt, idUntil: u.idUntil, revealUntil: u.revealUntil, fpfAt: u.fpfAt,
    lost: u.lost ?? 0,
  });
  return {
    minute: g.minute, t: g.t, rng, phase: g.phase, hour: g.hour, night: g.night, wx: { ...g.wx }, cmd, score,
    weather: g.weather.map((w: object) => ({ ...w })),
    commander: per((k) => g.sides[k].commander ?? COMMANDER[g.sides[k].ctl]),
    objOwner: g.objOwner.map(side),
    sides: per((k) => ({ lost: g.sides[k].lost, kills: g.sides[k].kills })),
    seen: per((k) => [...g.seen[k].entries()]),
    mem: per((k) => [...g.mem[k].entries()].map(([id, x]) => [id, x.idx, x.t, x.lv, x.br ?? null, x.ap ?? null, x.en ?? null, x.mv ?? null])),
    ghosts: per((k) => (g.ghosts?.[k] ?? []).map((x: { idx: number; t: number }) => [x.idx, x.t])),
    vis: per((k) => Array.from(g.vis[k] as Uint8Array).join("")),
    aiTgt: per((k) => Object.entries(g.aiTgt[k])),
    units: g.units.map(unit),
  };
}
export type Trace = ReturnType<typeof traceOf>;

// 진영 k가 지금 포착 중인 적 n의 칸(마지막으로 본 칸). 못 보면 or.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 데모 g와 이식 State를 같은 이름으로 읽는다
export const knownAt = <T>(g: any, k: string, n: number, or: T): number | T => (g.seen[k].has(n) ? g.mem[k].get(n).idx : or);

// defenderHuman = false면 데모 원래대로 R 진영은 늘 내장 AI다(D5 이전). 대조 묶음은 늘 true다.
export function runDemo(script: Script, demo: Demo = loadDemo(), defenderHuman = true): Trace[] {
  const { WG } = demo;
  // 화면처럼 전장은 한 번만 준비한다(시야선 메모를 판끼리 나눈다).
  demo.prepared[script.map] ??= WG.prepMap(demo.maps.find((m) => m.id === script.map));
  const g = WG.newGame(demo.prepared[script.map], { player: script.attacker, enemy: script.defender, role: "atk", credits: script.credits, seed: script.seed });
  if (defenderHuman) g.sides.R.human = true;
  WG.addForce(g, "B", WG.aiPick(script.attacker, g.sides.B.credits));
  WG.addForce(g, "R", WG.aiPick(script.defender, g.sides.R.credits));
  WG.autoDeploy(g, "R"); WG.autoDeploy(g, "B");
  WG.setControl(g, "B", CTL[script.commanders.attacker]); WG.setControl(g, "R", CTL[script.commanders.defender]);
  WG.start(g);
  const key = (s: Side) => (s === "attacker" ? "B" : "R");
  const score = () => { const sc = WG.score(g).sc; return { attacker: sc.B, defender: sc.R }; };
  const out = [traceOf(g, ["B", "R"], g.rng.state(), score(), [])];
  for (let m = 0; m < script.minutes && g.phase === "run"; m++) {
    const cmd = (script.commands ?? []).filter((c) => c.at === m).map((c) => {
      const u = g.byId[c.n];
      switch (c.kind) {
        case "move": return WG.orderMove(g, u, c.to) ? "ok" : "no";
        case "attack": { const at = c.toward ?? knownAt(g, key(c.side), c.target, null); return at === null ? "unseen" : WG.orderAttack(g, u, g.byId[c.target], at) ? "ok" : "no"; }
        case "aim": WG.aim?.(g, u, c.toward !== undefined ? c.toward : u.order?.k === "attack" ? knownAt(g, key(c.side), u.order.tid, null) : null); return "ok";
        case "fire": return WG.orderFire(g, u, c.to) ? "ok" : "no";
        case "patrol": return WG.orderPatrol(g, u, c.to) ? "ok" : "no";
        case "stop": WG.orderStop(g, u); return "ok";
        case "manual": WG.setManual(g, u, c.on); return "ok";
        case "commander": WG.setControl(g, key(c.side), CTL[c.mode]); return "ok";
      }
    });
    WG.advance(g, 1);
    out.push(traceOf(g, ["B", "R"], g.rng.state(), score(), cmd));
  }
  return out;
}

export function portSetup(script: Script): BattleSetup {
  const roster = (side: Side, nation: NationId, credits: number) => {
    const r = buildRoster(nation, aiPick(nation, credits)), at = autoDeploy(MAPS[script.map], side, r.map((x) => x.item));
    return r.map((x, i) => ({ side, item: x.item.id, name: x.name, grp: x.grp, idx: at[i] }));
  };
  const units = [...roster("attacker", script.attacker, Math.round(script.credits * 1.3)), ...roster("defender", script.defender, script.credits)];
  return {
    map: script.map, seed: script.seed,
    sides: { attacker: { nation: script.attacker, commander: script.commanders.attacker }, defender: { nation: script.defender, commander: script.commanders.defender } },
    units: units.map((u, i) => ({ id: `u${i + 1}`, ...u })),
  };
}

export function runPort(script: Script): Trace[] {
  const b = createBattle(portSetup(script));
  const trace = (cmd: string[]) => { const s = b.save(); return traceOf(s, ["attacker", "defender"], s.rng, b.score(), cmd); };
  const out = [trace([])];
  for (let m = 0; m < script.minutes && !b.ended(); m++) {
    const cmd = (script.commands ?? []).filter((c) => c.at === m).map((c) => {
      const id = `u${c.n}`, s = b.save(), o = s.units[c.n - 1]?.order;
      switch (c.kind) {
        case "move": return b.apply(c.side, id, { kind: "move", to: c.to }) ?? "ok";
        case "fire": return b.apply(c.side, id, { kind: "fire", to: c.to }) ?? "ok";
        case "patrol": return b.apply(c.side, id, { kind: "patrol", to: c.to }) ?? "ok";
        case "attack": { const at = c.toward ?? knownAt(s, c.side, c.target, null); return at === null ? "unseen" : (b.apply(c.side, id, { kind: "attack", target: `u${c.target}`, toward: at }) ?? "ok"); }
        case "aim": b.aim(id, c.toward !== undefined ? c.toward : o?.k === "attack" ? knownAt(s, c.side, o.tid, null) : null); return "ok";
        case "stop": return b.apply(c.side, id, { kind: "stop" }) ?? "ok";
        case "manual": b.setManual(id, c.on); return "ok";
        case "commander": b.setCommander(c.side, c.mode); return "ok";
      }
    });
    b.step();
    out.push(trace(cmd.map((x) => (x === "ok" || x === "unseen" ? x : "no"))));
  }
  return out;
}

// 처음 어긋난 분·부대·필드. 같으면 null.
export function firstDiff(demo: Trace[], port: Trace[]): string | null {
  const walk = (a: unknown, b: unknown, path: string): string | null => {
    if (Object.is(a, b)) return null;
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return `${path}: 데모 ${JSON.stringify(a)} / 이식 ${JSON.stringify(b)}`;
    const ka = Object.keys(a), kb = Object.keys(b);
    for (const k of new Set([...ka, ...kb])) {
      const r = walk((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (r) return r;
    }
    return null;
  };
  for (let i = 0; i < Math.max(demo.length, port.length); i++) {
    if (!demo[i] || !port[i]) return `${i}분: 추적 길이가 다르다(데모 ${demo.length}, 이식 ${port.length})`;
    const r = walk(demo[i], port[i], `${demo[i].minute}분`);
    if (r) return r.replace(/\.units\.(\d+)\./, (_, k) => ` 부대 n=${+k + 1} `);
  }
  return null;
}
