# WO-wf88-plan-r1: 자기 진영 기준 보정(#88) 구현 계획

과제: 웹 브라우저 역사·군사 교육 게임 「사단 지휘소」에서 자기 진영만 보고 크레딧과 점수를 보정한다. 기준은 main `57637de`, 명세는 `orders/spec88.md`다.
표시: **measured**는 사본(`wf-88-lab/after`)에 시제품을 넣어 잰 것, **inferred**는 코드를 읽고 추론한 것, **guess**는 짐작이다. 표시가 없는 `파일:줄`은 `57637de`의 줄이다.

## 0. 권장안 요약

1. `nations.json`에 값 둘만 적는다. 일본 육군 `def_credit_pct` 115, 인민지원군 `atk_points` 6. 나머지 진영은 생성기가 중립 값(100, 0)을 넣는다.
2. 크레딧 셈은 코어 함수 하나(`deploy::credits`)로 하고 서버도 WASM으로 그것을 부른다. Rust와 TS에 따로 있던 1.3배 셈은 지운다.
3. 편성 응답의 `credits`를 **진영별 값**으로 바꾼다. 화면은 고른 진영의 값을 꺼내기만 하고, 제출 때 서버가 다시 판정한다.
4. 점수에는 목표·손실과 나란히 **셋째 부분 `bonus`**를 둔다. 합은 도우미 하나로 셈한다.
5. **규칙 판 `core-4`와 상태 형식 2는 그대로 두고 데이터 판만 바뀐다.** 고정 리플레이 다섯 개를 다시 만든다.
6. 전투 진행은 바뀌지 않는다. 같은 편성으로 48조합을 돌려 매시간 상태 바이트가 앞 판과 모두 같았고, 인민지원군이 공격한 12판의 점수만 정확히 +6이었다(measured).
7. **사용자가 알아야 할 사실:** 일본 육군은 살 수 있는 것을 다 사도 128이다. 크레딧 130 방에서는 150을 받아도 더 살 것이 없어 **보정이 아무 효과도 없다**(measured, 7절 Q1).

## 1. 두 값의 자리

```json
"def_credit_pct": { "value": 115, "status": "rule", "why": "균형 보정" }   // ija
"atk_points":     { "value": 6,   "status": "rule", "why": "균형 보정" }   // pva
```

| 길 | 할 일 |
| --- | --- |
| `docs/research/data/nations.json` | 위 두 줄. `{value, status, why}`는 `catalog-notes.json`의 칸 형식을 따른 것이다 |
| `scripts/gen-core-data.mjs:49` `nation` | `hold` 뒤에 두 필드를 넣는다. 칸이 없으면 중립 값, `status`가 `rule`이 아니면 오류 |
| 같은 파일의 `notes()` | 두 칸을 `factions[k].balance`에 옮기고 `summary.rule["균형 보정"] = 2`로 센다. PRD:192가 게임 규칙 값을 "표시하고 개수를 센다"고 정했다. `docs/research/README.md:66`의 380칸/287칸은 382칸/289칸이 된다(inferred, 시제품에 넣지 않음) |
| `crates/core/src/types.rs:107` `Nation` | `def_credit_pct: i32`, `atk_points: i32` |
| `data_fixed.rs:13,25,37,49` | 손으로 `100, 0`을 넣는다. 시험 자료는 중립으로 둔다 |
| `crates/wasm/src/data.rs` → `src/api/core/data.ts:81` → `Faction`(`src/api/types.ts`) | `defenderCreditPct`, `attackerPoints`. 화면 문구에만 쓴다 |

- **"공방마다 하나씩"은 권하지 않는다.** 진영 넷 × 공방 둘 × 값 둘이면 16칸이고 14칸이 뜻 없는 중립 값이다. "필요한 둘만"은 값 두 칸, 필드 두 개다. 다른 조합을 보정하기로 하면 그때 늘린다.
- **반올림**은 정수 `round_div(base × pct, 100)` 한 곳에서만 한다. 방어 115%는 80/100/130 → 92/115/150, 공격 130%는 104/130/169다(measured). JS로 `100 * 1.15`를 셈하면 114.99999999999999라 TS에 곱셈을 남기지 않는다.
- 필드 이름을 잘못 쓰면 조용히 중립 값이 된다. AC6 시험이 출하 값 여덟 칸을 모두 단언해 막는다.

## 2. 크레딧

```rust
pub fn credits(n: &Nation, side: Side, base: i32) -> i32   // deploy.rs. 공격 130%, 방어 n.def_credit_pct
```

| 쓰는 곳 | 바꿀 것 |
| --- | --- |
| `src/api/fake/battle.ts:239` `creditsFor` | `creditsFor(m, side, faction)`이 WASM `credits`를 부른다 |
| `battle.ts:257` 편성 응답 | 진영마다 셈한 `Record<FactionId, number>` |
| `rooms.ts:247` 최종 검증 | `req.faction`으로 판정한다. **서버가 마지막 판단**이다 |
| `rooms.ts:75` 내장 AI 구매 | `AI_FACTION`을 넘긴다. 제품의 내장 AI 상대는 늘 북한군이라 값은 그대로다 |
| `seed.ts:38,58` 데모·씨앗 | `factions[side]`를 넘긴다 |
| `Army.tsx:22,32,155,164,166` | `slot.credits[faction]`. 저장된 편성을 불러와도 진영이 함께 바뀌므로 다시 판정된다(inferred) |
| `probe.rs:41-68` | `attacker_credits`와 `bought`를 지우고 `auto`가 `credits`를 부른다 |
| `examples/balance.rs`, `examples/balance/batch.rs`, `tests/balance.rs:15-31` | 크레딧을 자료에서 읽는다(5절) |
| `src/tests/dataset.rs:16,84,95` | 진영·공방별 실제 크레딧으로 구매를 검사한다 |
| 그대로 둘 곳 | 리그전 표준 편성(`core/data.ts:31,77`), 방의 기본 크레딧 80/100/130(`rules.ts:20`, `rooms.ts:83,203`), 크레딧을 직접 적는 `record_replays.rs:18` |

**API 계약 후보**

| 후보 | 판단 |
| --- | --- |
| **A. `LoadoutSync.credits: Record<FactionId, number>`** (권장) | 진영을 고르기 전에도 네 값이 다 있고 화면에 셈이 없다. 내 쪽 값만 담으므로 상대 진영이 새지 않는다 |
| B. `credits: number`를 두고 화면이 카탈로그 배율을 곱한다 | 반올림이 두 벌이 되고 화면과 서버가 어긋날 수 있다 |

## 3. 점수

`ScoreParts`(`types.ts:93`)와 Rust `Score`·`Tally`에 `bonus`를 더한다. 공격측이면 그 진영의 `atk_points`, 방어측이면 0이다.

- **목표 점수에 합치는 안은 권하지 않는다.** 필드는 늘지 않지만, 목표를 하나도 쥐지 않아도 "점유 목표 vp 합"(`ko.ts:402`)이 6이 되어 이름이 거짓이 되고 까닭을 보여 줄 수 없다.
- **안개 속에서도 늘 보인다.** 상대의 진영은 편성이 끝나면 공개되므로 새는 정보가 없다(`battle.ts`의 `opponent.faction`).

| 쓰는 곳 | 바꿀 것 |
| --- | --- |
| `view.rs:100,138` 구조체, `:171` `tally`, `:275` 안개 속 점수 / `battle.rs:247` `score` | `bonus`를 더한다. 승·무·패는 이 점수로 갈린다 |
| `crates/wasm/src/names.rs:132,136` | JSON에 `bonus`. `live.rs`와 `replay.rs`는 이 함수를 쓰므로 그대로다 |
| 합을 따로 셈하는 네 곳: `StatusBar.tsx:10`, `ResultView.tsx:13`, `ReplayScreen.tsx:155`, `result.ts:15-19` | 새 `src/api/score.ts`의 `scoreTotal` 하나로 바꾼다. 화면은 `@/api`에서 가져온다 |
| `fog.ts:128-150`(대역), `result.ts:9`(무효), `deploy.ts:53`, `map/fixture.ts:118` | `bonus: 0` |
| 배치의 `lead`(`batch.rs:74`)와 `verdicts`(`:137`) | `score`를 읽으므로 저절로 들어간다 |

- 점수를 저장하거나 순위에 쓰는 코드는 아직 없다. 전적과 순위표는 고정 자료(`fake/data.ts:57-75`)다. PRD:492의 "점수 득실 합계"는 뒤의 일이다(Q4).
- 내장 AI(`crates/core/src/ai/*`)는 점수를 읽지 않는다. 전투는 시간이 다 되거나 한쪽 기동 부대가 전멸할 때 끝나며 점수와 무관하다.

## 4. 판 번호와 다시 만들 것

| 판 | 결정 | 근거 |
| --- | --- | --- |
| 규칙 판 `core-4` | **유지** | ADR 0001:458-459: 자료에 필드를 더하는 것은 데이터 판이 가리고, 같은 자료에서 판정이 달라질 때 규칙 판을 올린다. 중립 값이면 앞 판과 같다. #80(`eafc059`)이 같은 길이었다 |
| 데이터 판 | **저절로 바뀜** | `7f6067dc…` → `f841b775…`(measured. 필드 자리와 값이 1절과 같을 때) |
| 상태 형식 2 | **유지** | 상태 본문에 점수가 없다. 데이터 판이 다른 옛 기록은 이미 거절된다 |

필드와 그것을 읽는 코드는 **한 커밋**에 넣는다. 나누면 같은 데이터 판에서 판정이 다른 커밋이 생긴다.

- **`npm run data`가 다시 만드는 것:** `data_catalog.rs`, `catalog-notes.json`, `src/api/core/pkg`, 고정 리플레이 다섯, `golden_hashes.txt`. 사본에서 바뀐 줄은 리플레이의 `dataVersion`·`endHash`와, 기준 해시의 `data`·`battle.*` 셋·`view.*` 셋뿐이었다(measured).
- **손으로 고칠 것:**
  - `src/api/replay.test.ts:137`의 끝 해시
  - 거절할 옛 데이터 판 목록에 `7f6067dcb4e02aae8292f79db715f0dd1cb97d5ed8d270f223a54dcd84fa4048` 추가: `replay.test.ts:119-123`, `crates/replay/tests/parse.rs:136-141`(#80의 전례)
  - `crates/core/tests/golden.rs` 머리 주석: 점수에 필드가 늘면 `view.*`도 움직인다
- `core-4`라는 문자열과 리플레이 파일 이름은 고치지 않는다.

**AC7 증명 세 겹**
1. 이미 잰 것: 세 전장 × 16조합, 시드 7, 같은 편성(공격 130, 방어 100). 매시간의 상태 바이트(머리 제외)가 48판 모두 같다. 점수는 인민지원군 공격 12판에서만 달라졌고 차이는 모두 +6이다(measured).
2. 저장소에 남길 시험: 보정 값만 다른 두 자료로 같은 편성을 돌려 상태가 같고 점수만 6 다름을 단언한다.
3. 배치 표: 일본 방어도 인민지원군 공격도 아닌 27칸은 앞 판과 글자까지 같아야 한다. 인민지원군이 일본이 아닌 상대를 공격하는 9칸은 손실과 길이가 같고 점수 차 중앙값만 +6이어야 한다. 어긋나면 멈추고 보고한다.

두 판을 견줄 때는 **`CARGO_TARGET_DIR`을 판마다 나눈다.** 한 폴더를 같이 쓰자 cargo가 앞 판의 실행 파일을 다시 써서 거짓 "일치"가 나왔다(measured. 나눠서 다시 쟀다).

## 5. 화면, 배치, 문서

**화면의 글.** 문구는 카탈로그 값으로 만들고 진영 이름으로 가르지 않는다.

| 자리 | 글 |
| --- | --- |
| 편성, 진영 선택(`Purchase.tsx:11-25`) | 지금 공방에서 보정이 걸리는 진영의 라벨 안에 "방어 크레딧 1.15배" 또는 "공격 점수 +6". 고르기 전에 알 수 있고 스크린 리더가 라디오 이름과 함께 읽는다 |
| 편성, 장부(`Army.tsx:168`) | 지금 문구 뒤에 고른 진영의 문장. "진영 보정: 방어할 때 크레딧을 1.15배 받는다. 역사 자료가 아닌 게임 규칙이다." / "진영 보정: 공격할 때 점수 6점을 갖고 시작한다. …". `role="status"`인 요소를 늘 두고 글만 바꾼다 |
| 상태 막대(`StatusBar.tsx:44`, `ko.ts:212`) | 0이 아닐 때만 끝에 " + 진영 보정 6". 이미 `aria-describedby`로 이어져 있다 |
| 결과(`ResultView.tsx:81-93`, `ko.ts:399`) | 어느 한쪽이 0이 아니면 "진영 보정" 줄. 점수식 문구에도 "+ 진영 보정" |
| 리플레이(`ReplayScreen.tsx:155`) | 총점에 넣고, 0이 아니면 "(진영 보정 6 포함)" |

- `GLOSSARY.md` 새 용어: "**진영 보정**: 진영과 공방에 따라 크레딧이나 점수에 더하는 게임 규칙 값. 역사 출처가 있는 값이 아니다. _Avoid_: 덤, 핸디캡, 버프"
- 진영 도감에는 넣지 않는 쪽을 권한다. 도감은 부대별 값만 보이고 야간 배율 같은 진영 값도 보이지 않는다(Q3).

**배치 프로그램.** 두 값을 자료에서 읽는다. 크레딧 시험(`TRIALS`, `trials`)과 `Credits` 구조체는 지우기를 권한다(Q2). 값이 정해졌고 다시 고르지 않기로 했기 때문이다. 사본에서 이렇게 고쳐 컴파일과 `tests/balance.rs`가 통과했다(measured). 전체 실행은 15,600판에서 9,600판으로 줄어 41분이 약 25분이 된다(inferred, 판 수에 비례한다고 봄).

| 문서 | 고칠 것 |
| --- | --- |
| `docs/research/balance.md` | `:4`("바꾸지 않았다"), `:13`(시간·판 수), `:32`(크레딧 설명과 코드 줄), `:34`(점수식), `:36`(덤은 이제 보정 뒤에 남은 덤), `:66-71`, `:132-171`의 "지금 판" → "커밋 `57637de`", 「까닭」 `:197`, 「보정안」 `:229-269`, 「#53 대조」 `:271-283` |
| 「보정안」 절 | 결정(#88)과 값 둘, 까닭으로 다시 쓴다. 옛 시험 표와 권고는 "보정 전(`57637de`)의 기록"으로 남긴다. 덤보다 크레딧을 권한 문단에는 사용자가 인민지원군에 점수를 고른 사실을 적는다 |
| 새 절 「진영 보정의 앞과 뒤」 | 바뀐 7조합의 앞뒤 승/무/패, 차이, 표준오차, 배. 셈법은 앞의 두 절과 같다. 20~80%를 벗어난 조합은 그대로 적고 보고한다 |
| `docs/research/validation-run.md` | 횡성과 백마고지(인민지원군 공격)에는 +6이 걸리고 다부동에는 걸리지 않는다. 새 승률 옆에 보정 전 값(횡성 12/80, 백마고지 9/83)을 나란히 적고, **역사 대조의 결론은 보정 전 점수로 낸다.** 보정은 역사 근거가 아니고 전투 진행은 같기 때문이다. 요약 표, `:31`, 사례 2·3, `:167-170`의 "이 안은 제안일 뿐" |
| PRD | `:91` 편성, `:102` 승패, `:108` 크레딧 배율, `:188` 정한 보정, `:225` OR-1, `:240` BT-6, `:614` 결정 표 |
| ADR 0001 | `:466` 끝에 "#88(진영 보정)은 자료 필드라 데이터 판만 바뀐다" |

## 6. 시험 계획(test_first)

| AC | 시험 파일과 단언 | 고치기 전의 실패 |
| --- | --- | --- |
| 1 | `src/api/fake/server.test.ts:42-56`: 방어 `{rok:100, kpa:100, pva:100, ija:115}`, 공격은 모두 130. 일본 방어 115는 받고 116은 `credit_exceeded`. 80/130 방은 92/150 | `credits`가 숫자 하나이고, 115 편성이 거절된다 |
| 1 | `src/tests/dataset.rs`: `credits` 값 표(80/100/130 × 공방 × 진영) | 함수가 없어 컴파일 오류 |
| 2 | `dataset.rs`: 일본 방어 구매가 115 이하이고 100보다 크다. `seed.test.ts`: `factions.defender = "ija"`의 데모 편성이 115로 산 것과 같다 | 100어치만 산다 |
| 3 | `src/tests/view.rs`: 인민지원군 공격이면 시작부터 `score()[0]`이 6 높고 방어면 0. 점수 차가 −2에서 +4가 되면 판정도 바뀐다 | 0 |
| 4 | `view.rs:387-409`, `crates/wasm/tests/live.rs:61`, `replayScore.test.ts`, `ResultView.test.ts`: 부분의 합 = 총점, 전투·결과·리플레이의 `bonus`가 같다 | `bonus`가 없다 |
| 5 | `e2e/army.spec.ts:68-99`: 방어에서 일본군을 고르면 남은 크레딧 115, 다른 진영이면 100, 보정 문장이 보인다. 공격에서 중국군이면 +6 문장 | 100이고 문장이 없다 |
| 6 | `dataset.rs`: 출하 값이 일본 115, 인민지원군 6, 나머지는 모두 100/0. `catalog.test.ts`: `status`가 `rule`이 아니면 생성기가 거절하고 개수는 2 | 필드가 없다 |
| 7 | `crates/core/tests/determinism.rs`: 4절의 둘째 증명 | 필드가 없어 컴파일 오류 |
| 8 | `crates/core/tests/balance.rs`: 배치의 편성이 `credits`로 산 것과 같다 | 일본 방어가 100 |

- 일본 육군 경계 편성(measured): 115 = 보병연대 3, 75mm 2, 105mm 1, 정찰 1, 전차 1, 공병 1, 대전차 2. 116은 여기서 75mm를 1로, 전차를 2로 바꾼 것이다. 128이 상한이라 130 방의 초과 시험은 만들 수 없다.
- **기대값이 바뀔 시험**(measured, 사본에서 실패를 셈):
  - Rust: `live.rs:61`이 실패. `src/tests/view.rs`의 구조체 두 곳은 컴파일 오류
  - vitest 525개 중 8개: `leaks.test.ts:43`, `seed.test.ts:20`, `server.test.ts:42`, `wasmSim.test.ts:42`와 그 스냅샷, `replay.test.ts:137`, `replayScore.test.ts:17`, `ResultView.test.ts:10,66`
  - 나머지 Rust 시험과 vitest 515개는 통과. 타입 오류는 `ResultView.test.ts`에만 남음
  - 사본에는 5절의 새 문구를 넣지 않았으므로 문구를 보는 시험은 더 바뀔 수 있다(guess)

## 7. design_note, 순서, 위험, 열린 질문

- **data_shape:** `Nation { def_credit_pct, atk_points }`, `Score/Tally/ScoreParts { objectives, enemy_losses, bonus }`, `LoadoutSync.credits: Record<FactionId, number>`.
- **state_owners:** 값은 `nations.json`, 크레딧과 점수 셈은 코어, 제출 판정은 서버가 갖는다. 화면은 고른 진영만 갖는다. 새 상태는 없다.
- **boundary:** WASM에 `credits(nation, side, base)` 하나가 늘고 점수 JSON에 `bonus`가 붙는다.
- **후보:** ① 코어가 셈하고 서버가 진영별 값을 준다(권장). ② TS가 카탈로그 배율로 셈한다: WASM 함수는 줄지만 반올림이 두 벌이 되고 배치와 제품이 어긋날 수 있다.

**커밋 순서**(각 커밋에 그 시험을 먼저 쓴다)
1. 자료·생성기·코어·WASM·배치 프로그램, `npm run data` 산출물, 가짜 서버와 API 계약, 타입이 요구하는 화면 최소 수정. 나누면 중간 커밋의 typecheck가 깨진다.
2. 화면 문구와 e2e.
3. PRD, `GLOSSARY.md`, ADR.
4. `npm run balance` 한 번과 두 연구 문서, `docs/research/README.md`.

**소유 파일**
- 자료·코어: `docs/research/data/nations.json`, `scripts/gen-core-data.mjs`, `crates/core/{src,examples,tests}`에서 위에 적은 파일, `crates/wasm/src/{data,lib,names}.rs`, `crates/wasm/tests/live.rs`, `crates/replay/{fixtures,tests/parse.rs}`
- API: `src/api/{types,index,score}.ts`, `src/api/core/{data,index}.ts`, `catalog-notes.json`, `src/api/fake/{battle,rooms,seed,fog,result}.ts`
- 화면: `src/components/army/{Army,Purchase}.tsx`, `battle/StatusBar.tsx`, `result/ResultView.tsx`, `replay/ReplayScreen.tsx`, `deploy/deploy.ts`, `map/fixture.ts`, `src/messages/ko.ts`
- 6절의 시험, `src/research/catalog.test.ts`, `e2e/army.spec.ts`, 5절의 문서

**위험**
- 근거 승률은 120판씩이다. 새 배치(600판씩)에서 일본→일본(25/57), 인민지원군→일본(24/55)은 20% 문턱에 가깝다. 벗어나도 값을 다시 고르지 않고 보고한다.
- 인민지원군은 아무것도 하지 않아도 +6에서 시작하므로 방어측이 8점 이상을 내야 이긴다(2점 차부터 승). 목표 점수의 합이 7인 횡성에서 가장 크게 느껴진다(`balance.md:36`).

**열린 질문**(권장안대로 진행할 수 있다)

| # | 질문 | 권장 |
| --- | --- | --- |
| Q1 | 크레딧 130 방에서는 일본 육군의 보정이 효과가 없다. 그대로 둘까 | 그대로 둔다. 명세의 값과 상한을 지키고, PRD와 `balance.md`에 이 한계를 한 줄로 적는다 |
| Q2 | 배치의 크레딧 시험을 지울까 | 지운다. 옛 표는 문서에 남긴다. 남기면 실행 시간이 줄지 않고, 보정 위에 또 보정한 값이 나온다 |
| Q3 | 진영 도감에도 보일까 | 이번에는 보이지 않는다. 편성 화면만으로 AC5를 채운다 |
| Q4 | 순위 동점을 가르는 "점수 득실 합계"에 보정을 넣을까 | 넣는다. 점수는 하나라는 규칙과 맞는다. 지금 고칠 코드는 없다 |
| Q5 | 표준 편성이 고정된 리그전에서도 크레딧 115와 문구를 보일까 | 같게 보인다. 명세가 모든 경기 종류에 같다고 정했다. 편성은 바뀌지 않는다 |

## 8. 확인하지 않은 것

- 균형 배치(지시에 따라)와 e2e는 돌리지 않았다. 새 승률과 e2e에서 바뀔 곳은 추론이다.
- 시제품에는 근거 JSON의 `balance` 칸, 화면 문구, 새 시험이 없다. lint는 고친 폴더만 돌려 오류 0, 경고 1이었다.
- 저장소 worktree는 고치지 않았다. 시제품은 `/home/dominelinux/wt/DivisionCommandPost/wf-88-lab/after`에 참고용으로 남겼다.
