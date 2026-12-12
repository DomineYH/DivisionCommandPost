// 이슈 #32 수용 기준 2: 공격측이 배치하는 동안 받는 sync·배치 응답에 방어측 부대 정보가 없다.
import { expect, test } from "vitest";
import type { BattleSync, DeploySync, Hex, UnitId } from "@/api/types";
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
  await def.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-reg", 1), line("kpa-rec", 1)], command: { mode: "manual" } });
  await atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 1)], command: { mode: "manual" } });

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

// OR-4: 놓는 중인 자리(초안)는 서버가 갖고, 5분이 지나면 빈 부대만 자동 배치한다
async function toDeploy() {
  const r = await roomMatch();
  await r.def.submitLoadout(r.matchId, { faction: "kpa", units: [line("kpa-reg", 1)], command: { mode: "manual" } });
  await r.atk.submitLoadout(r.matchId, { faction: "rok", units: [line("rok-reg", 1)], command: { mode: "manual" } });
  const { myUnits } = (await r.def.sync(r.matchId)) as DeploySync;
  const hexOf = async (id: UnitId) => ((await r.def.sync(r.matchId)) as DeploySync).myUnits.find((u) => u.id === id)!.hex;
  return { ...r, ids: myUnits.map((u) => u.id), hexOf };
}
const H = [{ q: 38, r: 10 }, { q: 20, r: 20 }, { q: 22, r: 20 }, { q: 24, r: 20 }];

test("OR-4: at the deadline the last draft stays as placed, only the rest are placed, and the battle and replay use those hexes", async () => {
  const { clock, atk, def, matchId, ids, hexOf } = await toDeploy();
  const [a, b, c] = ids;
  await def.submitDeploy(matchId, { draft: true, placements: [{ unitId: a, hex: H[0] }, { unitId: b, hex: H[1] }, { unitId: c, hex: H[2] }] });
  await def.submitDeploy(matchId, { draft: true, placements: [{ unitId: a, hex: H[0] }, { unitId: b, hex: H[3] }] }); // b를 옮기고 c를 뺐다
  expect(await def.sync(matchId)).toMatchObject({ phase: "deploy", turn: "defender" });
  expect(await Promise.all(ids.map(hexOf))).toEqual([H[0], H[3], null, null]);

  clock.advance(300_000);
  const after = (await def.sync(matchId)) as DeploySync;
  expect(after.turn).toBe("attacker");
  const hexes = after.myUnits.map((u) => u.hex);
  expect(hexes.slice(0, 2)).toEqual([H[0], H[3]]);
  expect(hexes[2]).not.toEqual(H[2]);
  expect(new Set(hexes.map((h) => JSON.stringify(h))).size).toBe(4);
  expect(hexes).not.toContain(null);

  clock.advance(300_000);
  expect(((await def.sync(matchId)) as BattleSync).myUnits.map((u) => u.hex)).toEqual(hexes);
  await atk.resign(matchId);
  expect((await def.replay(matchId)).sides.defender.deployment.map((d) => d.hex)).toEqual(hexes);
});

test("a draft does not end the turn, notify anyone or change what the opponent reads", async () => {
  const { clock, atk, def, matchId, ids } = await toDeploy();
  clock.advance(1000); // 편성이 끝난 알림을 흘려보낸다
  const seen: string[] = [];
  atk.onNotify({ kind: "match", matchId }, () => seen.push("attacker"));
  def.onNotify({ kind: "match", matchId }, () => seen.push("defender"));
  const read = async () => ({ ...(await atk.sync(matchId)), rev: 0 }); // rev는 읽을 때마다 는다
  const before = await read();
  await def.submitDeploy(matchId, { draft: true, placements: ids.map((unitId, i) => ({ unitId, hex: H[i] })) });
  clock.advance(0);
  expect(await read()).toEqual(before);
  clock.advance(1000);
  expect(seen).toEqual([]);
  expect(await def.sync(matchId)).toMatchObject({ phase: "deploy", turn: "defender" });
});

test("a refused draft keeps the last accepted one, confirming replaces the draft, and a draft after confirming changes nothing", async () => {
  const { atk, def, matchId, ids, hexOf } = await toDeploy();
  const [a, b] = ids;
  await def.submitDeploy(matchId, { draft: true, placements: [{ unitId: a, hex: H[0] }, { unitId: b, hex: H[1] }] });
  expect(await asText(def.submitDeploy(matchId, { draft: true, placements: [{ unitId: a, hex: { q: 20, r: 5 } }] }))).toBe(
    JSON.stringify({ code: "invalid_deploy", detail: "out_of_zone" }),
  );
  expect(await asText(atk.submitDeploy(matchId, { draft: true, placements: [] }))).toBe(JSON.stringify({ code: "not_your_turn", detail: null }));
  expect([await hexOf(a), await hexOf(b)]).toEqual([H[0], H[1]]);

  await def.submitDeploy(matchId, { placements: [{ unitId: a, hex: H[2] }] }); // b는 초안에만 있었다
  expect(await hexOf(a)).toEqual(H[2]);
  expect(await hexOf(b)).not.toEqual(H[1]);
  const confirmed = await Promise.all(ids.map(hexOf));
  expect(await asText(def.submitDeploy(matchId, { draft: true, placements: [{ unitId: a, hex: H[3] }] }))).toBe(JSON.stringify({ code: "not_your_turn", detail: null }));
  expect(await Promise.all(ids.map(hexOf))).toEqual(confirmed);
});
