// 데모와의 대조(수용 기준 2): 같은 각본을 결정 패치한 데모 HTML(오라클)과 이식 엔진에 돌려 매 분 추적을 값 그대로 비교한다.
import { describe, expect, test, vi } from "vitest";
import { DECISIONS } from "./testkit/decisions";
import { firstDiff, loadDemo, runDemo, runPort, type Cmd, type Script } from "./testkit/demo";
import type { MapId, NationId } from "./types";

// 오라클과 이식본을 차례로 돌리므로 묶음 하나가 기본 시간 제한(5초)을 넘는다.
vi.setConfig({ testTimeout: 120_000 });
const demo = loadDemo(DECISIONS);
const parity = (s: Script) => expect(firstDiff(runDemo(s, demo), runPort(s))).toBeNull();
const MATCHUPS: [MapId, NationId, NationId][] = [["dabu", "rok", "kpa"], ["baek", "rok", "pva"], ["hoeng", "pva", "rok"]];
const both = (c: "manual" | "builtin") => ({ attacker: c, defender: c });
const at = (q: number, r: number) => r * 44 + q;

describe("시작 상태(배치, 진지, 첫 시야)", () => {
  test.each(MATCHUPS)("%s %s:%s", (map, attacker, defender) =>
    parity({ map, attacker, defender, seed: 3, credits: 100, commanders: both("manual"), minutes: 0 }));
});

// 양측 수동. 명령 종류 전부(이동·공격·사격·정찰대·정지·aim), 거부되는 명령, 방어측 명령을 섞는다.
const A: Cmd[] = [
  { at: 0, side: "attacker", n: 5, kind: "move", to: at(20, 8) },
  { at: 0, side: "attacker", n: 21, kind: "move", to: at(21, 9) },
  { at: 0, side: "attacker", n: 2, kind: "attack", target: 31 },
  { at: 0, side: "attacker", n: 16, kind: "patrol", to: at(22, 7) },
  { at: 0, side: "attacker", n: 9, kind: "patrol", to: at(6, 12) }, // 거부: 보병 정찰 4칸 밖
  { at: 0, side: "attacker", n: 11, kind: "fire", to: at(20, 9) },
  { at: 0, side: "attacker", n: 15, kind: "fire", to: at(12, 20) }, // 거부: 사거리 밖
  { at: 0, side: "attacker", n: 3, kind: "move", to: at(23, 7) },
  { at: 1, side: "attacker", n: 12, kind: "move", to: at(19, 2) },
  { at: 2, side: "attacker", n: 12, kind: "fire", to: at(21, 11) }, // 거부: 이동 중
  { at: 5, side: "defender", n: 40, kind: "move", to: at(22, 8) },
  { at: 10, side: "defender", n: 35, kind: "fire", to: at(21, 3) },
  { at: 10, side: "defender", n: 32, kind: "fire", to: at(23, 3) },
  { at: 15, side: "defender", n: 37, kind: "patrol", to: at(12, 3) },
  { at: 20, side: "attacker", n: 3, kind: "stop" },
  { at: 40, side: "defender", n: 28, kind: "move", to: at(19, 4) },
  { at: 60, side: "defender", n: 23, kind: "stop" },
  { at: 70, side: "attacker", n: 5, kind: "attack", target: 28 },
  { at: 70, side: "attacker", n: 21, kind: "attack", target: 40 },
  { at: 75, side: "defender", n: 31, kind: "attack", target: 3 },
  { at: 80, side: "attacker", n: 5, kind: "aim" }, // 장부 갱신 흉내: 지금 아는 칸, 놓쳤으면 null
  { at: 85, side: "attacker", n: 21, kind: "aim" },
  { at: 90, side: "defender", n: 31, kind: "aim" },
  { at: 90, side: "attacker", n: 13, kind: "fire", to: at(20, 9) },
  { at: 100, side: "attacker", n: 10, kind: "move", to: at(6, 11) },
  { at: 110, side: "attacker", n: 21, kind: "aim", toward: null },
  { at: 120, side: "defender", n: 33, kind: "fire", to: at(21, 9) },
];
// 지휘 방식 전환과 수동 지정이 섞인 판. 매복(보이지 않는 적 칸으로 이동)과 도로 이동을 넣는다.
const B: Cmd[] = [
  { at: 0, side: "attacker", n: 2, kind: "move", to: at(26, 9) },
  { at: 0, side: "attacker", n: 21, kind: "move", to: at(30, 8) },
  { at: 0, side: "attacker", n: 16, kind: "patrol", to: at(26, 7) },
  { at: 0, side: "attacker", n: 17, kind: "patrol", to: at(24, 12) }, // 거부: 수색 8칸 밖
  { at: 0, side: "attacker", n: 14, kind: "fire", to: at(26, 10) },
  { at: 0, side: "attacker", n: 11, kind: "fire", to: at(14, 1) }, // 거부: 너무 가깝다
  { at: 0, side: "defender", n: 33, kind: "move", to: at(27, 9) },
  { at: 3, side: "attacker", n: 15, kind: "move", to: at(25, 4) },
  { at: 4, side: "attacker", n: 15, kind: "fire", to: at(26, 7) }, // 거부: 이동 중
  { at: 5, side: "defender", n: 32, kind: "fire", to: at(26, 3) },
  { at: 10, side: "defender", n: 34, kind: "patrol", to: at(24, 3) },
  { at: 20, side: "defender", n: 35, kind: "patrol", to: at(36, 8) }, // 거부: 공병은 정찰대가 없다
  { at: 30, side: "attacker", n: 3, kind: "manual", on: true },
  { at: 30, side: "attacker", n: 0, kind: "commander", mode: "builtin" },
  { at: 45, side: "defender", n: 0, kind: "commander", mode: "builtin" },
  { at: 60, side: "defender", n: 24, kind: "attack", target: 2 },
  { at: 70, side: "defender", n: 24, kind: "aim" },
  { at: 90, side: "attacker", n: 0, kind: "commander", mode: "external" },
  { at: 100, side: "attacker", n: 3, kind: "attack", target: 29 },
  { at: 110, side: "attacker", n: 3, kind: "aim" },
  { at: 100, side: "defender", n: 23, kind: "manual", on: true },
  { at: 120, side: "attacker", n: 3, kind: "manual", on: false },
  { at: 130, side: "defender", n: 0, kind: "commander", mode: "manual" },
  { at: 140, side: "attacker", n: 4, kind: "stop" },
  { at: 150, side: "attacker", n: 0, kind: "commander", mode: "manual" },
];

describe("명령: 양측 수동 180분", () => {
  test("백마고지, 국군:중국군, 이동·공격·사격·정찰대·정지", () =>
    parity({ map: "baek", attacker: "rok", defender: "pva", seed: 7, credits: 100, commanders: both("manual"), minutes: 180, commands: A }));
  test("다부동, 국군:북한군, 매복·도로·지휘 방식 전환·수동 지정", () =>
    parity({ map: "dabu", attacker: "rok", defender: "kpa", seed: 11, credits: 100, commanders: both("manual"), minutes: 180, commands: B }));
});

describe("기본: 내장 AI 대 내장 AI 240분", () => {
  test.each(MATCHUPS.flatMap(([map, a, d]) => [12345, 2024].map((seed) => [map, a, d, seed] as const)))("%s %s:%s 시드 %i", (map, attacker, defender, seed) =>
    parity({ map, attacker, defender, seed, credits: 100, commanders: both("builtin"), minutes: 240 }));
});

describe("야간", () => {
  test("다부동 0→960분(일몰 20시를 지난다)", () =>
    parity({ map: "dabu", attacker: "rok", defender: "kpa", seed: 12345, credits: 100, commanders: both("builtin"), minutes: 960 }));
});
