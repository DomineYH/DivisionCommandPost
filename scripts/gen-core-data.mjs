// 코어의 자료 둘과 근거 JSON을 만든다. --check면 쓰지 않고 지금 파일과 다를 때 실패한다.
//   crates/core/src/data_demo.rs     DEMO: src/engine/data의 JSON 그대로
//   crates/core/src/data_catalog.rs  CATALOG: 같은 편제에 산정식 결과(stat-table.ts)와 고친 문구(catalog-text.json)를 넣은 것
//   src/api/core/catalog-notes.json  CATALOG의 칸마다 근거 기록이나 게임 규칙 값의 사유, 외부 AI 지침문
// 십진수는 문자열에서 정확한 정수 계산으로 raw(2^-32 단위, 반올림은 +∞ 쪽)로 바꾼다(docs/adr/0001, 결정 1).
// 지도의 실수·그리기 필드(lat, lon, zmin, zmax, pph, pxw, pxh, roads, labels)는 넣지 않는다.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { compute, grade, load, PARAMS } from "./stat-table.ts";

const at = (path) => new URL(`../${path}`, import.meta.url);
const json = (path) => JSON.parse(readFileSync(at(path), "utf8"));
const engine = (name) => json(`src/engine/data/${name}.json`);
const scenarios = engine("scenarios"), wx = engine("weather"), text = json("docs/research/data/catalog-text.json");

const str = (s) => `"${s.replace(/["\\]/g, "\\$&")}"`;
const int = (x) => { if (!Number.isInteger(x)) throw new Error(`정수가 아니다: ${x}`); return String(x); };
const bool = (x) => String(!!x);
const list = (f) => (xs) => `&[${xs.map(f).join(", ")}]`;
const variant = (type) => (s) => `${type}::${s[0].toUpperCase()}${s.slice(1)}`;
const fx = (x) => {
  const [, sign, whole, frac = ""] = String(x).match(/^(-?)(\d+)(?:\.(\d+))?$/);
  const den = 10n ** BigInt(frac.length), num = BigInt(sign + whole + frac);
  const n = 2n * num * 2n ** 32n + den, d = 2n * den, raw = n / d - (n % d < 0n ? 1n : 0n);
  return `Fx::from_raw(${raw})`;
};
// 걸음 비용은 1/100 단위의 정확한 유리수로 계산한다(결정 1 "걸음 비용과 도착").
const centi = (x) => { if (!/^\d+(\.\d{1,2})?$/.test(String(x))) throw new Error(`1/100 단위가 아니다: ${x}`); return fx(x); };

const field = (o, k, f) => { try { return f(o[k]); } catch (e) { throw new Error(`${o.id ?? o.key ?? ""} ${k}: ${e.message}`, { cause: e }); } };
const struct = (type, fields) => (o) => `${type} { ${Object.entries(fields).map(([k, f]) => `${k}: ${field(o, k, f)}`).join(", ")} }`;
const rows = (f) => (xs) => `&[\n${xs.map((x) => `    ${f(x)},\n`).join("")}]`;

const item = struct("UnitItem", {
  id: str, n: str, un: str, t: variant("UnitKind"), sz: str, cnt: int, men: int, sa: centi, ha: centi, df: centi, arm: int, mv: variant("Mobility"),
  vr: centi, vo: centi, emp: int, spot: int, rng: int, fp: centi, ammo: int, cost: int, max: int, d: str,
});
// 코어가 검사 없이 기대는 값의 범위. 같은 불변식을 crates/core/src/tests/dataset.rs가 생성된 자료에서 본다.
const checkNation = (n) => {
  const need = (ok, it, what) => { if (!ok) throw new Error(`${n.key}/${it.id} ${what}`); };
  n.items.forEach((it, i) => {
    need(n.items.findIndex((x) => x.id === it.id) === i, it, "id가 겹친다");
    need(it.men >= 1, it, `men은 1 이상이어야 한다: ${it.men}`);
    need(it.df > 0, it, `df는 0보다 커야 한다: ${it.df}`);
    need(it.t === "hq" || it.cost >= 1, it, `cost는 1 이상이어야 한다: ${it.cost}`);
    need(it.max >= 1, it, `max는 1 이상이어야 한다: ${it.max}`);
    need(it.id !== "reg" || it.max <= n.regs.length, it, `max ${it.max}가 연대 이름 ${n.regs.length}개보다 많다`);
  });
  return n;
};
const nation = (n) => struct("Nation", {
  key: variant("NationId"), name: str, force: str, era: str, div: str, regs: list(str), night: centi, supply: centi, stealth: int, mtnf: centi,
  nmove: bool, hold: int, blurb: str, traits: list(str), items: rows(item),
  ai: list((id) => { const i = n.items.findIndex((x) => x.id === id); if (i < 0) throw new Error(`편제 항목이 없다: ${n.key}/${id}`); return int(i); }),
})(checkNation(n));
const climate = struct("Climate", { hi: int, lo: int, wet: fx, keep: fx, heavy: fx, fog: fx, txt: str });
const scenario = struct("Scenario", {
  date: (d) => `[${d.map(int).join(", ")}]`, nf: int, nt: int, snow: bool, pair: (p) => `[${p.map(variant("NationId")).join(", ")}]`, clim: climate, hist: str,
});
const wxDef = struct("WxDef", { n: str, spot: fx, art: fx });
const objective = struct("Objective", { n: str, q: int, r: int, vp: int });
const map = struct("RawMap", {
  id: variant("MapId"), name: str, sub: str, date: str, cols: int, rows: int, el: list(int), ter: str, st: str, rd: str,
  objs: list(objective), towns: list(([q, r]) => `(${int(q)}, ${int(r)})`),
});

// 순서는 types.rs의 열거형 번호다.
const NATIONS = ["rok", "kpa", "pva", "ija"], MAPS = ["dabu", "baek", "hoeng"];
const nationRows = (nations) => rows(nation)(NATIONS.map((k) => nations[k]));

// 교리(행동 매개변수). 인자의 순서는 ai/doctrine.rs의 Doctrine::new다. 비움(None)은 등급 0과 다르다.
const DOCTRINE = ["night_attack", "infiltration", "collapse", "artillery_delay_min", "offensive_days", "discretion"];
const option = (x) => (x === null ? "None" : `Some(${int(x)})`);
const doctrineRows = (of) => rows((k) => `Doctrine::new(${DOCTRINE.map((id) => field(of(k), id, option)).join(", ")})`)(NATIONS);
// 데모에는 교리가 없다. 내장 AI가 야간 전투 배율로 가르던 세 갈래(ai.ts:53)를 야간 공격 선호도의 등급으로 옮긴다.
const demoDoctrine = (n) => ({ ...Object.fromEntries(DOCTRINE.map((id) => [id, null])), night_attack: n.night < 0.85 ? 0 : n.night > 1.1 ? 2 : 1 });

const demo = (nations) => `// Generated by scripts/gen-core-data.mjs from src/engine/data. Do not edit.

use crate::ai::Doctrine;
use crate::data::DataSet;
use crate::fx::Fx;
use crate::types::*;

pub static DEMO: DataSet = DataSet { nations: NATIONS, scenarios: SCENARIOS, wx: WX, maps: MAPS, doctrine: DOCTRINE };

static NATIONS: &[Nation] = ${nationRows(nations)};

static SCENARIOS: &[Scenario] = ${rows(scenario)(MAPS.map((k) => scenarios[k]))};

static WX: &[WxDef] = ${rows(wxDef)(["clear", "cloud", "rain", "storm", "snow", "fog"].map((k) => wx[k]))};

static MAPS: &[RawMap] = ${rows(map)(MAPS.map((k) => engine(`maps/${k}`)))};

static DOCTRINE: &[Doctrine] = ${doctrineRows((k) => demoDoctrine(nations[k]))};
`;

const catalog = (nations, doctrine) => `// Generated by scripts/gen-core-data.mjs from docs/research/data and src/engine/data. Do not edit.

use crate::ai::Doctrine;
use crate::data::{DEMO, DataSet};
use crate::fx::Fx;
use crate::types::*;

pub static CATALOG: DataSet = DataSet { nations: NATIONS, doctrine: DOCTRINE, ..DEMO };

static NATIONS: &[Nation] = ${nationRows(nations)};

static DOCTRINE: &[Doctrine] = ${doctrineRows((k) => Object.fromEntries(doctrine.filter((c) => c.key === k).map((c) => [c.stat, c.value])))};
`;

const record = (d, id) => { const r = d.records[id]; if (!r) throw new Error(`기록 ${id}가 없다`); return r; };

// 편제에 결과표의 값과 고친 문구를 넣는다.
function catalogNations(d, cells, traits) {
  const nations = structuredClone(d.nations);
  for (const c of cells) { const [k, id] = c.key.split("/"); nations[k].items.find((it) => it.id === id)[c.stat] = c.value; }
  for (const c of traits) nations[c.key][c.stat] = c.value;
  for (const t of text.rewrites) {
    const [k, id] = t.at.split("/"), n = nations[k];
    const box = id ? n.items.find((it) => it.id === id) : n.traits, key = id ? "d" : n.traits.findIndex((s) => s.includes(t.old));
    if (!box[key]?.includes(t.old)) throw new Error(`${t.at}: 고칠 문구 "${t.old}"가 원본에 없다`);
    if (!t.records.length) throw new Error(`${t.at}: 고친 문구에 기록이 없다`);
    t.records.forEach((id) => record(d, id));
    box[key] = box[key].replace(t.old, t.new);
  }
  return nations;
}

const RULE_REASONS = ["구조 값", "식 없음", "입력 기록 없음", "게임 규칙 값에서 계산", "미정"];
function notes(d, cells, traits, doctrine) {
  const all = [], used = new Set();
  const note = (c) => {
    const recs = c.records.map((id) => record(d, id)), bare = c.status === "calc" && !recs.length; // 식은 있으나 입력이 모두 게임 규칙 값
    const cell = {
      value: c.value, status: bare ? "rule" : c.status, why: bare ? "게임 규칙 값에서 계산" : c.why, formula: c.formula, records: c.records,
      estimated: recs.some((r) => r.estimated) || c.flags.includes("추정"), onlyC: recs.length > 0 && recs.every((r) => r.grade === "C"), flags: c.flags,
    };
    c.records.forEach((id) => used.add(id));
    all.push(cell);
    return cell;
  };
  const byStat = (cs, key) => Object.fromEntries(cs.filter((c) => c.key === key).map((c) => [c.stat, note(c)]));
  const guidance = (key) => doctrine.filter((c) => c.key === key && c.value !== null).map((c) => {
    const line = text.guidance[c.stat]?.[c.value];
    if (!line) throw new Error(`${key} ${c.stat} ${c.value}: 지침문 틀이 없다`);
    return { text: line, records: c.records };
  });
  const factions = Object.fromEntries(NATIONS.map((k) => {
    // 이름에 "1951~"처럼 시기가 붙은 부대는 변화 시점 부대다
    const units = d.nations[k].items.map((it) => [it.id, { from: it.n.match(/(\d{4})[^·()]*~/)?.[1] ?? null, ...byStat(cells, `${k}/${it.id}`) }]);
    return [k, {
      periods: [{ id: "baseline", label: text.periods[k], units: Object.fromEntries(units) }],
      traits: byStat(traits, k), doctrine: { ...byStat(doctrine, k), guidance: guidance(k) },
    }];
  }));
  const sources = Object.fromEntries([...used].sort().map((id) => { const r = record(d, id); return [id, { grade: r.grade, cite: r.source_title, page: r.page }]; }));
  const rule = Object.fromEntries(RULE_REASONS.map((why) => [why, all.filter((c) => c.why === why).length]));
  return { factions, sources, summary: { calc: all.filter((c) => c.status === "calc").length, rule } };
}

// 칸 하나가 한 줄인 JSON. 바뀐 칸이 diff에서 한 줄로 보인다.
const plain = (x) => Object(x) !== x;
function lines(x, pad = "") {
  if (plain(x) || Object.values(x).every((v) => plain(v) || (Array.isArray(v) && v.every(plain)))) return JSON.stringify(x);
  const inner = `${pad} `, [open, close] = Array.isArray(x) ? "[]" : "{}";
  const body = Object.entries(x).map(([k, v]) => `${inner}${Array.isArray(x) ? "" : `${JSON.stringify(k)}: `}${lines(v, inner)}`);
  return `${open}\n${body.join(",\n")}\n${pad}${close}`;
}

// 생성물의 경로 → 글
export function generate(d) {
  const cells = compute(d), grades = grade(d), scope = (name) => grades.filter((c) => PARAMS.some((p) => p.id === c.stat && p.scope === name));
  const traits = scope("성향값"), doctrine = scope("행동 매개변수");
  return {
    "crates/core/src/data_demo.rs": demo(d.nations),
    "crates/core/src/data_catalog.rs": catalog(catalogNations(d, cells, traits), doctrine),
    "src/api/core/catalog-notes.json": `${lines(notes(d, cells, traits, doctrine))}\n`,
  };
}

if (import.meta.main) {
  const files = Object.entries(generate(load()));
  if (process.argv.includes("--check")) {
    const stale = files.filter(([path, body]) => !existsSync(at(path)) || readFileSync(at(path), "utf8") !== body).map(([path]) => path);
    if (stale.length) {
      console.error(`${stale.join(", ")}가 원본과 다르다. node scripts/gen-core-data.mjs로 다시 만든다.`);
      process.exit(1);
    }
  } else for (const [path, body] of files) writeFileSync(at(path), body);
}
