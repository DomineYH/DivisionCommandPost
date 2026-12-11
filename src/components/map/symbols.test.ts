import { expect, test } from "vitest";
import { COLOR, markerColors } from "@/components/map/symbols";

const own = { kind: "own", branch: "inf", size: "II", strength: 1, morale: 80, selected: false } as const;

test("markers take friend or enemy colours by side, and a scene that shows the other side swaps them", () => {
  expect(markerColors(own)).toEqual({ fill: COLOR.ownFill, line: COLOR.ownLine, side: COLOR.mine });
  expect(markerColors({ kind: "identified", branch: "inf" })).toEqual({ fill: COLOR.idFill, line: COLOR.enemyLine, side: COLOR.enemy });
  expect(markerColors({ kind: "unidentified" })).toEqual({ fill: COLOR.unFill, line: COLOR.enemyLine, side: COLOR.enemy });
  expect(markerColors({ kind: "ghost" })).toEqual({ fill: null, line: COLOR.ghostLine, side: COLOR.enemy });
  // 상대 시야: 그 진영의 부대는 적 색, 그 진영이 포착한 표지(= 내 부대)는 아군 색. 모양은 그대로다
  expect(markerColors({ ...own, foe: true })).toEqual({ fill: COLOR.idFill, line: COLOR.enemyLine, side: COLOR.enemy });
  expect(markerColors({ kind: "identified", branch: "inf", foe: true })).toEqual({ fill: COLOR.ownFill, line: COLOR.ownLine, side: COLOR.mine });
  expect(markerColors({ kind: "unidentified", foe: true })).toEqual({ fill: COLOR.ownUnFill, line: COLOR.ownLine, side: COLOR.mine });
  expect(markerColors({ kind: "ghost", foe: true })).toEqual({ fill: null, line: COLOR.ownGhostLine, side: COLOR.mine });
});
