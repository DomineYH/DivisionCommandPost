# M2 2차 리뷰 — 표준 축 (`80bb064..78342b8`)

대상: #53·#54·#55의 사람이 쓴 코드. 도구(clippy, ESLint, `scripts/engines.sh` 금지 구문 grep)가 강제하는 항목과 host 결정 사항(`FIXED`, TS 대조 기준 유지, 도감 "출처 미확인", 내장 AI의 `night_attack` 단일 참조, 보정안 미적용)은 제외했다.

## 1. 확실한 표준 위반

없음. 검토 대상 헝크에서 문서화된 표준 위반은 확인되지 않았다.

- `docs/adr/0001-determinism-contract.md`: `crates/core/src/ai/doctrine.rs`의 `Canon` 구현은 선언 순서대로 직렬화하며(결정 4), `crates/core/src/ai/think.rs:113`과 `crates/core/src/probe.rs:52,78,86`의 `usize`는 색인 직전에만 쓴다(R9). `scripts/gen-core-data.mjs:19-24`의 `BigInt` 변환도 +∞ 쪽 반올림(결정 1)과 일치한다.
- `GLOSSARY.md`·`docs/agents/domain.md`: diff에 회피 용어(`_Avoid_`)가 없으며 ADR 충돌도 없다.
- `CLAUDE.md` Testing Policy: #55의 TS 엔진 테스트 삭제분은 `crates/wasm/tests/data.rs:98-124`, `src/api/core/data.test.ts`, `src/api/fake/wasmSim.test.ts`로 검증 범위를 보전했다.
- `eslint.config.mjs`: 경계 규칙과 `src/api/boundary.test.ts:45-59`의 `catalog-notes`·`guidance`·TS 엔진 차단이 일관되다.

## 2. 판단 사항 (리뷰 신호·기준 냄새)

1. **리뷰 신호 + Divergent Change** — `crates/core/examples/balance.rs:1-343`
   `CLAUDE.md` Code Quality("Treat 300 lines as a review signal, not a hard file limit. Split files only when there is a clear responsibility, dependency, or testing boundary.")의 300줄 신호를 넘는 343줄이다. CLI·문서 치환(`fn fill`, `:93`), 통계 계산, `balance.md` 표 생성(`:141-285`), `validation-run.md` 사례 보고(`fn case`, `:287-337`)가 한 파일에 모여 두 문서의 변경 이유가 겹친다.
2. **Mysterious Name + Duplicated Code** — `crates/core/examples/balance/batch.rs:22,28-37`, `crates/core/examples/balance.rs:33,151,262,276`, `crates/core/src/probe.rs:53`
   `Job.credits: [i32; 2]`(`batch.rs:22`)는 `[0]`이 1.3배 전 기준값이고 `[1]`만 방어측 실제 크레딧이다. 이 때문에 `const TRIALS: [[[i32; 2]; 2]; 2] = [[[88, CREDITS], [77, CREDITS]], [[CREDITS, 80], [CREDITS, 60]]];`(`balance.rs:33`)의 의미가 불투명하고, `Job::setup`(`batch.rs:28-37`)은 `auto_setup_of`를 두 번 호출해 각 진영 절반을 버린다. 또한 `round_div(... * 13, 10)`이 `probe.rs:53`과 `balance.rs:151,262,276` 네 곳에 중복된다. 양측 실제 크레딧을 받는 설정 도우미로 모으면 둘 다 해소된다.
3. **Primitive Obsession** — `crates/core/examples/balance/batch.rs:125`, `crates/core/examples/balance.rs:135,139,161,198,245`
   승/무/패를 이름 없는 `[i64; 3]`으로 주고받아 방어측 집계에서 `let [dl, dd, dw] = results(...)`(`balance.rs:161`)처럼 위치로 뒤집어 풀고 `shares(...)[0]`과 `all[0] < all[2]`(`:245`)를 색인으로 읽는다. 작은 `Wdl` 구조체로 묶으면 안전하다.
4. **Primitive Obsession** — `crates/core/src/ai/doctrine.rs:8-14`, `crates/core/src/ai/think.rs:115-118`
   3단계 등급을 `Option<u8>`로 두어 `think.rs:115-118`이 `(Some(2), true)`·`(Some(0), true)`로 분기한다. `#[repr(u8)]` 열거형(`Grade`)은 ADR 0001 결정 4의 정규 바이트를 그대로 유지하면서 범위 밖 값을 형으로 막는다.
5. **Primitive Obsession** — `scripts/gen-core-data.mjs:132`
   변화 시점 연도를 표시 이름에서 정규식(`it.n.match(/(\d{4})[^·()]*~/)?.[1] ?? null`)으로 추출해 `scripts/stat-table.ts:185`의 `"~"` 판별과 같은 문자열 관례에 기댄다.
6. **Data Clumps** — `crates/core/src/probe.rs:44-76`
   `(map, nations, seed, ..., commanders)` 인자 묶음이 `auto_setup_of`, `auto_setup`, `deployed`, `deployed_of` 네 함수 시그니처에 반복된다.

RESULT_SUBMITTED /mnt/c/dev/DivisionCommandPost/.routing/evidence/WO-m2-review-standards-r2.md
