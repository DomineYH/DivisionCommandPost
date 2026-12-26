import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { BattleSync } from "@/api";
import { StatusBar } from "@/components/battle/StatusBar";
import { fixtureMap, fixtureSync } from "@/components/map/fixture";

const none = () => {};
const shown = (startHour: number, sync: Partial<BattleSync>) =>
  renderToStaticMarkup(createElement(StatusBar, { sync: { ...fixtureSync(1), ...sync }, map: { ...fixtureMap(), startHour }, link: true, onPace: none, onRoster: none, onDialog: none }));

test("the clock and the dusk count from the hour at which the battlefield starts", () => {
  const night = { night: true, sunsetAt: 21 * 60 };
  expect(shown(21, { ...night, gameTime: 0 })).toMatch(/1일차 21:00.*밤 · 일몰 18:00/);
  expect(shown(21, { ...night, gameTime: 180 })).toMatch(/2일차 00:00.*밤 · 일몰 18:00/);
  expect(shown(6, { night: false, sunsetAt: 14 * 60, gameTime: 0 })).toMatch(/1일차 06:00.*낮 · 일몰 20:00/);
});
