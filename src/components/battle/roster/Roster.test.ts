import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import type { BattleSync, OwnUnit, UnitId } from "@/api";
import { Roster } from "@/components/battle/roster/Roster";
import { fixtureSync } from "@/components/map/fixture";
import { ko } from "@/messages/ko";

const t = ko.battle.rosterView, b = ko.battle;
const sync0 = fixtureSync(1);
const unit = (name: string, group: string, o: Partial<OwnUnit> = {}): OwnUnit => ({ ...sync0.myUnits[0], id: name as UnitId, name, group, manual: false, status: "ok", ...o });
const gone = { status: "destroyed", strength: 0, morale: 0 } as const;
// 1연대: 와해된 x가 살아 있는 a보다 먼저 온다. 포병은 와해된 y뿐이다. 내장 AI 지휘.
const sync: BattleSync = {
  ...sync0,
  command: { setup: { mode: "builtin" }, usage: null },
  myUnits: [unit("x", "1연대", gone), unit("a", "1연대"), unit("y", "포병", gone)],
};
const noop = () => {};
// 와해되기 전에 골라 둔 x가 선택에 남아 있다
const html = renderToStaticMarkup(
  createElement(Roster, { open: true, sync, selection: ["x" as UnitId], onClose: noop, onSelect: noop, onFocus: noop, onManual: noop, onPace: noop }),
);
const trs = html.split("<tbody>")[1].split("</tbody>")[0].split("<tr").slice(1);
const unitRow = (name: string) => trs.find((tr) => tr.includes(`>${name}</button>`))!;
const groupRow = (name: string) => trs.find((tr) => tr.includes(`aria-label="${t.pickGroup(name)}"`))!;
const checkbox = (tr: string) => tr.match(/<input type="checkbox"[^>]*>/)![0];

describe("roster: destroyed units (BT-5, review F1)", () => {
  test("a destroyed unit is listed, dimmed and marked, at the bottom of its group", () => {
    const order = trs.map((tr) => tr.match(/rowgroup"[^>]*>([^<]*)</)?.[1] ?? tr.match(/>([^<]*)<\/button>/)![1]);
    expect(order).toEqual(["1연대", "a", "x", "포병", "y"]);
    expect(unitRow("x")).toContain('data-gone="true"');
    expect(unitRow("x")).toContain(`>${t.destroyed}</span>`);
    expect(unitRow("a")).toContain('data-gone="false"');
  });

  test("a destroyed unit can't be picked or ordered, even if it was picked before", () => {
    expect(checkbox(unitRow("x"))).toContain('disabled=""');
    expect(checkbox(unitRow("x"))).not.toContain("checked");
    expect(unitRow("x")).toContain('data-picked="false"');
    expect(unitRow("x")).not.toContain(`>${b.toManual}</button>`);
    expect(html).toContain(t.picked(0));
    expect(html.split(`>${b.toManual}</button>`)).toHaveLength(2); // a 행의 것 하나뿐: 일괄 수동 지정 버튼이 없다
    // 살아 있는 부대는 그대로
    expect(checkbox(unitRow("a"))).not.toContain("disabled");
    expect(unitRow("a")).toContain(`>${b.toManual}</button>`);
  });

  test("a group of destroyed units only has a disabled head checkbox", () => {
    expect(checkbox(groupRow("포병"))).toContain('disabled=""');
    expect(checkbox(groupRow("포병"))).not.toContain("checked");
    expect(checkbox(groupRow("1연대"))).not.toContain("disabled");
  });
});
