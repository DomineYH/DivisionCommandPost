# WO-wffinal-impl-r1 — 묶음 1(33) 뒤 멈춤: H4 조건

## 한 일 (커밋)
- `b597709` test(map): 33 실패 시험 — `scene.test.ts`에 경계 넷(적 보간 300ms, 명령 만료, 탄착 소멸, 아군 도착)을 한 프레임씩 넘기고, 최종 모습·라벨 재배치·이후 유휴 틱 그리기 0회를 단언. 고치기 전 5개 실패(`u1-33-scene-fail.log`).
- `c52e78b` fix(map): R1 — `motion.ts`의 `animated()`(①~④), `scene.ts` `frame()`이 그것으로 live를 정하고 live→정지 첫 프레임에 `drawn.dirty`·`layout.dirty`를 세운다. 지도 단위 시험 31개 통과(`u1-33-map-pass.log`). 변이 둘 모두 잡힘(`u1-33-mutants.log`).

## R1 뒤 재측정 [measured]
| 측정 | 전 (bcc5c87 렌더러) | 후 (R1) |
|---|---|---|
| `taskset -c 0,1 npx playwright test e2e/navigation.spec.ts --repeat-each=30 --retries=0` | **7/30 실패** (`…-before.log`) | **3/30 실패** (`…-after.log`), 모두 `/battle → /result` 5초 초과 |
| 부록 A, 8코어: 6초 창 긴 작업 합계 / 클릭→/result | 5.7~6.1초 / 2.7~5.6초 | 4.2~5.0초 / 3.1~3.4초 |
| 부록 A, 2코어 | 5.7~5.9초 / 4.3~8.1초 | 4.5~4.9초 / 4.1~4.5초 |

기대(6초 창 1초 미만)에 못 미친다.

## 원인 좁히기 [measured]
- R1은 의도대로 동작한다: 데모 `/battle`에서 gl.clear가 3초에 5~7번(sync당 한 번 그리기), 탄착이 흐려지는 5초만 매 프레임(`probe-timeline.cjs`: 게임 5·15분 탄착).
- JS는 5초에 수십 ms뿐, 나머지 4.2초는 `(program)`(네이티브, `probe-cpu-profile.cjs`). 캔버스를 숨기면 긴 작업 0.
- **남은 비용은 그리기 한 번의 값**이다: 2코어에서 한 번에 300~800ms(소프트웨어 GL). sync가 초당 1번이라 R1만으로는 주 스레드의 절반 이상이 남는다.
- 실험(되돌림, 커밋 없음): `antialias: false`로 3초 창 긴 작업 1.5~2.4초 → 0.84~0.98초(`u1-33-experiments.log`), **navigation 30회 2코어 0/30 실패**(`…-R1-noAA-experiment.log`).

## 선택지
- **A (권장)** R1 + `scene.ts`의 `antialias: true → false` 한 줄. 잰 대로 0/30. 대가: 실제 GPU 브라우저에서 육각 테두리·선이 계단져 보일 수 있다(시각 변경 — 23·26의 GPU 확인 때 같이 봐 달라고 PR에 적는다).
- B R1 + R2(늦은 프레임 뒤 쉬기). 계획이 `page.clock` e2e 25곳과의 충돌 위험으로 기각한 안. 재지 않았다.
- C 정적 지형을 텍스처로 캐시(`cacheAsTexture`). 그리기 값을 줄일 가능성이 크지만 재지 않았고 확대 시 흐림 처리가 필요하다(변경이 더 크다).
- D R1만 두고 남은 간헐 실패(2코어 3/30)를 후속으로 넘김.

## 작업 트리 상태 (커밋 안 됨, 계획 순서상 뒤 묶음)
- 32: `src/api/index.test.ts`(30초 한도+이유 주석), `src/api/fake/decisions.test.ts`(2.5초 폴링, 30.5·181초 포함) — 부하 재측정 전.
- F-1: `src/api/replayPlayer.ts`(걸음마다 `recordLosses`, 진영 시야는 `battleView` 점수), `src/api/types.ts` 주석, `ko.replay.scoreSeen`, `ReplayScreen.tsx` 안내 줄, `e2e/replay.spec.ts` 끝 점수를 전체 시야에서, 새 `src/api/replayScore.test.ts`(고정 대역 전투 800/800 → 1/2, 저장점 앞뒤). 고치기 전 실패·후 통과, 변이(`recordLosses` 빼기) 실패 확인(`u5-F1-mutant-no-recordLosses.log`). e2e 미실행.

## 기준선(묶음 0)
typecheck·lint·test·engines 통과. e2e(`HEAP_CHECK=1`) 101 통과·1 실패(`roster.spec.ts:37` BT-5, `grip.boundingBox` 90초 시간 초과 — 같은 주 스레드 포화로 보인다 [inferred])·1 건너뜀(`b0-e2e.log`).

## host 결정 (같은 날)

host가 먼저 싼 확인 하나를 시켰다: CI 러너와 같은 4 vCPU로, R1만 둔 코드(antialias 그대로)에서
`taskset -c 0-3 npx playwright test e2e/navigation.spec.ts --repeat-each=30 --retries=0`.
결과: 60건 모두 통과, 실패 0(`u1-33-nav-repeat30-taskset0-3-R1.log`). 그래서 **D**: R1만 두고 antialias는 바꾸지 않았다.
2코어 수치(전 7/30 → 후 3/30)와 antialias 실험(2코어 0/30, 되돌림)은 후속 기록으로 보고서에 남겼다.
