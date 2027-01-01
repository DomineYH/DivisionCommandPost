import { expect, test, vi } from "vitest";
import { ApiError } from "@/api";
import type { DeploySync, DeployUnit, Hex, MapId, MatchId, MatchKind, Side, UnitId } from "@/api";
import { clock, confirmWith, draftSaver, expiryPollDelay, mapInput, notice, place, remove, sendThenRead, serverPlaced, type Placed } from "@/components/deploy/deploy";

const zone: Hex[] = [{ q: 40, r: 1 }, { q: 41, r: 1 }, { q: 40, r: 2 }];
const a = "u1" as UnitId, b = "u2" as UnitId;
const unit = (id: UnitId, hex: Hex | null) => ({ id, hex }) as DeployUnit;

function sync(o: { kind?: MatchKind; mySide?: Side; turn?: Side; hexes?: (Hex | null)[] } = {}): DeploySync {
  const hexes = o.hexes ?? [null, null];
  return {
    matchId: "m" as MatchId, kind: o.kind ?? "friendly", mySide: o.mySide ?? "defender", mapId: "drill" as MapId, rev: 1, opponent: null, acks: [],
    phase: "deploy", turn: o.turn ?? "defender", remainingMs: 300_000, zone, myUnits: [unit(a, hexes[0]), unit(b, hexes[1])],
  };
}

test("a unit goes only on a free hex of the zone the server sent, can be moved and taken back", () => {
  expect(place({}, zone, a, { q: 20, r: 1 })).toBe("out_of_zone");
  const one = place({}, zone, a, zone[0]);
  expect(one).toEqual({ [a]: zone[0] });
  expect(place(one as object, zone, b, zone[0])).toBe("occupied");
  expect(place(one as object, zone, a, zone[0])).toEqual({ [a]: zone[0] }); // 제자리에 다시 놓기
  const moved = place(one as object, zone, a, zone[1]);
  expect(moved).toEqual({ [a]: zone[1] });
  expect(remove(moved as object, a)).toEqual({});
});

test("the units the server already placed start as placed", () => {
  expect(serverPlaced(sync({ hexes: [zone[2], null] }))).toEqual({ [a]: zone[2] });
});

test("notices come only from server state: external AI turn, placed without my submit, or my submit done", () => {
  expect(notice(sync(), false)).toBeNull();
  expect(notice(sync({ kind: "league" }), false)).toBe("external");
  expect(notice(sync({ kind: "practice" }), false)).toBe("external");
  expect(notice(sync({ hexes: [zone[0], zone[1]] }), false)).toBeNull(); // 내 차례에 다 놓인 것은 내가 놓는 중인 자리다: 계속 고친다
  expect(notice(sync({ turn: "attacker", hexes: [zone[0], zone[1]] }), false)).toBe("auto"); // 차례가 이미 넘어감(시간 초과)
  expect(notice(sync({ turn: "attacker", hexes: [zone[0], zone[1]] }), true)).toBe("submitted");
  expect(notice(sync({ mySide: "attacker", turn: "defender" }), false)).toBeNull(); // 상대 배치 중
  expect(notice(sync({ kind: "friendly" }), false)).toBeNull(); // 친선전 외부 AI는 지금 수동 차례
});

test("the map input holds only my placed units and shows the zone as the visible area", () => {
  const view = mapInput(sync(), { [b]: zone[1] }, 44);
  expect(view.myUnits.map((u) => [u.id, u.hex])).toEqual([[b, zone[1]]]);
  expect(view.visibleHexes).toEqual([1 * 44 + 40, 1 * 44 + 41, 2 * 44 + 40]);
  expect([view.contacts, view.ghosts, view.events, view.pending]).toEqual([[], [], [], []]);
  expect(view.pace.paused).toBe(true);
});

test("the countdown shows minutes and seconds, rounding up and never below zero", () => {
  expect([clock(300_000), clock(59_001), clock(1), clock(0), clock(-5)]).toEqual(["5:00", "1:00", "0:01", "0:00", "0:00"]);
});

// 20: 확정 표시는 요청을 보내기 전에 한다. 서버 알림이 응답보다 먼저 와 화면이 다시 마운트돼도 "자동 배치됨"으로 오안내하지 않는다
test("confirming marks the side as submitted before the request goes out, and unmarks it if the server refuses", async () => {
  const marks: boolean[] = [];
  let answer!: () => void;
  const ok = confirmWith(() => new Promise<void>((r) => (answer = r)), (on) => marks.push(on));
  expect(marks).toEqual([true]);
  answer();
  await ok;
  expect(marks).toEqual([true]);
  const refused = new Error("invalid_deploy");
  await expect(confirmWith(() => Promise.reject(refused), (on) => marks.push(on))).rejects.toBe(refused);
  expect(marks).toEqual([true, true, false]);
});

// 21: 남은 시간이 0이면 바로 한 번 다시 읽고, 서버가 차례를 아직 안 넘겼으면 2초마다 다시 읽는다
test("at zero time left the screen reads once right away, then every 2 s", () => {
  expect([0, 1, 2, 10].map(expiryPollDelay)).toEqual([0, 2000, 2000, 2000]);
});

// 놓는 중인 자리는 바꿀 때마다 서버에 보낸다(OR-4)
function saver(saved: Placed = {}) {
  const sent: Placed[] = [], refused: [unknown, Placed][] = [];
  const answers: { ok: () => void; no: (e: unknown) => void }[] = [];
  const drafts = draftSaver(
    saved,
    (p) => {
      sent.push(p);
      return new Promise<void>((ok, no) => answers.push({ ok, no }));
    },
    (e, last) => refused.push([e, last]),
  );
  return { drafts, sent, refused, answers };
}
const settle = () => new Promise((r) => setTimeout(r));

test("drafts go out one at a time and the last placement wins", async () => {
  const { drafts, sent, refused, answers } = saver();
  drafts.save({ [a]: zone[0] });
  drafts.save({ [a]: zone[1] });
  drafts.save({ [a]: zone[2] });
  expect(sent).toEqual([{ [a]: zone[0] }]);
  answers[0].ok();
  await settle();
  expect(sent).toEqual([{ [a]: zone[0] }, { [a]: zone[2] }]);
  answers[1].ok();
  await settle();
  drafts.save({});
  expect(sent).toEqual([{ [a]: zone[0] }, { [a]: zone[2] }, {}]);
  expect(refused).toEqual([]);
});

test("the confirm can wait until the server has the last draft, refused or not", async () => {
  const { drafts, sent, answers } = saver();
  await drafts.settled(); // 보낸 것이 없으면 바로
  drafts.save({ [a]: zone[0] });
  drafts.save({ [a]: zone[1] });
  let done = false;
  const wait = drafts.settled().then(() => (done = true));
  answers[0].ok();
  await settle();
  expect(done).toBe(false);
  expect(sent).toEqual([{ [a]: zone[0] }, { [a]: zone[1] }]);
  answers[1].no(new Error("invalid_deploy"));
  await wait;
});

test("a refused draft is reported with the last placement the server took, unless a newer one is waiting", async () => {
  const { drafts, sent, refused, answers } = saver({ [b]: zone[2] });
  const no = new Error("invalid_deploy");
  drafts.save({ [a]: zone[0] });
  answers[0].no(no);
  await settle();
  expect(refused).toEqual([[no, { [b]: zone[2] }]]);

  drafts.save({ [a]: zone[0] });
  drafts.save({ [a]: zone[1] });
  answers[1].no(no);
  await settle();
  expect(refused).toHaveLength(1);
  expect(sent.at(-1)).toEqual({ [a]: zone[1] });
  answers[2].ok();
  await settle();
  drafts.save({ [a]: zone[0] });
  answers[3].no(no);
  await settle();
  expect(refused[1]).toEqual([no, { [a]: zone[1] }]);
});

test("after a loadout or a deployment is sent the phase is read again, also when the answer was lost", async () => {
  const lost = new ApiError("unavailable");
  const sync = vi.fn(async () => "deploy");
  expect(await sendThenRead(async () => {}, sync)).toEqual({ error: null, now: "deploy" });
  expect(await sendThenRead(() => Promise.reject(lost), sync)).toEqual({ error: lost, now: "deploy" });
  expect(sync).toHaveBeenCalledTimes(2);

  // 다시 읽지도 못했으면 먼저 난 오류를 말한다
  const unread = new ApiError("rate_limited");
  expect(await sendThenRead(() => Promise.reject(lost), () => Promise.reject(unread))).toEqual({ error: lost, now: null });
  expect(await sendThenRead(async () => {}, () => Promise.reject(unread))).toEqual({ error: unread, now: null });
});
