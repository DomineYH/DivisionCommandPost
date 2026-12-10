// 엔진 안쪽 자료. 이름과 단위는 데모(Demo/사단지휘소.html)와 같다: 오라클 대조가 필드 대 필드다.

export type Side = "attacker" | "defender";
export const SIDES: readonly Side[] = ["attacker", "defender"];
export type NationId = "rok" | "kpa" | "pva" | "ija";
export type MapId = "dabu" | "baek" | "hoeng";
export type UnitKind = "inf" | "art" | "mor" | "arm" | "rec" | "eng" | "at" | "hq";
export type Mobility = "foot" | "truck" | "horse" | "track";
export type Commander = "manual" | "builtin" | "external";

// 편제 항목. sa 대인·ha 대장갑·df 방어, vr 도로·vo 야지 속도(km/h), emp 방열(분), spot 관측·rng 사거리(칸)
export type UnitItem = {
  id: string; n: string; un: string; t: UnitKind; sz: string; cnt: number; men: number;
  sa: number; ha: number; df: number; arm: number; mv: Mobility; vr: number; vo: number;
  emp: number; spot: number; rng: number; fp: number; ammo: number; cost: number; max: number; d: string;
};
export type Nation = {
  key: NationId; name: string; force: string; era: string; div: string; regs: string[];
  night: number; supply: number; stealth: number; mtnf: number; nmove: number; hold: number;
  blurb: string; traits: string[]; items: UnitItem[]; ai: string[];
};
export type Climate = { hi: number; lo: number; wet: number; keep: number; heavy: number; fog: number; txt: string };
export type Scenario = { date: number[]; nf: number; nt: number; snow: boolean; pair: NationId[]; clim: Climate; hist: string };
export type WxKind = "clear" | "cloud" | "rain" | "storm" | "snow" | "fog";
export type WxDef = { n: string; spot: number; art: number };
export type Wx = { k: WxKind; temp: number; h: number };

export type Objective = { n: string; q: number; r: number; vp: number };
export type RawMap = {
  id: MapId; name: string; sub: string; date: string; lat: number; lon: number; cols: number; rows: number;
  zmin: number; zmax: number; el: number[]; ter: string; st: string; rd: string;
  roads: number[][][]; labels: { n: string; k: string; x: number; y: number; q: number; r: number; e: number }[];
  objs: Objective[]; towns: number[][];
};
export type EngineMap = RawMap & {
  n: number; elA: Int16Array; terA: Uint8Array; stA: Uint8Array; rdA: Uint8Array; townA: Uint8Array;
  cx: Int16Array; cz: Int16Array; nb: number[][]; objIdx: number[];
  los: Map<number, boolean>; // 순수 메모. 상태·해시에 넣지 않는다
};

// 공격의 toward는 명령한 진영이 아는 대상의 칸이다(D2). 사람·외부 AI의 명령은 바깥이 aim으로, 내장 AI의 명령(ai)은 엔진이 분마다 seen으로 고친다.
export type Order = { k: "move"; dest: number } | { k: "attack"; tid: number; since: number; on?: boolean; toward: number; ai: boolean };
export type Mission = { idx: number; delay: number; left: number; started: boolean; fpf: boolean; men: number; obs: boolean; hit: Record<number, number> };
export type Patrol = { idx: number; from: number; t0: number; eta: number };
// 접촉 장부 항목: 관측한 순간의 사본(O2). 식별(lv 2)이면 병과·대략 병력(ap, 명)·진지 여부(en: ent ≥ 2)·이동 여부도. 식별이 이어지는 동안 관측마다 새로 쓴다.
export type Mem = { idx: number; t: number; lv: number; br?: UnitKind; ap?: number; en?: boolean; mv?: boolean };
export type Ghost = { idx: number; t: number };

export type Unit = {
  n: number; // 1부터, 투입 순서. 데모의 u.id: 순회 순서와 내장 AI 주기 (minute + n) % 10
  id: string; side: Side; t: UnitItem; name: string; grp: string;
  q: number; r: number; idx: number;
  str: number; org: number; ent: number; ammo: number;
  nextIdx: number; prog: number; stepMin: number; path: number[]; order: Order | null; delay: number;
  emplaced: boolean; setupLeft: number; mission: Mission | null; cool: number; patrol: Patrol | null;
  auto: boolean; manual: boolean; alive: boolean; wait: number; post: number;
  firedAt: number; hitAt: number; fightAt: number; retreatAt: number; idUntil: number; revealUntil: number; fpfAt: number;
  lost: number; // 잃은 인원 누계(와해 가산 포함). 진영 손실과 같은 순간에 더한다
};

export type SideState = { nation: NationId; commander: Commander; lost: number; kills: number };

// 함수·클래스가 없는 순수 자료. structuredClone으로 저장점을 만든다.
export type State = {
  t: number; minute: number; rng: number; phase: "run" | "end";
  units: Unit[]; objOwner: Side[]; weather: Wx[]; wx: Wx; hour: number; night: boolean;
  sides: Record<Side, SideState>;
  // seen: 지금 포착 중인 적과 수준. mem: 그 접촉을 마지막으로 본 칸·시각·수준(연속 포착 동안만).
  // ghosts: 포착이 끊긴 자리. 90분이 지나거나 그 칸이 다시 시야에 들어올 때만 지운다(D1).
  seen: Record<Side, Map<number, number>>; mem: Record<Side, Map<number, Mem>>; ghosts: Record<Side, Ghost[]>;
  vis: Record<Side, Uint8Array>; aiTgt: Record<Side, Record<number, number>>;
};

export type AiReason =
  | "evade_artillery" | "advance_artillery" | "fire_on_ghost" | "evade_hq" | "evade_recon" | "advance_recon" | "patrol"
  | "break_off" | "withdraw" | "return_to_post" | "follow_infantry" | "attack_armor" | "attack_adjacent"
  | "retake_objective" | "go_to_objective";
// 내장 AI가 낸 명령. to는 이동·사격·정찰의 칸, 공격의 대상 n, 정지는 -1. 상태·난수에 영향이 없다.
export type AiOrder = { minute: number; n: number; reason: AiReason; kind: "move" | "attack" | "fire" | "patrol" | "stop"; to: number };

// 바깥에 알릴 사건(가짜 서버의 전투 사건). aiLog처럼 상태·해시·난수에 들지 않는다.
export type EngineEvent =
  | { k: "assault"; n: number; tid: number; idx: number } // 돌격 시작, idx는 교전 칸(돌격 순간 대상의 칸)
  | { k: "ambush"; n: number; tid: number; idx: number } // 보이지 않던 적과 조우
  | { k: "fire"; n: number; idx: number } // 효력사 첫 분
  | { k: "retreat"; n: number; idx: number } // 물러나 도착한 칸
  | { k: "capture"; obj: number; side: Side };
export type Game = State & { map: EngineMap; scn: Scenario; aiLog: AiOrder[]; log: EngineEvent[] };
