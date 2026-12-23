import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Stat } from "@/api/types";
import { StatValue } from "@/components/units/StatValue";

const text = (stat: Stat) => renderToStaticMarkup(createElement(StatValue, { stat })).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

// 지금 자료에는 이런 칸이 없어 화면 시험으로는 볼 수 없다
test("a calculated value without sources says that its source is unconfirmed", () => {
  expect(text({ value: 7, estimated: false, sources: [], rule: null })).toBe("7 출처 미확인");
});

test("a game rule value shows its reason instead", () => {
  expect(text({ value: 7, estimated: false, sources: [], rule: "structure" })).toBe("7 게임 규칙 값 구조 값");
});
