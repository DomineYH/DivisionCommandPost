# wf-23 host 결정 (계획 WO-wf23-plan-r1을 고치는 것; 계획과 다르면 이 문서가 우선)

근거: 계획 `~/wt/DivisionCommandPost/reviews/WO-wf23-plan-r1.md`, 자문 `~/wt/DivisionCommandPost/reviews/WO-wf23-adv-r1.json`(ADV-4), 사용자 답(2026-12-10).

## 사용자 결정 (제품 의도)
- **Q1 접촉 번호를 싣는다.** 미식별 적 = `{ level: "unidentified", contactId, hex }` 정확히 세 키. 번호는 진영별 일련번호, 연속 포착 동안만 유효, 끊기면 폐기, 재포착은 새 번호. 이슈 #23의 "위치와 미식별 말고 다른 필드 없음"은 "속성 정보 없음"으로 해석한다(host가 이슈에 기록).
- **Q2 잔상 삭제는 ② 90분 경과와 ③ 그 칸이 다시 시야에 들어옴만.** 보지 못한 와해, 재포착으로는 잔상을 지우지 않는다. 와해 여부와 무관하게 같은 수명 규칙.
- **Q3 1인 대전 배속·일시정지는 `control`로.** 대전에서는 `ApiError("forbidden")`.
- **Q9 상대 진영(국가)은 양측 편성 제출 뒤(배치 단계부터) 보인다.** 편성 내용과 지휘 방식은 끝까지 비공개. `SyncBase.opponent`에 `faction: FactionId | null`(편성 단계에서는 null).

## host 결정 (범위) — 계획의 권장안을 채택
- Q4 표에 없는 메서드(`room`, `openRooms`, `setReady`, `leaveRoom`, `queueStatus`, `aiLog`, `aiModels`, 편성 저장 3개, `myRecord`)를 계약에 넣는다.
- Q5 가짜 로그인·표시 이름을 `GameApi`에 넣는다.
- Q6 관측 칸을 `sync`에 넣는다(모양은 아래 수정 6).
- Q7 계약은 메서드 전부를 지시서 ①에서 한 번에 정한다. 가짜 동작도 #23에서 모두 만들되, `aiLog`, `aiModels`, `myRecord`, 편성 저장 3개는 고정 자료 반환으로 충분하다.
- Q8 리플레이 재생기 인터페이스는 #24에서 정한다. `replay()`는 자료만.
- Q10 자동 매칭 성사는 `lobby` 알림 + `queueStatus()`.
- Q11 날씨 종류·`OwnUnit` 세부 필드는 초안대로, #24에서 필드 추가로 맞춘다.

## 자문을 받아 고친 계약 (ADV-4 결과, 채택)
1. **로그인 대기**: `signIn`은 `Promise<SignInResult>`를 돌려준다. `SignInResult = { status: "signed_in"; session: Session } | { status: "pending" }`(구글 리디렉션·이메일 확인 대기). 대기 뒤에는 `session()`으로 확정한다. 가짜 서버도 이메일 로그인은 `pending`을 한 번 거친 뒤 `session()`에서 확정되는 경로를 갖는다(구글은 바로 `signed_in`이어도 된다).
2. **명령 접수 결과는 모든 `sync` 응답에**: `acks: CommandAck[]`를 `SyncBase`로 옮긴다. 따라잡기 중 전투가 끝나면 `EndedSync`의 `acks`에 해당 명령의 `{accepted:false, reason:"match_ended"}`가 담긴다. 편성·배치 단계에서 명령을 실으면 `reason`은 `wrong_phase`를 `CommandRejectReason`에 더해 쓴다.
3. **응답 신구**: 모든 `SyncResponse`에 진영별 단조 증가 `rev: number`. 화면은 지금 가진 것보다 작은 `rev`의 응답을 버린다. 상대 밀리초(`appliesInMs`, `ageMs`, `remainingMs`)의 기준은 **응답을 만든 순간**이다. 같은 `CommandId`를 다시 보내면 처음 접수 결정과 반영 예정 시각을 보존하고 남은 시간만 다시 계산한다(L=1에서 900 ms 뒤 재전송 → 한 번 반영, `appliesInMs ≈ 100`).
4. **관측은 폴링 빈도와 무관**: 접촉 장부·잔상 갱신은 `sync` 호출 시점이 아니라 **고정된 갱신 경계**(전투 시작부터 현실 2L초마다; L=0이면 게임 1분마다)에서 일어난다. 따라잡기가 그 사이의 경계를 모두 차례로 재현한다. 같은 경과 시간·명령이면 자주 폴링하든 건너뛰든 공개되는 접촉·잔상·번호가 같아야 한다(테스트 추가).
5. **사건 번호는 진영별**: `BattleEvent.seq`와 `EventCursor`는 진영별 공개 사건열의 번호다. 상대에게만 보인 사건이 끼어도 내 번호열은 변하지 않는다(테스트 추가). 사건은 그 시점의 내 시야로 선별한다.
6. **좌표**: `{q, r}` 유지. 관측 칸은 `visibleHexes: number[]`(칸 번호 = `r * width + q`, `width`는 `BattleMap.width`)이고 `BattleSync`에 `mapWidth`를 함께 싣는다. 배치 전 부대는 `hex: Hex | null`(null = 미배치). `(-1,-1)` 쓰지 않는다.
7. **`control`은 한 요청에 한 종류의 변경**: `ControlRequest = { id: CommandId; as?: Side } & ({ kind: "setup"; setup: SideCommandSetup } | { kind: "manual"; unitIds: UnitId[]; manual: boolean } | { kind: "pace"; speed?: Speed; paused?: boolean })`. `setup`·`manual`은 L초 뒤, `pace`는 바로 반영.
8. **리플레이 기록**: `Replay`의 명령 기록은 `ContactId`가 아니라 서버가 반영할 때 풀어낸 **대상 부대의 내부 id**와 반영 게임 시각, 같은 게임 분 안의 적용 순서를 담는다(끝난 전투의 리플레이는 양측 공개이므로 내부 id가 괜찮다). `sync` 횟수에 따라 달라지는 값은 리플레이에 넣지 않는다.
9. **오류 복원**: HTTP·직접 읽기 실패를 화면에 SDK 오류로 노출하지 않고 `ApiError`로 바꾸는 것은 실제 어댑터(M3·M4)의 책임으로 계약 문서 주석에 한 줄 적는다. 가짜 서버는 늘 `ApiError`만 던진다.
10. **JSON 왕복 검사**: 경계 복제(`JSON.parse(JSON.stringify(x))`) 외에, 대표 응답 표본마다 왕복 전후의 키와 값이 같은지(undefined 필드·NaN 없음) 테스트한다.

## 자문과 다르게 둔 것
- 자문은 미식별에서 접촉 번호를 빼라고 했으나(그 근거는 이슈 문구), 사용자 결정 Q1로 싣는다. 대신 수정 4·8로 번호가 폴링에 따라 달라지거나 리플레이에 들어가는 길을 막는다.
