// 배포한 서버의 시간을 잰다 (#106, ADR 0002 결정 10). 공개 API만 쓰고 DB는 만지지 않는다.
//
//   node scripts/measure-sync.mjs <주소> [따라잡기 횟수, 기본 3]
//
// 자기 터미널에서 돌린다. 먼저 그 주소에 시험 계정으로 로그인해 이름을 정하고, 개발자 도구에서
// JSON.parse(localStorage["dcp.auth"]).access_token의 값을 복사한다. 묻는 자리에 붙여 넣으면 화면, 인자, 파일에 남지 않는다.
// 다 재면 그 계정에서 로그아웃한다. 시험 계정에 끝나지 않은 전투가 있으면 재지 않는다.
//
// 여기서 재는 것(내 회선의 왕복이 들어 있어 참고로만 쓴다)
//   1. 따라잡기: 가장 무거운 편성의 36시간(2,160분)을 sync 하나로. 한 번에 현실 4분쯤
//   2. 보통 sync 60번(1초마다)과 이동 명령 10번(보낸 때부터 acks까지. 명령은 온 때에 적용된다)
// 서버 기록에서 읽는 것(판정은 이것으로 한다. 기록은 1시간만 남으므로 바로 적는다)
//   Vercel 기록에서 아래에 찍힌 전투 ID로 찾은 sync 줄의 ms, play.core_ms, db_ms, play.minutes
//   목표: 따라잡기는 ms 1000, core_ms 700 이하(play.minutes가 2160인 줄). 보통 sync는 ms 200 이하
//   차가운 첫 요청은 따로 적는다. 오류 busy가 없는지 본다(DB 접속은 인스턴스마다 4개)
// 표 크기는 Supabase의 SQL 편집기에서 읽는다:
//   select relname, pg_total_relation_size(relid) from pg_stat_user_tables where schemaname = 'game';
import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const die = (why) => {
  console.error(`measure-sync: ${why}`);
  process.exit(1);
};
const origin = URL.parse(process.argv[2] ?? "")?.origin;
const runs = Number(process.argv[3] ?? 3);
if (!origin || !Number.isInteger(runs) || runs < 0) die("node scripts/measure-sync.mjs <주소> [따라잡기 횟수]");
if (!/^https:|^http:\/\/127\.0\.0\.1[:/]/.test(`${origin}/`)) die("https 주소여야 한다. 토큰을 보낸다.");
if (!process.stdin.isTTY) die("자기 터미널에서 돌린다. 도구 안에서 돌리면 토큰을 받을 수 없다.");

function ask(what) {
  const r = spawnSync("bash", ["-c", `read -rsp "$0" x && printf %s "$x"`, `${what}: `], { stdio: ["inherit", "pipe", "inherit"], encoding: "utf8" });
  console.error();
  if (r.status !== 0) die("받지 못했다");
  return r.stdout.trim();
}
const token = ask("접근 토큰(보이지 않는다)");
if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) die("접근 토큰의 꼴이 아니다");
const bypass = ask("배포 보호의 우회 값(없으면 Enter)");

async function call(method, path, body) {
  const at = performance.now();
  const r = await fetch(`${origin}/api${path}`, {
    method,
    redirect: "error",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...(bypass && { "x-vercel-protection-bypass": bypass }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => die(`${method} ${path}: 답이 없다`));
  const text = await r.text();
  const ms = Math.round(performance.now() - at);
  let json = null;
  try {
    json = text && JSON.parse(text);
  } catch {}
  if (!r.ok || json === null) die(`${method} ${path}: ${r.status} ${json?.code ?? "JSON이 아니다(배포 보호일 수 있다)"}`);
  return { ms, body: json };
}

// 내장 AI가 크레딧 130으로 사는 국군의 가장 무거운 편성(e2e/catch-up.spec.ts의 ARMY)
const UNITS = { reg: 3, m3: 1, m2: 2, h155: 1, mor: 1, rec: 2, eng: 1, at: 1, tank: 1 };

async function battle(speed) {
  const { body } = await call("POST", "/matches", { mapId: "dabu", season: "summer", speed, credits: 130, sides: "host_defender" });
  if (body.resumed) die("끝나지 않은 전투가 있다. 화면에서 기권하고 다시 돌린다.");
  const path = `/matches/${body.matchId}`;
  const units = Object.entries(UNITS).map(([id, count]) => ({ typeId: `rok-${id}`, count }));
  await call("POST", `${path}/loadout`, { faction: "rok", units, command: { mode: "builtin" } });
  await call("POST", `${path}/deploy`, { placements: [] });
  return path;
}

const spread = (list) => {
  const s = [...list].sort((a, b) => a - b), at = (p) => s[Math.ceil(p * s.length) - 1];
  return `중앙 ${at(0.5)}, p95 ${at(0.95)}, 최대 ${at(1)} ms (${s.length}번)`;
};

console.log(`${new Date().toISOString()} ${origin}`);
console.log(`첫 요청: ${(await call("GET", "/me")).ms} ms`);
for (let n = 1; n <= runs; n++) {
  const path = await battle(10);
  console.log(`따라잡기 ${n}: 전투 ${path.slice(9)}, 220초를 기다린다`);
  await sleep(220_000); // ×10이면 2,160분이 216초다
  const { ms, body } = await call("POST", `${path}/sync`, {});
  if (body.phase !== "ended") die(`전투가 끝나지 않았다(${body.phase})`);
  console.log(`따라잡기 ${n}: ${ms} ms`);
}

const path = await battle(1);
console.log(`보통 sync: 전투 ${path.slice(9)}, 1분쯤 걸린다`);
const plain = [], orders = [];
let s = (await call("POST", `${path}/sync`, {})).body;
for (let n = 1; n <= 60; n++) {
  await sleep(1_000);
  // 여섯 번째마다 부대 하나를 옆 부대의 자리로 보낸다
  const able = s.myUnits.filter((u) => u.status === "ok" && u.branch === "inf"), k = n / 6;
  const order = Number.isInteger(k) && able.length > 1;
  const commands = order ? [{ id: `measure-${n}`, unitId: able[k % able.length].id, type: "move", to: able[(k + 1) % able.length].hex }] : [];
  const { ms, body } = await call("POST", `${path}/sync`, { commands, since: s.cursor });
  if (body.phase !== "battle") die(`전투가 일찍 끝났다(${body.phase})`);
  (order ? orders : plain).push(ms);
  if (order && !body.acks[0]?.accepted) console.log(`명령 ${k}: 거부 ${body.acks[0]?.reason}`);
  s = body;
}
await call("POST", `${path}/resign`, {});
console.log(`보통 sync: ${spread(plain)}\n명령을 실은 sync: ${orders.length ? spread(orders) : "없음"}`);
console.log("이제 서버 기록에서 위의 전투 ID로 ms, core_ms, db_ms, minutes를 읽어 적고, 시험 계정에서 로그아웃한다.");
