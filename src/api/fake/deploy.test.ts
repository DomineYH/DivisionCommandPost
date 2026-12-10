// 이슈 #32 수용 기준 2: 공격측이 배치하는 동안 받는 sync·배치 응답에 방어측 부대 정보가 없다.
import { expect, test } from "vitest";
import type { DeploySync, Hex } from "@/api/types";
import { ApiError } from "@/api/errors";
import { line, roomMatch } from "@/api/fake/testkit";

const asText = async (call: Promise<unknown>) => {
  try {
    return JSON.stringify((await call) ?? null);
  } catch (e) {
    return JSON.stringify({ code: (e as ApiError).code, detail: (e as ApiError).detail ?? null });
  }
};

test("while the attacker deploys, its sync and deploy responses carry no defender unit id, hex or type", async () => {
  const { atk, def, matchId } = await roomMatch();
  await def.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-inf", 2), line("kpa-rec", 1)], command: { mode: "manual" } });
  await atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-inf", 2)], command: { mode: "manual" } });

  const d = (await def.sync(matchId)) as DeploySync;
  const spots: Hex[] = d.zone.slice(0, d.myUnits.length);
  await def.submitDeploy(matchId, { placements: d.myUnits.map((u, i) => ({ unitId: u.id, hex: spots[i] })) });
  const defenders = ((await def.sync(matchId)) as DeploySync).myUnits;
  expect(defenders.map((u) => u.hex)).toEqual(spots);

  const a = (await atk.sync(matchId)) as DeploySync;
  expect(a).toMatchObject({ phase: "deploy", turn: "attacker", mySide: "attacker" });
  const [u1, u2] = a.myUnits;
  const texts = [
    JSON.stringify(a),
    await asText(atk.submitDeploy(matchId, { placements: [{ unitId: u1.id, hex: spots[0] }] })), // 방어측이 놓은 칸: 구역 밖으로만 거부
    await asText(atk.submitDeploy(matchId, { placements: [{ unitId: defenders[0].id, hex: a.zone[0] }] })), // 방어측 부대 id
    await asText(atk.sync(matchId)),
    await asText(atk.submitDeploy(matchId, { placements: [{ unitId: u1.id, hex: a.zone[0] }, { unitId: u2.id, hex: a.zone[1] }] })),
  ];
  expect(texts[1]).toBe(JSON.stringify({ code: "invalid_deploy", detail: "out_of_zone" }));
  expect(texts[2]).toBe(JSON.stringify({ code: "invalid_deploy", detail: "unknown_unit" }));
  expect(texts[4]).toBe("null");
  for (const text of texts) {
    for (const u of defenders) {
      expect(text).not.toContain(`"${u.id}"`);
      expect(text).not.toContain(u.typeId);
    }
    for (const h of spots) expect(text).not.toContain(`{"q":${h.q},"r":${h.r}}`);
  }
});
