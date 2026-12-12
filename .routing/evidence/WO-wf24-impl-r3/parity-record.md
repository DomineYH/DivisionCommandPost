## 데모 대조 기록 — 엔진 f680fab(대조 실행은 65a20b8, 그 뒤 엔진은 주석만 바뀜), 데모 HTML sha256 117336413553c01a6d8aa84a09efe1dc25bfd1757426ab09c1766a3bda0c6cc2, node v24.21.0

실행: `PARITY_LONG=1 npx vitest run src/engine/parity.test.ts src/engine/parity.long.test.ts --silent=false` (22 passed, 268초). 원문 출력: `.routing/evidence/WO-wf24-impl-r3/parity-long.txt`.
기본 대조(`npm run test`에 든 것: 시작 상태 3, 명령 2, 기본 6, 야간 1)는 매 커밋 통과.

### 1. 일치 범위
| 전장 | 진영(공:방) | 시드 | 분 | 지휘(공:방) | 명령 수 | 원본 데모와 | 결정 패치한 데모와 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| baek | rok:pva | 7 | 180 | 수동:수동 | 각본 A | 3분.mem.defender.0.4: 데모 null / 이식 "arm" | 일치 |
| dabu | rok:kpa | 11 | 180 | 수동→전환 | 각본 B | 0분.mem.defender.0.4: 데모 null / 이식 "inf" | 일치 |
| dabu | rok:kpa | 12345 | 240 | 내장:내장 | 0 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" | 일치 |
| dabu | rok:kpa | 2024 | 240 | 내장:내장 | 0 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" | 일치 |
| baek | rok:pva | 12345 | 240 | 내장:내장 | 0 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" | 일치 |
| baek | rok:pva | 2024 | 240 | 내장:내장 | 0 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" | 일치 |
| hoeng | pva:rok | 12345 | 240 | 내장:내장 | 0 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" | 일치 |
| hoeng | pva:rok | 2024 | 240 | 내장:내장 | 0 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" | 일치 |
| dabu | rok:kpa | 12345 | 960 | 내장:내장 | 0 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" | 일치 |
| dabu | rok:kpa | 12345 | 2160 | 내장:내장 | 0 | (원본과는 돌리지 않음) | 일치 (끝 점수 14:5, 손실 2999.5/4629.1) |
| dabu | rok:kpa | 2024 | 2160 | 내장:내장 | 0 | (원본과는 돌리지 않음) | 일치 (끝 점수 17:3, 손실 3129.8/5170.7) |
| dabu | rok:kpa | 77 | 2160 | 내장:내장 | 0 | (원본과는 돌리지 않음) | 일치 (끝 점수 13:7, 손실 3886.1/4485.1) |
| baek | rok:pva | 12345 | 2160 | 내장:내장 | 0 | (원본과는 돌리지 않음) | 일치 (끝 점수 14:7, 손실 2972.8/6670.1) |
| baek | rok:pva | 2024 | 2160 | 내장:내장 | 0 | (원본과는 돌리지 않음) | 일치 (끝 점수 14:7, 손실 2636.2/6487.9) |
| baek | rok:pva | 77 | 2160 | 내장:내장 | 0 | (원본과는 돌리지 않음) | 일치 (끝 점수 14:8, 손실 3814.7/6552.6) |
| hoeng | pva:rok | 12345 | 2160 | 내장:내장 | 0 | (원본과는 돌리지 않음) | 일치 (끝 점수 6:12, 손실 6117.5/3598.4) |
| hoeng | pva:rok | 2024 | 2160 | 내장:내장 | 0 | (원본과는 돌리지 않음) | 일치 (끝 점수 6:11, 손실 5338.3/3729.8) |
| hoeng | pva:rok | 77 | 2160 | 내장:내장 | 0 | (원본과는 돌리지 않음) | 일치 (끝 점수 8:10, 손실 6815.1/2755.3) |

"원본 데모와"의 첫 차이는 모두 O1(장부 항목에 병과·대략 병력·진지·이동을 담는 사본)이 추적의 `mem` 열에 값을 더한 것에서 시작한다. 동작으로 갈라지는 분은 3번 표의 결정별 열에 있다.

### 2. 짧은 전투의 주요 수치 (dabu, 시드 12345, 240분, 내장:내장, 크레딧 100)
| 수치 | 원본 데모 | 결정 패치한 데모 | 이식 엔진 | 설명 |
| --- | --- | --- | --- | --- |
| 점수(공:방) | 4:8 | 4:8 | 4:8 | 목표 소유 점수 |
| 손실 인원(공 · 방) | 350.5 · 889.1 | 402.6 · 956.9 | 402.6 · 956.9 | D2(추격은 진영 지식)·D1(잔상 사격)로 교전 경과가 달라졌다 |
| 와해 부대 수(공 · 방) | 0 · 0 | 0 · 0 | 0 · 0 | |
| 목표 소유(5곳) | 방,공,방,방,방 | 방,공,방,방,방 | 방,공,방,방,방 | |
| 탄약 합계(공 · 방) | 12.1 · 1.0 | 13.1 · 1.0 | 13.1 · 1.0 | |
| 평균 사기(살아 있는 부대, 공 · 방) | 92.2 · 77.5 | 91.4 · 80.2 | 91.4 · 80.2 | |
| 부대 수 | 35 | 35 | 35 | |

이식 엔진과 결정 패치한 데모는 240분 내내 모든 추적 값이 같다(`firstDiff` = 없음).

### 3. 다른 점과 근거
처음 갈라지는 분은 "원본 데모 ↔ 그 결정 패치만 건 데모"다(각본 9개 중 대표 dabu 12345 기본 240분, 괄호는 다른 각본의 예). 전체 표는 아래 부록.

| 패치 | 바꾼 규칙 | 결정(이슈·문서) | 처음 갈라지는 분과 부대 |
| --- | --- | --- | --- |
| D1 | 포착이 끊긴 접촉은 장부에서 빼 잔상(칸·시각)으로. 잔상은 90분·재관측으로만 지운다. 내장 AI의 무관측 사격·정찰대 목표는 잔상을 읽는다 | 지시서 ① D1, wf23 Q2 | 21분 장부(공격측 0번 항목 유지/삭제) (baek 7 명령 A: 71분) |
| U1 | 식별 수준은 연속 포착 동안만 잇는다 | 지시서 ① U1 | 198분 seen 수준 2→1 (hoeng: 같음) |
| D2 | 공격의 추격·접수는 진영 지식(toward)만. 사람·외부 AI는 aim, 내장 AI는 분마다 자기 진영 seen | 지시서 ① D2 | 27분 부대 3 order.toward |
| D2b | 후퇴 칸 점수는 포착 중인 적의 관측한 칸만 | 지시서 ① D2b, U3 | 240분 안 같음, 야간 960분에서 923분 공격측 손실 |
| D3 | 부대별 잃은 인원 누계(관측 전용) | 지시서 ① D3, C4 | 5분 부대 2 lost(새 열, 동작 같음) |
| C2 | 미식별 접촉은 칸만 판단에 쓴다(자동 사격 점수) | 지시서 ② C2 | 240분 안 같음 (baek 12345: 11분 부대 35 mission.idx) |
| C3 | 진영 지식은 마지막 관측 칸·수준(같은 순간 자료): 막힌 칸·관측 사격·자동 사격 대상·AI 적 목록이 장부 칸을 읽는다 | 지시서 ② C3 | 86분 부대 12 mission.idx |
| O1(·O2) | 장부 항목은 관측 순간의 사본, 내장 AI는 식별 수준이 허락한 값(병과·대략 병력·진지·이동)만 판단에 쓴다(자동 사격 점수, 철수·대전차·인접 공격 판정, R2-F3의 attack_armor estimate 포함) | 지시서 ② 열린 결정 O1·O2, R2-F3 | 0분 장부 항목 형식(병과 등 추가) (hoeng: 86분) |
| R2F2 | 내장 AI goTo가 목표 칸의 적을 장부로 찾는다 | 지시서 ② 검토 R2-F2 | 106분 부대 4 path (baek: 75분, hoeng·명령 각본: 같음). 다른 결정 패치와 함께면 차이 없음(아래 4번) |
| D5 | (하네스) 방어측 사람 플래그 R.human | 하네스 | 0분 aiTgt(명령 각본에서만) |

O1은 내장 AI의 판단이 데모와 달라질 수 있는 결정이다(host 결정: 첫 차이 표에 따로 행으로 둔다). firstDiff는 첫 차이 하나만 내고, O1은 장부 항목 형식이 첫 관측 분에 먼저 달라지므로, O1의 판단 차이가 원본과 몇 분에 갈라지는지는 이 표로 알 수 없다(측정하지 않음). 이식 엔진이 O1을 건 데모와 같다는 것만 확인했다.

### 4. 오라클로 대조하지 못한 것과 그 대신 둔 테스트
| 대조하지 못한 것 | 이유 | 대신 둔 테스트 |
| --- | --- | --- |
| O4: 하네스의 사람 공격 명령이 장부 칸을 toward로 쓴다 | 대상이 장부에 없으면 명령이 "unseen"으로 빠져 각본의 공격 몇 개가 실행되지 않는다(명령 A 0·70·75분, 명령 B 100분) | determinism.test(장부에 없는 대상은 null), 가짜 서버의 접촉 번호 해석(fog.e2e 8번) |
| R2-F2의 레드 | 다른 결정 패치(D1·O1)와 함께면 이식 엔진에서 R2-F2를 되돌려도 대조 12개가 통과한다(red-R2F2.txt). 원본에만 걸면 갈라진다 | 결정별 첫 차이 표의 R2F2 행 |
| 엔진 사건 기록(돌격·매복·효력사 첫 분·후퇴·점령) | 데모에 없는 바깥 알림. 상태·해시 밖 | engineSim.test(사건 변환, 효력사는 한 번) |
| 가짜 서버의 걸러내기·지휘 방식·리플레이 | 데모에 없는 층 | fog.engine.test(불변식·두 세계·추격), commander.test, replay.test(지연 0·1 실전↔재생 끝 해시) |
| 두 세계의 난수 공유 | 보이지 않는 부대가 행동하면 난수열이 밀린다(계획 U4) | 두 세계 테스트는 보이지 않는 부대가 정지한 판으로 한정 |
| 화면으로 돌린 데모 | 프레임 간격으로 dt를 정해 재현되지 않는다 | 대조 기준은 1분씩 진행한 데모 |

### 부록: 결정별 첫 차이(원본 출력)
| 각본 | 결정 | 원본 ↔ 그 패치만 | 그 패치만 ↔ 이식 엔진 |
| --- | --- | --- | --- |
| 명령 A(baek 7, 수동 180분) | (전부) | 원본 ↔ 이식: 3분.mem.defender.0.4: 데모 null / 이식 "arm" | 결정 패치 전부 ↔ 이식: 같음 |
| 명령 A(baek 7, 수동 180분) | D3 | 6분 부대 n=21 lost: 데모 0 / 이식 0.007159125750282891 | 3분.mem.defender.0.4: 데모 null / 이식 "arm" |
| 명령 A(baek 7, 수동 180분) | D1 | 71분.mem.attacker.1: 데모 [40,374,70,2,null,null,null,null] / 이식 undefined | 3분.mem.defender.0.4: 데모 null / 이식 "arm" |
| 명령 A(baek 7, 수동 180분) | U1 | 같음 | 3분.mem.defender.0.4: 데모 null / 이식 "arm" |
| 명령 A(baek 7, 수동 180분) | D2 | 71분 부대 n=21 path.0: 데모 undefined / 이식 340 | 3분.mem.defender.0.4: 데모 null / 이식 "arm" |
| 명령 A(baek 7, 수동 180분) | D2b | 같음 | 3분.mem.defender.0.4: 데모 null / 이식 "arm" |
| 명령 A(baek 7, 수동 180분) | C3 | 같음 | 3분.mem.defender.0.4: 데모 null / 이식 "arm" |
| 명령 A(baek 7, 수동 180분) | C2 | 같음 | 3분.mem.defender.0.4: 데모 null / 이식 "arm" |
| 명령 A(baek 7, 수동 180분) | O1 | 3분.mem.defender.0.4: 데모 null / 이식 "arm" | 6분 부대 n=21 lost: 데모 0 / 이식 0.007159125750282891 |
| 명령 A(baek 7, 수동 180분) | R2F2 | 같음 | 3분.mem.defender.0.4: 데모 null / 이식 "arm" |
| 명령 A(baek 7, 수동 180분) | D5(하네스 R.human) | 0분.aiTgt.defender.0: 데모 ["23",505] / 이식 undefined | — |
| 명령 B(dabu 11, 수동→전환 180분) | (전부) | 원본 ↔ 이식: 0분.mem.defender.0.4: 데모 null / 이식 "inf" | 결정 패치 전부 ↔ 이식: 같음 |
| 명령 B(dabu 11, 수동→전환 180분) | D3 | 7분 부대 n=28 lost: 데모 0 / 이식 2.249600370038331 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 명령 B(dabu 11, 수동→전환 180분) | D1 | 22분.mem.defender.9: 데모 [14,119,21,2,null,null,null,null] / 이식 undefined | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 명령 B(dabu 11, 수동→전환 180분) | U1 | 같음 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 명령 B(dabu 11, 수동→전환 180분) | D2 | 52분 부대 n=8 order.toward: 데모 null / 이식 598 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 명령 B(dabu 11, 수동→전환 180분) | D2b | 같음 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 명령 B(dabu 11, 수동→전환 180분) | C3 | 같음 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 명령 B(dabu 11, 수동→전환 180분) | C2 | 같음 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 명령 B(dabu 11, 수동→전환 180분) | O1 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" | 7분 부대 n=28 lost: 데모 0 / 이식 2.249600370038331 |
| 명령 B(dabu 11, 수동→전환 180분) | R2F2 | 같음 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 명령 B(dabu 11, 수동→전환 180분) | D5(하네스 R.human) | 0분.aiTgt.defender.0: 데모 ["23",598] / 이식 undefined | — |
| 기본 dabu 12345(내장 240분) | (전부) | 원본 ↔ 이식: 0분.mem.defender.0.4: 데모 null / 이식 "inf" | 결정 패치 전부 ↔ 이식: 같음 |
| 기본 dabu 12345(내장 240분) | D3 | 5분 부대 n=2 lost: 데모 0 / 이식 6.058064960414172 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 12345(내장 240분) | D1 | 21분.mem.attacker.0: 데모 [32,946,20,1,null,null,null,null] / 이식 undefined | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 12345(내장 240분) | U1 | 198분.seen.attacker.2.1: 데모 2 / 이식 1 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 12345(내장 240분) | D2 | 27분 부대 n=3 order.toward: 데모 null / 이식 598 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 12345(내장 240분) | D2b | 같음 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 12345(내장 240분) | C3 | 86분 부대 n=12 mission.idx: 데모 375 / 이식 598 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 12345(내장 240분) | C2 | 같음 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 12345(내장 240분) | O1 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" | 5분 부대 n=2 lost: 데모 0 / 이식 6.058064960414172 |
| 기본 dabu 12345(내장 240분) | R2F2 | 106분 부대 n=4 path.0: 데모 243 / 이식 undefined | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 12345(내장 240분) | D5(하네스 R.human) | 같음 | — |
| 기본 dabu 2024(내장 240분) | (전부) | 원본 ↔ 이식: 0분.mem.defender.0.4: 데모 null / 이식 "inf" | 결정 패치 전부 ↔ 이식: 같음 |
| 기본 dabu 2024(내장 240분) | D3 | 5분 부대 n=2 lost: 데모 0 / 이식 5.6950725198593 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 2024(내장 240분) | D1 | 35분.mem.defender.8.0: 데모 12 / 이식 3 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 2024(내장 240분) | U1 | 166분.seen.defender.4.1: 데모 2 / 이식 1 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 2024(내장 240분) | D2 | 27분 부대 n=3 order.toward: 데모 null / 이식 598 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 2024(내장 240분) | D2b | 같음 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 2024(내장 240분) | C3 | 201분 부대 n=4 path.0: 데모 375 / 이식 376 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 2024(내장 240분) | C2 | 같음 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 2024(내장 240분) | O1 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" | 5분 부대 n=2 lost: 데모 0 / 이식 5.6950725198593 |
| 기본 dabu 2024(내장 240분) | R2F2 | 106분 부대 n=4 path.0: 데모 243 / 이식 undefined | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 기본 dabu 2024(내장 240분) | D5(하네스 R.human) | 같음 | — |
| 기본 baek 12345(내장 240분) | (전부) | 원본 ↔ 이식: 0분.mem.attacker.0.4: 데모 null / 이식 "inf" | 결정 패치 전부 ↔ 이식: 같음 |
| 기본 baek 12345(내장 240분) | D3 | 5분 부대 n=9 lost: 데모 0 / 이식 6.138904518144205 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 12345(내장 240분) | D1 | 22분.mem.attacker.1.0: 데모 32 / 이식 35 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 12345(내장 240분) | U1 | 같음 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 12345(내장 240분) | D2 | 34분 부대 n=6 order.toward: 데모 null / 이식 911 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 12345(내장 240분) | D2b | 같음 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 12345(내장 240분) | C3 | 117분 부대 n=11 mission: 데모 null / 이식 {"idx":330,"delay":3,"left":5,"started":false,"fpf":false,"men":0,"obs":true,"hit":[]} | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 12345(내장 240분) | C2 | 11분 부대 n=35 mission.idx: 데모 144 / 이식 165 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 12345(내장 240분) | O1 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" | 5분 부대 n=9 lost: 데모 0 / 이식 10.357460516850875 |
| 기본 baek 12345(내장 240분) | R2F2 | 75분 부대 n=5 path.0: 데모 374 / 이식 undefined | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 12345(내장 240분) | D5(하네스 R.human) | 같음 | — |
| 기본 baek 2024(내장 240분) | (전부) | 원본 ↔ 이식: 0분.mem.attacker.0.4: 데모 null / 이식 "inf" | 결정 패치 전부 ↔ 이식: 같음 |
| 기본 baek 2024(내장 240분) | D3 | 5분 부대 n=9 lost: 데모 0 / 이식 6.212149146329238 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 2024(내장 240분) | D1 | 24분.mem.defender.4.0: 데모 13 / 이식 21 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 2024(내장 240분) | U1 | 194분.seen.attacker.7.1: 데모 2 / 이식 1 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 2024(내장 240분) | D2 | 34분 부대 n=6 order.toward: 데모 null / 이식 911 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 2024(내장 240분) | D2b | 같음 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 2024(내장 240분) | C3 | 113분 부대 n=11 mission: 데모 null / 이식 {"idx":330,"delay":3,"left":5,"started":false,"fpf":false,"men":0,"obs":true,"hit":[]} | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 2024(내장 240분) | C2 | 11분 부대 n=35 mission.idx: 데모 69 / 이식 165 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 2024(내장 240분) | O1 | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" | 5분 부대 n=9 lost: 데모 0 / 이식 12.802073917200788 |
| 기본 baek 2024(내장 240분) | R2F2 | 75분 부대 n=5 path.0: 데모 374 / 이식 undefined | 0분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 baek 2024(내장 240분) | D5(하네스 R.human) | 같음 | — |
| 기본 hoeng 12345(내장 240분) | (전부) | 원본 ↔ 이식: 86분.mem.attacker.0.4: 데모 null / 이식 "inf" | 결정 패치 전부 ↔ 이식: 같음 |
| 기본 hoeng 12345(내장 240분) | D3 | 90분 부대 n=27 lost: 데모 0 / 이식 7.122132649519445 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 12345(내장 240분) | D1 | 130분.mem.defender.0.0: 데모 16 / 이식 15 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 12345(내장 240분) | U1 | 같음 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 12345(내장 240분) | D2 | 90분 부대 n=10 order.toward: 데모 null / 이식 566 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 12345(내장 240분) | D2b | 같음 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 12345(내장 240분) | C3 | 같음 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 12345(내장 240분) | C2 | 158분 부대 n=34 mission.idx: 데모 288 / 이식 419 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 12345(내장 240분) | O1 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" | 90분 부대 n=10 order.toward: 데모 null / 이식 566 |
| 기본 hoeng 12345(내장 240분) | R2F2 | 같음 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 12345(내장 240분) | D5(하네스 R.human) | 같음 | — |
| 기본 hoeng 2024(내장 240분) | (전부) | 원본 ↔ 이식: 86분.mem.attacker.0.4: 데모 null / 이식 "inf" | 결정 패치 전부 ↔ 이식: 같음 |
| 기본 hoeng 2024(내장 240분) | D3 | 90분 부대 n=27 lost: 데모 0 / 이식 9.260822403699162 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 2024(내장 240분) | D1 | 108분.mem.defender.1.0: 데모 16 / 이식 15 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 2024(내장 240분) | U1 | 같음 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 2024(내장 240분) | D2 | 90분 부대 n=10 order.toward: 데모 null / 이식 566 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 2024(내장 240분) | D2b | 같음 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 2024(내장 240분) | C3 | 같음 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 2024(내장 240분) | C2 | 158분 부대 n=34 mission.idx: 데모 288 / 이식 419 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 2024(내장 240분) | O1 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" | 90분 부대 n=10 order.toward: 데모 null / 이식 566 |
| 기본 hoeng 2024(내장 240분) | R2F2 | 같음 | 86분.mem.attacker.0.4: 데모 null / 이식 "inf" |
| 기본 hoeng 2024(내장 240분) | D5(하네스 R.human) | 같음 | — |
| 야간 dabu 12345(내장 960분) | (전부) | 원본 ↔ 이식: 0분.mem.defender.0.4: 데모 null / 이식 "inf" | 결정 패치 전부 ↔ 이식: 같음 |
| 야간 dabu 12345(내장 960분) | D3 | 5분 부대 n=2 lost: 데모 0 / 이식 6.058064960414172 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 야간 dabu 12345(내장 960분) | D1 | 21분.mem.attacker.0: 데모 [32,946,20,1,null,null,null,null] / 이식 undefined | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 야간 dabu 12345(내장 960분) | U1 | 198분.seen.attacker.2.1: 데모 2 / 이식 1 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 야간 dabu 12345(내장 960분) | D2 | 27분 부대 n=3 order.toward: 데모 null / 이식 598 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 야간 dabu 12345(내장 960분) | D2b | 923분.sides.attacker.lost: 데모 2191.6094146306855 / 이식 2179.5368326649855 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 야간 dabu 12345(내장 960분) | C3 | 86분 부대 n=12 mission.idx: 데모 375 / 이식 598 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 야간 dabu 12345(내장 960분) | C2 | 같음 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 야간 dabu 12345(내장 960분) | O1 | 0분.mem.defender.0.4: 데모 null / 이식 "inf" | 5분 부대 n=2 lost: 데모 0 / 이식 6.058064960414172 |
| 야간 dabu 12345(내장 960분) | R2F2 | 106분 부대 n=4 path.0: 데모 243 / 이식 undefined | 0분.mem.defender.0.4: 데모 null / 이식 "inf" |
| 야간 dabu 12345(내장 960분) | D5(하네스 R.human) | 같음 | — |
