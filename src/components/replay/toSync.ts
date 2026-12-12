import type { BattleMap, BattleSync, EnemyContact, ContactId, MatchId, ReplayFrame, ReplayView, Side } from "@/api";

const other = (s: Side): Side => (s === "attacker" ? "defender" : "attacker");

// 재생 프레임을 전투 지도(#25)가 받는 sync 모양으로 옮긴다. 지도는 멈춘 그림으로 그린다(재생 진행은 화면이 프레임을 바꿔 한다).
// 전체 시야: mySide 부대는 아군 표지, 상대 부대는 식별된 적 표지(접촉 번호 = 부대 id), 안개 없음.
export function toSync(frame: ReplayFrame, mySide: Side, map: BattleMap, matchId: MatchId): BattleSync {
  const side = frame.view === "all" ? mySide : frame.view;
  const seen =
    frame.view === "all"
      ? {
          myUnits: frame.units.filter((u) => u.side === side),
          contacts: frame.units
            .filter((u) => u.side !== side && u.status !== "destroyed")
            .map((u): EnemyContact => ({
              level: "identified", contactId: u.id as string as ContactId, hex: u.hex, branch: u.branch,
              strengthApprox: u.strength, entrenched: u.entrench > 0, moving: u.path.length > 0,
            })),
          ghosts: [],
          visibleHexes: map.terrain.map((_, i) => i),
        }
      : { myUnits: frame.units, contacts: frame.contacts, ghosts: frame.ghosts, visibleHexes: frame.visibleHexes };
  return {
    phase: "battle", matchId, kind: "ranked", mySide: side, mapId: map.id, rev: frame.at, opponent: null, acks: [],
    gameTime: frame.at, remainingMin: 0, pace: { speed: 1, paused: true, fixed: true },
    weather: frame.weather, night: frame.night, sunsetAt: 0, mapWidth: map.width,
    ...seen,
    enemy: { asOf: frame.at, ageMs: 0, refreshMs: 0 }, events: [], cursor: "0" as BattleSync["cursor"],
    score: { mine: frame.score[side], enemy: frame.score[other(side)] }, objectives: frame.objectives,
    command: { setup: { mode: "manual" }, usage: null }, pending: [],
  };
}

// 진영색은 리플레이를 여는 사용자의 진영 기준: 상대 시야에서만 그 진영의 부대를 적 색으로 그린다(25)
export const ownAsFor = (view: ReplayView, mySide: Side): "friend" | "foe" => (view !== "all" && view !== mySide ? "foe" : "friend");
