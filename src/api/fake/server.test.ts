// 가짜 서버 단위 테스트(이슈 #23 수용 기준 1). 명령 중복(같은 CommandId)은 delay.test.ts 4번에 있다.
import { expect, test } from "vitest";
import type { BattleSync, CommandId, DeploySync, GameApi, LoadoutSync, MapId, Side, UnitId, UserId } from "@/api/types";
import { ApiError } from "@/api/errors";
import { ManualClock } from "@/api/fake/clock";
import { matchResult } from "@/api/fake/result";
import { FakeServer } from "@/api/fake/server";
import { demoBattle, line, roomMatch, START } from "@/api/fake/testkit";

const code = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return [(e as ApiError).code, (e as ApiError).detail];
  }
  return "resolved";
};
const settings = { kind: "friendly", mapId: "dabu" as MapId, season: "summer", speed: 2, credits: 100, sides: "host_attacker", public: true } as const;
const fresh = () => {
  const srv = new FakeServer({ clock: new ManualClock(START), delaySec: 1 });
  return { srv, as: (id: string) => srv.clientFor(id as UserId) };
};

test("rooms: create, join by code, refuse a third player and unknown codes", async () => {
  const { as } = fresh();
  const [a, b, c] = [as("u1"), as("u2"), as("u3")];
  const room = await a.createRoom(settings);
  expect(room).toMatchObject({ code: expect.stringMatching(/^[0-9A-Z]{4,}$/), status: "waiting", members: [{ userId: "u1", side: "attacker" }] });
  const joined = await b.joinRoom({ code: room.code.toLowerCase() });
  expect(joined.members.map((m) => [m.userId, m.side])).toEqual([["u1", "attacker"], ["u2", "defender"]]);
  expect(await code(c.joinRoom({ code: room.code }))).toEqual(["room_full", undefined]);
  expect(await code(c.joinRoom({ code: "NOPE00" }))).toEqual(["room_not_found", undefined]);
  expect((await c.openRooms()).map((r) => [r.code, r.memberCount])).toEqual([[room.code, 2]]);
  await a.setReady(room.id, true);
  const started = await b.setReady(room.id, true);
  expect(started).toMatchObject({ status: "started", matchId: expect.any(String) });
  expect(await code(c.joinRoom({ code: room.code }))).toEqual(["room_closed", undefined]);
  expect(await code(c.sync(started.matchId!))).toEqual(["match_not_found", undefined]);
  expect(await code(as("u4").createRoom({ ...settings, speed: 10 }))).toEqual(["invalid_request", undefined]);
});

test("loadout: attacker credits are 1.3×, caps hold, ranked forbids external AI, missing key blocks it", async () => {
  const { atk, def, matchId } = await roomMatch();
  const over100 = [line("kpa-reg", 3), line("kpa-a76", 2), line("kpa-a122", 1), line("kpa-t34", 1)]; // 118
  expect(await code(def.submitLoadout(matchId, { faction: "kpa", units: over100, command: { mode: "manual" } }))).toEqual(["invalid_loadout", "credit_exceeded"]);
  expect(await code(def.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-reg", 4)], command: { mode: "manual" } }))).toEqual(["invalid_loadout", "cap_exceeded"]);
  expect(await code(def.submitLoadout(matchId, { faction: "kpa", units: [line("rok-reg", 1)], command: { mode: "manual" } }))).toEqual(["invalid_loadout", "unknown_unit"]);
  expect(await code(def.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-a76", 1)], command: { mode: "manual" } }))).toEqual(["invalid_loadout", "no_infantry"]);
  const external = { mode: "external", provider: "anthropic", model: "claude-opus-5-5", effort: "high", intervalMin: 30, callCap: 80, tokenCap: 400000 } as const;
  expect(await code(atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 1)], command: external }))).toEqual(["key_missing", undefined]);
  await atk.putKey("anthropic", "sk-test-0123456789");
  expect(await atk.sync(matchId)).toMatchObject({ phase: "loadout", credits: { rok: 130, kpa: 130, pva: 130, ija: 130 }, submitted: false, opponent: { faction: null } });
  await atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 3), line("rok-m2", 3), line("rok-h155", 1), line("rok-rec", 2)], command: external });
  expect(await atk.sync(matchId)).toMatchObject({ phase: "loadout", submitted: true, opponentSubmitted: false });

  const ranked = await roomMatch("ranked");
  await ranked.atk.putKey("google", "g-test-0123456789");
  expect(await code(ranked.atk.submitLoadout(ranked.matchId, { faction: "rok", units: [line("rok-reg", 1)], command: { ...external, provider: "google" } }))).toEqual(["external_ai_not_allowed", undefined]);
});

// 일본군의 비용: 보병연대 23, 75mm 6, 105mm 10, 수색 4, 전차 7, 공병 5, 대전차 4. 모두 사도 128이라 130 방의 150은 넘을 수 없다
const ija = (reg: number, fa75: number, tank: number) =>
  [line("ija-reg", reg), line("ija-fa75", fa75), line("ija-h105", 1), line("ija-rec", 1), line("ija-tank", tank), line("ija-eng", 1), line("ija-at", 2)];

test.each([
  { credits: 80, defender: 92, attacker: 104, most: ija(2, 2, 1), over: ija(2, 1, 2) }, // 92, 93
  { credits: 100, defender: 115, attacker: 130, most: ija(3, 2, 1), over: ija(3, 1, 2) }, // 115, 116
  { credits: 130, defender: 150, attacker: 169, most: ija(3, 3, 2), over: null }, // 128
] as const)("#88: in a room of $credits a defending Japanese army has $defender credits and may spend them all; the others keep theirs", async ({ credits, defender, attacker, most, over }) => {
  const { as } = fresh();
  const [atk, def] = [as("u1"), as("u2")];
  const room = await atk.createRoom({ ...settings, credits });
  await def.joinRoom({ code: room.code });
  await atk.setReady(room.id, true);
  const matchId = (await def.setReady(room.id, true)).matchId!;
  const shown = async (api: GameApi) => ((await api.sync(matchId)) as LoadoutSync).credits;
  expect(await shown(def)).toEqual({ rok: credits, kpa: credits, pva: credits, ija: defender });
  expect(await shown(atk)).toEqual({ rok: attacker, kpa: attacker, pva: attacker, ija: attacker });
  if (over) expect(await code(def.submitLoadout(matchId, { faction: "ija", units: over, command: { mode: "manual" } }))).toEqual(["invalid_loadout", "credit_exceeded"]);
  expect(await code(def.submitLoadout(matchId, { faction: "ija", units: most, command: { mode: "manual" } }))).toBe("resolved");
});

test("#88: the points of the nation count toward the verdict: two points behind becomes four ahead", () => {
  const lost = { strengthLost: 0, unitsDestroyed: 0 };
  const verdicts = (bonus: number) => {
    const score = { attacker: { objectives: 1, enemyLosses: 1, bonus }, defender: { objectives: 3, enemyLosses: 1, bonus: 0 } };
    const of = (side: Side) => matchResult({ units: [], score, losses: { attacker: lost, defender: lost } }, side, "time", "ranked", null);
    return [of("attacker").verdict, of("defender").verdict, of("attacker").score.mine.bonus];
  };
  expect(verdicts(0)).toEqual(["loss", "win", 0]);
  expect(verdicts(1)).toEqual(["draw", "draw", 1]);
  expect(verdicts(6)).toEqual(["win", "loss", 6]);
});

test("deploy: defender first, zones and occupancy checked, missing units placed, then battle", async () => {
  const { clock, atk, def, matchId } = await roomMatch();
  await def.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-reg", 1)], command: { mode: "manual" } });
  await atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 1), line("rok-m3", 1)], command: { mode: "manual" } });
  const a0 = (await atk.sync(matchId)) as DeploySync;
  expect(a0).toMatchObject({ phase: "deploy", turn: "defender", remainingMs: 300_000, opponent: { faction: "kpa" } });
  expect(a0.myUnits.every((u) => u.hex === null)).toBe(true);
  expect(await code(atk.submitDeploy(matchId, { placements: [] }))).toEqual(["not_your_turn", undefined]);
  const d0 = (await def.sync(matchId)) as DeploySync;
  await def.submitDeploy(matchId, { placements: [{ unitId: d0.myUnits[0].id, hex: { q: 40, r: 10 } }] });
  const d1 = (await def.sync(matchId)) as DeploySync;
  expect(d1.myUnits[0].hex).toEqual({ q: 40, r: 10 });
  expect(d1.myUnits.every((u) => u.hex !== null)).toBe(true);

  const [u1, u2] = a0.myUnits;
  expect(await code(atk.submitDeploy(matchId, { placements: [{ unitId: u1.id, hex: { q: 20, r: 5 } }] }))).toEqual(["invalid_deploy", "out_of_zone"]);
  expect(await code(atk.submitDeploy(matchId, { placements: [{ unitId: u1.id, hex: { q: 1, r: 3 } }, { unitId: u2.id, hex: { q: 1, r: 3 } }] }))).toEqual(["invalid_deploy", "occupied"]);
  expect(await code(atk.submitDeploy(matchId, { placements: [{ unitId: d0.myUnits[1].id, hex: { q: 1, r: 3 } }] }))).toEqual(["invalid_deploy", "unknown_unit"]);
  await atk.submitDeploy(matchId, { placements: [{ unitId: u1.id, hex: { q: 2, r: 3 } }] });
  clock.advance(1000);
  const b = (await atk.sync(matchId)) as BattleSync;
  expect(b).toMatchObject({ phase: "battle", gameTime: 1 });
  expect(b.myUnits.find((u) => u.id === u1.id)!.hex).toEqual({ q: 2, r: 3 });
  expect(await code(atk.submitLoadout(matchId, { faction: "rok", units: [], command: { mode: "manual" } }))).toEqual(["wrong_phase", undefined]);
});

test("deploy: a side that runs out its five minutes is placed automatically", async () => {
  const { clock, atk, def, matchId } = await roomMatch();
  await def.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-reg", 1)], command: { mode: "manual" } });
  await atk.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 1)], command: { mode: "manual" } });
  clock.advance(300_000);
  expect(await atk.sync(matchId)).toMatchObject({ phase: "deploy", turn: "attacker", remainingMs: 300_000 });
  clock.advance(301_000);
  expect(await atk.sync(matchId)).toMatchObject({ phase: "battle", gameTime: 1 });
});

test("control: command mode, manual units and pace; pace is refused in a two-player battle", async () => {
  const { clock, atk, matchId } = demoBattle(1);
  const id = (s: string) => s as CommandId;
  expect(await atk.control(matchId, { id: id("s"), kind: "setup", setup: { mode: "builtin" } })).toMatchObject({ accepted: true, appliesInMs: 1000 });
  expect(await atk.control(matchId, { id: id("m"), kind: "manual", unitIds: ["atk-2" as UnitId], manual: true })).toMatchObject({ accepted: true });
  expect(await atk.control(matchId, { id: id("x"), kind: "manual", unitIds: ["def-1" as UnitId], manual: true })).toEqual({ id: "x", accepted: false, reason: "not_your_unit" });
  expect(await code(atk.control(matchId, { id: id("p"), kind: "pace", paused: true }))).toEqual(["forbidden", undefined]);
  clock.advance(1000);
  const r = (await atk.sync(matchId)) as BattleSync;
  expect(r.command.setup).toEqual({ mode: "builtin" });
  expect(r.myUnits.filter((u) => u.manual).map((u) => u.id)).toEqual(["atk-2"]);
});

test("resign: ends the battle at once, drops waiting commands, and opens the replay", async () => {
  const { clock, atk, def, matchId } = demoBattle(3);
  clock.advance(10_000);
  expect(await code(atk.replay(matchId))).toEqual(["replay_not_ready", undefined]);
  await atk.sync(matchId, { commands: [{ id: "m" as CommandId, unitId: "atk-1" as UnitId, type: "move", to: { q: 9, r: 15 } }] });
  let notes = 0;
  def.onNotify({ kind: "match", matchId }, () => notes++);
  await atk.resign(matchId);
  clock.advance(0);
  expect(notes).toBe(1);
  const mine = await atk.sync(matchId);
  const theirs = await def.sync(matchId);
  expect(mine).toMatchObject({ phase: "ended", result: { endReason: "resign", verdict: "loss" } });
  expect(theirs).toMatchObject({ phase: "ended", result: { endReason: "resign", verdict: "win" } });
  clock.advance(10_000);
  expect((await atk.replay(matchId)).commands).toEqual([]);
  expect(await code(atk.resign(matchId))).toEqual(["match_ended", undefined]);
  expect(await code(atk.control(matchId, { id: "z" as CommandId, kind: "setup", setup: { mode: "manual" } }))).toEqual(["match_ended", undefined]);
});

// 키 시험의 단언은 값을 찍지 않는다(11): 같은지만 참·거짓으로 본다
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

test("a registered key never comes back in any response or error", async () => {
  const { srv, matchId, atk } = demoBattle(1);
  const key = "sk-very-secret-0123456789";
  await atk.putKey("anthropic", key);
  const bad = await code(atk.putKey("google", "short"));
  const out = JSON.stringify([
    await atk.keyStatus(),
    await atk.session(),
    await atk.sync(matchId),
    await atk.myRecord(),
    bad,
    [...srv.users.values()].map((u) => [...u.keys]),
  ]);
  // 실패해도 받은 값(키가 든 응답)을 찍지 않는 꼴로 단언한다
  expect(out.includes(key), "key in responses").toBe(false);
  expect(out.includes("0123456789"), "key tail in responses").toBe(false);
  expect((await atk.keyStatus()).map((k) => [k.provider, k.registered])).toEqual([["anthropic", true], ["google", false]]);
  await atk.deleteKey("anthropic");
  expect(same((await atk.keyStatus())[0], { provider: "anthropic", registered: false, registeredAt: null }), "status row after delete").toBe(true);
});

test("subscriptions: room changes notify members; unsubscribe stops callbacks", async () => {
  const clock = new ManualClock(START);
  const srv = new FakeServer({ clock, delaySec: 1 });
  const [a, b, c] = ["u1", "u2", "u3"].map((u) => srv.clientFor(u as UserId)) as GameApi[];
  const room = await a.createRoom(settings);
  let calls = 0;
  const off = a.onNotify({ kind: "room", roomId: room.id }, () => calls++);
  let outsider = 0;
  c.onNotify({ kind: "room", roomId: room.id }, () => outsider++);
  await b.joinRoom({ code: room.code });
  expect(calls).toBe(0); // 호출 안에서 동기로 부르지 않는다
  clock.advance(0);
  expect([calls, outsider]).toEqual([1, 0]);
  off();
  off();
  await b.setReady(room.id, true);
  clock.advance(0);
  expect(calls).toBe(1);
});

test("sign-in: Google signs in at once; email waits, then session() settles it", async () => {
  const { srv } = fresh();
  const api = srv.clientFor();
  expect(await api.session()).toBeNull();
  expect(await code(api.createRoom(settings))).toEqual(["unauthenticated", undefined]);
  expect(await api.signIn({ method: "email", email: "a@example.com" })).toEqual({ status: "pending" });
  expect(await code(api.keyStatus())).toEqual(["unauthenticated", undefined]);
  const s = await api.session();
  expect(s).toEqual({ userId: expect.any(String), displayName: null });
  expect(await api.setDisplayName("  철원  ")).toEqual({ userId: s!.userId, displayName: "철원" });
  const other = srv.clientFor();
  expect(await other.signIn({ method: "google" })).toMatchObject({ status: "signed_in", session: { userId: "user-google" } });
  expect(await code(other.setDisplayName("철원"))).toEqual(["name_taken", undefined]);
  expect(await code(other.setDisplayName("x"))).toEqual(["name_invalid", undefined]);
  await api.signOut();
  expect(await api.session()).toBeNull();
  expect((await other.leaderboard("pvp")).rows.length).toBeGreaterThan(0);
});

// 서버 객체 그래프의 문자열 전부(Map·Set을 펼친다). 함수와 클로저 안은 보지 못한다
function stateStrings(root: unknown): string {
  const out: string[] = [];
  const seen = new Set<unknown>();
  const walk = (v: unknown): void => {
    if (typeof v === "string") return void out.push(v);
    if (v === null || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    const entries: [unknown, unknown][] =
      v instanceof Map ? [...v] : v instanceof Set ? [...v].map((e) => [null, e]) : Object.entries(v);
    for (const [key, e] of entries) {
      walk(key);
      walk(e);
    }
  };
  walk(root);
  return out.join("\n");
}

const windows = (s: string) => Array.from({ length: s.length - 7 }, (_, i) => s.slice(i, i + 8));

test("key handling: success returns nothing, status rows are exact, and no response, error or server state holds the key", async () => {
  const clock = new ManualClock(START);
  const srv = new FakeServer({ clock, delaySec: 1 });
  const api = srv.clientFor("u-key" as UserId);
  const secret = "Zq7Wm2Kp9Rt4Vx8Yb3Nc6Hd1Jf5Lg0S";
  const marker = `sk-ant-LEAKTEST-${secret}`;
  const short = "Qz8Wk3P";
  const seen: unknown[] = [];
  const failure = async (p: Promise<unknown>) => {
    const e = await p.then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(ApiError);
    const { code: c, message, detail } = e as ApiError;
    seen.push(c, message, detail, String(e), JSON.stringify(e));
    return c;
  };

  expect(await api.putKey("anthropic", marker)).toBeUndefined();
  const at = new Date(START).toISOString();
  const rows = [
    { provider: "anthropic", registered: true, registeredAt: at },
    { provider: "google", registered: false, registeredAt: null },
  ];
  expect(same(await api.keyStatus(), rows), "status rows are exact").toBe(true);
  expect(await failure(api.putKey("google", short))).toBe("invalid_request");
  expect(await failure(api.putKey("openai" as never, marker))).toBe("invalid_request");
  seen.push(await api.keyStatus(), await api.session());

  const hay = [JSON.stringify(seen), stateStrings(srv)].join("\n");
  [marker, short, ...windows(secret)].forEach((needle, i) => expect(hay.includes(needle), `needle ${i}`).toBe(false));

  await api.deleteKey("anthropic");
  expect(await api.keyStatus()).toEqual([
    { provider: "anthropic", registered: false, registeredAt: null },
    { provider: "google", registered: false, registeredAt: null },
  ]);
  expect(stateStrings(srv).includes(secret.slice(0, 8)), "key window in server state").toBe(false);
});

test("replacing a key moves its registration time; a failed replacement keeps the old time", async () => {
  const clock = new ManualClock(START);
  const srv = new FakeServer({ clock, delaySec: 1 });
  const api = srv.clientFor("u-key" as UserId);
  const anthropicAt = async () => (await api.keyStatus()).find((k) => k.provider === "anthropic")?.registeredAt;
  await api.putKey("anthropic", "first-key-12345678");
  clock.advance(86_400_000);
  await api.putKey("anthropic", "second-key-12345678");
  expect(await anthropicAt()).toBe(new Date(START + 86_400_000).toISOString());
  clock.advance(86_400_000);
  await expect(api.putKey("anthropic", "short")).rejects.toMatchObject({ code: "invalid_request" });
  expect(await anthropicAt()).toBe(new Date(START + 86_400_000).toISOString());
});
