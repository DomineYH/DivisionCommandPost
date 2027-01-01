# ADR 0002: M3 서버 규약

- 상태: 확정 (2026-12-31 사용자, [#101](https://github.com/DomineYH/DivisionCommandPost/issues/101))
- 날짜: 2026-12-31
- 적용 범위: M3의 서버(Rust 함수), 브라우저 어댑터, DB, 시험 서버. 뒤 이슈(#99, #103~#109)는 이 문서를 따른다.
- 코드의 줄 번호는 `b181cc1`의 것이고, PRD의 줄 번호는 이 결정에 맞춰 고친 판의 것이다. 플랫폼 사실은 적힌 공식 문서에서 2026-12-31에 읽은 것이고, 실제 프로젝트에서 확인한 것이 아니다.

## 맥락

「사단 지휘소」는 웹 브라우저 역사·군사 교육 게임이다. 지금 화면은 `GameApi`(`src/api/types.ts:464-512`)만 부르고, 그 뒤에는
브라우저 안의 가짜 서버(`src/api/fake/`)가 있다. M3은 계정과 1인 대전을 실제 서버로 옮긴다. 화면은 다시 짜지 않는다(PRD:559).

이미 정해져 있어 다시 다루지 않는 것: 요청이 올 때 따라잡기(PRD:300-306), Vercel icn1과 Supabase 서울, Supavisor 트랜잭션 모드 6543,
`Supabase Root 2021 CA` 고정과 호스트 이름 검증(PRD:545-546), 공개되는 사용자 ID는 Supabase의 무작위 ID, 탈퇴한 사람의 전투 기록은 「탈퇴한 사용자」로 남김(PRD:527).

구성은 이렇다.

```
화면 ─ GameApi ─ 어댑터(src/api/server.ts) ─┬─ Supabase Auth (로그인, 토큰 갱신)
                                             ├─ /api/* : Rust 함수 하나(Axum 라우터) ─ Postgres
                                             └─ 브라우저 WASM 코어 (전장, 도감, 재생)
```

## 결정 1. 끝점

**브라우저가 Supabase와 직접 말하는 것은 로그인뿐이다. 나머지는 모두 `/api`의 Rust 함수를 거친다. Supabase의 Data API(REST)는 끈다.**

까닭: 전장과 도감은 이미 브라우저의 WASM 코어에 있어, M3에서 직접 읽을 만한 공개 자료는 순위표 하나다. 그 하나 때문에 표의 권한을 열고 지키는 것보다 브라우저가 닿는 표를 0개로 두는 편이 작고 안전하다.
Data API를 끄면 REST 끝점이 답하지 않는다([문서](https://supabase.com/docs/guides/api/securing-your-api)).

### 1.1 `GameApi`의 메서드 33개

「공통 오류」는 모든 `/api` 요청이 낼 수 있는 `unauthenticated`, `invalid_request`, `rate_limited`, `unavailable`이다. 표에는 그 밖의 것만 적는다.
권한 「참가자」는 그 전투의 한 진영을 가진 사용자다. 참가자가 아니면 전투가 없을 때와 똑같이 `match_not_found`를 준다(있다는 사실도 알리지 않는다).

| 메서드 | 단계 | 끝점 | 권한 | 오류(공통 밖) |
| --- | --- | --- | --- | --- |
| `session` | M3 | Supabase Auth의 저장된 세션 + `GET /api/me`. 세션이 없으면 요청 없이 `null` | 본인 | — |
| `signIn` | M3 | Supabase Auth(결정 2) | 누구나 | — |
| `signOut` | M3 | Supabase Auth | 본인 | — |
| `setDisplayName` | M3 | `PUT /api/me/name` | 본인 | `name_invalid`, `name_taken` |
| `keyStatus` | M5 | `GET /api/keys` | 본인 | — |
| `putKey` | M5 | `PUT /api/keys/{provider}` | 본인 | — |
| `deleteKey` | M5 | `DELETE /api/keys/{provider}` | 본인 | — |
| `createRoom` | M4 | `POST /api/rooms`. 1인 대전은 방을 거치지 않는다(1.2) | 표시 이름 있음 | `forbidden` |
| `joinRoom` | M4 | `POST /api/rooms/join` | 표시 이름 있음 | `room_not_found`, `room_full`, `room_closed` |
| `room` | M4 | `GET /api/rooms/{id}` | 방 참가자 | `room_not_found` |
| `openRooms` | M6 | `GET /api/rooms` | 로그인 | — |
| `setReady` | M4 | `POST /api/rooms/{id}/ready` | 방 참가자 | `room_not_found`, `room_closed` |
| `leaveRoom` | M4 | `POST /api/rooms/{id}/leave` | 방 참가자 | `room_not_found` |
| `enterQueue` | M6 | `POST /api/queue` | 표시 이름 있음 | `forbidden` |
| `leaveQueue` | M6 | `DELETE /api/queue` | 본인 | — |
| `queueStatus` | M6 | `GET /api/queue` | 본인 | — |
| `submitLoadout` | M3 | `POST /api/matches/{id}/loadout` | 참가자 | `match_not_found`, `forbidden`(`as`를 쓸 수 없는 경기), `match_ended`, `wrong_phase`, `invalid_loadout`(까닭은 `detail`), `external_ai_not_allowed`, `key_missing`(M5) |
| `submitDeploy` | M3 | `POST /api/matches/{id}/deploy` | 참가자 | `match_not_found`, `forbidden`(위와 같음), `match_ended`, `wrong_phase`, `not_your_turn`, `invalid_deploy`(까닭은 `detail`) |
| `sync` | M3 | `POST /api/matches/{id}/sync` | 참가자 | `match_not_found`, `forbidden`(위와 같음) |
| `control` | M3 | `POST /api/matches/{id}/control` | 참가자 | `match_not_found`, `match_ended`, `wrong_phase`, `forbidden`, `external_ai_not_allowed`, `key_missing`(M5) |
| `resign` | M3 | `POST /api/matches/{id}/resign` | 참가자 | `match_not_found`, `match_ended`, `wrong_phase` |
| `replay` | M3 | `GET /api/matches/{id}/replay` | 참가자(공유는 M6) | `match_not_found`, `replay_not_ready`, `match_ended`(무효) |
| `aiLog` | M3 | `GET /api/matches/{id}/ai-log?after={받은 개수}`. 자기 진영 것만 | 참가자 | `match_not_found` |
| `maps` | M3 | 요청 없음: 브라우저 WASM 코어 | 누구나 | `core_unavailable`(새 코드) |
| `map` | M3 | 요청 없음: 브라우저 WASM 코어 | 누구나 | `core_unavailable`, `invalid_request`(없는 전장) |
| `catalog` | M3 | 요청 없음: 브라우저 WASM 코어 | 누구나 | `core_unavailable` |
| `aiModels` | M5 | `GET /api/ai-models`. M3의 어댑터는 요청 없이 빈 목록을 준다(편성 화면이 늘 부른다, `Army.tsx:67`) | 로그인 | — |
| `leaderboard` | M3 | `GET /api/leaderboard?board=&season=`. M3에서는 `vs_builtin`만 줄이 있다 | 누구나(로그인 없이, `src/routes.ts:14`) | — |
| `myRecord` | M3 | `GET /api/me/record`. 전투는 최근 50판 | 본인 | — |
| `savedLoadouts` | M3 | `GET /api/loadouts` | 본인 | — |
| `saveLoadout` | M3 | `POST /api/loadouts` | 본인 | `invalid_loadout` |
| `deleteLoadout` | M3 | `DELETE /api/loadouts/{id}`. 없는 것을 지워도 성공 | 본인 | — |
| `onNotify` | M4 | Supabase Realtime. M3의 어댑터는 `session` 채널(2.1)만 알리고, 나머지에는 아무것도 하지 않는 구독을 준다 | 채널 참가자 | — |

- M3에서 `onNotify`가 비어도 되는 까닭: 전투 화면은 1초마다 `sync`를 부르고(`BattleView.tsx`), 배치 화면은 남은 시간이 0이 되면 스스로 다시 읽는다(`useRemaining.ts`). 1인 대전에는 기다릴 상대가 없다.
- `resign`: 편성의 「나가기」(`LoadoutBar.tsx:27`)와 전투 화면의 「기권」 단추(`StatusBar.tsx:78`, #106)에서 부른다. 「기권」은 확인 창을 거쳐 `resign(matchId)`를 부르고, 답이 무엇이든 `sync`로 결과를 읽는다. 배치 중에는 지금 계약대로 기권할 수 없고(`types.ts:493-495`) 단추도 없다. 배치는 5분이면 저절로 전투로 넘어간다.
- 자동 매칭과 공개 대기실은 PRD 13장(PRD:571)에 따라 M6이다.
- 아직 없는 단계의 메서드를 부르면 어댑터가 요청 없이 `ApiError("unavailable", "not_yet")`로 거부한다. 화면은 부르지 않는다(결정 7).

### 1.2 `GameApi`에 더하는 메서드 둘

| 메서드 | 단계 | 끝점 | 권한 | 오류(공통 밖) |
| --- | --- | --- | --- | --- |
| `withdraw(): Promise<void>` | M3(#105) | `DELETE /api/me` | 본인 | — |
| `createSolo(req): Promise<{ matchId; resumed: boolean }>` | M3(#106) | `POST /api/matches`. `req`는 `RoomSettings`에서 `kind`와 `public`을 뺀 것 | 표시 이름 있음 | `forbidden`(표시 이름 없음) |

- **`createSolo`가 있어야 하는 까닭.** 가짜 서버의 1인 대전은 `createRoom(kind: "solo")`로 대기방을 만들고 준비를 눌러야 시작한다(`src/api/fake/rooms.ts:145-161`). 이대로 두면 M4의 방을 M3에서 만들어야 한다. 방이 꺼진 빌드의 화면은 만들기에 성공하면 대기방 대신 바로 `/army?match={id}`로 간다(`CreateRoom.tsx:85` 한 곳).
- **끝나지 않은 1인 대전은 한 사람에 하나다.** 있으면 새로 만들지 않고 그것을 `resumed: true`로 돌려준다. 화면은 이어서 한다고 알린다. 다시 보내도 전투가 둘 생기지 않는다. 새 전투를 하려면 앞의 것을 끝내거나, 편성에서 나가거나(무효), 전투에서 기권한다(패배). *(사용자 결정 2026-12-31)*
- 만들기와 `myRecord`는 먼저 그 사람의 끝나지 않은 1인 대전을 따라잡는다(결정 4). 시간이 다 된 전투는 그때 결과로 확정된다. 그 전투를 따라잡지 못해도 `myRecord`는 지난 전적을 준다(#107).
- `replay`도 그 전투를 먼저 따라잡는다. 화면이 `sync`와 함께 불러, 읽기만 하면 먼저 닿은 `replay`가 시간이 다 된 전투를 「아직 끝나지 않았다」고 한다(#107).
- 운영용으로 `GET /api/version`을 둔다: 규칙 판, 데이터 판, 상태 형식(#103의 수용 기준). `GameApi`에는 넣지 않는다.
- 운영용으로 `GET /api/health`도 둔다: 함수가 DB에 트랜잭션 하나를 돌려 보고 `204`나 `503`만 답한다. 까닭은 기록에만 남긴다(#103).

### 1.3 PRD 10장에서 바꾼 것

PRD는 이 결정에 맞춰 고쳤다.

| 전의 PRD | 여기 | 까닭 |
| --- | --- | --- |
| 1인 대전 만들기가 없다 | `POST /api/matches`(PRD:435) | 방 없이 시작한다 |
| 계정, 편성 저장, 내 전적, 순위표, AI 기록, 방 읽기·준비·나가기가 없다 | 위 표의 끝점 | 지금 계약에 있는 메서드다 |
| 공개 읽기는 Supabase에서 직접 | 전장과 도감은 브라우저 코어, 순위표는 `/api`(PRD:446) | 결정 1의 까닭 |
| `control`은 지휘 방식과 수동·자동 | 배속과 일시정지도 | `types.ts:143-149` |

### 1.4 요청과 응답의 모양

- 본문은 JSON이고 모양은 `types.ts`의 형식 그대로다. 결과가 없는 메서드는 `204`다. `GET /api/me`와 `PUT /api/me/name`은 `Session`을 준다.
- 실패의 본문은 `{ "code": ApiErrorCode, "detail"?: string }`이다. `detail`은 미리 정한 낱말만 쓴다(`no_infantry`, `out_of_zone` 등). 내부 오류의 문장은 싣지 않는다.
- 상태 번호: 400 `invalid_*`·`name_invalid`, 401 `unauthenticated`, 403 `forbidden`·`external_ai_not_allowed`, 404 `*_not_found`, 409 `match_ended`·`wrong_phase`·`not_your_turn`·`name_taken`·`replay_not_ready`·`room_full`·`room_closed`·`key_missing`, 429 `rate_limited`, 503 `unavailable`. 어댑터는 본문의 `code`를 쓰고, 본문을 읽을 수 없으면 429는 `rate_limited`, 나머지와 통신 실패는 `unavailable`로 바꾼다.
- 명령 하나하나의 거부는 오류가 아니라 `acks`다(`types.ts:461`). 거부 사유에 `too_many_commands`(결정 9)를 더한다.
- `since`와 `after`: 지금 화면은 사건과 AI 기록을 늘 전체로 기대한다(`AiLogTab.tsx:26-37`). AI 기록이 한 판에 159 KB까지 되므로 **어댑터가 전투마다 모아 두고 새것만 받아 잇는다.** 화면은 바꾸지 않는다.
  - `since`는 진영마다 따로 매긴 사건 번호다. `after`는 **이미 받은 내 진영 AI 기록의 개수**다. `match_orders`의 번호는 양 진영이 함께 쓰므로 그것을 주면 상대가 낸 명령의 수가 샌다.
  - 겹친 응답은 사건은 번호로, 기록은 자리로 한 번만 합친다. 커서는 뒤로 가지 않는다.
- 어댑터는 보낸 함이 길면 앞의 200개만 한 요청에 싣는다. 나머지는 다음 `sync`에 간다.
- **오류 코드 둘을 더한다**: `core_unavailable`(브라우저가 WASM을 싣지 못함), `version_mismatch`(리플레이의 판이 지금 코어와 다르거나 기록이 맞지 않음). 지금은 둘 다 `unavailable`이라 서버 장애와 구별되지 않는다(`src/api/core/index.ts:10-16`, `src/api/replayPlayer.ts:12-18`). #99가 쓴다. 「지금 판의 엔진으로 재생할 수 없다」는 `version_mismatch`에만 붙인다.

## 결정 2. 인증

**브라우저는 Supabase의 액세스 토큰을 `Authorization: Bearer`로 보내고, 함수는 공개 키(JWKS)로 스스로 검증한다. 요청마다 Supabase Auth에 묻지 않는다.**

- 검증: 서명은 `ES256`이나 `RS256`만 받고 키는 `kid`로 고른다. `iss`는 아래의 발급자, `aud`는 `authenticated`, `exp`는 지금보다 뒤, `sub`는 UUID. 하나라도 틀리면 까닭을 가리지 않고 `unauthenticated`다.
- **믿는 발급자는 하나이고 서버를 띄울 때 환경 변수로 받는다.** 배포본은 `https://<프로젝트>.supabase.co/auth/v1`, 시험 서버는 로컬 Auth의 주소다. Vercel 함수의 진입점은 `https`가 아닌 값이면 뜨지 않는다.
- 키는 그 발급자의 `/.well-known/jwks.json`에서만 받아 메모리에 10분까지 둔다. 문서가 10분보다 오래 두지 말라고 한다([서명 키](https://supabase.com/docs/guides/auth/signing-keys), [JWT](https://supabase.com/docs/guides/auth/jwts)). 모르는 `kid`가 오면 한 번 다시 받되 1분에 한 번을 넘기지 않는다.
- 새 프로젝트가 비대칭 키로 시작하는지는 문서끼리 말이 다르다. **#102에서 프로젝트를 만든 뒤 JWKS에 키가 있는지 보고, 없으면 비대칭 키로 바꾼다.** 공유 비밀(HS256)은 받지 않는다: 비밀값이 하나 는다.
- 쿠키를 쓰지 않으므로 CSRF가 성립하지 않는다. 같은 주소에서만 부르므로 CORS는 열지 않는다.
- 세션은 `@supabase/auth-js`가 브라우저의 `localStorage`에 두고 갱신한다. 토큰의 수명은 기본값(길어야 1시간)을 쓴다([세션](https://supabase.com/docs/guides/auth/sessions)).
- `session()`은 `GET /api/me`가 `unauthenticated`면(다른 탭에서 탈퇴한 경우 등) 저장된 세션을 지우고 `null`을 준다. 그 밖의 실패는 오류다: `null`이면 화면이 로그아웃으로 안다(`session.ts`의 `toState`).

버린 후보: 요청마다 `/auth/v1/user`에 묻기. 매초 요청에 외부 왕복이 붙는다. 탈퇴는 DB에서 안다(2.3).

### 2.1 구글과 이메일은 지금 계약에 맞는가

맞는다. `signIn`의 두 방식과 결과는 그대로 두고, 메일의 링크가 준 값을 넘기는 `{ method: "link", token }` 하나를 더한다. 쓸 수 없는 링크(이미 썼거나 시간이 지남)는 `invalid_request`다. *(2027-01-01에 정함, #105)*

- **구글**: `signInWithOAuth`가 구글 화면으로 페이지를 옮긴다. 어댑터는 `pending`을 준다(`types.ts:322-323`). 돌아올 주소는 `/lobby`이고, 돌아오면 앱이 뜰 때의 `session()`이 로그인을 확정한다. PKCE를 쓴다.
- **이메일**: 비밀번호 없는 링크다. `signInWithOtp` 뒤 `pending` → 「메일을 보냈다」 → 링크를 열고 「계속」(`SignInPanel.tsx`)이라는 지금 흐름 그대로다. 링크는 우리 페이지 `/auth/confirm#token_hash=…`로 오게 한다. `#` 뒤는 서버로 가지 않아 플랫폼의 기록에 남지 않는다. 페이지는 값을 메모리로 옮기고 주소에서 지운 뒤, **단추를 눌러야** `verifyOtp`를 부른다. 메일 보안 검사기가 링크를 미리 열어 써 버리는 일을 막는다([문서](https://supabase.com/docs/guides/auth/auth-email-passwordless)). `/auth/confirm`은 `src/routes.ts`에 `public`으로 더한다.
- **이메일 로그인에는 메일 발송 서비스(SMTP)가 필요하다.** Supabase의 기본 발송은 프로젝트 팀원의 주소로만, 시간당 2통 간다([문서](https://supabase.com/docs/guides/auth/auth-smtp)). 2026-06-03 뒤에 만든 무료 프로젝트는 자체 SMTP가 없으면 메일 본문도 고칠 수 없어 위의 링크 모양을 넣을 수 없다([문서](https://supabase.com/docs/guides/auth/auth-email-templates)). #102의 할 일에 없으므로 더해야 한다.

- **로그인이 풀린 것은 화면마다 보지 않고 알림 하나로 안다.** `Channel`에 `{ kind: "session" }`을 더한다. 어댑터는 요청이 `unauthenticated`를 받으면 저장된 세션을 지우고, 그때와 다른 탭에서 로그아웃하거나 탈퇴한 때 이 채널을 알린다. `SessionProvider`가 받아 세션을 다시 읽는다. 통신이 끊긴 것은 로그아웃이 아니다: 세션을 두고 `unavailable`이다.
- 이메일 로그인은 메일 발송 서비스를 정할 때 연다. 그때까지는 코드와 시험만 있다. *(2027-01-01에 정함, #105)*

### 2.2 표시 이름이 없는 새 사용자

`profiles`에 줄이 없거나 이름이 비어 있으면 `Session.displayName`이 `null`이고, 이미 있는 이름 정하기 화면이 뜬다(`session.ts`의 `gate`). 줄은 이름을 처음 정할 때 만든다. 이름이 없으면 전투를 만들 수 없다(`forbidden`).

이름 규칙은 지금과 같다(`src/api/fake/client.ts:84-92`): 앞뒤 공백을 떼고 2~12자, 대소문자를 무시하고 유일하다. 둘을 더한다: 제어 문자를 받지 않는다. 「탈퇴한 사용자」와 「내장 AI」는 `name_taken`이다(남의 기록에서 그렇게 보이는 이름이다).

실제 서버는 둘을 더 본다. 글자를 NFC로 모은 뒤 세고 견준다(맥에서 친 한글은 낱자로 올 수 있어, 같은 이름이 둘로 보이거나 12자를 넘는다). 보이지 않는 글자(폭 없는 공백, 방향 바꿈, 한글 채움 문자)는 `name_invalid`다(똑같아 보이는 이름이 둘 생긴다). *(2027-01-01에 정함, #105)*

### 2.3 탈퇴

한 트랜잭션에서 한다: ① 끝나지 않은 1인 대전을 무효로 끝낸다 ② 저장한 편성을 지운다 ③ `profiles`에 `withdrawn_at`을 적고 `display_name`과 `name_key`를 비운다. 이름을 정한 적이 없어 줄이 없으면 만들어 적는다 ④ `auth.users`의 줄을 지운다. 하나라도 실패하면 아무것도 바뀌지 않는다. 등록한 키의 삭제는 M5에서 ②에 더한다.

- 남는 것은 무작위 ID와 `withdrawn_at`뿐이고 이메일은 없어진다. 이름은 언제나 `profiles`에서 읽으므로 전적, 순위표, 리플레이가 저절로 「탈퇴한 사용자」가 된다. 전투 기록에 이름을 베껴 두지 않는다.
- 사용자를 지워도 이미 나간 토큰은 `exp`까지 유효하다([문서](https://supabase.com/docs/guides/auth/managing-user-data)). 그래서 **로그인이 필요한 모든 요청이 지나는 앞부분 한 곳에서** 토큰을 검증한 뒤 첫 쿼리로 `withdrawn_at`을 보고, 있으면 `unauthenticated`다. `sync`, 전적, 리플레이, AI 기록 같은 읽기도 마찬가지다. 줄이 없으면 아직 이름이 없는 새 사용자로 보고 통과시킨다.
- 탈퇴와 동시에 들어온 쓰기: 탈퇴, 이름 정하기, 전투 만들기, 편성 저장은 사용자 ID로 건 트랜잭션 잠금(`pg_advisory_xact_lock`)을 쥔 뒤 `withdrawn_at`을 다시 본다. 전투 줄은 언제나 그 뒤에 잠그므로 서로 물리지 않는다.
- ④는 DB 함수 하나로 한다(만든 이의 권한으로 돌고 자기 ID만 지운다). 관리자용 서비스 키를 Vercel에 두지 않기 위해서다. SQL로 지우는 것은 위 문서에 있으나 이 방식의 권한은 확인하지 못했다. #105가 같은 트랜잭션에서 지워지는지 먼저 확인한다. **안 되면 관리자 HTTP API로 바꾸지 않고 멈춘다**: 그 호출은 함께 되돌릴 수 없어 탈퇴했는데 이메일이 남는 상태가 생긴다. 다시 지우는 절차를 정한 뒤에 만든다.

**④에서 지우는 것**(`game.delete_account`, #105에서 확인함: 같은 트랜잭션에서 지워지고 함께 되돌려진다)

| 표 | 까닭 |
| --- | --- |
| `auth.users` | 계정. 세션, 신원, 일회용 토큰은 외래 열쇠로 따라 지워진다 |
| `auth.flow_state` | 외래 열쇠가 없어 사용자 ID가 남는다. 구글이면 구글의 토큰도 있다 |
| `auth.audit_log_entries` | 줄마다 이메일이 있다. 본인이 한 일(`actor_id`)과 본인에게 한 일(`traits.user_id`)을 모두 지운다 |

- **계정을 먼저, 감사 기록을 뒤에 지운다.** 진행 중이던 토큰 갱신이 계정 줄을 쥐고 있으면 그것이 끝나기를 기다리므로, 그 갱신이 적은 감사 기록까지 지워진다. 거꾸로 하면 이메일이 남는다.
- 함수는 `withdrawn_at`이 적힌 사용자만 지운다. 적지 않고 지우면 남은 토큰이 새 사용자로 통한다.
- **잠시 남는 곳이 있다.** Supabase의 플랫폼 기록에는 Auth가 표준 출력에 쓴 감사 줄의 이메일이 보관 기간 동안 남고, 요금제에 따라 DB 백업에도 남는다. SQL로 지울 수 없다. 탈퇴 창에는 적지 않고, 공개 전에 만들 개인정보 처리방침(M6)에 적는다. *(2027-01-01에 정함, #105)*

## 결정 3. 전투의 시간

**시계는 DB의 것이고, 전투는 「기준점」 하나만 저장한다. 지금 게임 시각은 기준점에서 계산한다.**

| 저장하는 값 | 뜻 |
| --- | --- |
| `anchor_at` | 기준점의 현실 시각(1/1000초) |
| `anchor_milli` | 그때의 게임 시각. 단위는 게임 1분의 1/1000, 정수 |
| `speed` | 1, 2, 5, 10 |
| `paused` | 멈춤 |

- 지금 게임 시각 = `anchor_milli + (paused ? 0 : (지금 − anchor_at)밀리초 × speed)`. ×1에서 현실 1초가 게임 1분이라 나눗셈이 없다. 지금 가짜 서버의 식과 같다(`src/api/fake/battle.ts:31`). 계산할 분은 이것을 1000으로 나눈 몫이고 2,160을 넘지 않는다.
- **배속을 바꾸거나 멈추거나 다시 갈 때**: 먼저 옛 배속으로 지금까지 따라잡고, 기준점을 지금으로 옮긴 뒤 새 값을 적는다. 분의 소수 부분이 `anchor_milli`에 남아 잃는 시간이 없다. 바꾼 이력은 남기지 않는다: 리플레이는 게임 분만 본다.
- **시계**는 전투 줄을 잠근 뒤 읽은 `clock_timestamp()`다. 함수 인스턴스들의 시계는 서로 다를 수 있고, 트랜잭션 시작 시각(`now()`)은 잠금을 기다린 동안 낡는다. 그래도 저장된 분보다 뒤로 가면 저장된 분을 쓴다. 브라우저의 시각은 받지 않는다.
- **오래 떠났다 돌아오면** 전투는 그동안 계속 간 것이다. 첫 요청 하나가 지금까지 따라잡는다. 다 지났으면 그 요청이 결과까지 쓴다. ×1의 36시간 전투는 현실 36분이므로 하루 뒤에 오면 끝나 있다. 멈춰 두었으면 그대로 멈춰 있다. PRD:518, #106과 같다. *(사용자 결정 2026-12-31)*
- 1인 대전에는 3분 이탈과 몰수패(PRD:497)가 없다. 상대가 기다리지 않는다.
- **배치 단계**도 같다. 편성에는 제한이 없고(`remainingMs: null`), 배치는 5분이다(`battle.ts:26`). 5분이 지나면 빈 부대를 자동으로 놓고 **5분이 된 그 시각에** 전투가 시작된 것으로 친다(`rooms.ts:329-331`). 배치하다 떠나도 전투는 시작된다.
- **끝난 시각**: 시간이 다 됐거나 전멸로 끝나면 기준점에서 계산한 그 분의 현실 시각이다(요청이 온 때가 아니다). 기권과 무효는 줄을 잠근 뒤 읽은 DB 시각이다. 멈춘 전투는 기준점에서 시각을 되짚을 수 없다. 순위표의 시즌은 이 시각의 한국 시간 분기다(`2026-4` 꼴).

## 결정 4. 한 번의 `sync`와 명령

### 4.1 정보와 명령의 지연은 0이다

**실제 서버는 명령을 받은 그 순간의 게임 분에 바로 적용하고, 적 정보는 게임 1분마다 갱신한다.** `appliesInMs`는 언제나 0, `pending`은 언제나 빈 목록, `enemy.refreshMs`와 `ageMs`는 0이다. *(사용자 결정 2026-12-31)*

- 지금 화면의 「명령 1초 뒤, 적 위치 2초마다」는 실제 서비스의 지연을 M1에서 흉내 낸 값이다(PRD:559, `src/api/dev.ts:8-12`의 기본값 1). 게임 규칙이 아니고, 계약은 이미 0을 정의한다(`types.ts:191`).
- 지연이 0이면 화면에 보일 장부가 코어의 장부와 같다. 전투 5개를 매분 견주니 차이가 0건이었다(2026-12-31, 저장소 밖의 시험). 그래서 ADR 0001이 #49의 몫으로 적은 「장부 사본과 경계 이력의 보존」, 명령 대기열이 모두 필요 없다. 저장할 것은 코어의 상태와 공격 목표의 연결뿐이다.
- `refreshMs`가 0이면 「적 위치 갱신 0초마다」가 되므로 화면은 그 줄을 숨긴다(`BattleView.tsx:284`, #106).

### 4.2 순서

전투를 만지는 모든 요청(`sync`, `control`, `resign`, `loadout`, `deploy`)이 같은 앞부분을 쓴다.

1. 토큰을 검증한다. 본문의 크기와 모양을 검사한다. DB는 아직 부르지 않는다.
2. `BEGIN`. 잠금 대기 5초, 문장 10초의 한도를 `SET LOCAL`로 건다. 탈퇴한 사용자면 `unauthenticated`(2.3).
3. `matches`의 그 줄을 `SELECT … FOR UPDATE`로 잠그며 읽는다. 참가자가 아니면 `match_not_found`. 이어서 `clock_timestamp()`를 읽는다.
4. 끝난 전투면 5를 건너뛴다. 끝나지 않았는데 판이 다르면 무효로 끝내고 5를 건너뛴다(결정 5).
5. **따라잡기.** 배치 시한이 지났으면 배치를 마치고 전투를 만든다. 전투 중이면 상태를 풀어 지금 분까지 한 분씩 간다. 분마다: `step` → 내장 AI의 명령을 모음 → 양 진영의 사건을 꺼냄 → `refresh`로 장부와 공격 목표를 갱신 → 끝났는지 확인. 가짜 서버의 순서와 같다(`src/api/fake/battle.ts:89-96`).
6. **요청을 적용한다.** `sync`의 명령은 배열 순서대로 하나씩, `control`은 하나다. 하나마다 이 순서로 보고, 먼저 걸린 것으로 답한다.
   - ① 전투 종류만으로 정해지는 거부: `forbidden`, `external_ai_not_allowed`.
   - ② **접수 기록**: 같은 ID가 있으면(같은 요청의 앞 명령도) 전투가 끝났더라도 그 결정을 그대로 답한다.
   - ③ **상한**: 넘으면 `too_many_commands`. 다시 돌리기만은 받는다(결정 9). 둘 다 세지도 남기지도 않는다.
   - ④ **끝남**: `match_ended`. 세지도 남기지도 않는다.
   - ⑤ 나머지를 검사하고, 통과하면 바로 적용하고 입력 기록에 더한다. 거부도 함께 세고 접수 기록에 남긴다.
   - ③과 ④는 기록이 없어도 답이 늘 같다: 센 수는 줄지 않고, 끝난 뒤에는 늘지도 않는다. ③이 ④보다 먼저라서 상한에 걸린 요청이 전투가 끝난 뒤에 `match_ended`로 바뀌지 않는다.
   - 공격 목표는 지금 내 장부에 있는 접촉 번호로만 찾고, 없으면 `target_not_visible`이다(`battle.ts:106-111`).
   - `control(manual)`은 적용하기 전에 모든 부대가 내 것인지 본다. 하나라도 아니면 아무것도 바꾸지 않고 `not_your_unit`이다. 없는 번호인지 상대의 부대인지 구별해 주지 않는다. 코어의 `set_manual`은 진영을 보지 않는다(`crates/core/src/intake.rs:111`).
7. **저장한다.** 바뀐 것이 있을 때만 쓴다: 전투 줄(상태, 분, 기준점, `rev`+1), 입력, 표시용 명령, 사건, 접수 기록. 종류마다 여러 줄을 한 문장으로 넣는다. 이번 요청에서 처음 끝났으면 4.4를 한다. **오류로 답하는 요청도 4와 5에서 바뀐 것은 저장한다**: 따라잡다가 끝난 전투에 온 기권은 그 결과를 남기고 `match_ended`를 받는다.
8. 응답을 만든다. 요청한 진영의 시야만 담는다.
9. `COMMIT`이 성공한 **뒤에만** 응답을 보낸다.

- 잠그는 줄은 `matches` 하나이고, 자주 바뀌는 것은 모두 그 줄에 둔다. 스냅샷을 다른 표에 두고 조인하면, 잠금을 기다렸다 깨어난 문장이 잠근 줄만 새 값으로 보고 다른 표는 옛 값으로 볼 수 있다([PostgreSQL](https://www.postgresql.org/docs/current/transaction-iso.html)).
- 멈춘 전투의 폴링처럼 바뀐 것이 없으면 쓰지 않고 `rev`도 그대로다. 화면은 작은 `rev`만 버리므로(`BattleView.tsx:62`) 같은 `rev`는 받는다.
- 응답의 부대, 접촉, 사건 JSON은 `crates/wasm`이 만드는 것과 같은 코드로 만든다. 서버에 베끼지 않고 공유 모듈 `crates/json`으로 옮겼다(#106). 다만 그 JSON의 부대는 탄약이 `ammo10`이고 `hex`가 `null`일 수 있으므로(`crates/json/src/names.rs:182-210`) 서버도 `toBattleUnit`(`src/api/core/index.ts:34-37`)과 같은 변환을 거친다.

### 4.3 다시 온 명령, 잃은 응답, 죽은 함수

화면의 보낸 함은 `acks`를 받을 때까지 같은 ID로 계속 보낸다(`outbox.ts:5`). 서버가 할 일은 ID마다 결정을 한 번만 하는 것이다.

| 일어난 일 | DB | 다음 요청 |
| --- | --- | --- |
| 저장 전에 함수가 죽음 | 트랜잭션이 되돌려져 그대로 | 다시 따라잡고 명령을 그때의 분에서 새로 검사한다. 명령 앞까지의 전장은 같다(코어가 결정론이다). **명령의 결과는 다를 수 있다**: 그 사이 접촉이 사라졌으면 `target_not_visible`, 전투가 끝났으면 `match_ended`다 |
| 커밋했는데 응답을 못 받음 | 저장됨 | 접수 기록에서 처음의 결정을 다시 준다. 두 번 적용하지 않는다. 그 사이 전투가 끝났어도 같다. 상한에 걸린 것은 기록이 없어도 같은 답이다(4.2의 6) |
| 커밋이 됐는지 모름(연결 끊김) | 둘 중 하나 | 위의 둘 중 하나가 된다 |
| 같은 전투에 요청이 겹침 | 줄 잠금으로 한 줄로 선다 | 뒤의 것은 앞의 결과 위에서 시작한다. 5초를 넘게 기다리면 `unavailable` |

전투의 상태마다 답은 이렇다.

| 상태 | 명령 없는 `sync` | 새 ID의 명령과 `control` | 이미 받은 ID | `resign` |
| --- | --- | --- | --- | --- |
| 멈춤 | 멈춘 분의 시야. 쓰지 않고 `rev`도 그대로 | 멈춘 분에 바로 적용하고 저장한다. 다시 가면 기준점이 지금이 된다 | 처음의 결정 | 멈춘 분에서 패배로 끝난다 |
| 끝남 | 결과 | 명령은 `acks`의 `match_ended`, `control`은 409 `match_ended` | 처음의 결정 | 409 `match_ended` |
| 판이 다름 | 무효로 끝내 커밋하고, 그 뒤는 「끝남」과 같다 | 「끝남」과 같다 | 처음의 결정 | 409 `match_ended`. 패배가 아니라 무효다 |
| 상한에 닿음(남은 수보다 큰 `manual`도) | 평소와 같다 | 명령도 `control`도 `too_many_commands`. 끝났거나 판이 달라도 같다. 다시 돌리기만 받는다(결정 9) | 처음의 결정 | 평소와 같다 |

- **배속과 정지의 순서.** 지휘 창은 열면 멈추고 닫으면 다시 돌린다(`pauseHold.ts:6-19`). 두 요청이 엇갈려 닿으면 멈춘 채로 남는다. 어댑터는 한 전투의 `pace` 요청을 부른 순서대로 하나씩 보내고, 답을 잃으면 같은 ID로 다시 보내 답을 받은 뒤에 다음 것을 보낸다. 지휘 방식(`setup`)과 수동 지정(`manual`)도 같은 줄에 선다: 코드가 같고, 창에서 바꾸고 닫은 순서가 지켜진다. *(2027-01-01에 정함, #106)*
- `loadout`, `deploy`, `resign`에는 ID가 없다. 확정을 다시 보내면 단계가 이미 넘어가 `wrong_phase`나 `match_ended`가 오므로 두 번 적용되지는 않는다. 편성 제출과 배치 확정은 답을 잃었거나 단계 오류를 받으면 `sync`로 지금 단계를 다시 읽는다(`Army.tsx:136`, `DeployScreen.tsx:188`, #106). 놓는 중의 저장(`draft: true`)은 단계를 넘기지 않고 배치 전체를 바꿔 쓰므로(`rooms.ts:352-354`) 다시 보내도 된다.
- `saveLoadout`은 응답을 잃고 다시 보내면 같은 편성이 둘 생길 수 있다. 지우면 되므로 막지 않는다.
- 죽은 함수가 잠금을 쥐고 있지 않게 DB 역할에 `idle_in_transaction_session_timeout` 10초를 건다. 저장 직전에 죽인 프로세스가 아무것도 남기지 않음은 풀러 없는 Postgres에서 시험한다(`one_killed_before_it_saves_leaves_nothing`, #106). 풀러를 거친 연결에서 실제로 되돌려지는지는 아직 확인하지 못했다: 배포한 프로젝트에서 `scripts/check-pooler.sh`로 본다.

### 4.4 끝나는 순간

**결과는 전투를 끝낸 그 트랜잭션에서 쓴다. 순위는 저장하지 않고 결과에서 센다.**

- 이번 트랜잭션에서 처음 끝난 때만 한다. 이미 끝난 전투는 결과와 접수 기록을 읽기만 한다. 잘못 두 번 와도 `results`의 열쇠 `(match_id, side)`가 막는다.
- 같은 트랜잭션에서 `end_hash`, 끝난 분과 까닭을 적고, 더 쓸 일이 없는 상태와 사건을 지운다. 접수 기록은 전투 줄과 함께 남긴다: 마지막 응답을 잃은 명령에도 처음의 결정을 답해야 한다.
- 순위표는 `results`를 사용자와 시즌으로 묶어 센 것이다: 승 3·무 1·패 0, 10판 이상만, 포인트 → 승수 → 점수 득실 합. 거기까지 같으면 같은 순위다(맞대결은 M4에서). 저장한 합계가 없으니 어긋날 수 없다. 느려지면 그때 합계 표를 둔다.
- 순위표는 100위까지 보인다. 100위와 같은 순위는 자르지 않는다. 주로 쓴 진영이 둘이면 글자 순으로 앞의 것이다. *(2027-01-01에 정함, #107)*
- 내 전적의 합계(`MyRecord.boards`)는 이번 시즌만이고, 화면이 그렇게 밝힌다. 지난 시즌은 순위표의 시즌 고르기로 본다. 지난 전투의 목록은 시즌을 가리지 않는다. *(2027-01-01에 정함, #107)*
- `rankBefore`와 `rankAfter`는 결과를 넣기 전과 뒤에 센 값을 결과 줄에 적는다. 10판이 안 되면 `null`이다. 동시에 끝난 전투가 있으면 한 칸 어긋날 수 있으나 안내일 뿐이고, 순위표는 언제나 새로 센다.
- `GET /api/leaderboard`는 `Cache-Control: public, s-maxage=60`으로 CDN에 60초 둔다([문서](https://vercel.com/docs/caching/cdn-cache)). 다른 응답은 모두 `no-store`다. CDN은 `Authorization`이 있는 요청의 답을 두지 않으므로 어댑터는 로그인했어도 토큰 없이 묻는다. `board`와 `season` 말고 다른 인자가 있거나 같은 인자가 둘이면 DB에 닿기 전에 `invalid_request`다: 캐시만 비켜 가는 요청이다(#107).
- 로컬에서 잰 시간(색인 없음, 절반이 그 시즌, #107의 계획): 결과 4,000줄에서 순위표 7 ms와 두 순위 적기 9~11 ms, 40,000줄에서 68~79 ms와 104~138 ms.
- 무효(편성 단계의 기권, 판이 바뀜, 탈퇴)는 `results`에 줄을 만들지 않고 `end_hash`도 비운다: 리플레이를 주지 않고, 편성 단계에는 해시를 낼 전투도 없다. `matches`의 끝난 까닭만 `void`다.

## 결정 5. 판이 바뀔 때

**전투는 편성을 받아 부대를 만든 때의 규칙 판과 데이터 판을 적는다. 배포된 코어의 판이 그와 다르면 그 전투는 다음 요청에서 무효로 끝난다. 끝난 전투의 결과와 기록은 그대로 두되, 판이 다른 리플레이는 재생하지 않는다.**

- 까닭: 옛 상태를 새 규칙으로 이어 가면 앞은 옛 규칙, 뒤는 새 규칙인 기록이 되어 어느 판으로도 재생되지 않는다. 「명령 기록이 원본」(PRD:420)이 깨진다. 전투의 진행 시간이 길어야 현실 36분이라 잃는 것이 작다. *(사용자 결정 2026-12-31)*
- 무효는 포인트와 전적에 아무것도 더하지 않는다. 편성 단계에서 끝난 무효와 까닭이 다르므로 `MatchResult`에 `voidReason: "setup" | "version" | null`을 더하고 문구를 나눴다(`ResultView.tsx:31`, #106).
- 편성 단계의 전투는 판이 아직 없으므로 새 판으로 그대로 이어진다.
- 상태 형식(`STATE_FORMAT`)은 규칙 판과 함께 오르므로(ADR 0001 「형식이 바뀔 때」) 따로 다룰 것이 없다.
- **저장된 상태를 읽지 못할 때**(지워짐, 깨짐): 판이 같으면 시드, 편성과 배치, 입력 기록으로 저장된 분까지 다시 돌려 상태를 만든다. 이 길은 #104의 시험(「스냅샷을 지워도 같은 상태 해시」)이 지킨다. 다시 돌려도 만들 수 없는 전투는 무효로 끝내지 않고 `unavailable`로 답한다: 유효한 입력으로는 생기지 않고, 저절로 끝내면 잠깐의 오류가 진행 중인 전투를 지울 수 있다. 그런 전투가 있으면 탈퇴 말고는 벗어날 길이 없다. *(2027-01-01에 정함, #107)*
- **지난 리플레이**: 서버는 판을 가리지 않고 자료를 준다. 재생은 브라우저의 코어가 하고, 판이 다르면 `version_mismatch`다. 브라우저에는 지금 판의 코어만 있다(`crates/replay/src/lib.rs:59-77`이 다른 판을 거부한다). 「당시 판으로 재생된다」던 PRD의 문장은 이에 맞춰 고쳤다(PRD:419).
- 실제 사용자에게 열기 전의 전투는 모두 시험 기록이고 공개 전에 지운다(#109). 공개 뒤에 데이터를 크게 고칠 때는 시즌을 바꾼다(PRD:499).

버린 후보:

- 판마다 옛 함수와 WASM을 남겨 두기: 전투와 리플레이가 당시 판으로 이어진다. 그러나 판마다 빌드와 보안 수정을 함께 지켜야 한다.
- 새 규칙으로 이어 가고 리플레이만 막기: 전투는 살지만 순위에 반영되는 결과를 다시 확인할 수 없다(PRD:346).

## 결정 6. 저장

**브라우저가 읽거나 쓸 수 있는 표는 없다. 표는 노출하지 않는 스키마 `game`에 두고, 이 서버만 쓰는 DB 역할 하나가 다룬다.**

- 모든 표에 행 수준 보안을 켜고 정책은 만들지 않는다. Data API가 켜지더라도 `anon`과 `authenticated`에게는 스키마 권한이 없다.
- 서버의 역할은 `game` 스키마의 읽기·쓰기와 탈퇴 함수 실행만 가진다. 행 수준 보안은 `bypassrls`로 지난다([역할](https://supabase.com/docs/guides/database/postgres/roles)). 모든 것을 할 수 있는 `postgres`나 서비스 키는 함수에 주지 않는다. 풀러의 사용자 이름은 `[역할].[프로젝트]` 꼴이다([접속](https://supabase.com/docs/guides/database/connecting-to-postgres)).
- 권한 검사는 서버 코드가 한다: 탈퇴 여부는 공통 앞부분에서(2.3), 나머지는 모든 쿼리가 토큰의 사용자 ID로 거른다. 다른 사용자의 편성과 전투를 읽거나 고칠 수 없음을 #104와 #106이 시험한다.

### 6.1 표

| 표 | 열쇠 | 열 |
| --- | --- | --- |
| `profiles` | `user_id` | `display_name`(비면 아직 정하지 않았거나 탈퇴), `name_key`(비교용 소문자, 유일), `created_at`, `withdrawn_at`. `auth.users`를 따라 지워지지 않게 외래 열쇠를 걸지 않는다. 이메일은 두지 않는다 |
| `loadouts` | `id` | `user_id`, `name`(30자까지), `faction`, `units`(JSON), `created_at` |
| `matches` | `id`(무작위 UUID) | 아래 6.2 |
| `match_inputs` | `match_id, seq` | `at`(게임 분), `input`(`ReplayInput`에서 `at`과 `order`를 뺀 JSON. `seq`가 `order`다). **원본**: 시드, 편성, 배치와 이것만 있으면 전투를 다시 만든다 |
| `match_orders` | `match_id, seq` | `at`, `side`, `unit_id`, `issuer`, `command`, `hex`, `reason`(사유 코드. 문장은 응답을 만들 때 붙인다). 리플레이의 표시용 명령과 AI 기록에 함께 쓴다 |
| `match_events` | `match_id, side, seq` | `at`, `event`(`BattleEvent`에서 `seq`와 `at`을 뺀 JSON). 진영마다 번호가 따로다(`types.ts:97`). 내장 AI 진영의 사건은 읽을 사용자가 없어 저장하지 않는다(#106). 전투가 끝나면 지운다 |
| `command_receipts` | `match_id, side, command_id` | `accepted`, `reason`. 전투 줄과 함께 남긴다(4.4) |
| `results` | `match_id, side` | `user_id`, `board`, `board_season`(`2026-4`), `ended_at`, `verdict`, `points`, `end_reason`, 양측 점수와 손실, 내 진영과 상대 진영, `opponent_user_id`(비면 내장 AI), `rank_before`, `rank_after`. 사람 진영마다 한 줄. 내 전적과 순위표가 이 표만 읽는다 |

전의 PRD 9장에 있던 표 가운데 M3에서 만들지 않는 것: `factions`, `unit_types`, `doctrine_profiles`, `sources`, `data_citations`, `maps`(코어와 앱의 자료에 들어 있다. DB에 두면 원본이 둘이 된다), `match_sides`(진영은 언제나 둘이라 `matches`의 열로 충분하다), `snapshots`(`matches`에 합쳤다), `standings`(결과에서 센다), `rooms`(M4), `queue`(M6), `api_keys`·`ai_calls`(M5).

### 6.2 `matches`의 열

| 열 | 뜻 |
| --- | --- |
| `kind`, `map_id`, `season`, `credits` | 만들 때 정하고 바꾸지 않는다. `season`은 전장의 계절이다 |
| `attacker_user_id`, `defender_user_id` | 비면 내장 AI. 끝나지 않은 1인 대전이 한 사람에 하나라는 것을 유일 색인으로 지킨다 |
| `rule_version`, `data_version` | 부대를 만든 때의 판(결정 5). 편성 단계에서는 비어 있다 |
| `seed` | 32비트 난수. 만들 때 서버가 뽑는다. 전투가 끝나기 전에는 어떤 응답에도 싣지 않는다 |
| `phase` | `loadout`, `deploy`, `battle`, `ended` |
| `setup` | `Replay`의 `sides`와 `commanders` 모양 그대로: 진영마다 진영 ID, 편성, 놓은 칸, 시작 때의 지휘 방식. 표시 이름은 넣지 않는다(2.3). 부대 목록은 두지 않는다: 같은 데이터 판이면 편성에서 늘 같은 목록이 나온다 |
| `modes` | 지금의 지휘 방식 |
| `deploy_turn`, `deploy_since` | 배치할 차례인 진영과 그 차례가 시작된 시각 |
| `anchor_at`, `anchor_milli`, `speed`, `paused` | 결정 3 |
| `minute` | 상태가 가리키는 게임 분 |
| `state` | 코어의 `save` 바이트를 압축(deflate)한 것. 끝나면 비운다 |
| `links` | 공격 중인 부대와 접촉 번호의 연결(`battle.ts:140-141`의 `attackContacts`). 진영마다 `[부대, 접촉]`의 배열이다: 코어 경계가 적힌 순서대로 다시 겨누는데 `jsonb` 객체는 열쇠의 순서를 지키지 않는다. 코어 상태에 없는 유일한 전투 자료다 |
| `rev`, `command_count` | 저장할 때마다 1씩 오르는 번호, 상한에 견주는 명령의 수(결정 9) |
| `end_reason`, `end_side`, `end_minute`, `ended_at`, `end_hash` | 끝난 뒤에만 있다. 무효면 `end_minute`와 `end_hash`는 비어 있고, 멈춘 분은 `minute`에 남는다. `end_side`는 기권과 몰수에만 있다. `Replay`의 `end`, `duration`, `endHash`가 된다 |

DB가 지키는 것(#104, `supabase/migrations/20261231150000_game_tables.sql`):

- **끝난 전투의 줄은 어떤 열도 바뀌지 않고, `command_count`는 줄지 않는다**(트리거). 그래서 끝은 `UPDATE` 한 문장으로 쓴다: 상태 비우기, 끝난 값, `command_count`, `rev`를 함께.
- 끝난 값과 두 판이 있어야 할 때와 없어야 할 때, 1인 대전은 사람이 정확히 하나라는 것(`CHECK`).
- 서버의 역할은 `match_inputs`, `match_orders`, `command_receipts`에 더하기만 하고 `matches`, `results`, `profiles`의 줄을 지우지 못한다. 전투를 지우면 딸린 줄이 함께 지워지는데, 그것은 표의 주인만 한다.
- 접수 기록의 ID는 64자까지다. 서버는 넘는 ID를 `invalid_request`로 거부한다.
- 명령 상한과 전투 길이는 DB에 두지 않는다. 값의 원본은 서버와 코어다.

### 6.3 크기

2026-12-31에 저장소 밖의 사본에서 쟀다(전장 3곳, 게임 분 0~2,160).

| 무엇 | 크기 |
| --- | --- |
| 상태 원본 / 압축 | 8.7~11.2 KB / 1.2~3.4 KB |
| 풀고 다시 저장하는 계산(해시 확인 포함) | 평균 0.3~0.5 ms, 최대 약 1 ms |
| 한 판의 입력 기록 | 31~62 KB |
| 한 판의 내장 AI 명령 | 121~1,312개, 14~159 KB |
| 한 판의 사건 | 211~1,132개, 15~82 KB (끝나면 지움) |

- **저장 한도.** 무료 요금제의 DB는 500 MB이고 새 DB가 40~60 MB를 이미 쓴다([문서](https://supabase.com/docs/guides/platform/database-size)). 줄마다 붙는 비용과 접수 기록까지 어림하면 끝난 전투는 보통 120 KB, 많으면 370 KB다. **약 1,200~3,700판**이 들어간다. 명령 상한(결정 9)을 채운 판은 약 6 MB로 어림한다. 공개(M6) 때는 Pro다(PRD:469).
- **나가는 자료의 한도가 더 빠듯하다.** 무료 요금제는 한 달 5 GB이고 풀러를 거친 것도 센다([문서](https://supabase.com/docs/guides/platform/manage-your-usage/egress)). `sync`마다 상태를 한 번 읽으므로 압축하지 않으면 한 달 약 45만 번이 끝이다. 압축하면 약 140만 번이다. 그래서 서버에서 압축한다(Postgres의 압축은 나가는 자료에 듣지 않는다).
- **함수 호출**은 Vercel 취미 요금제에서 한 달 100만 번이다([문서](https://vercel.com/docs/plans/hobby)). 1초마다 부르면 ×1로 한 판이 2,160번이라 한 달에 약 460판이고, 이것이 가장 먼저 닿는 한도다.
- 같은 줄을 매초 고치므로 죽은 줄이 쌓인다. 자동 청소(autovacuum)에 맡긴다. 1분마다 `sync`한 한 판 뒤 로컬의 `matches`는 6.9 MB였다(자동 청소 전, #106의 계획). 실제 서버의 크기는 아직 재지 않았다.

## 결정 7. M4·M5·M6 기능을 M3에서 어떻게 보일까

**자리는 그대로 두고 고를 수 없게 하며 「준비 중」이라고 적는다. 개발용 가짜 서버는 그 단계가 올 때까지 남기되, 빌드할 때 고르게 해 배포본에는 들어가지 않는다.** *(사용자 결정 2026-12-31)*

| 후보 | 게임을 하는 사람 | 만드는 쪽 |
| --- | --- | --- |
| **가. 보이되 고를 수 없음(채택)** | 무엇이 나올지 안다. 누를 수 없는 것이 몇 개 보인다 | M1에서 통과한 배치가 그대로다. 단계가 오면 값 하나를 바꾼다 |
| 나. 숨김 | 화면이 단출하다. 나올 기능을 모른다 | 탭과 선택지가 빠진 배치를 새로 만들고 다시 점검한다. 단계마다 되돌린다 |
| 다. 가짜 서버로 움직임 | 해 볼 수 있으나 새로 고치면 사라지고 실제 전적과 섞인다 | 배포본에 가짜가 들어가 #108에 어긋난다. 버린다 |

- 표 하나(`src/components/features.ts`)에 쓸 수 있는 경기 종류와 기능을 적고 화면이 그것만 본다. M3의 값: 경기 종류는 1인 대전만, 지휘 방식은 수동과 내장 AI만, 방 코드·공개 대기실·자동 매칭·API 키는 꺼짐.
- 꺼진 자리는 요청을 보내지 않는다. 대상: `CreateRoom`의 경기 종류(처음 값도 `ranked`에서 `solo`로, `CreateRoom.tsx:42`), `Lobby`의 코드·공개 대기실 탭, `AutoMatch`, 지휘 방식의 외부 AI(`Army`, `SetupTab`), 설정의 API 키, `/lobby/join`과 `/lobby/room`.
- 순위표의 「사람 대 사람」과 「AI 리그」 탭은 열리고 비어 있다.
- 서버도 같은 것을 거부한다: `createSolo`는 1인 대전만 만들고, 외부 AI 설정은 `external_ai_not_allowed`다.

**개발용 가짜 서버**: `src/api/fake/`는 M4·M5의 화면을 움직이고 그 e2e를 돌리는 데만 남긴다. 방과 2인 대전은 M4, 외부 AI와 연습전·리그전은 M5, 대기열은 M6에서 지운다. 1인 대전, 계정, 고정 순위표와 전적의 e2e는 #108에서 시험 서버로 옮긴다.

배포본에 섞이지 않게 하는 방법은 셋이다.

1. `getGameApi()`가 빌드할 때 굳는 `NEXT_PUBLIC_GAME_API`로 고른다. 값이 `fake`일 때만 가짜를 불러온다. **적지 않으면 실제 서버다.**
2. Vercel의 빌드에서 그 값이 `fake`면 `next.config.ts`가 빌드를 멈춘다.
3. CI가 배포용으로 빌드한 `.next/static`에서 가짜에만 있는 글(`dcp.dev.signIn`, `Gemini Pro (가짜)`)을 찾아 하나라도 있으면 실패한다.

측정용 화면(`/dev/ui`, 경기 없는 `/battle`)은 지금 요청 때 `DEV_UI`를 읽으므로(`app/battle/page.tsx:10`) 그 자료가 배포본에 들어간다. 같은 빌드 값으로 바꿔 함께 뺀다(#108).

## 결정 8. 시험 서버

**e2e는 그 기계에서 띄운 Supabase 로컬 묶음과, 같은 Axum 라우터를 보통 프로그램으로 띄운 서버를 상대로 돈다. 앱에는 시험 로그인이 없다.**

```
Playwright ─ next start ─ (/api/* 넘김) ─ Rust 서버(127.0.0.1) ─ supabase start의 Postgres·Auth·메일함
```

- 라우터는 라이브러리(`crates/server`)에 두고, Vercel의 함수와 로컬 실행 파일은 그것을 띄우는 몇 줄만 다르다. 로컬에서 `/api`를 넘기는 설정은 환경 변수가 있을 때만 생긴다.
- 로컬 묶음은 Docker가 필요하고 쓰지 않는 서비스를 뺄 수 있다([`supabase start -x`](https://supabase.com/docs/reference/cli/supabase-start)). 남기는 것은 Postgres, Auth, 그 앞의 관문(kong), 메일함(Mailpit)이다. 마이그레이션도 여기서 빈 DB에 처음부터 적용된다(#104).
- 로컬 Auth도 `ES256`으로 서명한다. 키는 Supabase CLI에 들어 있는 로컬 기본 키이고(3.8.0에서 확인, #105) 저장소에 두지 않는다. 누구나 아는 키지만 배포된 서버는 이 발급자를 믿지 않는다. 서버는 로컬 Auth를 발급자로 받아 뜬다(결정 2).
- **로그인**: 시험이 로컬 Auth의 관리자 API로 사용자를 만들고, 메일 링크의 `token_hash`를 받아 세션을 얻어 Playwright의 `storageState`에 넣는다. 앱에는 시험용 경로도 단추도 없으므로 배포본에 열릴 것이 없다. 관리자 키는 로컬 묶음의 것이고 배포된 프로젝트에는 통하지 않는다. 이메일 로그인 시험 하나는 메일함에서 링크를 꺼내 화면으로 끝까지 간다. 구글 로그인은 자동으로 시험하지 않고 #109에서 손으로 본다.
- **지금 seed 경기를 대신할 것**: 시험이 실제 API로 만든다.

| 지금(`src/api/fake/seed.ts`) | 대신할 것 |
| --- | --- |
| `demo`(진행 중) | 사용자 생성 → `createSolo` → 편성 → 배치 → 시간 옮기기 |
| `past-1`(끝난 전투) | 위에서 시간을 36시간 뒤로 옮기고 `sync` 한 번 |
| 배치 단계의 경기 | 1인 대전을 공격측·방어측으로 만들어 배치 단계까지 |
| `versus`, `ranked`, `duel`, `practice`, `league` | M4·M5까지 개발용 가짜에 남는다 |

- **시간 옮기기**는 로컬 DB의 `anchor_at`을 앞당기는 SQL 한 줄이다. 서버에 시간 조작 기능을 넣지 않는다. 시험 도구는 접속 주소가 `127.0.0.1`이 아니면 실행을 거부한다.
- 시험마다 사용자를 새로 만들어 서로 섞이지 않게 한다.

### CI

- e2e를 나란히 도는 작업 둘로 나눈다: `e2e`(시험 서버)와 `e2e-dev`(가짜 서버로 M4·M5 화면). `npm run e2e`는 둘을 차례로 돌린다. 필수 검사에 `e2e-dev`를 더하는 것은 사용자가 저장소 설정에서 한다.
- 지금 가장 긴 작업은 `e2e` 4분 2초다(main의 최근 실행). 새 `e2e`에는 Docker 이미지 받기와 띄우기, 서버의 릴리스 빌드가 더해지고, M4·M5 시험이 빠진다. **더해지는 시간은 재지 못했다.** #108에서 재어 적는다.
- Firefox와 WebKit은 main에 병합된 뒤에만 돈다(#108의 결정).

버린 후보: 클라우드의 시험용 Supabase 프로젝트(동시에 도는 CI가 자료를 섞고, 무료 프로젝트는 [2개뿐](https://supabase.com/docs/guides/platform/billing-on-supabase)이며 [7일 쓰지 않으면 멈춘다](https://supabase.com/docs/guides/platform/free-project-pausing). CI에 비밀값이 들어간다), 서버에 시험용 로그인 끝점(배포본에 열릴 위험을 스스로 만든다), DB 없이 메모리로 도는 서버(잠금과 되돌리기, 곧 #106이 보여야 할 것을 시험하지 못한다).

## 결정 9. 빈도 제한과 기록

**한도는 플랫폼 규칙 하나와 서버의 크기·개수 검사만 둔다. 기록은 요청마다 한 줄이다.**

| 한도 | 값 | 넘으면 |
| --- | --- | --- |
| `/api` 전체, 한 IP | 60초에 300번(Vercel WAF 규칙) | 429 → `rate_limited` |
| 요청 본문 | 64 KB | `invalid_request` |
| 한 `sync`의 명령 | 200개 | `invalid_request` |
| 한 판의 명령 | 10,000개. `sync`의 명령, `setup`, `pace`는 하나, `manual`은 목록의 부대 수다(빈 목록과 중복은 `invalid_request`). 거부된 것도 센다. 접수 기록으로 답한 재시도는 세지 않는다 | 센 수에 이번 것을 더해 넘으면 통째로 `too_many_commands`. 다시 돌리기(`paused: false`만 든 `pace`)는 언제나 받는다 |
| 저장한 편성 | 한 사람에 50개 | `invalid_request` |
| 함수 실행 시간 | 30초 | 플랫폼이 끊는다 |

- 전투는 1초에 한 번 부른다. 300번은 한 집의 여러 사람을 막지 않으면서 폭주를 끊는 값이다. 취미 요금제는 규칙 하나, 10초~10분의 고정 창, IP 기준을 준다([문서](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting)). 429로 답하는 동작이 취미 요금제에서 되는지는 확인하지 못했다. #103에서 보고, 안 되면 막기(deny)를 쓴다.
- **한 판의 명령 상한은 리플레이를 한 응답에 담기 위한 것이다.** Vercel 함수의 응답은 4.5 MB까지다([문서](https://vercel.com/docs/functions/limitations)). 상한이 없으면 멈춘 전투에 명령을 쌓아 이를 넘길 수 있다. 기록이 가장 긴 공격 명령으로 10,000개를 채우니 가장 큰 판이 3.0 MB였다. 수동 전환이나 지휘 방식을 되풀이한 판은 2.0 MB까지였다(2026-12-31, 저장소 밖의 시험, 전투 5개를 양 진영에서). `replay` 끝점의 응답은 공격 명령 10,000개에서 2.9 MB다(`the_replay_of_a_full_match_fits_into_one_answer`, #107).
  - 사람이 닿을 값이 아니다. 한 진영은 많아야 부대 23개라, 모든 부대에 게임 5분마다 새 명령을 36시간 내내 내야 한다. ×1이면 현실 5초마다다.
  - 배속과 정지도 센다. 리플레이에는 들어가지 않지만, 세지 않으면 멈춘 전투에 접수 기록이 끝없이 쌓인다. 상한에 닿은 채 멈춘 전투는 다시 돌리거나 기권해 끝낸다. 상한 뒤에는 다시 멈출 수 없으므로 다시 돌리기는 기록 없이 여러 번 받아도 같다. 끝난 전투에서는 받았다고만 답한다.
  - 버린 후보: 스트리밍과 나눠 받기(응답만 풀고 저장 500 MB는 그대로 늘어난다), 배속의 접수 기록을 진영마다 마지막 하나만 남기기(탭이 둘이거나 먼저 보낸 요청이 늦게 닿으면, 지운 ID가 다시 적용된다).
- M3의 빈도 제한은 IP 기준뿐이다. 사용자별과 전투별 제한(PRD:522)은 공개 전(M6)에 정한다: 지금은 로그인한 사람만 쓰는 시험 기간이고, 세려면 요청마다 쓰기가 는다. 같은 전투의 요청은 줄 잠금으로 어차피 하나씩 돈다.

**남기는 것**: 시각, 메서드와 경로의 틀(`/api/matches/{id}/sync`), 상태 번호와 오류 코드, 처리 시간, DB 시간, 나아간 게임 분, 명령 수와 거부 수, 전투 ID, 규칙 판. 내부 오류는 종류와 코드 위치만.

**남기지 않는 것**: 토큰과 헤더, 이메일, 표시 이름, 사용자 ID, 요청과 응답의 본문, 시드, 부대와 적의 위치, 명령의 내용, DB 접속 문자열. DB 오류의 원문에는 값이 섞일 수 있으므로 오류 번호(SQLSTATE)만 적는다. 패닉의 메시지도 그대로 적지 않는다.

취미 요금제의 기록은 1시간만 남는다([문서](https://vercel.com/docs/limits)). 대시보드(PRD:528)는 M6이다.

## 결정 10. 정하지 않은 것

| 무엇 | 어디서 |
| --- | --- |
| Vercel 빌드에서 WASM 만들기, WAF 규칙의 동작 | #103에서 Preview로 확인한다. 거기서 정한 것: 경로는 `vercel.json`의 rewrite 하나로 모으고, DB 접속은 함수 인스턴스마다 많아야 4개다. 로컬에서는 겹친 요청 24개에 모자라지 않았다(#106). 실제 서버에서는 아직 보지 못했다: 아래의 시간을 잴 때 기록에 `busy`가 없는지 본다 |
| 표와 색인의 SQL, 역할과 권한의 정확한 이름 | #104에서 정했다: `supabase/migrations/`의 SQL이고, 이 문서와 다르게 정한 것은 6.1과 6.2에 적었다. 순위표용 색인은 두지 않는다(시간은 4.4) |
| `auth.users`를 DB 함수로 같은 트랜잭션에서 지울 수 있는지. 안 되면 멈추고 절차를 다시 정한다 | #105 |
| 실제 서버의 따라잡기 시간(요청 1초, 계산 0.7초)과 보통 `sync`(200 ms). 넘으면 멈추고 사용자에게 묻는다 | **아직 재지 못했다**(#106). 배포한 뒤 `scripts/measure-sync.mjs`로 전투를 돌리고 Vercel 기록의 `ms`, `core_ms`, `db_ms`, `minutes`로 판정한다 |
| 죽은 함수의 트랜잭션이 풀러를 거쳐 되돌려지는지, 한 판 뒤의 표 크기 | **아직 보지 못했다**(#106). 배포한 뒤 `scripts/check-pooler.sh`와 `scripts/measure-sync.mjs` 머리의 SQL로 본다 |
| e2e의 시험을 두 작업에 나누는 목록, CI 시간 | #108 |
| 메일 발송 서비스의 선택 | #102(사용자) |
| 방, 초대, 두 사람이 나눠 쓸 명령 상한, 두 사람의 `rev`와 사건(상대의 행동이 `rev`의 증가로 새지 않게), 연결 여부와 3분 이탈, 탈퇴한 사람의 진행 중 대전, Data API를 끈 채 Realtime이 되는지 | M4 |
| 키의 보관, 외부 AI 호출, 구간 진행, `ai_calls` | M5 |
| 자동 매칭, 공개 대기실, 리플레이 공유, 시즌의 마감, 사용자별·전투별 빈도 제한, 관측 대시보드, 옛 판의 재생 | M6 |

## 결과

- 화면이 바뀌는 곳은 작다: 1인 대전 만들기의 이동, 「준비 중」 표시, 탈퇴 단추, `/auth/confirm`, 무효 문구, 적 갱신 문구, 전투 화면의 「기권」과 확인 창, 편성과 배치가 실패했을 때 다시 읽기, 명령 상한의 거부 문구. 화면의 틀은 그대로다.
- `GameApi`에는 `withdraw`와 `createSolo`, 오류 코드 둘, 거부 사유 하나, `voidReason`이 더해진다. 빠지는 것은 없다.
- 지연을 0으로 하고 전투를 한 줄에 모아서, 서버가 지킬 불변식은 하나다: **전투 줄을 잠근 트랜잭션만 전투를 바꾸고, 커밋한 것만 응답한다.**
- 대가: 규칙이나 데이터를 고친 배포는 진행 중인 전투를 무효로 만들고 옛 리플레이를 닫는다. 시험에 Docker가 필요하다. 가짜 서버의 일부가 M6까지 저장소에 남는다.
- PRD 6~13장에서 이 결정과 어긋나던 문장은 이 문서에 맞춰 고쳤다.
