# 계획 WO-wf24-plan-r1 — 「M1: 데모 규칙 엔진을 인터페이스 뒤로 옮기기」(#24)

- task_id: wf-24 · role: planner · input_version: m1/integration@289be64 · 작성일 2026-12-10
- 웹 브라우저 역사·군사 교육 게임(육각 격자 워게임 웹앱)의 규칙 엔진 이식 설계다. 군사 용어는 게임 규칙과 역사 고증 자료다.
- 표기: `[Demo:N]`은 `Demo/사단지휘소.html`의 줄, `[EO]`는 `research/demo-rules:.routing/evidence/EO-wf2-R1-r2.json`. 근거 없는 판단에는 measured / inferred / guess를 붙였다.
- 저장소는 고치지 않았다. 실험은 `/tmp/claude-1000/s/870232755864/scratchpad/harness/`(저장소 밖)에서만 했다.

## 0. 요약

1. **엔진은 `src/engine/**`의 순수 TypeScript**이고, 데모의 함수 구조와 식의 계산 순서를 그대로 옮긴다(기계적 이식). `src/api/fake/engineSim.ts` 어댑터가 `BattleSim`을 구현한다.
2. **대조는 살아 있는 오라클**로 한다. 테스트가 `Demo/사단지휘소.html`의 엔진 블록을 `node:vm`으로 직접 돌리고, 이식 엔진과 매 게임 분의 전체 상태를 값 그대로 비교한다. 결정으로 달라지는 규칙은 오라클에 같은 변경을 "결정 패치"로 걸어 계속 일치를 본다. 패치 목록이 곧 "다른 점은 결정으로 설명된다"의 기록이다.
3. **측정한 것**(4.1): 데모 난수는 시드를 받는다. 엔진 블록은 DOM·`Math.random`·현재 시각 없이 node에서 돈다. 같은 시드로 두 번 돌리면 최종 상태가 같다. 36시간 한 판에 16초가 걸리고 그 80%가 시야 계산이다.
4. **수 표현은 데모의 실수 연산 그대로** 둔다. 고정소수점 전환은 M2의 일로 남긴다(권장, 질문 H5). 초월함수는 `num.ts` 한 파일에 가둔다.
5. **리플레이**: `Replay`에 엔진 입력 기록 `inputs`를 더하고(추가만), 재생기는 `GameApi` 밖의 `openReplay()`로 `@/api`에서 내놓는다.
6. **구현자 1명, 지시서 3개 순차**: ① 오라클과 패리티 이식 → ② 결정 반영 → ③ 가짜 서버에 붙이기. ①은 앱 동작을 바꾸지 않는다.
7. 사용자에게 물을 것 4건, host에게 물을 것 11건이 끝에 있다. 가장 큰 것은 무작위 생성 지형을 이 이슈에 넣을지(H1)와 카탈로그 교체 범위(H2)다.

---

## 1. design_note

### 1.1 data_shape

**엔진 안쪽 상태**는 데모와 같은 이름·같은 단위로 둔다. 오라클 대조가 필드별 비교이기 때문이다.

```ts
// src/engine/types.ts (요지)
type Side = "attacker" | "defender";   // 데모의 B/R + role을 하나로. 순회 순서는 늘 attacker → defender
type Idx = number;                     // 칸 번호 r * cols + q (BattleMap과 같은 규약)
type Unit = {
  n: number;        // 1부터. 데모의 u.id 자리: 순회 순서와 내장 AI 주기 (minute + n) % 10
  id: string;       // 바깥이 준 id(가짜 서버의 UnitId 문자열). 엔진은 뜻을 두지 않는다
  side: Side; t: UnitItem; name: string; grp: string; idx: Idx;
  str: number; org: number; ent: number; ammo: number;        // 실수(데모 그대로)
  nextIdx: Idx; prog: number; stepMin: number; path: Idx[]; delay: number;
  order: null | { k: "move"; dest: Idx } | { k: "attack"; tid: number; toward: Idx; since: number; on?: true; ai: boolean };
  emplaced: boolean; setupLeft: number; mission: Mission | null; cool: number; patrol: Patrol | null;
  auto: boolean; manual: boolean; alive: boolean; wait: number; post: Idx;
  firedAt: number; hitAt: number; fightAt: number; retreatAt: number; idUntil: number; revealUntil: number; fpfAt: number;
  lost: number;     // 새 필드: 이 부대가 잃은 인원 누계(와해 가산 포함). 점수의 "본 손실"용
};
type State = {      // 함수·클래스·클로저가 없는 순수 자료. structuredClone으로 저장점을 만든다
  minute: number; rng: number /* mulberry32의 a */; phase: "run" | "end";
  units: Unit[]; objOwner: Side[]; weather: Wx[]; wx: Wx; night: boolean;
  sides: Record<Side, { nation: NationId; commander: "manual" | "builtin" | "external"; lost: number; kills: number }>;
  seen: Record<Side, Map<number, 1 | 2>>; mem: Record<Side, Map<number, Mem>>; ghosts: Record<Side, { idx: Idx; t: number }[]>;
  vis: Record<Side, Uint8Array>; aiTgt: Record<Side, Record<number, Idx>>;
};
```

**엔진의 공개 면** (`src/engine/index.ts` 하나로만 내보낸다)

```ts
createBattle(setup: BattleSetup): Battle     // 데모의 newGame + addForce(배치된 부대) + start
interface Battle {
  readonly minute: number;
  step(): EngineEvent[];                      // 게임 1분 = 이동 0.25분 × 4 → 분 처리(데모 advance(g, 1)과 같은 순서)
  check(side, unitId, order): Reject | null;  // 상태·난수를 건드리지 않는다
  apply(side, unitId, order): Reject | null;
  aim(unitId, toward: Idx | null): boolean;   // 바뀌었으면 true
  setCommander(side, mode: "manual" | "builtin" | "external"): void;
  setManual(unitId, on: boolean): void;
  snapshot(): Snapshot;                       // 읽기 전용 사본: 부대, seen, vis, 목표, 손실, 날씨·밤낮
  takeAiOrders(): AiOrder[];                  // 지난 step에 내장 AI가 낸 명령과 사유 코드
  ended(): "time" | "annihilation" | null;
  hash(): string; save(): State; restore(s: State): void;
}
// 전투 밖 도우미: NATIONS, MAPS, SCENARIOS, buildRoster, aiPick, zone, canPlace, autoDeploy, RULE_VERSION, DATA_VERSION
```

**`BattleSim` 쪽 변화** (`src/api/fake/sim.ts`, 가짜 서버 안쪽 seam — 추가만)

| 타입 | 더하는 것 | 이유 |
| --- | --- | --- |
| `SimUnit` | `lost: number`, `manual: boolean` | 점수의 본 손실(2장 D3), 수동 지정의 소유자를 엔진 하나로(1.2) |
| `Truth` | `env: { weather: Weather; night: boolean; sunsetAt: GameMinute }` | 지금은 `battle.ts`가 맑음·24℃·13시간 뒤 일몰로 고정해 낸다 [battle.ts:23, 261–263] |
| `BattleSim` | `setCommander`, `setManual`, `aiOrders()`, `inputs()`, `hash()` | 지휘 방식(D5), AI 기록(6장), 리플레이(5장) |

어댑터가 하는 환산: 인원 = `round(men × str / 100)`, 사기 = `round(org)`, 탄약 = `floor(ammo)`, 진지 = `floor(ent)`, 와해 부대의 병력 0, `retreating` = 후퇴 뒤 15분 [Demo:809]. `Truth.seen`에서 와해된 부대는 뺀다(엔진의 seen은 그 분의 교전 전에 계산된 값이다 [Demo:711–713]).

**계약(`src/api/types.ts`) 추가분** — 모두 추가이고 기존 필드는 그대로다.

| 추가 | 내용 | 확정 여부 |
| --- | --- | --- |
| `Replay.duration`, `Replay.inputs`, `ReplayInput` | 5장 | 이 계획의 제안 |
| `ReplayView`, `ReplayFrame`, `ReplayPlayer` | 5장 | 이 계획의 제안 |
| `UnitType.units`(구매 1회당 부대 수) | 연대 1개 = 대대 3개 [Demo:200, 367–378] | 질문 H2 |
| `BattleEvent`의 종류 추가 | 와해, 정찰대 보고 | 질문 H7. 기본은 추가하지 않는다 |

**수와 결정론의 규칙**

- 난수: 데모의 `mulberry32`를 그대로 옮긴다 [Demo:180]. 열은 하나이고 호출 순서가 데모와 같아야 한다. 상태는 정수 하나(`State.rng`)라 해시와 저장점에 들어간다. 데모는 `opt.seed || 12345`라 시드 0이 12345가 된다 [Demo:343]. 그대로 옮긴다.
- 시간: 정수 분. 분 안의 이동만 0.25분 네 번으로 나눈다 [Demo:717–719]. 0.25는 이진수로 정확하다.
- 실수: IEEE 배정밀도의 사칙과 `floor/round/ceil/min/max/abs/imul`만 쓴다. 식의 결합 순서를 바꾸지 않는다.
- 초월함수: 규칙 코어(174~875줄)에는 `Math.pow` 세 곳(돌격 둘, 접촉 교전 하나 [Demo:578–579, 590])과 `Math.cos` 한 곳(날씨 [Demo:290])뿐이다(measured, grep). `src/engine/num.ts`에만 두고 다른 파일에서는 lint로 막는다. 날씨의 일교차 곡선은 시각이 여덟 가지뿐이라 데모 식으로 뽑은 상수 표로 바꿀 수 있다(inferred). 그러면 실행 중 초월함수는 `pow(r, ±0.9)` 하나만 남는다.
- 브라우저가 다르면 `Math.pow`의 마지막 자리가 다를 수 있다(inferred: 명세가 구현 근사를 허용한다). M1에서는 엔진·가짜 서버·리플레이가 한 탭 안에서 돌므로 영향이 없다. 기기 간 일치는 M2 코어의 목표다 [PRD 12장 결정론].
- 순회: 부대는 `n` 순서, `seen`·`mem`은 넣은 순서를 지키는 `Map`(데모와 같다 [Demo:469–470, 764, 772]).
- 해시: 정준 문자열(분, 난수 상태, 목표 소유, 진영 손실, 부대 필드 전부, seen·mem·ghosts)에 순수 TS 해시(FNV-1a 계열). 수는 `String(x)`로 적는다(명세상 최단 왕복 표기라 구현마다 같다). `node:crypto`는 쓰지 않는다.

### 1.2 state_owners

| 상태 | 단 하나의 소유자 | 다른 곳이 하는 일 |
| --- | --- | --- |
| 전투 진실: 부대, 목표 소유, 손실, 날씨·밤낮, 난수 상태, 진영별 `seen`·`mem`·`ghosts`·`vis`, 내장 AI 안쪽 상태(`wait`, `aiTgt`, `post`) | 전투마다 하나인 `Battle`(엔진) | 고치는 길은 `step/apply/aim/setCommander/setManual`뿐. 가짜 서버는 `truth()`를 읽기만 한다 |
| 수동 지정 | 엔진의 `Unit.manual` | `SideState.manual`(지금의 사본 [model.ts])을 지우고 `SimUnit.manual`을 읽는다. 사본 둘을 맞추는 코드를 두지 않는다 |
| 지휘 방식 설정(외부 AI의 제공사·구간·상한 포함) | `Match.sides[side].setup` (그대로) | 엔진의 `commander`는 파생값이다. 내려보내는 곳은 `commander.ts`의 함수 하나 |
| 엔진 입력 기록 | `EngineSim`(어댑터) | 변이 호출이 모두 어댑터를 지나며 적힌다. `battle.ts`가 따로 적지 않는다 |
| 사람에게 보이는 접촉 장부·잔상·사건열·본 손실 | `fog.ts`의 `FogState` (그대로) | — |
| 외부 AI 구간 시계, 호출·토큰·대체 횟수, AI 명령 기록 | `Match.sides[side].ai` (새 필드, `commander.ts`) | `sync`의 `command.usage`와 `aiLog()`가 읽는다 |
| 배속·일시정지·지연·대기 명령 | `Match.pace`, `FakeServer`, `Match.queue` (그대로) | 엔진에는 배속 개념이 없다 |
| 부대 카탈로그, 전장, 시나리오(날짜·기후) | `src/engine/data/**` | `fake/data.ts`는 `Catalog`·`BattleMap` 모양으로 바꾸기만 한다. 수치 사본을 두지 않는다 |
| 시야선 캐시 | 전장 객체(`EngineMap.los`) | 순수 메모. 상태·해시에 넣지 않는다 |

### 1.3 boundary

```
src/engine/              DOM·현재 시각·Math.random 없음. 폴더 안에서는 상대 경로 import만
  index.ts               공개 면
  types.ts rng.ts num.ts hex.ts(거리·시야선·이웃)
  data/nations.ts  data/scenarios.ts  data/maps/{dabu,baek,hoeng}.json(생성물)  data/maps.ts
  battle.ts              createBattle, step(분 처리 순서), 종료, 점수 합계, hash, save/restore
  weather.ts vision.ts move.ts orders.ts combat.ts support.ts ai.ts deploy.ts   (3장의 표)
  testkit/demo.ts        테스트 전용: 데모 HTML 오라클, 결정 패치, 상태 추적
src/api/fake/
  engineSim.ts           EngineSim implements BattleSim: 환산, truth 메모, 입력 기록
  commander.ts           지휘 방식 → 엔진, 가짜 외부 AI, 구간 대체, AI 기록
  replayPlayer.ts        재생기 구현(엔진 + fog.ts)
  scripted.ts            ScriptedSim과 각본(테스트 대역으로만, 7장)
src/api/replay.ts        openReplay(): 구현을 고르는 접근자(getGameApi와 같은 꼴)
scripts/extract-demo-data.mjs   데모 HTML에서 전장 칸 자료·편제표를 뽑는 일회용 스크립트(출처 보존)
```

**import 규칙** (`eslint.config.mjs`, `src/api/boundary.test.ts`에 사례 추가)

| 규칙 | 방법 |
| --- | --- |
| 화면(`app/**`, `src/components/**`, 그 밖의 `src/api` 밖 전부)은 엔진을 import하지 못한다 | 지금 블록의 `no-restricted-imports` 패턴에 `@/engine`, `@/engine/**`, `**/engine`, `**/engine/**`를 더한다 [eslint.config.mjs] |
| 엔진을 import하는 곳은 `src/api/fake/**`뿐 | 위 블록이 `src/api/**`를 예외로 둔다. `src/api/index.ts`·`replay.ts`는 fake만 본다(검토에서 확인) |
| 엔진은 `@/api`, React, Next, PixiJS, `node:*`를 import하지 못한다 | `src/engine/**` 전용 블록. 별칭 `@/*` 전체를 막아 상대 경로만 남긴다. `testkit/**`와 `*.test.ts`만 `node:*` 허용 |
| 엔진은 DOM·현재 시각·무작위를 쓰지 못한다 | 같은 블록의 `no-restricted-globals`(`window`, `document`, `Date`, `performance`, `localStorage`, `setTimeout`, `console` 등)와 `no-restricted-properties`(`Math.random`, `Math.pow`, `Math.sin`, `Math.cos`, `Math.exp`, `Math.log`, `Math.sqrt`, `Math.hypot`, `Math.atan`). `num.ts`만 `Math.pow` 허용 |

주의: flat config에서 같은 규칙을 뒤 블록이 다시 정하면 옵션이 합쳐지지 않고 **바뀐다**(inferred, ESLint 동작). 엔진 블록이 가짜 서버 금지를 잃지 않도록 `@/*` 전체 금지로 덮는다. 경계 테스트에 "엔진 파일이 `@/api/fake/sim`을 import하면 오류" 사례를 넣어 확인한다.

### 1.4 candidates

**(가) 엔진을 `BattleSim` 자리에 어떻게 붙이나**

| 후보 | 장점 | 걸리는 점 | 판정 |
| --- | --- | --- | --- |
| A. 순수 엔진 + 어댑터 `EngineSim` | 엔진이 걷어낼 코드(fake)와 화면 계약에 기대지 않는다. 안쪽 표현을 데모와 같게 둘 수 있어 오라클 비교가 필드 대 필드다. M2의 WASM 코어도 같은 어댑터 자리에 들어간다 | 환산 파일 하나(guess 150줄) | **채택** |
| B. 엔진이 `BattleSim`을 직접 구현(인터페이스를 엔진 폴더로 옮김) | 파일이 하나 적다 | `Truth`·`SimUnit`·`aim`은 `fog.ts`의 필요로 정해진 모양이다(정수 인원, 접촉 장부용 목표 칸). 엔진이 그 모양을 직접 내면 엔진이 가짜 서버 사정에 묶이고, 데모와 다른 안쪽 표현 때문에 대조가 약해진다 | 기각 |
| C. 데모 JS를 그대로 떼어 감싼다 | 코드가 가장 적다. 엔진 블록은 이미 DOM 없이 node에서 돈다(measured, [Demo:175]의 주석도 그렇게 적혀 있다) | 이슈가 TypeScript 모듈을 요구한다. 결정이 엔진 안쪽(잔상, 추격, 지휘 방식, AI 사유)을 고치는데, 한 줄에 수백 자씩 눌러 쓴 타입 없는 코드를 손대야 한다. M2 Rust 이식의 읽을거리가 못 된다 | 기각. 단 **오라클로는 그대로 쓴다** |

**(나) 수 표현**

| 후보 | 판정 |
| --- | --- |
| N1. 데모의 실수 연산을 계산 순서까지 그대로 | **채택.** testing_mode가 preserve_behavior이고, 오라클과 값이 완전히 같아야 "다른 점은 결정뿐"을 증명할 수 있다 |
| N2. 지금 정수·고정소수점으로 바꾼다 | 기각(M2로). 데모와 수치가 달라져 수용 기준 2의 대조를 결정으로 설명할 수 없게 된다. M1 엔진은 M2에서 걷어낸다 [PRD 13장 "M1의 가짜 데이터와 데모 엔진은 M2와 M3에서 모두 걷어낸다"]. 고정소수점의 자릿수와 반올림은 M2에서 조사 수치와 함께 정할 일이다 [#14 "규칙 코어 원칙"은 Rust 코어에 대한 것, "M1의 엔진"은 데모 엔진(JS)] |
| N3. 실수를 두되 분마다 상태를 양자화 | 기각. 데모와도 어긋나고 M2에도 그대로 못 쓴다 |

M2 이식을 쉽게 하는 쪽은 N2가 아니라 구조다: 순수 자료 상태, 난수 한 곳, 초월함수 한 파일, 규칙 영역별 파일, 분 처리 순서를 한 함수에 적기.

**(다) 데모와의 대조**

| 후보 | 판정 |
| --- | --- |
| V1. 테스트가 데모 HTML을 `node:vm`으로 돌리는 오라클 + 결정 패치 | **채택.** 4장 |
| V2. 데모에서 뽑은 기대값 JSON을 저장소에 둔다 | 보조로만. 결정이 하나 바뀔 때마다 다시 뽑아야 하고, 무엇 때문에 달라졌는지 말해 주지 못한다 |
| V3. Playwright로 데모 화면을 몬다 | 기각. 화면은 프레임 간격으로 `dt`를 정하고 시드를 `Math.random`으로 뽑는다 [Demo:1079, 1088–1092]. 같은 조작도 결과가 달라진다 |

리플레이 재생기 후보는 5장, `ScriptedSim` 후보는 7장에 있다.

### 1.5 decomposition

**구현자 한 명, 지시서 셋을 차례로.** 나누지 않는 이유는 공유 가변 상태다. 규칙 파일 전부가 같은 `Unit` 필드를 읽고 쓰며, 파일을 넘나드는 난수 호출 순서 자체가 대조 대상이다. 둘이 나눠 짜면 `Unit` 타입과 분 처리 순서에서 부딪친다.

| 지시서 | 내용 | testing_mode | 끝났을 때 |
| --- | --- | --- | --- |
| ① 오라클과 패리티 이식 (S0~S7, 3장) | lint 경계, 오라클 하네스, 자료 추출, 규칙 전부를 데모 그대로 | preserve_behavior: 규칙마다 오라클 대조 테스트를 먼저 쓰고(실패) 옮긴다 | 이식 엔진 = 패치 없는 데모(불일치 0). 앱은 엔진을 아직 import하지 않으므로 동작 변화 없음 |
| — host 확인 A | 패리티 증거(전장 × 시드 × 분, 첫 불일치 없음) | | |
| ② 결정 반영 (D1~D5, 2장) | 결정마다 엔진 변경 + 오라클 결정 패치 + 결정 테스트 | 결정 근거로 바뀐 기대값 | 이식 엔진 = 결정 패치한 데모(불일치 0) |
| ③ 가짜 서버에 붙이기 (A1~A8) | 아래 | 새 동작은 test_first, 기존 안개·지연 테스트는 보존 | 수용 기준 네 개 |
| — host 확인 B | ③의 첫 커밋인 계약 추가분(`types.ts`) | | |

지시서 ③의 단계:

| 단계 | 내용 |
| --- | --- |
| A1 | `types.ts` 추가분(5장, H2). 따로 커밋해 host가 본다 |
| A2 | `fake/data.ts`: 가짜 수치를 지우고 엔진 자료에서 `Catalog`·`BattleMap`을 만든다. typeId는 `${진영}-${항목}`(예: `rok-reg`). 리그전 표준 편성은 `aiPick(진영, 100)` |
| A3 | `engineSim.ts`: 환산, `truth()` 메모(변이 때만 무효화), 입력 기록, 사건 환산(돌격 시작·매복 → `engagement`, 효력사 첫 분 → `shelling`, 후퇴 → `retreat`, 점령 → `objective`. 분마다 내지 않는다) |
| A4 | `rooms.ts`: 편성 → 부대는 `buildRoster`(연대 = 대대 3개, 본부 자동, 이름·소속은 데모 규칙 [Demo:367–378]), 보병연대 1개 이상 검증, 배치 구역은 엔진의 `zone`·`canPlace`(공격측 0~3행, 방어측 7~29행 [Demo:359, 391]), 시간 초과와 빠진 부대는 `autoDeploy`(#10 결정 7). 1인 대전 상대 편성은 `aiPick` [Demo:1080] |
| A5 | `battle.ts`·`fog.ts`: `Truth.env`로 날씨·밤낮, `recordLosses`를 `lost` 기준으로, `manual`을 `SimUnit`에서 |
| A6 | `commander.ts`(6장): 지휘 방식, 가짜 외부 AI, 구간 대체, `aiLog()`, `usage` |
| A7 | 리플레이: `Replay.inputs`·`duration`, `replayPlayer.ts`, `openReplay()` |
| A8 | 안개·누설 테스트 이전(7장), 성능 측정(4.4), 대조 기록 작성(4.3의 양식) |

분량(guess): 엔진 약 1,100줄(데모는 눌러 쓴 700줄), 자료 250줄 + 생성 JSON 셋(각 12 KB 안팎), 오라클과 대조 테스트 350줄, 어댑터·commander·재생기 450줄, 테스트 이전 300줄. 300줄을 넘는 파일이 나오면 `ai.ts`(전략 배정 / 전술 판단)와 `combat.ts`(판정식 / 분 처리)가 나눌 자리다.

---

## 2. 데모와 다르게 할 것 — 규칙마다 어디서 어떻게

| # | 결정과 근거 | 데모 | 어디서 | 어떻게 | 오라클 |
| --- | --- | --- | --- | --- | --- |
| D1 | **잔상**: 90분 경과와 그 칸이 다시 시야에 들어옴으로만 지운다. 보지 못한 와해·재포착으로는 지우지 않는다 [#23 댓글, wf23-host-decisions Q2: "#24에도 적용"] | `mem`이 적 부대 id로 묶여 있고, 와해되면 보지 못했어도 지운다. 재포착하면 옛 기록을 덮는다 [Demo:469–471] | 사람에게 보이는 잔상은 `fog.ts`가 이미 한다 [fog.ts:68–69]. 내장 AI가 읽는 잔상이 `engine/vision.ts`에 남아 있다 | `mem`은 지금 이어서 포착 중인 접촉만 든다. 포착이 끊긴 분에 `ghosts`(칸과 시각뿐인 목록)로 옮긴다. 내장 AI의 무관측 사격 [Demo:764]과 정찰대 목표 [Demo:772]는 `ghosts`를 읽는다 | 패치 D1(약 10줄) |
| D2 | **공격 추격과 명령 검증은 진영 지식만** [#23 완료 댓글, leaks.test.ts F-1·F-2] | 분마다 대상의 실제 생사와 위치를 읽는다. 죽었으면 보지 못했어도 그만두고, 5분마다 실제 위치로 길을 다시 찾는다 [Demo:594–600] | `engine/combat.ts`, `orders.ts`. 대상 풀기는 `battle.ts`의 장부 그대로 [battle.ts:104–109] | 공격 명령은 `{ 대상, toward }`다. 대상의 실제 위치·생사는 **붙어 있을 때(거리 1 이하)만** 읽는다(붙은 적은 늘 식별된다 [Demo:604]). 그 밖에는 `toward`로만 간다. 사람·외부 AI의 명령은 바깥의 `aim`이 장부로 고친다 [battle.ts:34–46]. 내장 AI의 명령은 엔진이 분마다 자기 진영 `seen`으로 고친다. 놓치면 마지막 칸까지 가는 이동이 된다. `check`는 자기 부대·병과·경로·사거리·탄약·방열·정찰대만 본다 | 패치 D2(약 12줄, `WG.aim` 추가 포함) |
| D2b | 같은 원칙의 연장: **후퇴 방향을 보이지 않는 적으로 정하지 않는다** — 이슈 목록에 없던 곳이라 질문 U3 | 후퇴 칸 점수에 모든 적의 거리를 쓴다 [Demo:563–567]. 아군이 물러나는 방향으로 미포착 적의 자리가 샌다 | `engine/combat.ts` | 점수 계산은 `seen`에 있는 적만. 칸을 차지했는지는 실제로 본다 | 패치 D2b(1줄) |
| D3 | **전투 중 점수의 적 손실은 본 것만**, 정확한 값은 종료 결과에서 [#23 완료 댓글 Q-2] | 점수는 늘 실제 손실 [Demo:720–727] | `fog.ts`가 이미 한다 [fog.ts:105–111, 193–198] | 엔진이 부대별 `lost`를 낸다. 와해 때 잔여 인원의 50%를 더하는 데모 규칙 [Demo:525–526]이 병력 감소분과 맞지 않으므로, `recordLosses`가 병력 차 대신 `lost` 증가분을 센다. 종료 결과는 엔진의 진영 합계 | 엔진 밖 |
| D4 | **배치 단계에 상대 정보 없음** [#10, 이슈 #24] | 공격측 배치 중 `updateVision`이 돌아 방어 부대가 보인다 [Demo:1081] | `rooms.ts`(이미 자기 부대만 낸다) | 엔진은 양측 배치가 끝난 뒤에 만든다. `autoDeploy`는 지도·목표·자기 부대만 읽는다(measured: [Demo:400–446]에 적·시야·난수 참조 0건). 배치 중 시야 계산은 옮기지 않는다 | 해당 없음 |
| D5 | **양 진영 모두 지휘 방식을 고른다** [#10, AI-1] | 적 진영은 내장 AI 고정(`human: false`), 아군만 고른다 [Demo:346, 712, 802] | `engine/battle.ts`, `ai.ts` | 진영마다 `commander`. 내장 AI는 `builtin`인 진영에서만 돌고(전략 배정 30분, 부대별 전술 판단 10분), 수동 지정 부대는 뺀다. 자동 사격은 진영이 수동이 아니고 부대가 수동 지정이 아닐 때 켠다(데모 규칙 [Demo:703, 804, 807]) | 하네스 설정(`human` 값)으로 충분 |
| D6 | **외부 AI가 늦거나 실패하면 그 구간만 내장 AI** [#16, AI-5] | 기다리는 동안 시간을 멈추고, 오류면 내장으로 영구 전환 [Demo:1092, 1420–1425] | `fake/commander.ts` | 6장 | 엔진 밖 |
| D7 | **대전은 배속 고정(×1·×2·×5), 일시정지 없음. ×10과 일시정지는 1인 대전** [#10] | 언제든 바꾸고 멈춘다. 창을 열면 자동으로 멈춘다 [Demo:1114–1117] | `battle.ts`, `rooms.ts`(이미 있다: `pace.fixed`, `forbidden`, ×10은 `solo`만 [battle.ts:194–195]) | 엔진에는 배속이 없다(`step` = 1분). 추가 작업 없음. 기존 테스트 유지 | 엔진 밖 |
| D8 | **문구는 용어집을 따르고 코드에서 분리** | 엔진이 한국어 문장을 만든다(`logit`, 조사 붙이기 [Demo:520–521]) | 엔진 | 문장을 만들지 않는다. 구조화된 사건과 사유 코드만 낸다. 부대·전장 이름은 자료다 | 문장은 대조 대상이 아님 |

**데모 그대로 둘 것이 놓이는 자리**: 점수 합계와 종료 조건은 엔진 [Demo:714–715, 720–727], 판정 다섯 단계는 `fog.ts` `matchResult`(이미 같은 경계값 [fog.ts:209–211]), 공격측 1.3배는 `battle.ts` `creditsFor` [battle.ts:218], 방어측 진지 3은 `createBattle` [Demo:703], 탄약 보급·이동·야간·도하·대인/대장갑은 규칙 파일 그대로.

**결정 목록에 없지만 옮기면서 사라지는 누설**: 데모는 와해를 상대 진영 기록에 늘 적는다 [Demo:526]. 엔진은 문장을 만들지 않고 사건은 `fog.ts`가 시야로 고르므로 옮겨지지 않는다.

**남는 차이(받아들일지 물음)**: 엔진의 `seen`은 분마다 새롭고 장부는 현실 2L초마다 바뀐다. 아군의 경로(본 적을 피해 간다 [Demo:506])와 사격 지연(관측 3분 / 무관측 6분 [Demo:544])이 장부보다 최대 2L초 먼저 반응할 수 있다. 그 진영이 실제로 관측한 정보라 BT-3 위반은 아니라고 본다(inferred). 질문 H4.

---

## 3. 이식 범위와 순서

지시서 ①의 단계다. 줄 번호는 데모의 함수 정의 줄이다(measured, grep).

| 단계 | 데모 함수 [줄] | 옮길 곳 | 이 단계의 대조 |
| --- | --- | --- | --- |
| S0 | — | lint 경계, `boundary.test.ts` 사례 | 금지 import·전역이 오류로 잡힌다 |
| S1 | `WG.NATIONS`·코드표 [188–267], `WG.SCN` [271–280], `WX` [282–285], `window.WG_MAPS` [169–173] | `testkit/demo.ts`, `scripts/extract-demo-data.mjs`, `data/**` | 뽑은 자료가 오라클의 `WG.NATIONS`·`WG_MAPS`·`SCN`과 같다. 전장은 칸 자료(`el`, `ter`, `st`, `rd`, `towns`, `objs`, `roads`)만 뽑고 픽셀 고도(`hm`, 전장당 225 KB)와 수면 마스크는 뺀다 [EO "내장_전장_3곳_출처_및_내장"] |
| S2 | `mulberry32` 180, `clamp` 181, `genWeather` 287, `prepMap` 306, `dist` 321, `los` 323, `newGame` 342, `setEnv` 356, `zone` 359, `addForce` 367, `men` 383, `moving` 384, `setIdx` 386, `passable` 388 | `rng`, `num`, `hex`, `weather`, `battle`, `deploy` | 날씨 13구간, 거리·시야선(무작위 칸 쌍), 부대 목록 |
| S3 | `baseRange` 447, `conceal` 449, `expose` 450, `updateVision` 451, `spotNow` 475 | `vision.ts` | 배치만 한 상태의 양측 `seen`·`vis`·`mem` |
| S4 | `hexMinutes` 481, `hpush`·`hpop` 501–502, `startOf` 503, `pathTo` 504, `eta` 517, `capture` 524, `hurt` 525, `kill` 526, `foesAdj` 527, `beginMove` 530, `orderMove` 531, `orderStop` 538, `moveUnits` 670, `advance` 717 | `move.ts`, `orders.ts` | 양측 수동, 이동 명령 각본(도로·산악·도하·야간·매복) |
| S5 | `canAssault` 535, `planAttack` 536, `orderAttack` 537, `eff` 549, `estimate` 550, `retreat` 562, `seize` 572, `assault` 573, `skirmish` 590, `combatTick` 591 | `combat.ts` | 양측 수동, 공격 명령 각본 |
| S6 | `hexObserved` 539, `fireCheck` 540, `orderFire` 544, `patrolRange` 545, `orderPatrol` 546, `pickTarget` 610, `artyTick` 620, `patrolTick` 647, `recoverTick` 657, `start` 701, `minuteTick` 708, `score` 720 | `support.ts`, `battle.ts` | 사격·정찰대 명령 각본, 종료와 점수 |
| S7 | `aiPick` 361, `pickCost` 366, `place`·`unplace`·`canPlace` 389–391, `nearestValid` 392, `ix` 397, `autoDeploy` 400, `knownEnemies` 730, `freeNear` 731, `aiAssign` 737, `goTo` 750, `fallBack` 754, `aiThink` 755, `setControl` 802, `setManual` 807, `unitStatus` 808 | `deploy.ts`, `ai.ts` | 내장 AI 대 내장 AI 전 구간(4.3의 표) |

- 양측 수동 전투는 데모에서 `g.sides.R.human = true`로 만든다(하네스 설정이고 패치가 아니다, [Demo:712]의 조건).
- 난수열이 하나라, 규칙이 다 들어오기 전에는 "그 단계까지의 규칙만 쓰는 각본"으로만 대조할 수 있다. 전 구간 대조는 S7에서 처음 통과한다.
- 오라클의 진영 순회는 늘 B → R이다 [Demo:453, 659, 712]. 엔진은 공격측 → 방어측이므로 대조는 데모를 `role: 'atk'`(B가 공격측)로만 돌린다. 플레이어가 방어측인 데모 판은 직접 대조하지 않는다(규칙은 같고 순회 순서만 다르다, inferred).

**내장 AI에 더하는 것**: 판단 지점마다 사유 코드(예: 근접한 적을 피해 후방으로, 유리한 인접 적 공격, 빼앗긴 목표 탈환, 원위치 복귀, 포병 전방 추진, 잔상에 무관측 사격, 정찰대 파견). 상태와 난수에 영향이 없다.

**옮기지 않는 것**

| 대상 | 이유 |
| --- | --- |
| 실제 지형(DEM) 커스텀 전장 [Demo:1309–1384의 실제 지도 경로] | 에셋이 없다(이슈, [EO unknowns_remaining]) |
| 화면 블록 전부 [Demo:956–1628], 전투 기록 문장·조사·화면 효과 [520–523] | 화면 이슈의 일. 엔진은 구조화된 사건만 |
| `aiState`·`aiPrompt`·`parseOrders`·`applyOrders` [813–874] | 실제 외부 AI 호출은 서버의 일이다(M5, #16). M1은 가짜 응답(6장). 거부 사유의 대응만 `check`에 반영 |
| `clock`·`dateStr`·`speedNow`·`note` [357–358, 518, 874] | 화면이 게임 분에서 만든다 |
| 날씨 설정 "맑음 고정 / 악천후" | 방 설정에 없다. `genWeather`는 옮기되 평년(`climate`)으로만 부른다 |
| 수동 부대의 자동 사격 켜고 끄기 | 계약의 `Command`에 없다 [types.ts:123–129, BT-1] |
| 식별된 적에 대한 참모 판단(유리·불리) [550의 화면 쪽 쓰임] | 계약에 자리가 없다. #26이 요구하면 그때 |
| 무작위 생성 지형 `genTerrain` 886, `buildMap` 899–953 | **이슈는 옮긴다고 적었다.** 따로 떼기를 권장한다(질문 H1). 방 설정에 고를 길이 없고 [rooms.ts `validSettings`], 초월함수가 여섯 종류 들어 있으며(measured), 전투 규칙 대조와 독립이다 |

---

## 4. 결정론과 대조

### 4.1 측정한 것

실험 하네스는 데모 HTML의 `<script>` 블록 둘(전장 자료, 엔진)을 `node:vm`에 싣고 `Math.random`과 `Date.now`를 던지는 함수로 바꾼 뒤 `WG.advance(g, 1)`을 분마다 불렀다. node v24.21.0.

| 확인 | 결과 |
| --- | --- |
| 데모 난수가 시드를 받는가 | 받는다. `rng: mulberry32(opt.seed \|\| 12345)` [Demo:343]. 화면은 `Math.random`으로 시드를 뽑아 넘긴다 [Demo:1079] |
| 엔진 블록이 DOM·`Math.random`·현재 시각 없이 도는가 | 돈다. 던지는 함수로 바꾼 채 36시간 전투가 끝났다. 엔진 블록(174~955줄)에 `Math.random`·`Date`·`performance`가 없다(grep) |
| 같은 시드면 같은 결과인가 | 다부동, 국군 공격 대 북한군 방어, 크레딧 100, 내장 AI 대 내장 AI, 부대 35개, 시드 12345를 두 번: 점수 17:5, 손실 4022.737119655764 / 5348.122835981611, 상태 해시 `3f84f285b003fa8f`로 같다. 시드 12346은 14:6에 다른 해시 |
| 속도 | 2,160분에 16.3~18.4초(분당 약 7.5 ms). 백마고지 180분은 2.5초(분당 약 14 ms). 600분 구간에서 3,799 ms 중 `updateVision`이 3,069 ms(81%) |

화면으로 돌린 데모는 재현되지 않는다. 프레임 간격으로 `dt`를 정하기 때문이다 [Demo:1088–1092]. 대조의 기준은 "데모 엔진을 1분씩 진행시킨 것"이다.

### 4.2 결정론 테스트 (수용 기준 1, 3)

- **같은 시드·같은 입력 기록 → 같은 해시**: 백마고지 360분, 입력 20~30개(이동·공격·사격·정찰대·정지, 지휘 방식 변경, 수동 지정, `aim`)를 정해 둔 분에 넣는다. 처음부터 두 번 돌려 60분마다와 끝의 `hash()`가 같다. 한 판의 `inputs()`를 JSON으로 왕복시켜 새 엔진에 먹인 세 번째 판도 같다. 시드를 바꾸면 달라진다.
- **읽기는 결과를 바꾸지 않는다**: `snapshot()`·`check()`·`truth()`를 분마다 여러 번 부른 판과 한 번도 부르지 않은 판의 해시가 같다.
- **저장점**: `save()` → 몇 분 진행 → `restore()` → 다시 진행한 해시가 곧장 진행한 해시와 같다.
- **가짜 서버를 거쳐도 같다**: 같은 시드와 같은 호출 각본을 지연 0·1에서, 폴링 빈도를 바꿔 돌려도 끝 해시가 같다(지금의 "폴링 빈도와 무관" 테스트 [decisions.test.ts 수정 4]를 넓힌다).
- **금지 의존**: lint 규칙과 경계 테스트(1.3). 더해 `Math.random`·`Date.now`·`performance.now`를 던지게 바꾼 채 전투 한 판을 돌리는 테스트.

### 4.3 데모와의 대조 (수용 기준 2)

**하네스** `src/engine/testkit/demo.ts`

- `loadDemo(patches)`: HTML을 읽어 블록 둘을 뽑는다. 파일의 sha256을 상수로 고정해 두고 다르면 실패한다(오라클이 조용히 바뀌는 것을 막는다). 패치는 `{ id, decision, find, replace }`이고 `find`가 정확히 한 번 나오지 않으면 실패한다.
- `runDemo(각본)`과 `runPort(각본)`이 같은 모양의 추적을 낸다: 분마다 부대별 [순번, 진영, 항목, 칸, 생존, str, org, ent, ammo, nextIdx, prog, 경로, 명령, 방열, setupLeft, cool, 정찰대, auto, idUntil, revealUntil, wait, post], 목표 소유, 진영 손실, 진영별 `seen`(순서까지)·`mem`, 날씨·밤낮.
- 비교는 값 그대로다(실수도 같아야 한다). 어긋나면 처음 어긋난 분·부대·필드를 보고한다.
- 사람 명령의 공격은 양쪽에서 같은 시점에 `aim`을 불러 맞춘다(패치 D2가 오라클에 `WG.aim`을 더한다).

**돌릴 것**(시간은 guess, 오라클 분당 7.5~14 ms 기준)

| 묶음 | 내용 | 어디서 |
| --- | --- | --- |
| 기본 | 전장 3곳 × 시드 2개 × 240분, 내장 AI 대 내장 AI | `npm run test`(약 15~20초) |
| 야간 | 다부동 0→960분(일몰과 야간 규칙을 지난다) | `npm run test` |
| 명령 | 양측 수동 180분 × 각본 2개(명령 종류 전부, 거부되는 명령 포함) | `npm run test` |
| 전 구간 | 전장 3곳 × 시드 3개 × 2,160분 | `PARITY_LONG=1`일 때만. 구현자와 독립 검토가 한 번씩 돌리고 수치를 보고한다. CI에는 넣지 않는다 |

**결정 패치**(지시서 ②): `testkit/decisions.ts`에 D1, D2, D2b. 이식 엔진은 "패치한 데모"와 계속 값이 같아야 한다. 15줄 안팎의 패치로 적을 수 없는 결정이 생기면 `oracle: false`로 표시하고 전용 테스트를 둔 뒤 대조 기록의 4번 표에 적는다.

**이슈에 남길 대조 기록의 양식**

```
## 데모 대조 기록 — 엔진 <커밋>, 데모 HTML sha256 <…>, node <판>

### 1. 일치 범위
| 전장 | 진영(공:방) | 시드 | 분 | 지휘(공:방) | 명령 수 | 원본 데모와 | 결정 패치한 데모와 |
| dabu | rok:kpa | 12345 | 2160 | 내장:내장 | 0 | N분에서 갈라짐(패치 D?) | 일치 |

### 2. 짧은 전투의 주요 수치 (dabu, 시드 12345, 240분)
| 수치 | 원본 데모 | 결정 패치한 데모 | 이식 엔진 | 설명 |
| 점수(공:방) / 손실 인원(공·방) / 와해 부대 수 / 목표 소유 / 탄약 합계 / 평균 사기 |

### 3. 다른 점과 근거
| 패치 | 바꾼 규칙 | 결정(이슈·문서) | 처음 갈라지는 분과 부대 |

### 4. 오라클로 대조하지 못한 것과 그 대신 둔 테스트
```

"결정 패치한 데모" 열과 "이식 엔진" 열은 같아야 한다. "원본 데모"와의 차이는 3번 표의 패치로만 설명된다. 댓글 게시는 host가 한다(바깥으로 나가는 일).

### 4.4 성능

데모 그대로면 분당 7.5~14 ms다. ×5에서 1초마다 5분, ×10에서 10분을 따라잡으므로 화면 스레드가 초당 40~140 ms 막힌다(inferred). M1 점검의 초당 60프레임 [#36]에 걸린다. 탭이 잠들었다 깨면 최대 2,160분을 한 번에 따라잡아 16초 넘게 멈춘다.

- 예산(guess, 질문 H6): 표준 각본에서 `step()` 평균 1.5 ms 이하. 테스트는 측정값을 보고하고, 실패 조건은 느슨하게(5 ms) 둔다. CI 기계의 흔들림 때문이다.
- 허용하는 최적화는 **값이 한 비트도 달라지지 않는 메모**뿐이다. 후보는 관측자별 관측 칸 캐시(관측자의 칸과 관측 거리가 같으면 결과가 같다 [Demo:455–460]). 대조 테스트가 그대로 통과해야 한다.
- 웹 워커로 옮기는 것은 하지 않는다. 가짜 서버는 M3·M4에서 걷어낸다.

---

## 5. 리플레이 재생기 (#23 Q8)

**후보**

| 후보 | 판정 |
| --- | --- |
| R1. `GameApi.replayFrame(matchId, at, view)` | 기각. 실제 서비스에서 재생은 브라우저의 결정론 코어가 한다 [PRD 7장 "브라우저에서는 WebAssembly로 컴파일해 경로 미리보기와 리플레이 재생에 쓴다"]. 서버 끝점이 아닌 것을 화면 열 개가 기대는 계약에 넣게 되고, 시간 막대를 끌 때마다 Promise를 기다린다 |
| R2. `@/api`의 접근자 `openReplay(replay)` → `ReplayPlayer` | **채택.** 자료는 `GameApi.replay()`(M4에서 HTTP), 재생은 로컬 코어(M1 TS 엔진, M2 WASM). `getGameApi()`와 같은 꼴이라 뒤쪽만 바꾼다 |
| R3. 리플레이 화면만 엔진 import 허용 | 기각. M1 공통 규칙을 깨고, M2의 교체 지점이 화면으로 번진다 |

**계약 추가** (`types.ts`)

```ts
// 재생기가 다시 먹이는 엔진 입력. 화면은 풀어 보지 않고 openReplay에 넘긴다. commands는 표시용으로 그대로 둔다.
export type ReplayInput = { at: GameMinute; order: number } & (
  | { kind: "order"; side: Side; unitId: UnitId; command: ReplayOrder; toward?: Hex }  // toward는 공격의 목표 칸
  | { kind: "aim"; unitId: UnitId; toward: Hex | null }
  | { kind: "commander"; side: Side; mode: "manual" | "builtin" | "external" }
  | { kind: "manual"; unitIds: UnitId[]; manual: boolean }
);
// Replay에 더한다: duration: GameMinute; inputs: ReplayInput[];

export type ReplayView = Side | "all";
export type ReplayUnit = OwnUnit & { side: Side };       // 끝난 전투는 양측 공개
export type ReplayFrame = {
  at: GameMinute; ended: EndReason | null; weather: Weather; night: boolean;
  objectives: ObjectiveState[]; score: Record<Side, ScoreParts>;
} & (
  | { view: "all"; units: ReplayUnit[] }
  | { view: Side; units: ReplayUnit[]; visibleHexes: number[]; contacts: EnemyContact[]; ghosts: Ghost[] }
);
export interface ReplayPlayer {
  readonly duration: GameMinute;
  frame(at: GameMinute, view: ReplayView): ReplayFrame;  // 동기. 뒤로 가면 가까운 저장점에서 다시 돈다
  hash(): string;                                        // 끝 상태 해시 (#34 수용 기준)
}
// src/api/index.ts: export function openReplay(replay: Replay): Promise<ReplayPlayer>
```

**왜 `inputs`가 필요한가**: 지금의 `Replay.commands`로는 같은 전투를 다시 만들 수 없다. 공격의 목표 칸이 없고 [battle.ts:136], 갱신 경계마다의 `aim` [battle.ts:39–43], 지휘 방식 변경, 수동 지정이 기록되지 않는다. 내장 AI는 난수열을 같이 쓰므로 [Demo:764, 774] AI가 낸 명령을 기록에서 다시 넣는 방식으로는 난수 순서가 어긋난다. 그래서 **바깥에서 엔진으로 들어간 것 전부**를 순서대로 적고, 내장 AI는 재생 때 다시 돌게 한다.

**구현**

- 기록: `EngineSim`의 변이 메서드가 스스로 적는다(`apply` 성공, `aim`이 실제로 바꿈, `setCommander`, `setManual`). `at`은 엔진의 분, `order`는 그 분 안의 순번. 폴링 횟수에 따라 달라지는 값은 들어가지 않는다(wf23 수정 8과 같은 원칙).
- 재생: `replayPlayer.ts`가 `mapId`, `seed`, 진영별 `faction`·`loadout`·`deployment`로 엔진을 만들고(`buildRoster`로 이름·소속 복원, 배치의 typeId와 맞는지 확인) `inputs`를 먹인다. `ruleVersion`·`dataVersion`이 엔진의 것과 다르면 `ApiError("unavailable")`.
- 진영 시야: 재생기 안에서 진영별 `FogState`를 두고 분마다 `refresh`한다(지연 0의 규칙). `fog.ts`의 조립 함수를 그대로 써서 전투 화면과 같은 모양을 낸다. 접촉 번호는 재생기 안에서만 뜻이 있다(실제 전투의 번호는 지연에 따라 달랐다).
- 뒤로 가기: 60분마다 `save()`로 저장점을 둔다. 상태가 순수 자료라 `structuredClone`이면 된다.
- AI 명령 기록은 `GameApi.aiLog()`를 쓴다(본인 진영). 재생기에 넣지 않는다.

---

## 6. 내장 AI와 가짜 외부 AI

`src/api/fake/commander.ts`가 지휘 방식을 맡는다. `catchUp`이 게임 분마다 `step()` 앞에서 부른다.

| 지휘 방식 | 엔진에 내리는 것 | 명령의 출처 | 기록의 지휘자 |
| --- | --- | --- | --- |
| 수동 | `setCommander(side, "manual")` | 사람의 `sync` 명령(지금 그대로) | — |
| 내장 AI | `"builtin"` | 엔진 안의 내장 AI. 어댑터가 `takeAiOrders()`를 걷는다 | `builtin` |
| 외부 AI | `"external"`(내장 AI는 쉬고 자동 사격만 켠다 [Demo:804]) | 구간마다 가짜 외부 AI의 응답 | `external` |
| 외부 AI의 대체 구간 | 그 구간 동안만 `"builtin"`, 다음 구간 경계에서 `"external"`로 | 엔진 안의 내장 AI | `builtin_fallback` |

**구간 처리**(외부 AI 진영, 구간 경계 = 전투 시작부터 `intervalMin`의 배수 분)

1. 대체 중이었으면 `"external"`로 되돌린다.
2. 호출 수·토큰이 상한에 닿았으면 이 구간은 대체다(AA-4).
3. 가짜 외부 AI를 부른다. 입력은 **`fog.ts`가 만든 그 진영의 `BattleView`뿐**이다. 함수의 인자 타입에 `Truth`를 넣지 않아 구조로 막는다(AI-6, wf23 계획 1.4 "걸러내는 곳이 둘이 되면 한쪽이 샌다").
4. 성공이면 명령을 사람 명령과 같은 길(`toOrder` → `sim.apply`)로 넣는다. 공격 대상은 접촉 번호로만 고른다. 수동 지정 부대는 건너뛴다 [Demo:858].
5. 실패나 지각이면 `fallbacks`를 올리고 다음 구간 경계까지만 `"builtin"`으로 둔다.

- 가짜 외부 AI는 망도 키도 쓰지 않는 결정적 함수다: 수동 지정이 아닌 기동 부대는 가장 가까운 상대 소유 목표로 이동, 포병은 사거리 안의 식별된 접촉에 사격, 이유는 정해 둔 문장. 실패는 결정적인 무늬로 낸다(권장: 네 번째 호출마다). 대체 구간이 화면과 테스트에 드러나게 하기 위해서다(질문 H9).
- 응답 시간: 친선전과 1인 대전(실시간)에서는 가짜 지연 뒤에 도착한 것으로 치고 `Match.queue`에 실어 반영한다 [PRD 7장 "도착하는 대로 적용"]. 연습전과 리그전(구간 동기)에서는 구간 경계에 바로 반영한다.
- 내장 AI의 사유는 엔진이 코드로 내고 `commander.ts`의 표가 한국어 문장으로 바꾼다. `AiLog.reason`은 서버가 주는 자료다 [types.ts:258–268].
- `aiLog()`는 고정 자료 대신 `Match.sides[side].ai`를 본인 진영에 한해 낸다. `BattleSync.command.usage`도 여기서 온다(지금은 0 고정 [battle.ts:264]).
- 사람이 AI가 지휘하던 부대에 명령하면 수동 지정이 된다(지금 그대로 [battle.ts:134], 이제 `sim.setManual`).
- 지휘 방식 변경과 대체 구간은 `EngineSim`의 입력 기록에 남으므로 리플레이가 그대로 따라간다.
- 범위 밖: 이탈 유예 중의 내장 AI 대행(#10 결정 6). M1 가짜 서버에는 이탈이 없다(질문 H10).

---

## 7. 안개 테스트 유지

| 후보 | 판정 |
| --- | --- |
| K1. `ScriptedSim`을 지우고 테스트 전부를 엔진 위로 옮긴다 | 기각. 안개·누설 테스트는 "10분에 미식별, 20분에 식별, 30분에 잔상…"처럼 정확히 짠 전환과, 보이지 않는 부대만 다른 두 세계에 기댄다 [WO-wf23-plan-r1 2장, leaks.test.ts]. 시야선·은폐·난수·내장 AI가 있는 실제 규칙으로는 그 전환을 짜기 어렵고 쉽게 깨진다. 이 테스트들이 보는 것은 규칙이 아니라 서버의 걸러내기다 |
| K2. `ScriptedSim`을 **테스트 대역**으로 남기고, 엔진 위의 안개 검사를 더한다 | **채택** (질문 H3) |

**K2의 내용**

- `sim.ts`에는 인터페이스와 타입만 남긴다. `ScriptedSim`·`makeUnit`·각본은 `fake/scripted.ts`로 옮기고 테스트와 `testkit.ts`만 import한다. 운영 경로(`rooms.ts`, `seed.ts`)는 `EngineSim`만 만든다. 경계 테스트에 "`rooms.ts`·`seed.ts`가 `scripted`를 import하면 오류" 사례를 둔다.
- 늘어난 `BattleSim` 멤버는 `ScriptedSim`에 빈 구현으로 채운다(`lost`는 지금처럼 정원 − 현재 병력이라 Q-2 테스트의 2400 ÷ 800 = 3이 유지된다).
- 기존 테스트 73개는 지우거나 건너뛰지 않는다. 방 경로(`roomMatch`)를 쓰는 테스트는 실제 자료로 바뀌므로 기대값(typeId, 배치 구역, 전장 id)을 고친다. 고친 기대값과 이유를 보고서에 목록으로 낸다.

**엔진 위에 더하는 검사**

1. **불변식 검사**: 방 경로로 실제 엔진 전투(내장 AI 대 내장 AI, 300분)를 만들고 지연 0과 1에서 양 진영을 매초 `sync`한다. 모든 응답에서: 접촉은 그 갱신 경계의 `truth.seen`에 있던 부대뿐이다. 미식별은 정확히 세 키다. 잔상은 칸과 시각뿐이다. 관측 칸은 `truth.visible` 안이다. 응답 JSON 어디에도 상대 부대의 id·이름·typeId 문자열이 없다. `fog.e2e.test.ts`의 `check`를 엔진에도 돌리는 것이다.
2. **두 세계**: 한 번도 포착되지 않는 먼 곳의 상대 부대 하나만 병과·병력·자리가 다른 두 판(양측 수동, 그 부대는 정지). 공격측의 모든 응답이 같아야 한다. 그 부대가 끝까지 포착되지 않았는지도 확인한다.
3. **추격**: 공격 명령의 대상이 시야를 벗어나면 마지막 칸까지 가서 멈추고, 그 뒤 대상의 생사와 자리에 따라 아군 응답이 달라지지 않는다(F-1·F-2의 엔진판).

두 세계 검사의 한계: 난수열이 하나라, 보이지 않는 부대가 **행동하면**(자동 사격의 노출 굴림 [Demo:630] 등) 난수 순서가 밀려 내 교전 결과가 달라진다. 걸러내기의 누설이 아니라 데모 구조에서 오는 간접 영향이다. M1에서는 받아들이고 M2 코어에서 난수열을 나눌지 정한다(질문 U4).

---

## 8. 실패 경우, 검증 계획, 롤아웃·복구, 경계

### 8.1 실패 경우

| # | 경우 | 막는 것 |
| --- | --- | --- |
| F1 | 식을 정리하다 실수 결과가 달라진다(곱셈 순서, `clamp` 자리) | 분 단위 값 비교. 지시서에 "결합 순서를 바꾸지 말 것" |
| F2 | 난수 호출 수·순서가 달라진다. 단락 평가가 호출을 건너뛰는 곳: `d.org < hold \|\| g.rng() < …` [Demo:583], `found && g.rng() < 0.2` [652], `u.ammo >= … && g.rng() < 0.12` [764] | 값 비교. 지시서에 세 곳을 적는다 |
| F3 | 정렬의 동률과 순회 순서(`ks.sort`, `own().filter().sort()` [Demo:747, 763, 783], `Map` 순회 [764, 772]) | 비교자와 입력 순서를 그대로. 값 비교 |
| F4 | 부대 순번이 데모와 달라 내장 AI 주기 `(minute + n) % 10`이 어긋난다 [Demo:712] | `n`은 `setup.units`의 순서(가짜 서버는 공격측 먼저 [rooms.ts `toDeploy`]). 대조 하네스가 데모와 같은 순서로 만든다 |
| F5 | `Math.round`의 .5와 음수, `\| 0` 절삭, 형식 배열(`Int16Array` 고도, 경로 탐색의 `1e12`) | 표현을 그대로. 값 비교 |
| F6 | 시드 0이 12345로 바뀐다 | 그대로 옮기고 테스트로 고정 |
| F7 | `truth()`가 엔진 안쪽 객체를 그대로 내 `fog.ts`의 전·후 비교가 같은 객체를 본다 [battle.ts:85–91] | 어댑터가 사본을 만들고 변이 때만 메모를 버린다. 테스트: `step` 전후의 `truth`가 서로 다른 객체 |
| F8 | 엔진의 `seen`에 그 분에 와해된 부대가 남아 접촉으로 한 경계 더 나간다(분 처리 순서: 시야 → 교전 [Demo:711–713]) | 어댑터가 와해 부대를 `seen`에서 뺀다. 테스트 |
| F9 | 그 분에 물러난 적의 새 칸이 다음 분까지 접촉 위치로 보인다(데모와 같은 순서) | 받아들인다. 기록에 남긴다(질문 H4와 묶음) |
| F10 | 엔진 입력 하나가 기록에서 빠져 리플레이가 어긋난다(예: 사람 명령으로 생긴 자동 수동 지정 [battle.ts:134], 지연 변경 때의 `refreshAll` [server.ts `setDelay`]) | 기록을 어댑터의 변이 메서드 안에 둔다. 테스트: 모든 입력 종류, 지연 0·1·3, 배속 변경이 섞인 판에서 실제 해시 = 재생 해시 |
| F11 | 따라잡기가 화면을 막는다 | 4.4의 예산과 메모. 남는 최악값(guess 3초)은 #36의 "걷어낼 것" 목록에 적는다 |
| F12 | 사건이 분마다 쌓인다(돌격 중 매 분, 효력사 매 분) | 돌격 시작·매복, 효력사 첫 분, 후퇴, 점령에만 낸다(A3). 테스트: 300분 전투의 진영별 사건 수 상한 |
| F13 | 오라클용 `node:fs`·`node:vm`이 앱 번들에 딸려 온다 | `testkit/**`는 테스트만 import. lint. e2e 검사(빌드를 거친다)가 잡는다 |
| F14 | 전장의 픽셀 고도(225 KB × 3)가 번들에 들어간다 | 추출 스크립트가 칸 자료만 낸다. 테스트: 전장 JSON 크기 상한 |
| F15 | 카탈로그 id가 바뀌어(`rok-inf` → `rok-reg`) 병행 중인 화면 이슈의 가짜 자료·e2e가 깨진다. #35는 #23에만 기대므로 #24와 동시에 진행될 수 있다 [#21 표] | host가 순서를 잡거나 알린다(질문 H2) |
| F16 | `Demo/사단지휘소.html`이 바뀌거나 지워진다 | sha256 고정. 실패 문구에 "오라클이 바뀌었다"를 적는다 |
| F17 | 결정 패치의 `find`가 줄바꿈·공백 차이로 맞지 않는다 | "정확히 한 번" 검사. 패치마다 적용 테스트 |
| F18 | 명령 접수(`check`)가 상태나 시야선 캐시 밖의 것을 바꾼다 | 4.2 "읽기는 결과를 바꾸지 않는다" |
| F19 | 엔진 lint 블록이 가짜 서버 금지를 덮어써 푼다 | 경계 테스트 사례(1.3) |

### 8.2 검증 계획

| # | 무엇을 | 어떻게 | 누가·언제 | required_by |
| --- | --- | --- | --- | --- |
| V1 | 저장소 검사 다섯 | `npm run typecheck`, `npm run lint`, `npm run test`, `npm run engines`, `npm run e2e` [.routing/repo_checks.json] | 지시서마다 끝에. CI | repository |
| V2 | 독립 검토 | `require_review: true` [repo_checks.json]. 구현하지 않은 세션이 본다 | 지시서 ②와 ③ 뒤(①은 host 확인 A로 갈음할지 host 판단) | repository |
| V3 | 패리티(수용 2) | `npx vitest run src/engine/parity.test.ts` 불일치 0. `PARITY_LONG=1 npx vitest run src/engine/parity.long.test.ts`의 비교한 분 수와 결과 | ① 끝, ② 끝. 전 구간은 구현자와 검토가 한 번씩 | plan |
| V4 | 결정 패치와 결정 테스트 | 패치마다 적용 1회, D1·D2·D2b·D5 전용 테스트(잔상이 보지 못한 와해로 남는다, 놓친 대상은 마지막 칸까지, 후퇴 방향, 양 진영 내장 AI) | ② | plan |
| V5 | 결정론(수용 1) | `src/engine/determinism.test.ts`(4.2) | ①, ③ | issue |
| V6 | 금지 의존(수용 3) | lint 규칙, `boundary.test.ts` 사례, 던지는 함수 테스트 | ① | issue |
| V7 | 가짜 서버가 엔진으로 움직인다(수용 4) | 방 경로로 만든 전투의 `truth`가 규칙대로 변한다(도로 이동 시간, 방어측 진지 3, 탄약 보급). 기존 테스트 전부 통과, 수 73 이상, 건너뛴 것 0. 7장의 엔진 위 검사 셋 | ③ | issue |
| V8 | 리플레이 | 실제 해시 = 재생 해시, 뒤로 갔다 온 `frame`이 처음과 같다, 진영 시야 `frame`에 7장 불변식 | ③ | plan (#34 준비) |
| V9 | 지휘 방식 | 대체는 그 구간에만(`builtin_fallback` 기록의 시각이 구간 안), 상한 초과 호출 0, 가짜 외부 AI의 인자 타입, 순위전의 외부 AI 거부(기존) | ③ | plan |
| V10 | 성능 | 표준 각본 `step()` 평균과 2,160분 따라잡기 시간을 보고 | ③ | plan |
| V11 | 대조 기록 | 4.3의 양식으로 작성한 파일. 이슈 게시는 host | ③ | issue |

작업자 보고에는 주장마다 근거(테스트 이름과 출력, 파일·줄)를 붙인다. 고친 기존 기대값의 목록과 이유를 따로 낸다.

### 8.3 롤아웃과 복구

- `m1/integration`(289be64)에서 가지를 딴다. 지시서 셋이 병합 지점 셋이고, 지점마다 검사 다섯이 통과한다.
- ① 병합: 엔진을 아무도 import하지 않는다. 앱 동작 변화 없음. 되돌리기는 폴더와 lint 블록 삭제.
- ② 병합: 여전히 앱 동작 변화 없음.
- ③의 전환 지점은 `EngineSim`을 만드는 함수 하나다(`rooms.ts`의 전투 시작과 `seed.ts`가 같이 쓴다). `ScriptedSim`이 테스트 대역으로 남아 있으므로, 문제가 나면 그 커밋만 되돌려 각본 전투로 돌아갈 수 있다. 가짜 서버는 메모리에만 있어 옮길 자료가 없다.
- 계약 추가분은 추가뿐이라, 화면이 쓰기 전에는 되돌려도 안전하다.
- 기능 플래그는 두지 않는다. 개발용 가짜 서버에 길을 둘로 만들 이유가 없다.
- push와 PR은 host가 기존 M1 권한 안에서 정한다.

### 8.4 영향받는 핵심 경계

1. `BattleSim`·`Truth`·`SimUnit` [sim.ts]: 가짜 서버 안쪽 seam이자 M2의 교체 자리. 멤버 추가.
2. `src/api/types.ts` 계약: 추가만(`Replay.inputs`·`duration`, `ReplayInput`, `ReplayFrame`·`ReplayPlayer`, H2·H7에 따라 `UnitType.units`·사건 종류).
3. `src/api/index.ts` 공개 면: `openReplay` 추가.
4. lint import 경계 [eslint.config.mjs, boundary.test.ts]: 엔진 규칙.
5. 안개 경계 `fog.ts`(BT-3): `recordLosses`의 기준, `manual`의 출처. 걸러내기 방식은 그대로.
6. 카탈로그와 전장의 값: #25, #31, #32, #35가 쓴다.
7. `rooms.ts`: 편성 → 부대, 배치 구역(열 기준 → 행 기준), 자동 배치.
8. 리플레이 자료: #34.
9. AI 명령 기록과 사용량: #28.
10. `Demo/사단지휘소.html`: 테스트 오라클로 고정된다. M2에서 엔진과 함께 걷어낸다.
11. 개발용 `demo` 전투 [seed.ts]: 각본 180분 → 실제 엔진 전투. #25가 `/battle` 직접 열기로 쓰고 있다(질문 H11).

---

## 9. 되돌리기 비싼 결정

| # | 결정 | 왜 비싼가 |
| --- | --- | --- |
| E1 | 수 표현은 데모의 실수 그대로(N1) | 바꾸면 패리티 증거를 처음부터 다시 쌓는다. 다만 M2에서 엔진째 바뀌므로 비용은 M1 안에 머문다 |
| E2 | 리플레이는 "엔진 입력 기록"(`order`/`aim`/`commander`/`manual` + 분과 순번)이고 내장 AI는 재생 때 다시 돈다 | #34와 M3의 명령 기록 테이블이 이 모양을 따른다. `aim`을 입력으로 남기는 것도 포함 |
| E3 | 재생기는 `GameApi` 밖의 `openReplay()` | #34 화면이 기댄다 |
| E4 | 카탈로그 단위는 데모의 구매 항목(연대 1개 = 대대 3개), typeId는 `${진영}-${항목}` | 편성, 도감, 저장한 편성, 리플레이가 이 id에 기댄다 |
| E5 | 진영 순회는 공격측 → 방어측, 부대 순번은 입력 순서 | 내장 AI 주기와 난수 순서에 들어가 리플레이 호환을 가른다(`ruleVersion`으로 구분) |
| E6 | 지식의 경계: 사람·외부 AI의 명령은 접촉 장부(`aim`), 내장 AI는 엔진의 진영 `seen` | 안개 검토의 기준이 된다. M4 서버 설계가 따른다 |
| E7 | 난수열 하나(데모 그대로) | 보이지 않는 적의 행동이 난수를 거쳐 섞인다. 나누면 데모와의 값 일치를 잃는다 |
| E8 | 오라클은 고정한 데모 HTML + 결정 패치 | 대조 기록의 형식과 검증 방법이 여기에 묶인다 |

---

## 10. 열린 질문

### 사용자에게 (제품 의도)

| # | 질문 | 권장안 | 이유 |
| --- | --- | --- | --- |
| U1 | 포착이 끊겼다가 **같은 칸에서 다시 보인** 적을 곧바로 '식별'로 둘 것인가. 데모는 옛 기록의 수준을 잇는다 [Demo:469] | **새 접촉으로 본다.** 식별 수준은 연속 포착 동안만 잇는다 | Q1("재포착은 새 번호")과 같은 원칙이다. 이으면 "아까 그 부대"임이 드러난다 |
| U2 | 고정 전장에서 방의 **계절** 설정은 무엇을 바꾸는가. 데모는 전장마다 날짜·기후·일몰·적설이 고정이고 계절은 커스텀 전장 전용이다 [Demo:271–280, 880, 949] | **고정 전장은 전장의 역사 날짜가 우선**하고 계절은 무작위 지형에만 적용한다. #30의 방 만들기는 고정 전장에서 계절을 보여 주기만 한다 | 8월 다부동을 겨울로 돌리는 조합은 데모에서 균형을 본 적이 없다 |
| U3 | 후퇴 방향 계산에서 **보이지 않는 적을 뺄 것인가**(2장 D2b) | **뺀다** | "진영 지식만"의 연장. 데모대로면 아군의 후퇴 방향으로 미포착 적의 자리가 샌다 |
| U4 | 난수열이 하나라 보이지 않는 적의 행동이 내 교전 결과에 간접으로 섞이는 것(7장) | **M1에서는 받아들이고** M2 코어 설계에서 난수열 분리를 다시 본다 | 나누면 데모와의 값 일치(수용 기준 2의 근거)를 잃는다 |

### host에게 (범위)

| # | 질문 | 권장안 |
| --- | --- | --- |
| H1 | 무작위 생성 지형(`genTerrain`·`buildMap`)을 #24에 넣는가. 이슈 본문은 "무작위 생성 지형과 고정 전장만 옮긴다" | **지시서 ④로 뒤에 떼거나 후속 이슈로.** 방 설정과 `maps()`에 고를 길이 없고, 초월함수가 많으며, 전투 규칙 대조와 독립이다. 뺀다면 이슈에 적는다 |
| H2 | 가짜 카탈로그·전장을 데모 자료(4진영 38항목, 전장 3곳)로 바꾸는 일과 `UnitType.units` 추가를 #24에서 하는가 | **한다.** 엔진은 그 자료로만 돈다. #35도 "M1에서는 데모 수치"다. 추가 필드는 `units` 하나만, 장갑·화력·방열 시간은 #35가 요구할 때. 병행 중인 화면 이슈에 id 변경을 알린다(F15) |
| H3 | `ScriptedSim`을 테스트 대역으로 남기는가 | **남긴다**(7장 K2) |
| H4 | 엔진의 분 단위 `seen`과 2L초 장부의 차이(아군 경로·사격 지연이 먼저 반응, F9 포함)를 받아들이는가 | **받아들이고 기록한다.** 막으려면 서버 발 명령의 경로 계산에 장부 지식을 넘겨야 해 seam이 커진다 |
| H5 | 고정소수점 전환을 M2로 미루는가(E1) | **미룬다** |
| H6 | 성능 예산(`step()` 평균 1.5 ms)과 넘을 때의 조치 | 값이 같은 메모만 허용. 숫자는 ③의 측정을 보고 host가 정한다 |
| H7 | 전투 기록의 사건 종류를 더하는가. 데모 기록에는 와해, 정찰대 보고, 공격 돈좌, 방열 등이 있고 계약에는 네 종류뿐이다 [types.ts:99–105] | **이번에는 더하지 않는다.** #26이 요구하면 `destroyed`(내 부대 / 본 적은 칸만)와 `patrol_report`(내 것만)부터 |
| H8 | 외부 AI 진영의 배치를 서버가 `autoDeploy`로 바로 넘기는 것(#32의 "외부 AI가 배치, M1은 가짜")을 #24에서 하는가 | **서버 동작만 #24에서**(A4에 한 줄). 화면은 #32 |
| H9 | 가짜 외부 AI의 실패 무늬 | **네 번째 호출마다 실패.** 무작위로 하지 않는다 |
| H10 | 이탈 유예 중 내장 AI 대행(#10 결정 6)은 범위 밖인가 | **범위 밖.** M1 가짜 서버에 이탈이 없다 |
| H11 | 개발용 `demo` 전투를 실제 엔진 전투로 바꾸는 시점 | **③의 마지막 단계에서**, #25 작업자에게 알린 뒤. 권장 내용: 백마고지, 국군 대 중국군, 1인 대전, 36시간 |
