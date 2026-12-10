import { expect, test } from "vitest";
import { ApiError } from "@/api";
import { boardText, lobbyError, speedsFor } from "@/components/lobby/rules";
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

test("errors map to fixed text by code, never the error's own message", () => {
  expect(lobbyError(new ApiError("room_full", "secret detail"))).toBe(t.errors.room_full);
  expect(lobbyError(new ApiError("room_not_found"))).toBe(t.errors.room_not_found);
  expect(lobbyError(new ApiError("rate_limited"))).toBe(t.errors.generic);
  expect(lobbyError(new Error("room_full"))).toBe(t.errors.generic);
});

test("the full-room refusal does not state a head count: one-person rooms are full at one (F-1)", () => {
  expect(lobbyError(new ApiError("room_full"))).toBe("이 방은 이미 가득 찼다.");
});
