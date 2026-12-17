// 성능 측정(계획 4.4, H6: 측정만, 실패 조건 없음). PERF_OUT=<파일>일 때만 돈다: CI에 넣지 않는다.
// 1) 엔진 step() 평균: 전장 3곳, 국군 공격 대 북한군 방어, 크레딧 100(공격 130), 내장 AI 대 내장 AI, aiPick·autoDeploy, 시드 12345, 2,160분.
// 2) 가짜 서버 따라잡기: 방 경로 내장 AI 대 내장 AI 전투에서 탭이 잠들었다 깬 것처럼 2,160분을 sync 한 번에 따라잡는 시간.
import { appendFileSync } from "node:fs";
import { loadavg } from "node:os";
import { expect, test } from "vitest";
import type { Side } from "@/api/types";
import { refreshAll } from "@/api/fake/battle";
import { EngineSim, setupOf } from "@/api/fake/engineSim";
import { aiLoadout } from "@/api/fake/data";
import { FromTruth } from "@/api/fake/fromTruth";
import { POINTS, roomMatch } from "@/api/fake/testkit";
import { WasmSim } from "@/api/fake/wasmSim";
import { autoDeploy, MAPS, NATIONS, type MapId } from "@/engine";

const out = process.env.PERF_OUT;
const log = (s: string) => appendFileSync(out!, s + "\n");

test.skipIf(!out)("engine step() per game minute, 2,160 minutes on each map", () => {
  log(`# 엔진 step() — node ${process.version}`);
  for (const map of ["dabu", "baek", "hoeng"] as MapId[]) {
    const m = MAPS[map];
    const sides = Object.fromEntries((["attacker", "defender"] as Side[]).map((side) => {
      const faction = side === "attacker" ? "rok" : "kpa", loadout = aiLoadout(faction, side === "attacker" ? 130 : 100);
      const items = loadout.flatMap((l) => {
        const it = NATIONS[faction].items.find((x) => `${faction}-${x.id}` === l.typeId)!;
        return Array.from({ length: l.count * it.cnt }, () => it);
      });
      const withHq = [NATIONS[faction].items[0], ...items];
      const at = autoDeploy(m, side, withHq);
      return [side, { displayName: "", faction, loadout, deployment: withHq.flatMap((it, k) => (at[k] >= 0 ? [{ unitId: `${side}-${k + 1}`, typeId: `${faction}-${it.id}`, hex: { q: at[k] % m.cols, r: Math.floor(at[k] / m.cols) } }] : [])) }];
    })) as never;
    const sim = new EngineSim(setupOf({ mapId: map as never, seed: 12345, sides, commanders: { attacker: "builtin", defender: "builtin" } }));
    const times: number[] = [];
    while (!sim.ended() && sim.time < 2160) {
      const t0 = performance.now();
      sim.step();
      times.push(performance.now() - t0);
    }
    const sum = times.reduce((a, b) => a + b, 0), sorted = [...times].sort((a, b) => a - b);
    log(`${map} 부대 ${sim.truth().units.length} | 분 ${times.length} (끝 ${sim.ended() ?? "-"}) | 합계 ${sum.toFixed(0)} ms | 평균 ${(sum / times.length).toFixed(2)} ms | p95 ${sorted[Math.floor(times.length * 0.95)].toFixed(2)} ms | 최대 ${sorted.at(-1)!.toFixed(1)} ms`);
  }
}, 600_000);

// M1과 같은 방법(docs/checks/m1.md)으로 두 엔진을 번갈아 잰다. 서버가 하는 일은 같고 m.sim만 다르다.
test.skipIf(!out)("fake server: one sync that catches up a whole battle", async () => {
  log(`# 가짜 서버 따라잡기 — 다부동 국군:북한군 내장:내장, 지연 1, 배속 1, node ${process.version}, 부하 평균 ${loadavg()[0].toFixed(1)}`);
  const run = async (name: "TS" | "WASM", seed: number) => {
    const r = await roomMatch("friendly", 1);
    await r.def.submitLoadout(r.matchId, { faction: "kpa", units: aiLoadout("kpa", 100), command: { mode: "builtin" } });
    await r.atk.submitLoadout(r.matchId, { faction: "rok", units: aiLoadout("rok", 130), command: { mode: "builtin" } });
    const m = r.srv.matches.get(r.matchId)!;
    m.seed = seed;
    r.clock.advance(600_000);
    expect(await r.atk.sync(r.matchId)).toMatchObject({ phase: "battle", gameTime: 0 });
    const side = (s: Side) => ({ displayName: "", faction: m.sides[s].faction!, loadout: m.sides[s].loadout!, deployment: m.deployment[s] });
    const setup = { mapId: m.mapId, seed, sides: { attacker: side("attacker"), defender: side("defender") }, commanders: m.commanders! };
    m.sim = name === "TS" ? new FromTruth(new EngineSim(setupOf(setup)), POINTS) : new WasmSim(setup);
    refreshAll(m, m.fogAt);
    r.clock.advance(2160 * 1000);
    const t0 = performance.now();
    const res = await r.atk.sync(r.matchId);
    const ms = performance.now() - t0;
    expect(res.phase).toBe("ended");
    return { ms, text: `게임 분 ${m.sim.time} (${m.end?.reason ?? "-"}), 부대 ${m.sim.all().units.length}` };
  };
  for (const seed of [12345, 2026]) {
    const times = { TS: [] as number[], WASM: [] as number[] }, text = { TS: "", WASM: "" };
    for (let i = 0; i < 3; i++)
      for (const name of ["TS", "WASM"] as const) {
        const r = await run(name, seed);
        times[name].push(r.ms);
        text[name] = r.text;
      }
    for (const name of ["TS", "WASM"] as const) log(`시드 ${seed} ${name}: sync 한 번 ${times[name].map((x) => x.toFixed(0)).join(", ")} ms | ${text[name]}`);
  }
}, 600_000);
