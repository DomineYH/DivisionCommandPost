# m2-review host 결정 (통합 브랜치 코드 리뷰, HEAD 3659cc4)

리뷰: `WO-m2-review-standards-r1.md`(표준 축), `WO-m2-review-spec-r1.md`(명세 축). 두 검토자는 저장소 규칙(위임 역할은 Herdr 패널)에 따라 새 컨텍스트의 패널 두 개로 나란히 돌렸다(agy gemini-4-neon high).

- 고친 것(단일 수정 지시서 WO-m2-review-fix-r1, 독립 검증 WO-m2-review-fixrev-r1 PASS, 병합): 복원 검사의 `Order::Attack.since`·`Patrol.t0`, `path.rs`의 `i128` 축소, engines의 wasm32 clippy, 쓰이지 않는 `Live.save`, 용어집 금지어 주석, `battle.spec.ts`의 기다림.
- 고치지 않고 사용자에게 넘긴 것:
  - 코어 전반의 `usize`(ADR 결정 1 R9: `combat.rs:18`, `path.rs:86`, `deploy.rs`, `weather.rs:28`, `hex.rs`) — 규칙 코드의 구조 리팩터링이라 기능 변경과 분리한다(CLAUDE.md Code Quality). 후속 이슈 감.
  - 구조 냄새(판단 사항): `fog.ts`의 `matchResult` 분리, `live.rs` 373줄, `Reject::PatrolUnavailable` 세분화, `Known::note`와 `Live::ai_order`의 중복, 지형 `u8` 매직 넘버, 걸음 네 필드, `SHELL_A/B` 이름.
  - #50: `max.tubes`의 정수 보정, 기록 없는 비용 9칸의 분류, "식 없음" 예외 — 식의 선택이라 사용자의 PR 검토(D1~D11)에서 정한다.
  - `Patrol.eta`는 복원에서 상한을 보지 않는다(수정 작업자의 범위 밖 지적).
- 이 수정에는 Jev 호출을 하지 않았다: 스펙 #45 안에서 리뷰가 지목한 결함의 수리이고, 위험은 standard로 host가 정했다(구현자 + 독립 검증). 기록은 이 파일과 wf-49.json의 coordinator_decisions.

## 2차 리뷰 (80bb064..78342b8, #53·#54·#55) — host 결정 2026-12-21

보고서: `WO-m2-review-standards-r2.md`(확실한 위반 0, 판단 6), `WO-m2-review-spec-r2.md`(비차단 3). 수정 지시서 `WO-m2-review-fix-r2` 하나로 모은다.

고친다:
- 명세 3 (+ wf53 revD F3): `src/api/core/data.ts`가 `status === "calc"`일 때만 기록을 출처로 낸다.
- 명세 2: 내장 AI 진영 안의 수동 지정 부대에도 교리가 쓰이지 않는다는 테스트.
- 표준 2·3: 균형 도구의 크레딧 인자 이름과 1.3배 계산 중복, 승·무·패의 이름 없는 배열. 출력은 한 글자도 바뀌지 않아야 한다.
- wf55 revA F1: 출하 자료의 배열 순서 = 열거형 번호 단언.
- wf56 rev F-1·F-2: `docs/checks/m2.md`의 세는 범위 문구, 중국군 대대 정원 850 결정과 낡은 특성 문구의 명시.

고치지 않는다(까닭):
- 명세 1(지침문 틀이 교리 6종 중 3종): 나머지 3종은 값이 전부 "미정"이라 쓸 문장이 없다. 값이 채워질 때 생성기가 크게 실패하는 것이 맞는 동작이다. 후속(#51·#52).
- 표준 1(`balance.rs` 343줄): 검토 신호이고 분석용 예제 하나다. 나눌 경계가 뚜렷하지 않다.
- 표준 4(교리 등급을 열거형으로): 굳은 시험 자료 `data_fixed.rs`와 정규 바이트를 건드린다. 얻는 것보다 위험이 크다. 후속 후보.
- 표준 5(연도 정규식): 원본 JSON의 표기 관례를 바꿔야 한다. 후속 후보.
- 표준 6(`probe.rs` 인자 묶음): 시험·도구 전용 함수 넷. 후속 후보.
