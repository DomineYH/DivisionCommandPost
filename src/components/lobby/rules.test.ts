import { expect, test, vi } from "vitest";
import { ApiError, type CreateRoomRequest, type GameApi } from "@/api";
import { boardText, creditsFor, lobbyError, soloPath, speedsFor, thenIfStillHere } from "@/components/lobby/rules";
import { ko } from "@/messages/ko";

const t = ko.lobby;

test("each room kind shows the leaderboard it counts toward; friendly and practice count toward none", () => {
  expect(boardText("ranked")).toBe(`${t.boardOf} ${t.boards.pvp}`);
  expect(boardText("league")).toBe(`${t.boardOf} ${t.boards.ai_league}`);
  expect(boardText("solo")).toBe(`${t.boardOf} ${t.boards.vs_builtin}`);
  expect(boardText("friendly")).toBe(t.noBoard);
  expect(boardText("practice")).toBe(t.noBoard);
});

test("match speeds are ×1, ×2 and ×5; ×10 only for solo practice", () => {
  for (const kind of ["ranked", "friendly", "practice", "league"] as const) expect(speedsFor(kind)).toEqual([1, 2, 5]);
  expect(speedsFor("solo")).toEqual([1, 2, 5, 10]);
});

test("league rooms offer only the credits that cover its fixed standard loadouts; the others also offer 80", () => {
  expect(creditsFor("league")).toEqual([100, 130]);
  for (const kind of ["ranked", "friendly", "practice", "solo"] as const) expect(creditsFor(kind)).toEqual([80, 100, 130]);
});

test("errors map to fixed text by code, never the error's own message", () => {
  expect(lobbyError(new ApiError("room_full", "secret detail"))).toBe(t.errors.room_full);
  expect(lobbyError(new ApiError("room_not_found"))).toBe(t.errors.room_not_found);
  expect(lobbyError(new ApiError("rate_limited"))).toBe(t.errors.generic);
  expect(lobbyError(new Error("room_full"))).toBe(t.errors.generic);
});

test("the full-room refusal does not state a head count: one-person rooms are full at one (F-1)", () => {
  expect(lobbyError(new ApiError("room_full"))).toBe("이 방은 이미 가득 찼다.");
});

test("a navigation after a slow request runs only if the page did not change meanwhile (F-4)", async () => {
  const location = { pathname: "/lobby" };
  vi.stubGlobal("window", { location });
  const next = vi.fn();
  let resolve!: (v: string) => void;
  const moved = thenIfStillHere(new Promise<string>((r) => (resolve = r)), next);
  location.pathname = "/units";
  resolve("room-1");
  await moved;
  expect(next).not.toHaveBeenCalled();

  location.pathname = "/lobby";
  await thenIfStillHere(Promise.resolve("room-2"), next);
  expect(next).toHaveBeenCalledWith("room-2");
  vi.unstubAllGlobals();
});

test("a solo match opens without a room: a new one at its loadout, an unfinished one where it is", async () => {
  const form = { kind: "solo", mapId: "dabu", season: "winter", speed: 10, credits: 80, sides: "random", public: true } as unknown as CreateRoomRequest;
  const open = (resumed: boolean, phase: string) => {
    const api = { createSolo: vi.fn(async () => ({ matchId: "m/1", resumed })), sync: vi.fn(async () => ({ phase })) };
    return { api, path: soloPath(api as unknown as GameApi, form) };
  };
  const made = open(false, "loadout");
  expect(await made.path).toBe("/army?match=m%2F1");
  expect(made.api.createSolo).toHaveBeenCalledWith({ mapId: "dabu", season: "winter", speed: 10, credits: 80, sides: "random" });
  expect(await open(true, "loadout").path).toBe("/army?match=m%2F1&resumed=1");
  for (const phase of ["deploy", "battle", "ended"]) expect(await open(true, phase).path).toBe("/battle?match=m%2F1&resumed=1");
});
