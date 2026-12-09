// 측정 클라이언트(버리는 프로토타입, 이슈 #6). Node 내장 fetch(keep-alive)로 순차 호출하고 p50/p95를 낸다.
// 사용: SPIKE_TOKEN=... node measure.mjs <base-url> <scenario> [n] [out.json]
//   scenario: ping | row | advisory | contend | cold
import { writeFileSync } from 'node:fs';

const [base, scenario, nArg, out] = process.argv.slice(2);
const n = Number(nArg ?? 200);
const headers = { 'x-spike-token': process.env.SPIKE_TOKEN ?? '' };
const path = { ping: '/ping', row: '/cmd?game=1&lock=row', advisory: '/cmd?game=2&lock=advisory',
  contend: '/cmd?game=3&lock=row', cold: '/cmd?game=4&lock=row' }[scenario];
if (!base || !path) throw new Error('usage: node measure.mjs <base-url> <ping|row|advisory|contend|cold> [n] [out]');

async function once() {
  const t = performance.now();
  const r = await fetch(base + path, { headers });
  const body = await r.text();
  const ms = performance.now() - t;
  if (!r.ok) throw new Error(`${r.status} ${body}`);
  return { client_ms: ms, vercel_id: r.headers.get('x-vercel-id'), ...JSON.parse(body) };
}

const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p / 100 * s.length) - 1)]; };
const stats = (xs) => ({ n: xs.length, p50: +pct(xs, 50).toFixed(2), p95: +pct(xs, 95).toFixed(2),
  min: +Math.min(...xs).toFixed(2), max: +Math.max(...xs).toFixed(2) });

const samples = [];
const warmup = [];
if (scenario === 'cold') {
  samples.push(await once()); // 새 배포 직후 첫 호출 하나
  samples.push(await once()); // 같은 인스턴스의 두 번째 호출 비교용
} else if (scenario === 'contend') {
  // 같은 게임 행을 4개 클라이언트가 동시에 잠그려 할 때(잠금 대기 비용)
  for (let i = 0; i < 3; i++) warmup.push(await once());
  const per = Math.ceil(n / 4);
  await Promise.all([0, 1, 2, 3].map(async () => { for (let i = 0; i < per; i++) samples.push(await once()); }));
} else {
  for (let i = 0; i < 5; i++) warmup.push(await once()); // 연결·TLS 수립 제외
  for (let i = 0; i < n; i++) samples.push(await once());
}

const summary = { scenario, path, n: samples.length, at: new Date().toISOString(),
  client: stats(samples.map((s) => s.client_ms)) };
if (samples[0].ms) {
  summary.server = Object.fromEntries(['begin', 'lock', 'read', 'apply', 'write', 'commit', 'total']
    .map((k) => [k, stats(samples.map((s) => s.ms[k]))]));
  summary.json_bytes = samples.at(-1).json_bytes;
  summary.stored_bytes = samples.at(-1).stored_bytes;
}
summary.instances = [...new Set(samples.map((s) => s.instance))].length;
summary.cold_samples = samples.filter((s) => s.cold).length;
summary.reconnects = samples.filter((s) => s.ms?.connect != null).length;
summary.vercel_id_example = samples[0].vercel_id;
console.log(JSON.stringify(summary, null, 1));
if (out) writeFileSync(out, JSON.stringify({ summary, warmup, samples }, null, 1));
