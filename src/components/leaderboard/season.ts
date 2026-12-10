import { ko } from "@/messages/ko";

// 시즌은 "연도-분기"(예: 2026-4)로 받는다. 받은 시즌과 그 앞 세 시즌을 고를 수 있게 한다.
export function seasonOptions(current: string): { value: string; label: string }[] {
  const m = /^(\d{4})-([1-4])$/.exec(current);
  if (!m) return [{ value: current, label: current }];
  let [y, q] = [Number(m[1]), Number(m[2])];
  return Array.from({ length: 4 }, () => {
    const o = { value: `${y}-${q}`, label: ko.leaderboard.seasonLabel(y, q) };
    [y, q] = q === 1 ? [y - 1, 4] : [y, q - 1];
    return o;
  });
}
