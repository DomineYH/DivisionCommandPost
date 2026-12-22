# M2 통합 브랜치 명세 축 리뷰 2차 (`80bb064..78342b8`)

대상: #53(조사 데이터 반영)·#54(균형 배치와 역사 대조)·#55(데모 엔진 걷어내기). host 결정(`wf53-host-decisions.md`, `wf55-host-decisions.md`)으로 이미 확정된 항목은 제외했다.

## 요약 판정

**PASS (차단 지적 없음, 비차단 지적 3건)**. #53·#54·#55의 수용 기준과 #45 공통 경계(화면 컴포넌트·`src/api/types.ts` 무변경, `crates/core/src` 부동소수·비결정 컨테이너 0건, `GLOSSARY.md` 금지어 0건, ADR 0001 정규 바이트·데이터 판 규약)를 대체로 충실히 충족한다. #54와 #55는 누락·오류 없이 수용 기준을 모두 만족한다.

## (a) 빠졌거나 부분적인 요구 사항

1. **#53 외부 AI 진영 지침문 생성이 행동 매개변수 6종 중 3종만 지원** (`scripts/gen-core-data.mjs:69,125-129`, `docs/research/data/catalog-text.json:11-27`)
   - 명세 인용(#53 「무엇을 만드나」): `"교리 프로필을 내장 AI의 진영별 행동 가중치에 반영하고, 외부 AI 지휘관에게 주는 진영 지침문을 만든다."` / PRD 5.5: `"예: 야간 공격 선호도, 침투 선호도, 포병 반응 지연, 공세 지속 한계, 하급 부대 재량."`
   - `DOCTRINE`은 6개 매개변수를 싣지만 `catalog-text.json:11-27`의 `guidance` 틀은 3종(`night_attack`, `infiltration`, `collapse`)뿐이다. 또한 `gen-core-data.mjs:126`이 `text.guidance[c.stat]?.[c.value]`로 배열 색인만 수행하므로, 추후 #51·#52로 `discretion`이나 수치형(`artillery_delay_min`, `offensive_days`)에 값이 채워지면 생성기가 `지침문 틀이 없다` 예외로 중단된다.

2. **#53 교리 비적용 동작 테스트에 `수동 지정` 부대 사례가 없음** (`crates/core/src/tests/doctrine.rs:89-96`)
   - 명세 인용(#53 수용 기준 2): `"자동 테스트: 교리 프로필이 플레이어의 명령 접수와 판정에 쓰이지 않는다(내장 AI와 지침문에서만 읽는다)."` / PRD 4장: `"내장 AI나 외부 AI로 지휘해도 특정 부대는 수동 지정으로 뺄 수 있다"`
   - `doctrine.rs:89-96`은 양측 `Manual`·`External` 전투만 검증하고 `Builtin` 진영 내 `unit.manual = true` 부대는 다루지 않는다. 다만 `crates/core/src/ai/doctrine.rs:7-15`의 `pub(in crate::ai)`, `crates/core/src/ai/mod.rs:29,43`, `scripts/engines.sh:18`이 정적으로 차단해 실질 위험은 낮다.

## (b) 범위 초과

없음. `scripts/data.sh`, `npm run balance`·크레딧 시험 표, `src/api/fake/__snapshots__/wasmSim.test.ts.snap`, 문서 경로 갱신은 모두 세 티켓의 재현성·회귀 유지 범위 안이다.

## (c) 구현이 틀려 보이는 요구 사항

3. **#53 도감 변환이 `status === "calc"`를 검사하지 않고 기록을 그대로 노출** (`src/api/core/data.ts:35` vs `src/api/core/data.test.ts:75`)
   - 명세 인용(#53 수용 기준 1): `'"게임 규칙 값"은 그렇게 표시되어 있고 개수를 센다.'`
   - 테스트(`data.test.ts:75`)는 `note.status === "calc"`일 때만 출처가 나오길 기대하지만, 구현(`data.ts:35`)은 `records.map((id) => SOURCES[id])`를 무조건 실행한다. 현재 부대 `rule` 225칸은 `records`가 비어 통과하나, 진영 성향·교리처럼 부대 칸에 `"미정"`(기록 보존) 사유가 생기면 게임 규칙 값에 출처가 잘못 표시된다.

## 티켓별 충족 확인

- **#53**: 근거 JSON·카탈로그 정합(`catalog.test.ts`, `dataset.rs`), 교리 격리(`doctrine.rs`, `engines.sh`), 데이터 판 해시(`e5daf794…`)와 옛 판 거절(`parse.rs:134-141`, `replay.test.ts:117-120`), 도감 실제 출처·e2e 목록 충족.
- **#54**: 16조합×3전장×200판(9,600판) 승률·손실 표와 보정안(`balance.md`), 3건 역사 대조(`validation-run.md`), 스레드 무관 시드 재현(`balance.rs`, `tests/balance.rs`) 충족.
- **#55**: `src/engine/**`·`Demo/`·`extract-demo-data.mjs`·`engineSim.ts`·가짜 출처 제거, 전역 lint 차단(`eslint.config.mjs:40-46`, `boundary.test.ts:53-58`), 테스트 대응표 충족.

RESULT_SUBMITTED /mnt/c/dev/DivisionCommandPost/.routing/evidence/WO-m2-review-spec-r2.md
