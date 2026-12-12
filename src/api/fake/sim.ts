import type {
  Branch,
  Command,
  CommandRejectReason,
  EndReason,
  GameMinute,
  Hex,
  ObjectiveState,
  ReplayInput,
  ReplayOrder,
  Side,
  SideCommandSetup,
  UnitId,
  UnitTypeId,
  Weather,
} from "@/api/types";

// 가짜 서버 안쪽의 전투 엔진 자리. 운영 경로는 EngineSim(engineSim.ts, 규칙 엔진), 테스트 대역은 ScriptedSim(scripted.ts).
// M2에서는 WASM 코어가 이 인터페이스의 구현을 바꾼다.
// 공격 명령의 목표 칸(toward)은 엔진이 아니라 명령한 진영의 접촉 장부가 정한다(aim).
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

export interface BattleSim {
  readonly time: GameMinute;
  step(): RawEvent[];
  check(side: Side, unitId: UnitId, order: SimCommand): CommandRejectReason | null;
  apply(side: Side, unitId: UnitId, order: SimCommand): CommandRejectReason | null;
  aim(unitId: UnitId, toward: Hex | null): void; // 공격 목표 칸을 새 장부로. null이면 마지막 목표 칸으로 가는 이동이 된다
  setCommander(side: Side, mode: CommanderMode): void;
  setManual(unitId: UnitId, manual: boolean): void;
  takeAiOrders(): SimAiOrder[]; // 지난번 뒤로 내장 AI가 낸 명령
  inputs(): ReplayInput[]; // 바깥에서 엔진에 넣은 것 전부(리플레이)
  hash(): string; // 상태 해시

  truth(): Truth;
  ended(): EndReason | null;
}
