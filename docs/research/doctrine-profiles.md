# 교리 프로필

**교리 프로필은 내장 AI의 행동 가중치와 외부 AI 지침문에만 쓰고 플레이어에게 강제하지 않는다** ([#12](https://github.com/DomineYH/DivisionCommandPost/issues/12)).

## 읽는 법

- 수준(높음·중간·낮음)은 기록의 서술을 읽고 정리한 것이다. 기록에 수치가 있을 때만 수치를 적었다.
- `rok-101(A)`는 [data/](data/) 기록 id와 등급이다. 인용은 원문 그대로이며 25낱말 이하다.
- 판정은 현재 임시값에 대한 것이다. **유지**(기록이 뒷받침), **수정 제안**, **근거 없음**. 임시값이 아직 없는 새 매개변수는 "임시값 없음"이라고 적었다.
- 배율·속도 같은 추상 수치는 기록이 값을 주지 않는다. 방향이 맞는지만 함께 적었다. 새 값은 만들지 않았다.

## 대한민국 국군 (`rok`)

### 행동 매개변수

| 매개변수 | 수준 | 근거 기록 | 원문 인용 | 판정 | 설명 |
| --- | --- | --- | --- | --- | --- |
| 야간 공격 선호도 | 미정(교리 원문 없음) | rok-076(B), rok-115(B) | "12연대는 이날 밤 최초로 야간기습을 시도해"<br>"역습은 자정 무렵 성공" | 임시값 없음 | 야간 기습·역습 사례만 있다. rok-076은 신뢰도 중간 |
| 침투 선호도 | 미정(정찰 침투 사례만) | rok-075(A) | "led a 9-man patrol 6,000 yards behind the North Korean lines" | 임시값 없음 | 소부대 정찰 사례 한 건 |
| 포병 반응 지연 | 수치 없음 | rok-040(A), rok-111(B) | "North Korean artillery outranged by several thousand yards the ROK 105-mm. howitzer M3"<br>"보병과 연계된 근접지역에 대한 화력은 제30포병대대가 중심이 되어 지휘하였다." | 임시값 없음 | 요청에서 탄착까지의 시간은 찾지 못했다 |
| 공세 지속 한계 | 낮음(개전기, 며칠) | rok-041(A) | "would be exhausted by a few days of combat." | 임시값 없음 | 탄약 기준. 일수는 없다 |
| 하급 부대 재량 | 낮음 | rok-101(A), rok-099(A) | "juniors were usually reluctant to act lest they offend their superiors."<br>"there was a tendency among ROK officers to depend too heavily upon one type of communication." | 임시값 없음 | rok-101은 1951년 평가. rok-099는 1953년 6월 KMAG 보고(통신수단 과의존)이며 재량을 직접 말하지 않는다 |
| 사기 붕괴 경향 | 높음(1950년 9월 영천 한 사례) → 1953년 6월에는 버티는 사례 | rok-102(A), rok-105(A), rok-106(A) | "one regiment of the ROK 8th Division panicked when an enemy tank got behind its lines."<br>"in many cases ROK units had continued to fight"<br>"many of them did not stop" | 임시값 없음 | rok-105는 신뢰도 중간. 1953년 7월 붕괴 사례(rok-106)도 있다 |

### 현재 진영 성향값

| 성향값 | 현재 | 근거 기록 | 원문 인용 | 판정 | 설명 |
| --- | --- | --- | --- | --- | --- |
| `night` (야간 전투 배율) | 0.8 | rok-076(B) | "12연대는 이날 밤 최초로 야간기습을 시도해" | 근거 없음 | 배율 수치 근거 없음 |
| `supply` (탄약 보충 속도) | 0.4 | rok-120(A) | "about six to eight rounds per day" | 근거 없음 | 국군의 속도 수치 없음. 8군 전체 155mm의 1952년 재보급률 예상치(하루 문당 6~8발)만 있다 |
| `stealth` (은폐(탐지 거리 감소)) | 0 | — | — | 근거 없음 | 수치 근거 없음 |
| `mtnf` (산악 도보 속도 배율) | 0.6 | — | — | 근거 없음 | 수치 근거 없음 |
| `nmove` (야간 이동 감속 완화: 1이면 도로 ×1·비도로 ×0.9, 0이면 도로 ×0.8·비도로 ×0.67) | 0 | — | — | 근거 없음 | 야간 행군 기록 없음 |
| `hold` (후퇴를 시작하는 조직력) | 28 | rok-102(A) | "one regiment of the ROK 8th Division panicked" | 근거 없음 | 수치 근거 없음 |

## 북한 인민군 (`kpa`)

### 행동 매개변수

| 매개변수 | 수준 | 근거 기록 | 원문 인용 | 판정 | 설명 |
| --- | --- | --- | --- | --- | --- |
| 야간 공격 선호도 | 높음 | kpa-021(A), kpa-039(A) | "commence attacks soon after sunset. Concentrate your battle actions mostly at night"<br>"particular emphasis placed on mountain warfare tactics and night combat." | 임시값 없음 | 6사단 전훈과 훈련 기록 |
| 침투 선호도 | 높음 | kpa-020(A), kpa-097(A) | "frontal holding attack, envelopment of the flank, and infiltration to the rear."<br>"was to seep south through the mountains east of Route 29" | 임시값 없음 | 정면 고착 + 측면 포위 + 후방 침투 |
| 포병 반응 지연 | 수치 없음 | kpa-080(A) | "it may also be used for special security, warning, and artillery fire control circuits." | 임시값 없음 | 유선 중심이라는 추정은 조사자 의견(kpa-080) |
| 공세 지속 한계 | 약 10일(추정, 1951년 1월 한 사례) | kpa-096(A) (추정) | "the near exhaustion of his ammunition and other supplies eliminated his chances" | 임시값 없음 | kpa-096은 추정값 |
| 하급 부대 재량 | 근거 없음 | kpa-032(A) | "each, acting on its own impulse" | 임시값 없음 | 통신이 끊겨 흩어진 사례일 뿐 재량 규정이 아니다 |
| 사기 붕괴 경향 | 개전기 붕괴 기록 없음(5개 사단은 잘 훈련됨) → 높음(1950년 9월) | kpa-011(A), kpa-030(A) | "had well-trained combat personnel."<br>"No more than 30 percent of the original troops of the divisions remained." | 임시값 없음 | 굶주림이 사기 저하의 첫째 원인(kpa-030) |

### 현재 진영 성향값

| 성향값 | 현재 | 근거 기록 | 원문 인용 | 판정 | 설명 |
| --- | --- | --- | --- | --- | --- |
| `night` (야간 전투 배율) | 0.9 | kpa-021(A) | "Concentrate your battle actions mostly at night" | 근거 없음 | 배율 수치 없음. 기록은 야간 공격 지침(선호)이며 야간 전투력이 높거나 낮다는 기록이 아니다. 0.9는 야간 공격값을 줄이는 값이다(crates/core/src/combat.rs의 `estimate`) |
| `supply` (탄약 보충 속도) | 0.25 | kpa-024(A) | "Rear areas were able to fill only about one third of the requisitions" | 근거 없음 | 속도 수치 없음. kpa-024는 1950년 8월 중순 소화기 청구의 약 3분의 1 충족 기록이며 탄약 보충 속도가 아니다 |
| `stealth` (은폐(탐지 거리 감소)) | 0 | kpa-020(A) | "infiltration to the rear." | 근거 없음 | 수치 근거 없음. 침투 서술은 있어 M2에서 검토 |
| `mtnf` (산악 도보 속도 배율) | 0.6 | kpa-039(A) | "particular emphasis placed on mountain warfare tactics and night combat." | 근거 없음 | 수치 근거 없음. 산악전 훈련 기록 |
| `nmove` (야간 이동 감속 완화: 1이면 도로 ×1·비도로 ×0.9, 0이면 도로 ×0.8·비도로 ×0.67) | 0 | — | — | 근거 없음 | 야간 행군 속도 기록 없음 |
| `hold` (후퇴를 시작하는 조직력) | 28 | kpa-030(A) | "No more than 30 percent of the original troops" | 근거 없음 | 수치 근거 없음 |

## 중국 인민지원군 (`pva`)

### 행동 매개변수

| 매개변수 | 수준 | 근거 기록 | 원문 인용 | 판정 | 설명 |
| --- | --- | --- | --- | --- | --- |
| 야간 공격 선호도 | 높음 | pva-063(A), pva-064(A) | "the night attack was the favored assault."<br>"consequently night envelopment must be employed." | 임시값 없음 | 한 군장은 공군력 열세 때문이라고 했다 |
| 침투 선호도 | 높음 | pva-054(A), pva-075(A) | "One unit attacked the front as two others hit the rear from different directions."<br>"ordinarily accomplished by three to four men at night." | 임시값 없음 | 양익포위와 야간 침투 정찰 |
| 포병 반응 지연 | 수치 없음(요청 3단계) | pva-077(A), pva-079(A) | "through the infantry battalion commander, who, in turn, relayed the request to the battery commander."<br>"Only one fire plan was prepared by the regimental staff." | 임시값 없음 | 분 단위 값은 없다 |
| 공세 지속 한계 | 5~7일(1951년 4·5월 두 사례) | pva-108(A), pva-109(A), pva-110(A) | "five to seven days' combat rations"<br>"This attack continued for five days."<br>"broken up after seven days" | 임시값 없음 | 1951년 4·5월 공세 기준 |
| 하급 부대 재량 | 낮음(공격 방법·시기에 한정) | pva-103(A), pva-104(A) | "Method of attack and the time element were controlled by the division commander."<br>"be no flexibility permitted commanders of battalion or lower size units" | 임시값 없음 | 1951년 문서. pva-104는 중간 집결지 점령만 대대 이하의 재량으로 적었다 |
| 사기 붕괴 경향 | 낮음(임무 중), 공세 직전 탈영 증가 | pva-124(A), pva-123(A), pva-161(C) (C등급만) | "once given a mission, Communist commanders adhered to it despite their losses."<br>"there are usually a few soldiers who will desert"<br>"Roughly 3,000 men managed to escape" | 임시값 없음 | 180사단 붕괴(pva-161)는 C등급만 |

### 현재 진영 성향값

| 성향값 | 현재 | 근거 기록 | 원문 인용 | 판정 | 설명 |
| --- | --- | --- | --- | --- | --- |
| `night` (야간 전투 배율) | 1.25 | pva-063(A) | "the night attack was the favored assault." | 근거 없음 | 배율 수치 없음. 기록은 야간 공격 선호이며 야간 전투력이 높다는 기록이 아니다. 1.25는 야간 공격값을 높이는 값이다(crates/core/src/combat.rs의 `estimate`) |
| `supply` (탄약 보충 속도) | 0.18 | pva-111(A) | "The enemy lacked sufficient logistical support to sustain an extended offensive." | 근거 없음 | 속도 수치 없음. 장기 공세를 지탱할 병참이 없다는 서술뿐이며 진영 간 속도 비교의 근거는 없다 |
| `stealth` (은폐(탐지 거리 감소)) | 1 | pva-121(A) | "moved 300,000 men into position in October and November" | 근거 없음 | 수치(1헥스) 근거 없음. 기록 요약은 접촉 전 발견 없음이나 인용문은 투입 사실만 적는다 |
| `mtnf` (산악 도보 속도 배율) | 0.75 | — | — | 근거 없음 | 수치 근거 없음 |
| `nmove` (야간 이동 감속 완화: 1이면 도로 ×1·비도로 ×0.9, 0이면 도로 ×0.8·비도로 ×0.67) | 1 | pva-119(A) | "averaged 18 miles a day for 18 days." | 근거 없음 | 1951년 초 한 사단이 19~03시에 18일간 하루 평균 18마일 행군한 사례이며 주간 대비 속도나 도로·비도로별 감속률은 없다 |
| `hold` (후퇴를 시작하는 조직력) | 28 | pva-124(A) | "adhered to it despite their losses." | 근거 없음 | 수치 근거 없음 |

## 일본 육군 (`ija`)

### 행동 매개변수

| 매개변수 | 수준 | 근거 기록 | 원문 인용 | 판정 | 설명 |
| --- | --- | --- | --- | --- | --- |
| 야간 공격 선호도 | 높음 | ija-087(A), ija-149(A) | "The Japanese Army has a strong partiality for the night attack."<br>"executing attacks at night to offset the effects of enemy air power." | 임시값 없음 | 교범은 주간보다 종심이 한정된다고도 적는다(ija-086) |
| 침투 선호도 | 높음(추격·야간) | ija-090(A), ija-146(A) | "Advance infiltration units usually precede the main attack to neutralize the enemy."<br>"each consisting of a maximum of 20 men" | 임시값 없음 | ija-146은 전후 편찬 자료 |
| 포병 반응 지연 | 수치 없음 | ija-099(A), ija-100(A) | "A battalion of artillery normally supports an infantry regiment."<br>"Japanese have little confidence in the ability of their artillery" | 임시값 없음 | 호출은 보통 신호탄(ija-099) |
| 공세 지속 한계 | 수치 없음(휴행 식량 3~10일분) | ija-115(A) | "varying from 3 to 10- days rations" | 임시값 없음 | 식량 휴대량이지 공세 일수가 아니다 |
| 하급 부대 재량 | 높음(교범). 미군 관찰은 지시 그대로 | ija-108(A), ija-126(A) | "部下指揮官ニ對シ大イニ獨斷活用ノ餘地ヲ與フルニ在リ"<br>"carry out instructions to the letter." | 임시값 없음 | 두 서술이 엇갈린다. ija-126은 병사 개인에 대한 평가 |
| 사기 붕괴 경향 | 낮음(최후까지 싸움) | ija-123(A), ija-144(A) | "fight to the last or commit suicide rather than be taken prisoner"<br>"broke down entirely when well-trained Japanese troops were replaced by hastily trained recruits." | 임시값 없음 | ija-144는 신병 교체 뒤 야간전투 전술이 붕괴했다는 기록이며 사기 붕괴를 말하지 않는다. 전후 편찬 자료 |

### 현재 진영 성향값

| 성향값 | 현재 | 근거 기록 | 원문 인용 | 판정 | 설명 |
| --- | --- | --- | --- | --- | --- |
| `night` (야간 전투 배율) | 1.05 | ija-087(A) | "strong partiality for the night attack." | 근거 없음 | 배율 수치 없음. 기록은 야간공격 선호이며 야간 전투력이 높다는 기록이 아니다. 1.05는 야간 공격값을 높이는 값이다(crates/core/src/combat.rs의 `estimate`) |
| `supply` (탄약 보충 속도) | 0.18 | ija-116(A) | "reduced to a half or third of the normal amount" | 근거 없음 | 속도 수치 없음. ija-116은 식량 급식량이 흔히 1/2~1/3로 줄었다는 기록이며 탄약 보충 속도가 아니다 |
| `stealth` (은폐(탐지 거리 감소)) | 0 | — | — | 근거 없음 | 수치 근거 없음 |
| `mtnf` (산악 도보 속도 배율) | 0.6 | — | — | 근거 없음 | 수치 근거 없음 |
| `nmove` (야간 이동 감속 완화: 1이면 도로 ×1·비도로 ×0.9, 0이면 도로 ×0.8·비도로 ×0.67) | 0 | — | — | 근거 없음 | 야간 행군 속도 기록 없음 |
| `hold` (후퇴를 시작하는 조직력) | 15 | ija-125(A) | "joined in a final desperate charge" | 근거 없음 | 수치 근거 없음. 끝까지 버텼다는 서술이 애투 섬 한 사례(ija-125)에 있다 |
