// 타입 수준 테스트: `npm run typecheck`가 검사한다. 금지가 풀리면 `@ts-expect-error`가 "unused"로 실패한다.
import { expect, test } from "vitest";
import type {
  BattleEvent,
  Ghost,
  ContactId,
  EnemyContact,
  GameApi,
  Hex,
  UnidentifiedContact,
  UnitId,
} from "@/api/types";

const hex: Hex = { q: 3, r: 4 };
const contactId = "c1" as ContactId;
const unitId = "u1" as UnitId;

// 변수를 거쳐 넘기면 여분 속성 검사가 꺼진다. 그래도 막혀야 한다.
const unidentified = { level: "unidentified" as const, contactId, hex };
const withBranch = { ...unidentified, branch: "inf" as const };
const withStrength = { ...unidentified, strengthApprox: 300 };
const withName = { ...unidentified, name: "제1대대" };
const withUnitId = { ...unidentified, unitId };
const ghost = { hex, lastSeenAt: 30 };
const ghostWithContact = { ...ghost, contactId };
const ghostWithLevel = { ...ghost, level: "identified" as const };

test("forbidden fields do not compile into unidentified contacts or ghosts", () => {
  const ok: UnidentifiedContact = unidentified;
  const okUnion: EnemyContact = unidentified;
  const okGhost: Ghost = ghost;

  // @ts-expect-error 미식별 적에 병과 없음
  const a: UnidentifiedContact = withBranch;
  // @ts-expect-error 미식별 적에 대략 병력 없음
  const b: EnemyContact = withStrength;
  // @ts-expect-error 미식별 적에 이름 없음
  const c: UnidentifiedContact = withName;
  // @ts-expect-error 미식별 적에 내부 부대 id 없음
  const d: EnemyContact = withUnitId;
  // @ts-expect-error 잔상에 접촉 번호 없음
  const e: Ghost = ghostWithContact;
  // @ts-expect-error 잔상에 포착 수준 없음
  const f: Ghost = ghostWithLevel;

  expect([ok, okUnion, okGhost, a, b, c, d, e, f]).toHaveLength(9);
});

test("an enemy retreat event carries no unit id", () => {
  const mine: BattleEvent = { seq: 1, at: 5, kind: "retreat", hex, who: "mine", unitId };
  const enemyRetreat = { seq: 2, at: 5, kind: "retreat" as const, hex, who: "enemy" as const, unitId };
  // @ts-expect-error 적 후퇴 사건에 부대 id 없음
  const leaked: BattleEvent = enemyRetreat;
  expect([mine, leaked]).toHaveLength(2);
});

test("a UnitId cannot stand in for a ContactId", () => {
  const target: ContactId = contactId;
  // @ts-expect-error 내부 부대 id를 공격 대상 자리에 넣을 수 없다
  const wrong: ContactId = unitId;
  expect([target, wrong]).toHaveLength(2);
});

test("notify callbacks take no argument", () => {
  type Cb = Parameters<GameApi["onNotify"]>[1];
  const ok: Cb = () => {};
  // @ts-expect-error 알림에는 내용이 없다
  const withArg: Cb = (state: unknown) => state;
  expect([ok, withArg]).toHaveLength(2);
});

// 응답 타입 어디에도 키 값을 담을 자리가 없다 (#28, #29, PRD 12장).
type DeepKeys<T> = T extends readonly (infer E)[]
  ? DeepKeys<E>
  : T extends object
    ? { [K in keyof T]-?: K | DeepKeys<T[K]> }[keyof T]
    : never;
type Responses = { [M in keyof GameApi]: Awaited<ReturnType<GameApi[M]>> }[keyof GameApi];
type KeyLike = `${string}${"key" | "Key" | "secret" | "Secret"}${string}`;
type KeyFields = Extract<DeepKeys<Responses>, KeyLike>;

test("no response type has a field for a key value", () => {
  const none: [KeyFields] extends [never] ? true : KeyFields = true;
  expect(none).toBe(true);
});
