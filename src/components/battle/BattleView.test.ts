import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { Battle } from "@/components/battle/BattleView";
import { fixtureMap, fixtureSync } from "@/components/map/fixture";
import { ko } from "@/messages/ko";

const none = () => {};
const shown = (refreshMs: number) => {
  const sync = { ...fixtureSync(1), enemy: { asOf: 60, ageMs: 0, refreshMs } };
  return renderToStaticMarkup(
    createElement(Battle, { map: fixtureMap(), sync, unitTypes: [], at: 0, link: true, outbox: [], say: none, send: none, control: async () => {}, resign: async () => {} }),
  );
};

test("a server without a delay has no line about the age of the enemy's positions", () => {
  expect(shown(2000)).toContain(ko.battle.enemyRefresh(2, "0.0"));
  expect(shown(0)).not.toContain("적 위치 갱신");
});

test("the battle has a button to resign", () => {
  expect(shown(0)).toContain(`>${ko.battle.resign.open}</button>`);
});
