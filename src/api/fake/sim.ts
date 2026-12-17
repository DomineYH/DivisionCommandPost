import type {
  BattleEvent,
  BattleSync,
  Branch,
  Command,
  CommandRejectReason,
  ContactId,
  EndReason,
  GameMinute,
  Hex,
  ObjectiveState,
  ReplayInput,
  ReplayOrder,
  ScoreParts,
  Side,
  SideCommandSetup,
  UnitId,
  UnitTypeId,
  Weather,
} from "@/api/types";

// 가짜 서버 안쪽의 전투 엔진 자리(BattleSim). 진영에 줄 것은 엔진 쪽에서 걸러져 나온다.
// 실행 경로의 구현은 규칙 코어를 쓰는 WasmSim(wasmSim.ts)이다.
// 테스트 대역 EngineSim(engineSim.ts, 옛 TS 엔진)과 ScriptedSim(scripted.ts)은 전체 상태(Truth)를 내고, FromTruth(fromTruth.ts)가 감싸 이 인터페이스로 만든다.
// 공격 명령의 목표 칸(toward)은 엔진이 아니라 명령한 진영의 접촉 장부가 정한다(resolve, refresh).
export type SimCommand = Exclude<ReplayOrder, { type: "attack" }> | { type: "attack"; target: UnitId; toward: Hex };
export type SimOrder = SimCommand | { type: "hold" };
export type SimUnit = {
  id: UnitId;
  side: Side;
  typeId: UnitTypeId;
  name: string;
  branch: Branch;
  group: string;
  hex: Hex;
  strength: number;
  strengthMax: number;
  morale: number;
  ammo: number | null;
  ammoMax: number | null;
  entrench: 0 | 1 | 2 | 3;
  status: "ok" | "retreating" | "destroyed";
  order: SimOrder;
  path: Hex[];
  nextHexAt: GameMinute | null;
  emplaced: boolean | null;
  patrol: { to: Hex; returnsAt: GameMinute } | null;
  moving: boolean;
  manual: boolean; // 사람이 직접 지휘(내장 AI·외부 AI·자동 사격이 건드리지 않는다)
  lost: number; // 잃은 인원 누계(명, 와해 가산 포함)
};
export type Level = 1 | 2; // 1 미식별, 2 식별
export type RawEvent = { at: GameMinute } & (
  | { kind: "engagement"; hex: Hex; units: UnitId[] }
  | { kind: "shelling"; hex: Hex; by: Side }
  | { kind: "retreat"; hex: Hex; side: Side; unitId: UnitId }
  | { kind: "objective"; objectiveId: string; owner: Side }
);
export type Truth = {
  time: GameMinute;
  width: number;
  units: readonly SimUnit[];
  seen: Record<Side, Map<UnitId, Level>>;
  // 진영 장부: 관측 순간의 칸과 식별 수준이 허락한 값의 사본(C3·O2). 접촉·aim은 이것으로만 만든다. 실제 부대 상태를 읽지 않는다.
  ledger: Record<Side, Map<UnitId, Sighting>>;
  // 그 분에 관측하던 적(그 분에 와해된 부대 포함). 손실 귀속(C4)에만 쓴다.
  observed: Record<Side, Set<UnitId>>;
  visible: Record<Side, Set<number>>;
  objectives: ObjectiveState[];
  lost: Record<Side, number>; // 잃은 병력(명)
  env: { weather: Weather; night: boolean; sunsetAt: GameMinute };
};
export type Sighting = { hex: Hex; branch?: SimUnit["branch"]; strengthApprox?: number; entrenched?: boolean; moving?: boolean };
export type CommanderMode = SideCommandSetup["mode"];
// 내장 AI가 낸 명령. reason은 사유 코드(문장은 commander.ts가 붙인다). hex: 이동·사격·정찰의 칸, 공격은 그때 아는 대상의 칸.
export type SimAiOrder = { at: GameMinute; side: Side; unitId: UnitId; command: Command["type"]; hex: Hex | null; target?: UnitId; reason: string };

// 사람·외부 AI가 낸 공격의 연결: 내 부대 → 명령할 때 쓴 접촉 번호. 주인은 서버의 진영 상태이고 엔진은 받아 읽기만 한다.
export type AttackLinks = ReadonlyMap<UnitId, ContactId>;
export type Refreshed = {
  cut: UnitId[]; // 새 표에 접촉이 없어 끊긴 연결. 서버가 지운다
  aimed: { unitId: UnitId; toward: Hex | null }[]; // 실제로 바뀐 겨눔, 넣은 순서대로. null이면 마지막 목표 칸으로 가는 이동이 됐다
};
// 한 진영의 화면에서 서버 몫(현실 시각, 사건 번호, 명령 대기열)을 뺀 것.
// 접촉·잔상·asOf·내 몫의 적 손실은 마지막 refresh에서 굳은 값, 나머지는 지금 값이다.
export type SideView = Pick<
  BattleSync,
  "gameTime" | "myUnits" | "mapWidth" | "visibleHexes" | "contacts" | "ghosts" | "score" | "objectives" | "weather" | "night" | "sunsetAt"
> & { asOf: GameMinute };
type Unnumbered<E> = E extends unknown ? Omit<E, "seq"> : never;
export type NewEvent = Unnumbered<BattleEvent>; // 번호는 서버가 진영마다 붙인다
export type SideEvent = Exclude<NewEvent, { kind: "command_failed" }>;
// 양측 전체. 가짜 서버 내부용: 화면과 외부 AI에 넘기지 않는다.
export type AllView = {
  units: readonly SimUnit[];
  score: Record<Side, ScoreParts>;
  losses: Record<Side, { strengthLost: number; unitsDestroyed: number }>;
};

export interface BattleSim {
  readonly time: GameMinute;
  readonly versions: { rule: string; data: string }; // 리플레이의 판
  step(): void;
  check(side: Side, unitId: UnitId, order: SimCommand): CommandRejectReason | null;
  apply(side: Side, unitId: UnitId, order: SimCommand): CommandRejectReason | null;
  setCommander(side: Side, mode: CommanderMode): void;
  setManual(unitId: UnitId, manual: boolean): void;
  takeAiOrders(): SimAiOrder[]; // 지난번 뒤로 내장 AI가 낸 명령
  inputs(): ReplayInput[]; // 바깥에서 엔진에 넣은 것 전부(리플레이)
  hash(): string; // 상태 해시
  ended(): EndReason | null;

  refresh(side: Side, links: AttackLinks): Refreshed; // 갱신 경계: 그 진영의 표를 지금으로 굳히고, 연결된 공격을 새 표의 칸으로 다시 겨눈다(links 순서)
  view(side: Side, links: AttackLinks): SideView; // 공격은 links에 있는 부대만 접촉 번호로, 나머지(내장 AI의 공격)는 hold로 보인다
  takeEvents(side: Side): SideEvent[]; // 지난번 뒤로 그 진영이 본 사건
  resolve(side: Side, contactId: ContactId): { unitId: UnitId; hex: Hex } | null; // 굳은 표로만 푼다
  all(): AllView;
}
