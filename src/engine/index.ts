// 규칙 엔진의 공개 면. 가짜 서버(src/api/fake)만 import한다.
export { createBattle, DUR, type Battle, type BattleSetup, type EngineOrder, type Reject } from "./battle";
export { MAPS } from "./data/maps";
export { NATIONS } from "./data/nations";
export { SCENARIOS } from "./data/scenarios";
export { aiPick, autoDeploy, buildRoster, canPlace, zone, type Picks, type RosterEntry } from "./deploy";
export { dist } from "./hex";
export { patrolRange } from "./orders";
export type { AiOrder, AiReason, Commander, EngineEvent, EngineMap, MapId, NationId, Side, State, UnitItem } from "./types";
