// TS 엔진과 Rust 코어(crates/core)의 통계 대조(이슈 #47): 내장 AI 대 내장 AI, 36시간. STATS_OUT=<폴더>일 때만 돈다(CI 밖).
// 1) 코어: 전장마다(dabu rok kpa · baek rok pva · hoeng pva rok) 시드 12345, 2024, 77과 1~100을 <폴더>/rust.tsv에 이어 붙이고,
//    표 1의 아홉 판은 --trace 출력을 <폴더>/trace/<전장>-<시드>.txt에 쓴다. 명령은 crates/core/examples/ai_battles.rs의 머리에 있다.
// 2) TS: STATS_OUT=target/stats npx vitest run src/engine/stats.long.test.ts
//    <폴더>/ts.tsv에 이어 쓰고(이미 있는 판은 건너뛴다) 표를 <폴더>/report.md에 만든다. 시드를 더하려면 STATS_SEEDS=101-300.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { createBattle, type Battle } from "./battle";
import { portSetup } from "./testkit/demo";
import { SIDES, type MapId, type NationId } from "./types";

const OUT = process.env.STATS_OUT ?? "";
const CREDITS = 100;
const DUELS: { map: MapId; atk: NationId; def: NationId; name: string }[] = [
  { map: "dabu", atk: "rok", def: "kpa", name: "다부동 국군:북한군" },
  { map: "baek", atk: "rok", def: "pva", name: "백마고지 국군:중공군" },
  { map: "hoeng", atk: "pva", def: "rok", name: "횡성 중공군:국군" },
];
const SINGLE = [12345, 2024, 77]; // 표 1
const [FIRST, LAST] = (process.env.STATS_SEEDS ?? "1-100").split("-").map(Number); // 표 2
const MAX_SAMPLE_SEED = 1000; // 이보다 큰 시드는 표 1에만 쓴다
const EVENTS = ["assault", "ambush", "fire", "retreat", "capture"] as const;
const COLUMNS = ["map", "atk", "def", "credits", "seed", "minutes", "end", "score_a", "score_d", "lost_a", "lost_d", "kills_a", "kills_d", ...EVENTS, "ai_orders", "ms"] as const;
type Row = Record<(typeof COLUMNS)[number], string>;

function read(file: string): Row[] {
  if (!existsSync(`${OUT}/${file}`)) return [];
  const lines = readFileSync(`${OUT}/${file}`, "utf8").split("\n").filter(Boolean);
  return lines.map((l) => Object.fromEntries(l.split("\t").map((x, i) => [COLUMNS[i], x])) as Row);
}

const start = (d: (typeof DUELS)[number], seed: number) =>
  createBattle(portSetup({ map: d.map, attacker: d.atk, defender: d.def, seed, credits: CREDITS, commanders: { attacker: "builtin", defender: "builtin" }, minutes: 0 }));

function play(d: (typeof DUELS)[number], seed: number): string {
  const t0 = performance.now(), b = start(d, seed);
  while (!b.ended()) b.step();
  const ms = performance.now() - t0, s = b.save(), score = b.score(), log = b.takeEvents();
  const per = (f: (k: (typeof SIDES)[number]) => number) => SIDES.map(f);
  return [
    d.map, d.atk, d.def, CREDITS, seed, b.minute, b.ended(), ...per((k) => score[k]), ...per((k) => Math.round(s.sides[k].lost)), ...per((k) => s.sides[k].kills),
    ...EVENTS.map((k) => log.filter((e) => e.k === k).length), b.takeAiOrders().length, ms.toFixed(3),
  ].join("\t");
}

// ───────── 첫 갈림 ─────────
// 두 엔진이 정수로 갖는 값이라 갈리기 전에는 정확히 같다. 코어의 trace_line과 같은 줄을 낸다.
// "|" 뒤는 판정에 쓰지 않는다: 앞의 값이 왜 갈렸는지 사람이 볼 때 쓴다.
function traceLine(b: Battle): string {
  const s = b.save(), out = [`minute=${s.minute}`, `rng=${s.rng >>> 0}`, `owner=${s.objOwner.map((x) => SIDES.indexOf(x)).join("")}`];
  SIDES.forEach((k, i) => out.push(`seen${i}=${s.units.map((u) => s.seen[k].get(u.n) ?? 0).join("")}`));
  for (const u of s.units) {
    const o = u.order, order = !o ? "-" : o.k === "move" ? `move:${o.dest}` : `attack:${o.tid}:${o.toward}`;
    out.push(`u${u.n}=${u.idx},${u.nextIdx},${+u.alive},${order}`);
  }
  out.push("|", ...SIDES.map((k, i) => `vis${i}=${s.vis[k].join("")}`));
  for (const u of s.units) {
    const began = u.nextIdx < 0 ? -1 : 4 * s.minute - Math.round(u.prog * u.stepMin * 4), ammo = [1, 3, u.t.ammo - 0.5].filter((x) => u.ammo >= x).length;
    out.push(`path${u.n}=${u.path.join(",")} began${u.n}=${began} ent${u.n}=${Math.floor(u.ent)} ammo${u.n}=${ammo}`);
  }
  return out.join(" ");
}

// 갈린 필드에서 미루어 본 원인(ADR 0001 "결과"). 여기에 들지 않으면 이식 오류일 수 있으니 사람이 본다.
function cause(ts: string[], rust: string[]): string {
  const pairs = ts.map((x, i) => [x, rust[i]]).filter(([a, b]) => a !== b);
  const units = pairs.filter(([a]) => /^u\d/.test(a)).map(([a, b]) => {
    const [unit, x] = a.split("="), [idx, next, alive, order] = x.split(","), [rIdx, rNext, rAlive, rOrder] = b.split("=")[1].split(",");
    return { unit, arrived: next !== "-1" && next === rIdx, path: idx === rIdx && alive === rAlive && (next !== rNext || (order !== rOrder && [order, rOrder].every((o) => o.startsWith("move")))) };
  });
  const arrived = units.find((u) => u.arrived);
  if (arrived) return `K2 걸음 도착 1틱(${arrived.unit})`;
  if (units.length && units.every((u) => u.path)) return `K5 비용이 같은 경로(${units.map((u) => u.unit).join(", ")})`;
  if (!units.length && pairs.every(([a]) => a.startsWith("seen"))) return "K1 시야선 동률";
  return `확인 필요: ${pairs.map(([a, b]) => `${a} / ${b}`).join(" ")}`;
}

function parting(d: (typeof DUELS)[number], seed: number): string {
  const file = `${OUT}/trace/${d.map}-${seed}.txt`;
  if (!existsSync(file)) return "추적 없음";
  const b = start(d, seed), decisive = (line: string) => line.split(" |")[0].split(" ");
  for (const line of readFileSync(file, "utf8").trimEnd().split("\n")) {
    const ts = decisive(traceLine(b)), rust = decisive(line);
    if (ts.join(" ") !== rust.join(" ")) return `${b.minute}분, ${cause(ts, rust)}`;
    b.step();
  }
  return "없음";
}

// ───────── 표 ─────────
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const variance = (xs: number[]) => mean(xs.map((x) => (x - mean(xs)) ** 2)) * (xs.length / (xs.length - 1));
const num = (x: number, digits = 0) => x.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const table = (head: string[], rows: string[][]) => [head, head.map(() => "---"), ...rows].map((r) => `| ${r.join(" | ")} |`).join("\n");

function summary(rows: Row[]) {
  const col = (k: keyof Row) => rows.map((r) => +r[k]), margin = rows.map((r) => +r.score_a - +r.score_d);
  return {
    n: rows.length, wins: margin.filter((x) => x > 0).length, draws: margin.filter((x) => x === 0).length, losses: margin.filter((x) => x < 0).length,
    time: rows.filter((r) => r.end === "time").length, score: [mean(col("score_a")), mean(col("score_d"))],
    measured: [col("lost_a"), col("lost_d"), margin], events: [...EVENTS, "ai_orders" as const].map((k) => mean(col(k))),
  };
}

// 이슈 #47에 결과보다 먼저 적은 기준: 승률 차 15%p, |z| 3, 종료 사유 10판. 2 ≤ |z| < 3이면 판을 더한다.
function judge(ts: ReturnType<typeof summary>, rust: ReturnType<typeof summary>) {
  const z = ts.measured.map((xs, i) => { const ys = rust.measured[i]; return (mean(xs) - mean(ys)) / Math.sqrt(variance(xs) / xs.length + variance(ys) / ys.length); });
  const rate = Math.max(Math.abs(ts.wins / ts.n - rust.wins / rust.n), Math.abs(ts.losses / ts.n - rust.losses / rust.n)), top = Math.max(...z.map(Math.abs));
  const verdict = rate >= 0.15 || top >= 3 || Math.abs(ts.time - rust.time) >= 10 ? "눈에 띄는 차이" : top >= 2 ? "주의(판을 더한다)" : "같음";
  return { z, verdict };
}

describe.skipIf(!OUT)("통계 대조", () => {
  test.each(DUELS)("TS $map", (d) => {
    mkdirSync(OUT, { recursive: true });
    const done = new Set(read("ts.tsv").filter((r) => r.map === d.map).map((r) => +r.seed));
    const seeds = [...SINGLE, ...Array.from({ length: LAST - FIRST + 1 }, (_, i) => FIRST + i)];
    for (const seed of new Set(seeds)) if (!done.has(seed)) appendFileSync(`${OUT}/ts.tsv`, play(d, seed) + "\n");
  }, 3_600_000);

  test.skipIf(!existsSync(`${OUT}/rust.tsv`))("report", () => {
    const all = { ts: read("ts.tsv"), rust: read("rust.tsv") };
    const one = DUELS.flatMap((d) => SINGLE.map((seed) => {
      const [ts, rust] = [all.ts, all.rust].map((rows) => rows.find((r) => r.map === d.map && +r.seed === seed)!);
      const score = (r: Row) => `${r.score_a}:${r.score_d}`, lost = (r: Row) => `${num(+r.lost_a)} / ${num(+r.lost_d)}`, routed = (r: Row) => `${r.kills_d} / ${r.kills_a}`;
      return [d.name, `${seed}`, score(ts), score(rust), lost(ts), lost(rust), routed(ts), routed(rust), parting(d, seed)];
    }));
    const sample = (rows: Row[], map: MapId) => [...new Map(rows.filter((r) => r.map === map && +r.seed <= MAX_SAMPLE_SEED).map((r) => [+r.seed, r])).entries()].sort(([a], [b]) => a - b);
    const many = DUELS.map((d) => {
      const ts = sample(all.ts, d.map), rust = sample(all.rust, d.map);
      expect(rust.map(([seed]) => seed)).toEqual(ts.map(([seed]) => seed));
      return { d, engines: [["TS", summary(ts.map(([, r]) => r))], ["Rust", summary(rust.map(([, r]) => r))]] as const };
    });
    const two = many.flatMap(({ d, engines }) => {
      const { z, verdict } = judge(engines[0][1], engines[1][1]);
      return engines.map(([engine, s], i) => {
        const spread = (xs: number[]) => `${num(mean(xs))} ± ${num(Math.sqrt(variance(xs)))}`;
        return [d.name, engine, `${s.n}`, `${s.wins} / ${s.draws} / ${s.losses}`, s.score.map((x) => num(x, 2)).join(" : "), spread(s.measured[0]), spread(s.measured[1]), `${s.time} / ${s.n - s.time}`, ...(i ? [...z.map((x) => num(x, 2)), verdict] : ["", "", "", ""])];
      });
    });
    const events = many.flatMap(({ d, engines }) => engines.map(([engine, s]) => [d.name, engine, ...s.events.map((x) => num(x, 1))]));
    const conditions = `크레딧 ${CREDITS}(공격측 ${Math.round(CREDITS * 1.3)}), 양쪽 내장 AI, 36시간`;
    writeFileSync(`${OUT}/report.md`, [
      `**표 1. 한 판씩** (${conditions})`,
      table(["전장·대진(공:방)", "시드", "TS 점수", "Rust 점수", "TS 손실(공/방)", "Rust 손실", "TS 와해(공/방)", "Rust 와해", "첫 갈림(분, 원인)"], one),
      "**표 2. 같은 조건 여러 판**",
      table(["전장·대진", "엔진", "판", "공격 승 / 무 / 방어 승", "평균 점수(공 : 방)", "공격측 평균 손실 ± 표준편차", "방어측 평균 손실 ± 표준편차", "시간 종료 / 전멸", "z(공 손실)", "z(방 손실)", "z(점수 차)", "판정"], two),
      "**사건 수의 평균(한 판)**",
      table(["전장·대진", "엔진", "돌격", "매복", "효력사", "후퇴", "점령", "내장 AI 명령"], events),
    ].join("\n\n") + "\n");
  }, 600_000);
});
