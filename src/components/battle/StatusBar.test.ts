import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { BattleSync } from "@/api";
import { StatusBar } from "@/components/battle/StatusBar";
import { fixtureMap, fixtureSync } from "@/components/map/fixture";

const none = () => {};
const shown = (startHour: number, sync: Partial<BattleSync>) =>
  renderToStaticMarkup(createElement(StatusBar, { sync: { ...fixtureSync(1), ...sync }, map: { ...fixtureMap(), startHour }, link: true, onPace: none, onRoster: none, onDialog: none, onResign: none }));

test("the clock and the dusk count from the hour at which the battlefield starts", () => {
  const night = { night: true, sunsetAt: 21 * 60 };
  expect(shown(21, { ...night, gameTime: 0 })).toMatch(/1일차 21:00.*밤 · 일몰 18:00/);
  expect(shown(21, { ...night, gameTime: 180 })).toMatch(/2일차 00:00.*밤 · 일몰 18:00/);
  expect(shown(6, { night: false, sunsetAt: 14 * 60, gameTime: 0 })).toMatch(/1일차 06:00.*낮 · 일몰 20:00/);
});

test("the parts of the score add up to the total, and a correction of the nation is named only where there is one", () => {
  const score = { mine: { objectives: 4, enemyLosses: 1, bonus: 6 }, enemy: { objectives: 3, enemyLosses: 2, bonus: 0 } };
  const html = shown(6, { score });
  expect(html).toContain("아군 11 : 5 적");
  expect(html).toContain("<div>아군: 목표 점유 4 + 상대 손실 1 + 진영 보정 6</div>");
  expect(html).toContain("<div>적: 목표 점유 3 + 상대 손실 2</div>");
});
