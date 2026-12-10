import { expect, test } from "vitest";
import { seasonOptions } from "@/components/leaderboard/season";

test("이번 시즌과 앞 세 분기를 고를 수 있고 해가 바뀌면 전년 4분기로 넘어간다", () => {
  expect(seasonOptions("2027-2")).toEqual([
    { value: "2027-2", label: "2027년 2분기" },
    { value: "2027-1", label: "2027년 1분기" },
    { value: "2026-4", label: "2026년 4분기" },
    { value: "2026-3", label: "2026년 3분기" },
  ]);
});

test("모르는 형식의 시즌은 그대로 하나만 보여 준다", () => {
  expect(seasonOptions("preseason")).toEqual([{ value: "preseason", label: "preseason" }]);
});
