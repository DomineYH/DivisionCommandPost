// 가짜 서버 안쪽 상태. index.ts에서 내보내지 않는다.
import type {
  BattleEvent,
  Command,
  CommandAck,
  ContactId,
  ControlRequest,
  DeployUnit,
  EndReason,
  FactionId,
  GameMinute,
  Hex,
  LoadoutLine,
  MapId,
  MatchId,
  MatchKind,
  Provider,
  ReplayCommand,
  RoomId,
  RoomSettings,
  SavedLoadout,
  Season,
  Side,
  SideCommandSetup,
  Speed,
  UnitId,
  UnitTypeId,
  UserId,
} from "@/api/types";
import type { Clock } from "@/api/fake/clock";
import type { AiState } from "@/api/fake/commander";
import type { Notifier } from "@/api/fake/notifier";
import type { BattleSim } from "@/api/fake/sim";

export type User = {
  id: UserId;
  displayName: string | null;
  keys: Map<Provider, string>; // 등록 시각(ISO)만. 키 원문은 두지 않는다
  loadouts: SavedLoadout[];
};

export type RoomState = {
  id: RoomId;
  code: string;
  hostId: UserId;
  settings: RoomSettings;
  members: { userId: UserId; ready: boolean }[];
  status: "waiting" | "started" | "closed";
  matchId: MatchId | null;
};

export type SideState = {
  userId: UserId | null; // null = 내장 AI
  displayName: string;
  faction: FactionId | null;
  loadout: LoadoutLine[] | null;
  setup: SideCommandSetup;
  attackContacts: Map<UnitId, ContactId>; // 공격 명령을 낼 때 쓴 접촉 번호(내 부대 표시와 다시 겨누기). 주인은 여기 하나다
  events: BattleEvent[]; // 이 진영의 사건열. 번호(seq)는 1부터
  ai: AiState; // 내장·외부 AI 기록과 사용량(commander.ts)
  rev: number;
};

export type Queued = { side: Side; applyAt: number; seq: number } & (
  | { kind: "command"; command: Command; by?: "external" } // by: 가짜 외부 AI의 명령
  | { kind: "control"; req: ControlRequest }
);

// 게임 진행: 현실 1 ms × 배속 = 게임 1/1000분. anchor는 마지막 배속·일시정지 변경 시점.
export type Pace = { anchorReal: number; anchorGame: number; speed: Speed; paused: boolean; fixed: boolean };

export type Match = {
  id: MatchId;
  kind: MatchKind;
  mapId: MapId;
  season: Season;
  credits: 80 | 100 | 130;
  createdAt: number; // 편성 제한 시간은 이때부터 센다(현실 ms)
  phase: "loadout" | "deploy" | "battle" | "ended";
  sides: Record<Side, SideState>;
  deploy: { turn: Side; turnStart: number; roster: Record<Side, DeployUnit[]>; placed: Map<UnitId, Hex> } | null; // roster의 칸은 비어 있다: 놓은 칸은 placed
  sim: BattleSim | null;
  duration: GameMinute;
  seed: number; // 엔진 난수 시드(리플레이)
  commanders: Record<Side, SideCommandSetup["mode"]> | null; // 전투 시작 때의 지휘 방식(리플레이)
  pace: Pace;
  fogAt: number; // 마지막 갱신 경계(현실 ms)
  queue: Queued[];
  processed: Map<string, { ack: CommandAck; applyAt: number }>;
  seq: number;
  end: { reason: EndReason; resigned: Side | null } | null;
  replay: ReplayCommand[];
  deployment: Record<Side, { unitId: UnitId; typeId: UnitTypeId; hex: Hex }[]>;
};

// 가짜 서버가 모듈들에 건네는 공용 자원.
export type Ctx = {
  clock: Clock;
  notifier: Notifier;
  delaySec: number;
  hasKey(userId: UserId, provider: Provider): boolean;
};
