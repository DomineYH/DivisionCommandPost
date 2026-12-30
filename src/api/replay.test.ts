// 리플레이 재생(A7, 계획 5장, C5~C9): 실제 전투의 기록으로 같은 전투를 다시 만들고 라이브의 끝 해시와 맞춘다.
import { readFileSync, writeFileSync } from "node:fs";
import { expect, test, vi } from "vitest";
import type { BattleSync, CommandId, Replay, ReplayFrame, SideCommandSetup } from "@/api/types";
import { ApiError } from "@/api/errors";
import { openReplay } from "@/api";
import { demoBattle, line, roomMatch } from "@/api/fake/testkit";

// 실제 전투를 여러 판 돌린다. 부하가 큰 기계에서 기본 5초를 넘긴다.
vi.setConfig({ testTimeout: 60_000 });

const external: SideCommandSetup = {
  mode: "external", provider: "anthropic", model: "claude-opus-5-5", effort: "high", intervalMin: 15, callCap: 80, tokenCap: 400000,
};
const reject = (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => [e.code, e.detail]);

// 방 경로의 실제 전투: 공격측은 외부 AI(지휘 방식 입력·AI 명령), 방어측은 사람(이동·공격·수동 지정). minute에서 기권.
async function liveBattle(delaySec: 0 | 1, minute: number) {
  const r = await roomMatch("friendly", delaySec);
  await r.atk.putKey("anthropic", "sk-test-0123456789");
  await r.def.submitLoadout(r.matchId, { faction: "kpa", units: [line("kpa-reg", 2), line("kpa-a76", 1)], command: { mode: "builtin" } });
  await r.atk.submitLoadout(r.matchId, { faction: "rok", units: [line("rok-reg", 2), line("rok-m3", 1), line("rok-rec", 1)], command: external });
  r.clock.advance(300_000);
  const sync = async () => (await r.def.sync(r.matchId)) as BattleSync;
  let b = await sync();
  expect(b.phase).toBe("battle");
  let attacked = false;
  while (b.gameTime < minute) {
    if (b.gameTime === 5) {
      const u = b.myUnits[2];
      await r.def.sync(r.matchId, { commands: [{ id: "mv" as CommandId, unitId: u.id, type: "move", to: { q: u.hex.q, r: u.hex.r - 1 } }] });
    }
    if (b.gameTime === 7) {
      // 같은 분의 두 명령: 이동 뒤 정지. 적용 순서(order)가 바뀌면 다른 전투가 된다
      const u = b.myUnits[3];
      await r.def.sync(r.matchId, {
        commands: [{ id: "mv2" as CommandId, unitId: u.id, type: "move", to: { q: u.hex.q, r: u.hex.r - 2 } }, { id: "st2" as CommandId, unitId: u.id, type: "stop" }],
      });
    }
    const c = b.contacts[0];
    if (!attacked && c && b.gameTime > 30) {
      attacked = true;
      await r.def.sync(r.matchId, { commands: [{ id: "atk" as CommandId, unitId: b.myUnits[1].id, type: "attack", target: c.contactId }] });
    }
    r.clock.advance(1000);
    b = await sync();
  }
  await r.def.resign(r.matchId);
  const sim = r.srv.matches.get(r.matchId)!.sim!;
  const replay: Replay = JSON.parse(JSON.stringify(await r.atk.replay(r.matchId)));
  return { ...r, sim, replay, attacked };
}

for (const delaySec of [0, 1] as const)
  test(`C5·C9 delay ${delaySec}: the replay rebuilds the live battle from its inputs and matches the live end hash`, async () => {
    const { sim, replay, attacked } = await liveBattle(delaySec, 150);
    expect(attacked).toBe(true); // 방어측 사람이 접촉 번호로 공격 명령을 냈다
    const kinds = new Set(replay.inputs.map((x) => x.kind));
    expect([...kinds].sort()).toEqual(expect.arrayContaining(["commander", "manual", "order"]));
    expect(replay).toMatchObject({ ruleVersion: "core-4", end: { reason: "resign", by: "defender" }, commanders: { attacker: "external", defender: "builtin" } });
    expect(replay.duration).toBe(sim.time);
    expect(replay.endHash).toBe(sim.hash());
    const player = await openReplay(replay);
    expect(player.hash()).toBe(replay.endHash);
    // 실전의 끝 상태와 재생의 끝 프레임이 같다
    const last = player.frame(replay.duration, "all");
    expect(last.ended).toBe("resign");
    expect(player.endCheck()).toBe("same");
    const live = sim.all().units.map((u) => [u.id, u.hex, u.strength, u.status, u.order.type]);
    expect(last.units.map((u) => [u.id, u.hex, u.strength, u.status, u.order.type === "attack" ? "attack" : u.order.type])).toEqual(live);
  });

// engines 검사가 네이티브와 WASM에서 끝 해시를 맞추는 실전 기록. 규칙·자료가 바뀌면 `npm run data`가 다시 쓴다(UPDATE_CORE_FIXTURES=1)
test("the fixed record of a served battle is what the fake server gives out, human orders and an aim included", async () => {
  const file = "crates/replay/fixtures/replay-served-core-4.json", { replay } = await liveBattle(1, 150);
  if (process.env.UPDATE_CORE_FIXTURES) writeFileSync(file, JSON.stringify(replay, null, 2) + "\n");
  expect(replay).toEqual(JSON.parse(readFileSync(file, "utf8")));
  const human = replay.commands.filter((c) => c.issuer === "human").map((c) => c.command.type);
  expect(human).toEqual(["move", "move", "stop", "attack"]);
  expect(replay.inputs.some((x) => x.kind === "aim")).toBe(true);
});

test("C6: seeking 59 → 61 → 59 → 61 gives the same frames in every view, ledger numbers and ghosts included", async () => {
  const { replay } = await liveBattle(1, 130);
  const player = await openReplay(replay);
  for (const view of ["attacker", "defender", "all"] as const) {
    const a59 = player.frame(59, view), a61 = player.frame(61, view), b59 = player.frame(59, view), b61 = player.frame(61, view);
    expect(b59).toEqual(a59);
    expect(b61).toEqual(a61);
    expect(a61.at).toBe(61);
  }
  const far = player.frame(125, "attacker");
  player.frame(3, "attacker");
  expect(player.frame(125, "attacker")).toEqual(far);
  expect(player.hash()).toBe(replay.endHash);
});

test("frames: a side's view carries its own units and only contacts and ghosts of the other side", async () => {
  const { replay } = await liveBattle(1, 130);
  const player = await openReplay(replay);
  let sawContact = false;
  for (let at = 0; at <= replay.duration; at += 10) {
    const f = player.frame(at, "attacker") as Extract<ReplayFrame, { contacts: unknown }>;
    expect(f.units.every((u) => u.side === "attacker")).toBe(true);
    const text = JSON.stringify(f);
    expect(text).not.toMatch(/defender-\d|kpa-/);
    for (const c of f.contacts) expect(Object.keys(c).sort()).toEqual(c.level === "unidentified" ? ["contactId", "hex", "level"] : ["branch", "contactId", "entrenched", "hex", "level", "moving", "strengthApprox"]);
    sawContact ||= f.contacts.length > 0;
    const all = player.frame(at, "all");
    expect(new Set(all.units.map((u) => u.side))).toEqual(new Set(["attacker", "defender"]));
  }
  expect(sawContact).toBe(true);
});

test("C7: a record from another rule or data version is refused: the TypeScript engine's, and a scripted one", async () => {
  const { replay } = await liveBattle(0, 20);
  expect(await reject(openReplay({ ...replay, ruleVersion: "demo-engine-1" }))).toEqual(["unavailable", "version"]);
  expect(await reject(openReplay({ ...replay, dataVersion: "demo-data-0" }))).toEqual(["unavailable", "version"]);
  // 데모 자료의 해시(교리 프로필이 들어가기 전과 뒤)와, 전장에 시작 시각이 들어가기 전, 진영 보정(#88)이 들어가기 전의 출하 자료의 해시
  for (const dataVersion of [
    "50eb11329e60024729682526b5acbf32fbd4bdce1d59f0e3a996534274301df7", "5ec8768d517b17b74735848101f2dd953ec9a98b0d982460a613c76ab1e4262e",
    "e5daf794b06aaa14a2a15b39372efa11543448465b9d14e29f3355157e731a9c", "7f6067dcb4e02aae8292f79db715f0dd1cb97d5ed8d270f223a54dcd84fa4048",
  ])
    expect(await reject(openReplay({ ...replay, dataVersion }))).toEqual(["unavailable", "version"]);
  const old = demoBattle(1);
  await old.atk.resign(old.matchId);
  const m1 = await old.atk.replay(old.matchId);
  expect(m1.ruleVersion).toBe("fake-script-1");
  expect(await reject(openReplay(m1))).toEqual(["unavailable", "version"]);
});

test("C7: one fixed record of this version opens and replays to its expected end hash", async () => {
  // 고정 기록(다부동, 시드 3, 90분 공격측 기권)은 engines 검사의 것 하나다. 규칙·자료가 바뀌면 그 기록을 새로 만든다
  const replay: Replay = JSON.parse(readFileSync("crates/replay/fixtures/replay-dabu-core-4.json", "utf8"));
  expect(replay).toMatchObject({ ruleVersion: "core-4", duration: 90, end: { reason: "resign" } });
  const player = await openReplay(replay);
  expect(player.hash()).toBe("4283083f57c4b1a3b2aab518dfa5040f5210f708e67fff8b047fee30e95b7957");
  expect(player.hash()).toBe(replay.endHash);
});

test("#78: the end check is unknown until the end frame is read, then stays, and a different end hash stops nothing", async () => {
  const replay: Replay = JSON.parse(readFileSync("crates/replay/fixtures/replay-dabu-core-4.json", "utf8"));
  const cases = [[replay.endHash, "same"], ["0".repeat(64), "different"], ["", "different"], ["아무 글자", "different"]] as const;
  const played: ReplayFrame[][] = [];
  for (const [endHash, result] of cases) {
    const player = await openReplay({ ...replay, endHash });
    expect(player.endCheck()).toBe("unknown");
    player.frame(89, "all");
    expect(player.endCheck()).toBe("unknown");
    const end = player.frame(90, "attacker");
    expect(player.endCheck()).toBe(result);
    played.push([end, player.frame(10, "all"), player.frame(90, "all")]);
    expect(player.endCheck()).toBe(result);
    player.frame(10, "all");
    expect(player.endCheck()).toBe(result);
  }
  for (const frames of played) expect(frames).toEqual(played[0]);
});

test("#78: a record without an end hash is refused", async () => {
  const replay: Partial<Replay> = JSON.parse(readFileSync("crates/replay/fixtures/replay-dabu-core-4.json", "utf8"));
  delete replay.endHash;
  expect(await reject(openReplay(replay as Replay))).toEqual(["unavailable", "field"]);
});

test("seeking outside the record or between minutes stops at a whole minute of the record", async () => {
  const replay: Replay = JSON.parse(readFileSync("crates/replay/fixtures/replay-dabu-core-4.json", "utf8"));
  const player = await openReplay(replay);
  // WASM 경계의 i32 변환은 2 ** 32를 0으로, 5 - 2 ** 32를 5로 감는다
  const seeks = [[2 ** 32, 90], [Infinity, 90], [91, 90], [5 - 2 ** 32, 0], [-1, 0], [-0.5, 0], [NaN, 0], [59.9, 59]];
  expect(seeks.map(([at]) => [at, player.frame(at, "all").at])).toEqual(seeks);
});

test("a deployment that does not match the loadout's roster is refused, not patched", async () => {
  const { replay } = await liveBattle(0, 20);
  const swapped = structuredClone(replay);
  swapped.sides.attacker.deployment[0].typeId = "rok-tank" as never;
  expect(await reject(openReplay(swapped))).toEqual(["unavailable", "deployment"]);
  const stranger = structuredClone(replay);
  stranger.sides.defender.deployment.push({ unitId: "defender-99" as never, typeId: "kpa-reg" as never, hex: { q: 20, r: 20 } });
  expect(await reject(openReplay(stranger))).toEqual(["unavailable", "deployment"]);
});

test("a record that goes on after its battle has ended plays up to the end and is refused beyond it", async () => {
  const { replay } = await liveBattle(0, 5);
  // 양측이 부대를 놓지 않은 판은 첫 분에 끝난다
  for (const side of [replay.sides.attacker, replay.sides.defender]) side.deployment = [];
  const player = await openReplay({ ...replay, inputs: [] });
  // 이 기록은 끝까지 걸으면 거부된다. 열리고 대조 결과를 읽을 수 있으니 여기까지 걷지 않았다(#78)
  expect(player.endCheck()).toBe("unknown");
  expect(player.frame(1, "all").at).toBe(1);
  for (const call of [() => player.frame(2, "all"), () => player.hash()]) expect(call).toThrow(expect.objectContaining({ code: "unavailable", detail: "ended" }));
  expect(player.endCheck()).toBe("unknown");
});
