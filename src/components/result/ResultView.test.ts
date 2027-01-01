import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vitest";
import type { MapId, MatchId, MatchKind, MatchResult } from "@/api";
import { VoidNotice } from "@/components/deploy/LoadoutBar";
import { ResultView } from "@/components/result/ResultView";
import { ko } from "@/messages/ko";

const base: MatchResult = {
  verdict: "draw",
  endReason: "time",
  voidReason: null,
  score: { mine: { objectives: 3, enemyLosses: 2, bonus: 0 }, enemy: { objectives: 2, enemyLosses: 2, bonus: 0 } },
  losses: { mine: { strengthLost: 1940, unitsDestroyed: 2 }, enemy: { strengthLost: 2610, unitsDestroyed: 4 } },
  standing: { board: "pvp", pointsGained: 1, rankBefore: 14, rankAfter: 11, counted: true },
};
const render = (result: MatchResult, kind: MatchKind = "ranked") =>
  renderToStaticMarkup(
    createElement(ResultView, {
      ended: {
        matchId: "m-1" as MatchId,
        kind,
        mySide: "attacker",
        mapId: "dabu" as MapId,
        rev: 1,
        opponent: { displayName: "다부동", connected: true, faction: "kpa" },
        acks: [],
        phase: "ended",
        result,
      },
    }),
  );
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("결과 화면", () => {
  test("점수 합계와 내역, 서버가 준 판정과 순위 변동을 보여 준다", () => {
    const s = text(render(base));
    expect(s).toContain("나 5 : 상대 4");
    expect(s).toContain("점유 목표 vp 합 3 2");
    expect(s).toContain("상대 손실 ÷ 800 2 2");
    expect(s).toContain("합계 5 4");
    expect(render(base)).toMatch(/aria-current="true">무승부<small>−1~\+1<\/small>/);
    expect(s).toContain("나 1,940 2");
    expect(s).toContain("14위 → 11위");
    expect(s).not.toContain("반영되지 않은 판");
  });

  test("진영 보정이 있으면 내역에 한 줄로 보이고 합계에 들어가며, 없으면 줄이 없다", () => {
    const { mine, enemy } = base.score;
    const s = text(render({ ...base, score: { mine, enemy: { ...enemy, bonus: 6 } } }));
    expect(s).toContain("나 5 : 상대 10");
    expect(s).toContain("진영 보정 0 6");
    expect(s).toContain("합계 5 10");
    expect(render(base)).not.toMatch(/<th[^>]*>진영 보정/);
  });

  test("같은 상대 하루 3판을 넘어 반영되지 않은 판이면 그렇게 표시한다", () => {
    const s = text(render({ ...base, standing: { ...base.standing!, pointsGained: 0, rankBefore: null, rankAfter: null, counted: false } }));
    expect(s).toContain("반영되지 않은 판");
    expect(s).toContain("순위 밖 → 순위 밖");
  });

  test("순위표에 들지 않는 전투면 포인트 변동 대신 그 사실을 적는다", () => {
    const s = text(render({ ...base, standing: null }));
    expect(s).toContain("순위표에 반영되지 않는 전투다.");
    expect(s).not.toContain("순위 밖");
  });

  // 10: 방 유형은 로비와 같은 이름이고, 들어가는 순위표 이름은 따로 붙인다
  test("방 유형은 로비 이름으로, 순위표는 「순위표: …」로 따로 보인다", () => {
    expect(text(render(base))).toContain("다부동 · 순위전 · 순위표: 사람 대 사람 · 시간 종료");
    expect(text(render({ ...base, standing: null }, "solo"))).toContain("· 혼자 연습 · 순위표: 사람 대 내장 AI ·");
    expect(text(render({ ...base, standing: null }, "friendly"))).toContain("· 친선전 · 어느 순위표에도 들지 않는다 ·");
  });

  test("무효로 끝난 경기는 판정·점수·손실·리플레이 없이 무효라는 사실과 까닭, 로비로 가는 길을 보인다", () => {
    const none = { objectives: 0, enemyLosses: 0, bonus: 0 }, lost = { strengthLost: 0, unitsDestroyed: 0 };
    const html = render({ verdict: "draw", endReason: "void", voidReason: "setup", score: { mine: none, enemy: none }, losses: { mine: lost, enemy: lost }, standing: null });
    const s = text(html);
    expect(s).toContain("다부동 · 순위전");
    expect(s).toContain("무효");
    expect(s).toContain("편성 단계에서 끝났다");
    expect(s).toContain("순위 포인트와 전적에 넣지 않는다");
    expect(html).toContain('href="/lobby"');
    for (const absent of ["무승부", "판정", "점수", "손실"]) expect(s).not.toContain(absent);
    expect(html).not.toContain("/replay");
  });

  test("규칙의 판이 바뀌어 무효가 된 전투는 편성이 아니라 그 까닭을 말한다", () => {
    const s = text(render({ ...base, endReason: "void", voidReason: "version", standing: null }));
    expect(s).toContain(ko.result.voidVersion);
    expect(s).not.toContain("편성 단계");
    const notice = (reason: "setup" | "version") => text(renderToStaticMarkup(createElement(VoidNotice, { reason })));
    expect(notice("version")).toContain(ko.result.voidVersion);
    expect(notice("version")).not.toContain("편성 단계");
    expect(notice("setup")).toContain(ko.deploy.loadout.voided);
  });

  test("스스로 끝낸 전투의 끝난 까닭은 「기권」이다", () => {
    expect(text(render({ ...base, endReason: "resign" }))).toContain("· 기권");
  });

  test("리플레이 보기는 이 전투의 리플레이로 간다", () => {
    expect(render(base)).toContain('href="/replay?match=m-1"');
  });
});
