# M2 통합 브랜치 명세 축 검토 (HEAD 3659cc4)

대상: `#45` 하위 완료 티켓 `#46`·`#47`·`#48`·`#49`·`#50` (`#51`~`#56` 제외).
종합: 다섯 티켓의 핵심 규칙 이식, 네이티브·WASM 결정성 대조, 안개 걸러내기, WASM 경계 교체, 능력치 산정 도구는 명세를 충실히 따랐다. 다만 아래 부분 누락과 검증 구멍이 남아 있다.

## (a) 빠졌거나 부분적인 요구 사항

1. **#50 탐지 거리·방열 시간 식 예외 및 사용자 승인 대기**
   - 명세(`#50`): "능력치마다 식: 병력, 대인 화력, 대장갑 화력, 방호, 기동 수단, 탐지 거리, 사거리, 탄약, 보유 상한. 표에 없는 내부 값(`arm`, `vr`, `vo`, `emp`, `fp`)도 다룬다." · "[ ] 사용자가 식을 PR에서 검토하고 승인했다."
   - 코드: `scripts/stat-table.ts:95-120`, `docs/research/stat-formulas.md:55,96,120,129`에서 탐지 거리(38칸)·방열 시간(14칸)·비도보/비장갑 방호는 식 없이 `식 없음` 예외 처리했다. 또한 `#50` 식(초안 D1~D11, `stat-formulas.md:4,74-92`)과 `#46` 규약(`docs/adr/0001-determinism-contract.md:3`, 상태 "제안")은 PR 사용자 확정이 아직 남아 있다.

2. **#46 `engines`의 WASM 타깃 `clippy` 누락**
   - 명세(`#46` 수용 기준 1·구현 보고): "`crates/core`에 부동소수 연산이 없다(clippy의 `float_arithmetic`을 거부로 설정)." · "`clippy`(`float_arithmetic` 거부, 네이티브·WASM 타깃)"
   - 코드: `scripts/engines.sh:9`에서 `#49`(커밋 `1ce4c6b`)가 `--target wasm32-unknown-unknown` clippy 호출을 삭제해 네이티브만 검사한다. 현재 `crates/core/src`에 `cfg(wasm32)` 분기는 없으나 향후 추가 시 검사가 빈다.

3. **#49 정보 지연 경계 이력의 스냅샷 보존 미구현**
   - 명세(`docs/adr/0001-determinism-contract.md:462-463`): "**#49** (정보 지연이 있는 실전): … 경계 이력(직전 장부와 그 시각)은 코어 스냅샷과 함께 보존한다: 상태만으로는 되살릴 수 없다."
   - 코드: `crates/wasm/src/live.rs:290-292`의 `Live::save()`는 `self.b.save()`만 돌려주고 `self.shown`을 저장하지 않으며 복원 메서드도 없다. M2 가짜 서버는 메모리 실행이라 당장 호출하지 않으나 M3 영속화 전 보완이 필요하다.

## (b) 범위 초과 (요구하지 않은 동작)

- **차단할 범위 초과 없음.** `#45` 경계("화면 컴포넌트는 고치지 않는다", "규칙 자체는 바꾸지 않는다", "데모 엔진은 `#55`에서 지운다")와 `#50`("게임 데이터는 아직 바꾸지 않았다")을 지켰다. `src/components/**`·`app/**`·`src/api/types.ts`·`src/engine` 실행 코드는 무변경이다.
- 경미한 항목: `crates/wasm/src/lib.rs:134-136`(`Live::save`)은 `src/api/**` 어디에서도 부르지 않는 미사용 WASM 내보내기다.

## (c) 구현이 틀려 보이는 요구 사항

1. **#47 상태 복원의 지난 시각 검증 누락**
   - 명세(`docs/adr/0001-determinism-contract.md:285-286`): "시각: `minute` 0~2160, `t = 4 × minute` … 지난 일의 시각은 `t`를 넘지 않는다."
   - 코드: `crates/core/src/save.rs:132,140,143`은 `fired_at` 등 5개 시각만 `NEVER..=s.t`로 검증하고, 생성 시각 `s.t`를 담는 `Order::Attack.since`(`crates/core/src/orders.rs:74`)와 `Patrol.t0`(`crates/core/src/orders.rs:153`)의 범위를 검사하지 않아 미래 시각이 든 손상 상태를 통과시킨다.

2. **#50 `max.tubes`의 정수 보정 누락 및 기록 0건 비용의 분류 경계**
   - 명세(`#50` 수용 기준 2·3): "결과표의 모든 값에 식과 입력 기록 id가 있거나, '게임 규칙 값'으로 표시되어 있다." · "식을 바꾸지 않고 입력만 바꿔도 다시 계산된다"
   - 코드: `scripts/stat-table.ts:110`의 `max.tubes`는 나눗셈을 반올림·버림 없이 반환해, `#51`·`#52` 입력이 나누어떨어지지 않으면 정수형 보유 상한(`crates/core/src/types.rs:89` `u8`)에 소수가 나온다. 또한 `scripts/stat-table.ts:204-212`·`docs/research/stat-formulas.md:124`의 비용 9칸은 기록 id가 없지만 `계산`으로 집계된다(`†`·`입력이 모두 게임 규칙 값`으로 별기했으나 PR 검토에서 확정이 필요하다).
