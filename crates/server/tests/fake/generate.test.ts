// tests/play.rs와 src/game.rs가 견주는 answers.json을 지금의 가짜 서버로 만든다: npx vitest run crates/server/tests/fake
// npm test(src만)는 돌리지 않는다. 가짜의 규칙을 지울 때(#108) 이 파일만 함께 지운다.
/* eslint-disable no-restricted-imports */
import { writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import type { DeploySync, FactionId, Hex, LoadoutLine, MapId, Side, UnitId, UserId } from "@/api/types";
import { ApiError } from "@/api/errors";
import { ManualClock } from "@/api/fake/clock";
import { credits as creditsOf } from "@/api/core";
import { aiLoadout } from "@/api/fake/data";
import { matchResult } from "@/api/fake/result";
import { FakeServer } from "@/api/fake/server";
import { line, START } from "@/api/fake/testkit";

const answer = (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => ({ code: e.code, ...(e.detail && { detail: e.detail }) }));

async function solo(mapId: string, side: Side, credits: 80 | 100 | 130) {
  const clock = new ManualClock(START), srv = new FakeServer({ clock, delaySec: 0 });
  const api = srv.clientFor("user-a" as UserId);
  const room = await api.createRoom({ kind: "solo", mapId: mapId as MapId, season: "summer", speed: 1, credits, sides: `host_${side}`, public: false });
  return { clock, srv, api, id: (await api.setReady(room.id, true)).matchId! };
}

async function loadouts() {
  const out = [];
  for (const [side, credits] of [["attacker", 80], ["defender", 100], ["defender", 130]] as const) {
    const cases: [string, LoadoutLine[]][] = [
      ["rok", []],
      ["rok", [line("rok-art", 1)]],
      ["rok", [line("rok-reg", 0)]],
      ["rok", [line("rok-reg", 1), line("kpa-reg", 1)]],
      ["rok", [line("rok-none", 1), line("rok-reg", -1)]],
      ["rok", [line("rok-reg", 9)]],
      ["rok", [line("rok-reg", 2), line("rok-reg", 2)]],
      ["usa", [line("usa-reg", 1)]],
    ];
    for (const faction of ["rok", "kpa", "pva", "ija"] as const) {
      const all = aiLoadout(faction, 1000);
      cases.push([faction, all]);
      // 가장 비싼 편성에서 하나씩 덜어 크레딧의 경계를 지난다
      for (let rest = all; rest.length; ) {
        const last = rest[rest.length - 1];
        rest = last.count > 1 ? [...rest.slice(0, -1), { ...last, count: last.count - 1 }] : rest.slice(0, -1);
        cases.push([faction, rest]);
      }
    }
    for (const [faction, units] of cases) {
      const { api, id } = await solo("dabu", side, credits);
      const got = await answer(Promise.resolve().then(() => api.submitLoadout(id, { faction: faction as FactionId, units, command: { mode: "manual" } })));
      out.push({ side, credits, faction, units, answer: got });
    }
  }
  return out;
}

async function deployments() {
  const out = [];
  for (const [mapId, side, faction] of [["dabu", "attacker", "rok"], ["baek", "defender", "pva"], ["hoeng", "attacker", "ija"], ["hoeng", "defender", "rok"]] as const) {
    const units = aiLoadout(faction, creditsOf(faction, side, 100));
    let placements: { unitId: UnitId; hex: Hex }[] = [];
    // 빈 초안, 그리고 다음 부대가 갈 자리를 앞 부대가 차지한 초안
    for (const round of [0, 1]) {
      const { clock, srv, api, id } = await solo(mapId, side, 100);
      await api.submitLoadout(id, { faction, units, command: { mode: "manual" } });
      const { myUnits } = (await api.sync(id)) as DeploySync;
      await api.submitDeploy(id, { placements, draft: true });
      clock.advance(300_000);
      expect((await api.sync(id)).phase).toBe("battle");
      const m = srv.matches.get(id)!, ai: Side = side === "attacker" ? "defender" : "attacker";
      out.push({ map: mapId, side, faction, units, placements, deployment: m.deployment, aiLoadout: m.sides[ai].loadout });
      if (round === 0) {
        const at = m.deployment[side], sameKind = at.flatMap((u, k) => (k % 3 === 0 && at[k + 1]?.typeId === u.typeId ? [{ unitId: u.unitId, hex: at[k + 1].hex }] : []));
        placements = sameKind;
        expect(placements.length).toBeGreaterThan(0);
        expect(myUnits.length).toBeGreaterThanOrEqual(at.length);
      }
    }
  }
  return out;
}

function verdicts() {
  const none = { strengthLost: 0, unitsDestroyed: 0 }, zero = { objectives: 0, enemyLosses: 0, bonus: 0 };
  return Array.from({ length: 19 }, (_, k) => k - 9).map((diff) => {
    const all = { units: [], score: { attacker: { ...zero, objectives: 10 + diff }, defender: { ...zero, enemyLosses: 10 } }, losses: { attacker: none, defender: none } };
    const r = matchResult(all as unknown as Parameters<typeof matchResult>[0], "attacker", "time", "solo", null);
    return { diff, verdict: r.verdict, points: r.standing!.pointsGained };
  });
}

test("answers.json", async () => {
  const all = { loadouts: await loadouts(), deployments: await deployments(), verdicts: verdicts() };
  expect(new Set(all.loadouts.map((x) => x.answer?.detail)).size).toBeGreaterThan(4);
  const rows = (xs: unknown[]) => `[\n${xs.map((x) => JSON.stringify(x)).join(",\n")}\n]`;
  writeFileSync(new URL("./answers.json", import.meta.url), `{\n${Object.entries(all).map(([k, v]) => `"${k}": ${rows(v)}`).join(",\n")}\n}\n`);
});
