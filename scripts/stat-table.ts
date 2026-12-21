// 능력치 산정식과 결과표 (#50). 설명은 docs/research/stat-formulas.md.
// node scripts/stat-table.ts          결과표를 표준 출력에 찍는다
// node scripts/stat-table.ts --write  문서의 생성 구간을 다시 쓴다
import { readFileSync, writeFileSync } from "node:fs";

type Rec = {
  id: string; grade: "A" | "B" | "C"; period: "baseline" | "change" | "case"; question: string; fact: string; section_or_quote: string;
  value?: { number: number; unit: string }; estimated: boolean; only_c_grade: boolean;
};
// read: 기록의 value.number를 읽는다. 아니면 quote 안의 number나 text를 쓴다.
type Ref = { record: string; read?: "value"; number?: number; text?: string; quote?: string; as?: string; also?: string[]; note?: string; estimated?: boolean };
type Input = Ref | { undecided: [Ref, Ref] };
type Item = { id: string; n: string; t: string; cnt: number } & Record<string, number | string>;
// level 없이 note만 있으면 "미정"이다. number는 등급 대신 기록의 수를 쓰는 매개변수용.
type Grade = { level?: number; number?: number; note?: string; evidence: { record: string; quote: string }[] };
type Nation = { name: string; items: Item[] } & Record<string, unknown>;
export type Data = {
  records: Record<string, Rec>;
  inputs: { units: Record<string, Record<string, Input>>; factions: Record<string, Record<string, Grade>> };
  nations: Record<string, Nation>;
};

type Value = number | string | null;
export type Cell = {
  key: string; stat: string; demo: Value; value: Value; status: "calc" | "rule";
  formula?: string; used: string[]; records: string[]; flags: string[]; why?: "입력 기록 없음" | "구조 값" | "식 없음" | "미정"; alt?: Cell;
};

const DRAFT = "초안(사용자 승인 대기)", RULE = "게임 규칙";
const K = {
  hex_m: { v: 500, status: RULE, why: "한 칸은 500 m" },
  battalions: { v: 3, status: RULE, why: "보병연대 항목 하나는 대대 셋으로 풀린다(crates/core/src/deploy.rs)" },
  mission_min: { v: 5, status: RULE, why: "포격 임무 한 번은 5분이다(crates/core/src/orders.rs)" },
  w_rifles: { v: 1, status: DRAFT, why: "소총 한 정을 1로 둔다" },
  w_smgs: { v: 1, status: DRAFT, why: "기관단총. 소총과 같게" },
  w_lmgs: { v: 5, status: DRAFT, why: "경기관총" },
  w_hmgs: { v: 10, status: DRAFT, why: "중기관총" },
  w_light_mortars: { v: 3, status: DRAFT, why: "척탄통과 60mm 이하 박격포" },
  w_mortars: { v: 8, status: DRAFT, why: "81~82mm 박격포" },
  w_infantry_guns: { v: 10, status: DRAFT, why: "보병포·연대포(70~76mm)" },
  sa_foot: { v: 0.00901, status: DRAFT, why: "척도. 기준 부대 ija/reg(대대 단위 기록 ija-034)의 가중합 1,110이 데모 값 10이 되게" },
  sa_vehicle: { v: 3.92, status: DRAFT, why: "척도. 기준 부대 kpa/t34가 데모 값 12가 되게" },
  ha: { v: 3.12, status: DRAFT, why: "척도. 기준 부대 kpa/t34가 데모 값 12가 되게" },
  pen_exp: { v: 1, status: DRAFT, why: "관통력의 지수 p" },
  guns_exp: { v: 0.5, status: DRAFT, why: "문수(대수)의 지수 q" },
  df_foot: { v: 2.7, status: DRAFT, why: "척도. 기준 부대 ija/reg가 데모 값 9가 되게" },
  df_armor: { v: 1.15, status: DRAFT, why: "척도. 기준 부대 kpa/t34가 데모 값 10이 되게" },
  arm2_mm: { v: 50, status: DRAFT, why: "이 두께부터 장갑 등급 2. SU-76(36mm)과 T-34/85(76mm) 사이" },
  march: { v: 0.5, status: DRAFT, why: "최고 속도에 대한 행군 속도의 비" },
  fp: { v: 0.363, status: DRAFT, why: "척도. 기준 부대 rok/m3(개전 시 대대 15문, rok-013)가 데모 값 6이 되게" },
  fp_exp: { v: 2, status: DRAFT, why: "구경의 지수. 기록에 탄 중량이 있는 포 넷을 견주면 탄 중량은 구경의 약 2.8~3제곱이다. 초안은 그보다 낮은 2다" },
  cost_sa: { v: 0.65, status: DRAFT, why: "비용 식의 대인 화력 계수. 다섯 계수는 데모 능력치로 데모 비용 34칸을 맞춘 최소제곱(0 이상, 상수항 없음)의 답을 둘째 자리로 반올림한 값이다" },
  cost_ha: { v: 0.57, status: DRAFT, why: "비용 식의 대장갑 화력 계수" },
  cost_df: { v: 0.01, status: DRAFT, why: "비용 식의 방호 계수. 데모 비용은 방호에 거의 값을 매기지 않았다" },
  cost_fp: { v: 0.62, status: DRAFT, why: "비용 식의 임무 화력 계수" },
  cost_rng: { v: 0.15, status: DRAFT, why: "비용 식의 사거리 계수" },
} as const;

const WEAPONS = ["rifles", "smgs", "lmgs", "hmgs", "light_mortars", "mortars", "infantry_guns"] as const;
// 기록의 화기 표에 없는 화기는 셈에 들어가지 않는다
const weigh = (x: Record<string, number>, prefix = "") => WEAPONS.reduce((sum, w) => sum + K[`w_${w}`].v * (x[prefix + w] ?? 0), 0);
const weighExpr = WEAPONS.map((w) => `${K[`w_${w}`].v}·\`${w}\``).join(" + ");
const fp = (guns: number, mm: number) => Math.round(K.fp.v * guns * (mm / 100) ** K.fp_exp.v);

const STATS = [
  { id: "men", label: "병력", scope: "표시" },
  { id: "sa", label: "대인 화력", scope: "표시" },
  { id: "ha", label: "대장갑 화력", scope: "표시" },
  { id: "df", label: "방호", scope: "표시" },
  { id: "mv", label: "기동 수단", scope: "표시" },
  { id: "spot", label: "탐지 거리", scope: "표시" },
  { id: "rng", label: "사거리(헥스)", scope: "표시" },
  { id: "ammo", label: "탄약", scope: "표시" },
  { id: "max", label: "보유 상한", scope: "표시" },
  { id: "arm", label: "장갑 등급 `arm`", scope: "내부" },
  { id: "vr", label: "도로 속도 `vr`", scope: "내부" },
  { id: "vo", label: "야지 속도 `vo`", scope: "내부" },
  { id: "emp", label: "방열 시간 `emp`", scope: "내부" },
  { id: "fp", label: "임무 화력 `fp`", scope: "내부" },
  { id: "cost", label: "비용", scope: "표시" }, // 다른 능력치에서 계산하므로 맨 끝
] as const;

type Formula = {
  id: string; stat: string; name: string; expr: string;
  optional?: string[]; // 있으면 쓰는 입력
  inputs: string[]; // 하나라도 없으면 이 식은 그 부대에 적용되지 않는다
  stats?: string[]; // 같은 부대의 능력치. 게임 규칙 값이어도 쓴다
  types?: string[]; // 적용하는 병과(없으면 모두)
  estimated?: boolean;
  calc: (x: Record<string, number>, text: Record<string, string>) => number | string;
};
const COST = ["sa", "ha", "df", "fp", "rng"] as const;
const FOOT = ["inf", "eng", "rec"];
// 한 능력치에 식이 여럿이면 입력이 모두 있는 첫 식을 쓴다.
const FORMULAS: Formula[] = [
  { id: "men.direct", stat: "men", name: "편제 인원", expr: "편제 인원 그대로", inputs: ["men"], calc: (x) => x.men },
  { id: "men.companies", stat: "men", name: "중대 인원의 합", expr: "중대 인원 × 중대 수(대대 본부는 빠진다)", inputs: ["company_men", "companies"], estimated: true, calc: (x) => x.company_men * x.companies },
  { id: "men.regiment", stat: "men", name: "연대 인원에서", expr: `반올림(연대 인원 ÷ ${K.battalions.v})`, inputs: ["regiment_men"], estimated: true, calc: (x) => Math.round(x.regiment_men / K.battalions.v) },
  { id: "sa.battalion", stat: "sa", name: "대대 화기 수", expr: `반올림(${K.sa_foot.v} × (${weighExpr}))`, inputs: ["rifles", "lmgs", "hmgs"], optional: WEAPONS.filter((w) => !["rifles", "lmgs", "hmgs"].includes(w)), types: FOOT, calc: (x) => Math.round(K.sa_foot.v * weigh(x)) },
  { id: "sa.regiment", stat: "sa", name: "연대 화기 수에서", expr: `위와 같은 가중합을 연대 화기 수로 구해 ÷ ${K.battalions.v}`, inputs: ["regiment_rifles", "regiment_lmgs", "regiment_hmgs"], optional: WEAPONS.filter((w) => !["rifles", "lmgs", "hmgs"].includes(w)).map((w) => `regiment_${w}`), types: FOOT, estimated: true, calc: (x) => Math.round((K.sa_foot.v * weigh(x, "regiment_")) / K.battalions.v) },
  { id: "sa.vehicle", stat: "sa", name: "전차·자주포", expr: `반올림(${K.sa_vehicle.v} × (주포 구경 mm ÷ 100) × 대수^${K.guns_exp.v})`, inputs: ["vehicles", "caliber_mm"], calc: (x) => Math.round(K.sa_vehicle.v * (x.caliber_mm / 100) * x.vehicles ** K.guns_exp.v) },
  { id: "ha.penetration", stat: "ha", name: "주 대전차 화기의 관통력", expr: `반올림(${K.ha.v} × (관통 mm ÷ 100)^${K.pen_exp.v} × 문수^${K.guns_exp.v})`, inputs: ["penetration_mm", "guns"], calc: (x) => Math.round(K.ha.v * (x.penetration_mm / 100) ** K.pen_exp.v * x.guns ** K.guns_exp.v) },
  { id: "df.foot", stat: "df", name: "도보 부대의 병력", expr: `반올림(${K.df_foot.v} × √(병력 ÷ 100))`, inputs: ["men"], types: FOOT, calc: (x) => Math.round(K.df_foot.v * Math.sqrt(x.men / 100)) },
  { id: "df.armor", stat: "df", name: "최대 장갑 두께", expr: `반올림(${K.df_armor.v} × √(최대 장갑 mm))`, inputs: ["armor_mm"], calc: (x) => Math.round(K.df_armor.v * Math.sqrt(x.armor_mm)) },
  { id: "mv.traction", stat: "mv", name: "견인·탑재 방식", expr: "기록이 말하는 견인·탑재 방식 그대로", inputs: ["traction"], calc: (_, text) => text.traction },
  { id: "mv.vehicle", stat: "mv", name: "장비 종류", expr: "장비가 전차·자주포이면 `track`", inputs: ["vehicle"], calc: () => "track" },
  { id: "rng.max_range", stat: "rng", name: "최대 사거리", expr: `버림(최대 사거리 m ÷ ${K.hex_m.v})`, inputs: ["range_m"], calc: (x) => Math.floor(x.range_m / K.hex_m.v) },
  { id: "ammo.carried", stat: "ammo", name: "임무 횟수", expr: `버림(문당 휴대 탄약 발수 ÷ (지속 발사 속도 발/분 × ${K.mission_min.v}))`, inputs: ["carried_rounds", "sustained_rpm"], calc: (x) => Math.floor(x.carried_rounds / (x.sustained_rpm * K.mission_min.v)) },
  { id: "max.organic", stat: "max", name: "사단 편제 수", expr: "사단 편제의 그 부대 수 그대로", inputs: ["per_division"], calc: (x) => x.per_division },
  { id: "max.tubes", stat: "max", name: "연대 문수에서", expr: "사단의 연대 수 × 연대당 문수 ÷ 중대당 문수", inputs: ["regiments", "regiment_tubes", "company_tubes"], estimated: true, calc: (x) => (x.regiments * x.regiment_tubes) / x.company_tubes },
  { id: "arm.thickness", stat: "arm", name: "최대 장갑 두께", expr: `최대 장갑 ${K.arm2_mm.v}mm 이상이면 2, 아니면 1. 장갑 차량이 아니면 0(구조 값)`, inputs: ["armor_mm"], calc: (x) => (x.armor_mm >= K.arm2_mm.v ? 2 : 1) },
  { id: "vr.march", stat: "vr", name: "도로 최고 속도", expr: `반올림(${K.march.v} × 도로 최고 속도 km/h)`, inputs: ["road_kmh"], calc: (x) => Math.round(K.march.v * x.road_kmh) },
  { id: "vo.march", stat: "vo", name: "야지 최고 속도", expr: `반올림(${K.march.v} × 야지 최고 속도 km/h)`, inputs: ["field_kmh"], calc: (x) => Math.round(K.march.v * x.field_kmh) },
  { id: "fp.guns", stat: "fp", name: "문수와 구경", expr: `반올림(${K.fp.v} × 문수 × (구경 mm ÷ 100)^${K.fp_exp.v})`, inputs: ["guns", "caliber_mm"], calc: (x) => fp(x.guns, x.caliber_mm) },
  { id: "fp.companies", stat: "fp", name: "중대 문수와 구경", expr: "위와 같다. 문수 = 중대당 문수 × 중대 수", inputs: ["company_guns", "companies", "caliber_mm"], estimated: true, calc: (x) => fp(x.company_guns * x.companies, x.caliber_mm) },
  {
    id: "cost.linear", stat: "cost", name: "능력치의 일차식", expr: `반올림(항목의 부대 수 × (${COST.map((s) => `${K[`cost_${s}`].v}·\`${s}\``).join(" + ")})). 본부는 0(구조 값)`,
    inputs: [], stats: [...COST], calc: (x) => Math.round(x.cnt * COST.reduce((sum, s) => sum + K[`cost_${s}`].v * x[s], 0)),
  },
];

const LOW_HIGH = ["낮음", "중간", "높음"];
// 진영 값의 등급 척도. 배율은 모두 초안(사용자 승인 대기)이다. from: 다른 매개변수의 등급을 함께 쓴다.
export const PARAMS: { id: string; label: string; scope: "성향값" | "행동 매개변수"; accept: string; levels?: string[]; scale?: number[]; from?: string }[] = [
  { id: "night", label: "야간 전투 배율", scope: "성향값", accept: "야간 전투의 훈련·숙련 서술. 야간 공격을 선호했다는 서술은 아래 야간 공격 선호도로 보낸다", levels: LOW_HIGH, scale: [0.8, 1, 1.25] },
  { id: "supply", label: "탄약 보충 속도", scope: "성향값", accept: "포병 탄약의 보급 상태 서술. 식량·소화기 보급은 쓰지 않는다", levels: ["부족", "보통", "양호"], scale: [0.18, 0.25, 0.4] },
  { id: "stealth", label: "은폐", scope: "성향값", accept: "위장·은폐 규율이나 접촉 전 미발견의 서술", levels: ["없음", "있음"], scale: [0, 1] },
  { id: "mtnf", label: "산악 도보 속도 배율", scope: "성향값", accept: "산악 행군·산악전 훈련 서술", levels: ["기본", "산악 숙련"], scale: [0.6, 0.75] },
  { id: "nmove", label: "야간 이동 감속 완화", scope: "성향값", accept: "야간 행군이 평소 방식이었다는 서술", levels: ["없음", "있음"], scale: [0, 1] },
  { id: "hold", label: "후퇴를 시작하는 조직력", scope: "성향값", accept: "사기 붕괴 경향과 같은 기록", levels: LOW_HIGH, scale: [15, 28, 40], from: "collapse" },
  { id: "night_attack", label: "야간 공격 선호도", scope: "행동 매개변수", accept: "야간 공격을 선호하거나 지시한 서술", levels: LOW_HIGH, scale: [0, 1, 2] },
  { id: "infiltration", label: "침투 선호도", scope: "행동 매개변수", accept: "침투·우회를 통상 공격 방식으로 적은 서술", levels: LOW_HIGH, scale: [0, 1, 2] },
  { id: "artillery_delay_min", label: "포병 반응 지연(분)", scope: "행동 매개변수", accept: "요청에서 탄착까지의 시간(수)" },
  { id: "offensive_days", label: "공세 지속 한계(일)", scope: "행동 매개변수", accept: "공세가 이어진 일수(수)" },
  { id: "discretion", label: "하급 부대 재량", scope: "행동 매개변수", accept: "하급 지휘관의 재량을 적은 교범·명령·평가", levels: LOW_HIGH, scale: [0, 1, 2] },
  { id: "collapse", label: "사기 붕괴 경향", scope: "행동 매개변수", accept: "손실·고립 때 버티거나 무너진 서술", levels: LOW_HIGH, scale: [0, 1, 2] },
];

// 입력은 기록에 적힌 단위 그대로 두고 여기서 환산한다.
const CONVERT: Record<string, [to: string, by: number]> = {
  range_yd: ["range_m", 0.9144],
  penetration_in: ["penetration_mm", 25.4],
  armor_in: ["armor_mm", 25.4],
  caliber_in: ["caliber_mm", 25.4],
  road_mph: ["road_kmh", 1.609344],
  field_mph: ["field_kmh", 1.609344],
  vehicles: ["guns", 1], // 한 대에 주포 하나
};
const INPUT_NAMES = new Set([...FORMULAS.flatMap((f) => [...f.inputs, ...(f.optional ?? [])]), ...Object.keys(CONVERT)]);

const INDIRECT = ["art", "mor"];
// 기록으로 따질 값이 아니라 게임 구조가 정하는 값
const structural = (stat: string, t: string) =>
  (["rng", "ammo", "emp", "fp"].includes(stat) && !INDIRECT.includes(t)) || (stat === "arm" && t !== "arm") || (["cost", "max"].includes(stat) && t === "hq");

function cite(records: Data["records"], id: string, quote?: string) {
  const r = records[id];
  if (!r) throw new Error(`기록 ${id}가 없다`);
  if (quote !== undefined && ![r.question, r.fact, r.section_or_quote, r.value?.unit ?? ""].some((s) => s.includes(quote))) throw new Error(`${id}에 인용 "${quote}"가 없다`);
  return r;
}
function read(records: Data["records"], ref: Ref): number | string {
  for (const id of ref.also ?? []) cite(records, id);
  const r = cite(records, ref.record, ref.quote);
  if (ref.read === "value") {
    if (typeof r.value?.number !== "number") throw new Error(`${ref.record}에 value가 없다`);
    return r.value.number;
  }
  if (!ref.quote) throw new Error(`${ref.record} 입력에 quote가 없다`);
  if (ref.text !== undefined) return ref.text;
  if (ref.number === undefined || !(ref.quote.replace(/(\d),(?=\d{3})/g, "$1").match(/\d+(\.\d+)?/g) ?? []).map(Number).includes(ref.number)) throw new Error(`${ref.record} 인용에 수 ${ref.number}가 없다`);
  return ref.number;
}

export const ALL_RULE = "입력이 모두 게임 규칙 값(고증 근거 없음)";
type Source = { used: string[]; records: string[]; flags: string[] };
const merge = (parts: Source[]): Source => {
  const all = (k: keyof Source) => [...new Set(parts.flatMap((p) => p[k]))];
  return { used: all("used"), records: all("records"), flags: all("flags") };
};

// second: 이 자리(`부대.입력`)의 미정 입력만 둘째 값으로 바꾼다
function unitCells(d: Data, nation: string, item: Item, second?: string): Cell[] {
  const key = `${nation}/${item.id}`, x: Record<string, number> = { cnt: item.cnt }, text: Record<string, string> = {}, from: Record<string, Source> = {};
  const baselineUnit = !item.n.includes("~"); // 이름에 "1951~"처럼 시기가 붙은 부대는 변화 시점 부대다
  for (const [name, input] of Object.entries(d.inputs.units[key] ?? {})) {
    const ref = "undecided" in input ? input.undecided[second === `${key}.${name}` ? 1 : 0] : input, as = ref.as ?? name, v = read(d.records, ref), r = d.records[ref.record];
    if (!INPUT_NAMES.has(as)) throw new Error(`${key}: 식이 쓰지 않는 입력 이름 ${as}`);
    const flags = [
      "undecided" in input && "미정", (r.estimated || ref.estimated) && "추정", r.only_c_grade && "C등급만", baselineUnit && r.period === "change" && "다른 시점",
      !ref.record.startsWith(nation) && "다른 진영 기록", ref.note,
    ].filter((f) => typeof f === "string");
    from[as] = { used: [`${as} ${v}`], records: [ref.record, ...(ref.also ?? [])], flags };
    if (typeof v === "string") text[as] = v; else x[as] = v;
    if (CONVERT[as]) { const [to, by] = CONVERT[as]; x[to] = x[as] * by; from[to] = from[as]; }
  }
  const done: Record<string, Cell> = {};
  for (const { id: stat } of STATS) {
    const demo = item[stat], rule = (why: Cell["why"]): Cell => ({ key, stat, demo, value: demo, status: "rule", used: [], records: [], flags: [], why });
    const own = FORMULAS.filter((f) => f.stat === stat), f = own.find((o) => (!o.types || o.types.includes(item.t)) && o.inputs.every((n) => n in from));
    if (structural(stat, item.t)) done[stat] = rule("구조 값");
    else if (!f) done[stat] = rule(own.length ? "입력 기록 없음" : "식 없음");
    else {
      const stats = (f.stats ?? []).map((s) => done[s]), value = f.calc({ ...x, ...Object.fromEntries(stats.map((c) => [c.stat, Number(c.value)])) }, text);
      const src = merge([
        ...[...f.inputs, ...(f.optional ?? [])].flatMap((n) => from[n] ?? []),
        ...stats.map((c) => ({ used: [`${c.stat} ${c.value}`], records: c.records, flags: c.flags })),
        { used: [], records: [], flags: f.estimated ? ["추정"] : [] },
      ]);
      const bare = stats.filter((c) => c.status === "rule" && c.why !== "구조 값").map((c) => c.stat);
      if (bare.length) src.flags.push(src.records.length ? `게임 규칙 값 입력: ${bare.join(", ")}` : ALL_RULE);
      done[stat] = { key, stat, demo, value, status: "calc", formula: f.id, ...src };
      if (stat === "men") { from.men = { ...src, used: [`men ${value}`] }; x.men = Number(value); } // 도보 방호가 계산한 병력을 입력으로 쓴다
    }
  }
  return Object.values(done);
}

// 결과 칸 전부. 미정 입력은 하나씩만 둘째 값으로 바꿔 달라진 칸에 alt를 단다(여럿의 조합은 만들지 않는다).
export function compute(d: Data): Cell[] {
  for (const key of Object.keys(d.inputs.units)) if (!d.nations[key.split("/")[0]]?.items.some((it) => key.endsWith(`/${it.id}`))) throw new Error(`편제에 없는 부대 ${key}`);
  const run = (second?: string) => Object.entries(d.nations).flatMap(([k, n]) => n.items.flatMap((it) => unitCells(d, k, it, second)));
  const cells = run();
  for (const [unit, inputs] of Object.entries(d.inputs.units)) for (const [name, input] of Object.entries(inputs)) {
    if (!("undecided" in input)) continue;
    run(`${unit}.${name}`).forEach((c, i) => { if (c.value !== cells[i].value) cells[i].alt = c; });
  }
  return cells;
}

// 진영 성향값과 행동 매개변수. 등급을 주는 규칙은 문서의 "등급 척도" 절에 있다.
export function grade(d: Data): Cell[] {
  for (const [key, gs] of Object.entries(d.inputs.factions)) for (const id of Object.keys(gs)) if (!d.nations[key] || !PARAMS.some((p) => p.id === id && !p.from)) throw new Error(`없는 진영이나 매개변수 ${key} ${id}`);
  return Object.entries(d.nations).flatMap(([key, n]) => PARAMS.map((p): Cell => {
    const g = d.inputs.factions[key]?.[p.from ?? p.id], demo = (n[p.id] ?? null) as Value, cell = { key, stat: p.id, demo };
    if (!g) return { ...cell, value: demo, status: "rule", used: [], records: [], flags: [], why: "입력 기록 없음" };
    const recs = g.evidence.map((e) => cite(d.records, e.record, e.quote)), src = { records: recs.map((r) => r.id), flags: g.note ? [g.note] : [] };
    if (g.level === undefined && g.number === undefined) return { ...cell, value: demo, status: "rule", used: [], ...src, why: "미정" };
    const where = `${key} ${p.id}`, value = g.level === undefined ? g.number : p.scale?.[g.level];
    if (value === undefined) throw new Error(`${where}: 척도에 없는 등급이다`);
    if (recs.some((r) => r.grade === "C" || r.period === "change")) throw new Error(`${where}: C등급이나 변화 시점 기록으로 등급을 줄 수 없다`);
    if (!recs.some((r) => r.period === "baseline") && recs.length < 2) throw new Error(`${where}: 사례 한 건으로 등급을 줄 수 없다`);
    return { ...cell, value, status: "calc", formula: `grade.${p.id}`, used: g.level === undefined ? [] : [p.levels![g.level]], ...src };
  }));
}

const row = (cols: (string | number)[]) => `| ${cols.join(" | ")} |`;
const table = (head: string[], rows: (string | number)[][]) => [row(head), row(head.map(() => "---")), ...rows.map(row)].join("\n");
const RULE_VALUE = "게임 규칙 값(고증 근거 없음)";
const label = (stat: string) => [...STATS, ...PARAMS].find((s) => s.id === stat)!.label;

function renderCounts(cells: Cell[]) {
  const line = (name: string, cs: Cell[]) => {
    const calc = cs.filter((c) => c.status === "calc"), why = (w: Cell["why"]) => cs.filter((c) => c.why === w).length, flag = (f: string) => calc.filter((c) => c.flags.includes(f)).length;
    return [name, cs.length, calc.length, cs.length - calc.length, why("구조 값"), why("식 없음"), why("입력 기록 없음"), why("미정"), flag("추정"), flag("C등급만"), flag("다른 시점"), flag(ALL_RULE)];
  };
  const groups = [
    { name: "표시 능력치", ids: STATS.filter((s) => s.scope === "표시") }, { name: "내부 값", ids: STATS.filter((s) => s.scope === "내부") },
    { name: "진영 성향값", ids: PARAMS.filter((p) => p.scope === "성향값") }, { name: "행동 매개변수", ids: PARAMS.filter((p) => p.scope === "행동 매개변수") },
  ];
  return table(
    ["능력치", "칸", "계산", RULE_VALUE, "그중 구조 값", "그중 식 없음", "그중 입력 기록 없음", "그중 미정", "계산 중 추정", "계산 중 C등급만", "계산 중 다른 시점", "계산 중 입력이 모두 게임 규칙 값"],
    groups.flatMap((g) => [...g.ids.map((s) => line(s.label, cells.filter((c) => c.stat === s.id))), line(`**${g.name} 합계**`, cells.filter((c) => g.ids.some((s) => s.id === c.stat)))]),
  );
}

function renderOverview(d: Data, cells: Cell[]) {
  const show = (c: Cell) => c.status === "rule" ? `${c.demo}` : `**${c.value}${c.alt ? `/${c.alt.value}` : ""}**${c.flags.includes(ALL_RULE) ? "†" : ""}${c.value === c.demo && !c.alt ? "" : ` (${c.demo})`}`;
  return Object.entries(d.nations).map(([k, n]) => `#### ${n.name} (\`${k}\`)\n\n${table(
    ["부대", ...STATS.map((s) => s.label)],
    n.items.map((it) => [`\`${it.id}\``, ...cells.filter((c) => c.key === `${k}/${it.id}`).map(show)]),
  )}`).join("\n\n");
}

function renderUnit(d: Data, title: string, cells: Cell[]) {
  const both = (c: Cell, f: (c: Cell) => string) => (c.alt && f(c.alt) !== f(c) ? `${f(c)} / ${f(c.alt)}` : f(c));
  return `#### ${title}\n\n${table(["칸", "데모", "새 값", "식", "입력", "입력 기록", "표시"], cells.map((c) =>
    c.status === "rule" ? [label(c.stat), `${c.demo}`, `${c.value}`, "—", "—", "—", `${RULE_VALUE} · ${c.why}`] : [
      label(c.stat), `${c.demo}`, both(c, (v) => `${v.value}`), both(c, (v) => v.formula!), both(c, (v) => v.used.join(", ")),
      both(c, (v) => v.records.map((id) => `${id}(${d.records[id].grade})`).join(", ")), both(c, (v) => v.flags.join(" · ")),
    ]))}`;
}

function renderGrades(d: Data, cells: Cell[], scope: string) {
  const show = (v: Value) => (v === null ? "비움" : `${v}`);
  return table(["값", "진영", "데모", "새 값", "등급", "근거 기록과 인용", "표시"], PARAMS.filter((p) => p.scope === scope).flatMap((p) => cells.filter((c) => c.stat === p.id).map((c) => [
    p.scope === "성향값" ? `${p.label} \`${p.id}\`` : p.label, d.nations[c.key].name, c.demo === null ? "없음" : `${c.demo}`, show(c.value), c.used[0] ?? "—",
    d.inputs.factions[c.key]?.[p.from ?? p.id]?.evidence.map((e) => `${e.record}(${d.records[e.record].grade}) "${e.quote}"`).join("<br>") ?? "—",
    [...(c.status === "rule" ? [RULE_VALUE, c.why!] : []), ...c.flags].join(" · "),
  ])));
}

export function render(d: Data) {
  const cells = compute(d), grades = grade(d);
  const used = (id: string) => cells.filter((c) => c.formula === id).length;
  return [
    "### 세기 표", renderCounts([...cells, ...grades]),
    "### 식 목록", table(["식", "능력치", "이름", "계산", "입력", "적용 칸"], FORMULAS.map((f) => [`\`${f.id}\``, label(f.stat), f.name, f.expr, [...[...f.inputs, ...(f.stats ?? [])].map((i) => `\`${i}\``), ...(f.optional ?? []).map((i) => `(\`${i}\`)`)].join(", "), used(f.id)])),
    "### 계수 표", table(["계수", "값", "상태", "이유"], Object.entries(K).map(([k, c]) => [`\`${k}\``, c.v, c.status, c.why])),
    "### 등급 척도 표", table(["값", "갈래", "근거로 인정하는 서술", "등급 → 값", "상태"], PARAMS.map((p) => [p.scope === "성향값" ? `${p.label} \`${p.id}\`` : p.label, p.scope, p.accept, p.scale ? p.scale.map((v, i) => `${p.levels![i]} ${v}`).join(" · ") : "기록의 수 그대로", DRAFT])),
    "### 진영 성향값", renderGrades(d, grades, "성향값"),
    "### 행동 매개변수", "내장 AI의 가중치와 외부 AI 지침문에만 쓴다. **플레이어에게 강제하지 않는다.**", renderGrades(d, grades, "행동 매개변수"),
    "### 한눈에 보기", "굵은 값은 계산값이고 괄호는 다른 데모 값이다. 굵지 않은 값은 게임 규칙 값(고증 근거 없음)이다. `a/b`는 미정 입력의 두 값이다. `†`는 식으로 계산했지만 입력이 모두 게임 규칙 값이라 고증 근거가 없는 비용이다.", renderOverview(d, cells),
    "### 부대별 결과표", ...Object.entries(d.nations).flatMap(([k, n]) => n.items.map((it) => renderUnit(d, `\`${k}/${it.id}\` ${it.n}`, cells.filter((c) => c.key === `${k}/${it.id}`)))),
  ].join("\n\n");
}

const BEGIN = "<!-- stat-table:begin -->", END = "<!-- stat-table:end -->";
// 문서의 생성 구간을 body로 바꾼 글
export function splice(doc: string, body: string) {
  const [head, rest, ...moreBegin] = doc.split(BEGIN), [, tail, ...moreEnd] = (rest ?? "").split(END);
  if (tail === undefined || moreBegin.length || moreEnd.length) throw new Error("문서에 생성 구간 표지가 정확히 한 쌍 있어야 한다");
  return `${head}${BEGIN}\n\n${body}\n\n${END}${tail}`;
}

const at = (path: string) => new URL(`../${path}`, import.meta.url);
export const DOC = at("docs/research/stat-formulas.md");
export function load(): Data {
  const json = (path: string) => JSON.parse(readFileSync(at(path), "utf8"));
  const nations: Data["nations"] = json("docs/research/data/nations.json");
  const records = Object.keys(nations).flatMap((k) => json(`docs/research/data/${k}.records.json`).records as Rec[]);
  return { records: Object.fromEntries(records.map((r) => [r.id, r])), inputs: json("docs/research/data/stat-inputs.json"), nations };
}

if (import.meta.main) {
  const body = render(load());
  if (process.argv.includes("--write")) writeFileSync(DOC, splice(readFileSync(DOC, "utf8"), body));
  else console.log(body);
}
