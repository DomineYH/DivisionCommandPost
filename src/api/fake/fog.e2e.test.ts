// 안개 테스트(이슈 #23 수용 기준 2, 계획 5장 1~10): 각본 전투를 끝까지 돌리며 두 진영의 매 sync 응답을 검사한다.
import { expect, test, vi } from "vitest";
import type { BattleSync, CommandId, ContactId, DeploySync, EnemyContact, GameApi, Side, SyncResponse, UnitId } from "@/api/types";
import type { SimUnit } from "@/api/fake/sim";
import { demoBattle, line, roomMatch, START } from "@/api/fake/testkit";

// 각본 전투 전체를 도는 테스트라 부하가 큰 기계에서 5초를 넘긴다(CI는 통과).
vi.setConfig({ testTimeout: 30_000 });

const other = (s: Side): Side => (s === "attacker" ? "defender" : "attacker");
const same = (a: { q: number; r: number }, b: { q: number; r: number }) => a.q === b.q && a.r === b.r;
let n = 0;
const cid = () => `cmd-${++n}` as CommandId;

type Seen = { unidentified: boolean; identified: boolean; ghost: boolean; ghostGone: boolean; recapture: boolean };

test.each([0, 1])("every sync response of both sides shows only what that side may see (L=%i)", async (L) => {
  const { clock, sim, atk, def, matchId } = demoBattle(L);
  const api: Record<Side, GameApi> = { attacker: atk, defender: def };
  const flags: Record<Side, Seen> = {
    attacker: { unidentified: false, identified: false, ghost: false, ghostGone: false, recapture: false },
    defender: { unidentified: false, identified: false, ghost: false, ghostGone: false, recapture: false },
  };
  const retired: Record<Side, Set<string>> = { attacker: new Set(), defender: new Set() };
  const unitOfContact: Record<Side, Map<string, UnitId>> = { attacker: new Map(), defender: new Map() };
  const lastIdOfUnit: Record<Side, Map<UnitId, string>> = { attacker: new Map(), defender: new Map() };
  const sightings: Record<Side, Set<string>> = { attacker: new Set(), defender: new Set() };
  const prev: Record<Side, BattleSync | null> = { attacker: null, defender: null };
  const allUnits = sim.truth().units;
  const hidden: Record<Side, UnitId> = { attacker: "def-3" as UnitId, defender: "atk-4" as UnitId };
  const fakeAcks: unknown[] = [];

  const check = (side: Side, res: SyncResponse) => {
    expect(res.mySide).toBe(side);
    const text = JSON.stringify(res);
    for (const u of allUnits.filter((x) => x.side === other(side))) {
      expect(text).not.toContain(`"${u.id}"`); // 3. 상대 부대의 id·이름·부대 종류 id가 문자열 어디에도 없다
      expect(text).not.toContain(u.name);
      expect(text).not.toContain(u.typeId);
    }
    if (res.phase !== "battle") return;
    const t = sim.history[res.enemy.asOf];
    const enemies = t.units.filter((u) => u.side === other(side));
    // 4. 끝까지 숨은 부대가 있는 칸에 접촉이 없다
    const hiddenHex = t.units.find((u) => u.id === hidden[side])!.hex;
    expect(res.contacts.some((c) => same(c.hex, hiddenHex))).toBe(false);
    // 1. 포착되지 않은 적이 없다: 접촉 수가 갱신 시각의 포착 수와 같고, 접촉마다 그 칸에 그 수준으로 포착된 적이 있다
    expect(res.contacts).toHaveLength(t.seen[side].size);
    for (const c of res.contacts) {
      const u = enemies.find((e: SimUnit) => same(e.hex, c.hex) && t.seen[side].has(e.id));
      expect(u, `contact at ${c.hex.q},${c.hex.r}`).toBeDefined();
      expect(t.seen[side].get(u!.id)).toBe(c.level === "unidentified" ? 1 : 2);
      // 2. 키 집합이 정확히 맞는다
      expect(Object.keys(c).sort()).toEqual(
        c.level === "unidentified"
          ? ["contactId", "hex", "level"]
          : ["branch", "contactId", "entrenched", "hex", "level", "moving", "strengthApprox"],
      );
      // 5. 번호는 부대 id가 아니고, 끝난 번호는 다시 나오지 않는다. 재포착은 새 번호다
      expect(allUnits.some((x) => String(x.id) === String(c.contactId))).toBe(false);
      expect(retired[side].has(c.contactId)).toBe(false);
      const before = lastIdOfUnit[side].get(u!.id);
      if (before && before !== c.contactId) flags[side].recapture = true;
      lastIdOfUnit[side].set(u!.id, c.contactId);
      unitOfContact[side].set(c.contactId, u!.id);
      sightings[side].add(`${res.enemy.asOf}:${c.hex.q},${c.hex.r}`);
      flags[side][c.level] = true;
    }
    for (const g of res.ghosts) {
      expect(Object.keys(g).sort()).toEqual(["hex", "lastSeenAt"]);
      // 6. 잔상은 그 접촉을 마지막으로 본 응답의 칸이다
      expect(sightings[side].has(`${g.lastSeenAt}:${g.hex.q},${g.hex.r}`)).toBe(true);
      flags[side].ghost = true;
    }
    const p = prev[side];
    if (p) {
      const now = new Set(res.contacts.map((c: EnemyContact) => c.contactId));
      for (const c of p.contacts) if (!now.has(c.contactId)) retired[side].add(c.contactId);
      const key = (g: { hex: { q: number; r: number }; lastSeenAt: number }) => `${g.lastSeenAt}:${g.hex.q},${g.hex.r}`;
      const ghostsNow = new Set(res.ghosts.map(key));
      if (p.ghosts.some((g) => !ghostsNow.has(key(g)))) flags[side].ghostGone = true;
    }
    // 7. 사건에 적의 id·병과가 없다
    const own = new Set(allUnits.filter((u) => u.side === side).map((u) => u.id));
    for (const e of res.events) {
      if (e.kind === "engagement") expect(own.has(e.unitId)).toBe(true);
      if (e.kind === "retreat") expect(e.who === "mine" ? own.has(e.unitId) : !("unitId" in e)).toBe(true);
    }
    prev[side] = res;
  };

  const syncAll = async (step: number, extra: Partial<Record<Side, Parameters<GameApi["sync"]>[1]>> = {}) => {
    const order: Side[] = step % 2 ? ["defender", "attacker"] : ["attacker", "defender"];
    const out: Partial<Record<Side, SyncResponse>> = {};
    for (const side of order) {
      out[side] = await api[side].sync(matchId, { ...extra[side], since: prev[side]?.cursor });
      check(side, out[side]!);
    }
    return out;
  };
  const contactAt = (side: Side, unit: string) =>
    [...unitOfContact[side]].find(([c, u]) => u === unit && prev[side]!.contacts.some((x) => x.contactId === c))?.[0] as ContactId;

  let ended = false;
  for (let step = 1; !ended; step++) {
    clock.advance(500);
    const ms = clock.now() - START;
    const extra: Partial<Record<Side, Parameters<GameApi["sync"]>[1]>> = {};
    if (ms === 30_500) extra.defender = { commands: [{ id: cid(), unitId: "def-3" as UnitId, type: "move", to: { q: 41, r: 3 } }] };
    if (ms === 45_500) extra.attacker = { commands: [{ id: cid(), unitId: "atk-4" as UnitId, type: "fire", at: { q: 8, r: 25 } }] };
    if (ms === 52_500) extra.attacker = { commands: [{ id: cid(), unitId: "atk-3" as UnitId, type: "attack", target: contactAt("attacker", "def-2") }] };
    if (ms === 112_500) extra.attacker = { commands: [{ id: cid(), unitId: "atk-2" as UnitId, type: "attack", target: contactAt("attacker", "def-1") }] };
    if (ms === 60_500) {
      // 8. 숨은 부대의 id로 꾸민 접촉 번호와 아무 문자열은 같은 거부를 받는다
      extra.attacker = {
        commands: [
          { id: cid(), unitId: "atk-1" as UnitId, type: "attack", target: "def-3" as ContactId },
          { id: cid(), unitId: "atk-1" as UnitId, type: "attack", target: "zzz" as ContactId },
        ],
      };
    }
    const out = await syncAll(step, extra);
    if (ms === 60_500) fakeAcks.push(...out.attacker!.acks.map((a) => (a.accepted ? a : { accepted: a.accepted, reason: a.reason })));
    if (ms === 52_500 || ms === 112_500) expect(out.attacker!.acks[0]).toMatchObject({ accepted: true });
    ended = out.attacker!.phase === "ended" && out.defender!.phase === "ended";
    expect(ms).toBeLessThan(200_000);
  }
  expect(fakeAcks).toEqual([
    { accepted: false, reason: "target_not_visible" },
    { accepted: false, reason: "target_not_visible" },
  ]);
  // 10. 헛돌지 않음
  expect(flags.attacker).toEqual({ unidentified: true, identified: true, ghost: true, ghostGone: true, recapture: true });
  expect(flags.defender).toEqual({ unidentified: true, identified: true, ghost: true, ghostGone: true, recapture: true });
});

test("9. during deployment the attacker's responses carry nothing of the defender's units", async () => {
  const { atk, def, matchId } = await roomMatch();
  await def.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-reg", 1), line("kpa-a76", 1)], command: { mode: "manual" } });
  await atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 1)], command: { mode: "manual" } });
  const mine = (await def.sync(matchId)) as DeploySync;
  const deployed = await def.submitDeploy(matchId, { placements: [{ unitId: mine.myUnits[0].id, hex: { q: 41, r: 12 } }] });
  const texts = [JSON.stringify(await atk.sync(matchId)), JSON.stringify(await atk.submitDeploy(matchId, { placements: [] }) ?? null)];
  expect(deployed).toBeUndefined();
  for (const text of texts) {
    for (const u of mine.myUnits) expect(text).not.toContain(`"${u.id}"`);
    expect(text).not.toMatch(/kpa-(hq|reg|a76)/);
    expect(text).not.toMatch(/"r":([7-9]|[12]\d)\b/); // 방어측 배치 구역(r ≥ 7)의 칸
  }
});
