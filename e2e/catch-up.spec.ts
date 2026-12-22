import { expect, test, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";

// 시간을 재기만 한다(#49 수용 기준 4·5). 기계에 따라 값이 달라 CI에서는 돌리지 않는다: MEASURE_SYNC=1 npx playwright test catch-up
const a = ko.army;
const MINUTES = 2160; // 36시간
// 내장 AI가 크레딧 130으로 사는 국군 편성. 방어측 북한군(100)은 서버가 같은 규칙으로 산다: docs/checks/m2.md 1장의 첫 sync 측정과 같은 판이고 시드만 다르다
const ARMY: [name: string, count: number][] = [
  ["보병연대 (3개 대대)", 3], ["105mm 포병대대 (M3)", 1], ["105mm 포병대대 (M2A1 · 1950년 가을~)", 2], ["155mm 포병대대 (M1 · 1952~)", 1],
  ["4.2인치 중박격포 중대 (1951~)", 1], ["수색중대", 2], ["공병대대", 1], ["대전차포중대 (57mm)", 1], ["전차중대 (M36 · 1951~)", 1],
];

type Sync = { from: number; ms: number; phase: string; gameTime: number | null };
type Probe = { now: () => number; syncs: Sync[]; tasks: { start: number; ms: number }[]; duration: number | null; clockShown: number | null };
const probe = <T>(page: Page, f: (p: Probe) => T) => page.evaluate(`(${f})(window.__probe)`) as Promise<T>;

// page.clock보다 먼저 건다: 시계를 바꿔도 performance.now는 진짜 시각이다. 가짜 서버는 요청과 응답을 JSON.stringify로 건네므로
// 전투 번호(요청의 첫 인자)부터 응답까지가 sync 한 번이다. 앱에 구멍을 내지 않는다.
async function install(page: Page) {
  await page.addInitScript((minutes) => {
    const now = performance.now.bind(performance), stringify = JSON.stringify;
    const p: Probe = { now, syncs: [], tasks: [], duration: null, clockShown: null };
    (window as unknown as { __probe: Probe }).__probe = p;
    let asked = 0;
    JSON.stringify = function (this: JSON, v: unknown, ...rest: never[]) {
      if (typeof v === "string") asked = now();
      const o = v as { phase?: string; rev?: number; gameTime?: number; endHash?: string; duration?: number } | null;
      if (o && typeof o === "object" && o.phase && o.rev !== undefined) p.syncs.push({ from: asked, ms: now() - asked, phase: o.phase, gameTime: o.gameTime ?? null });
      if (o && typeof o === "object" && o.endHash) p.duration = o.duration!;
      return stringify.call(this, v, ...rest);
    } as typeof JSON.stringify;
    new PerformanceObserver((list) => list.getEntries().forEach((e) => p.tasks.push({ start: e.startTime, ms: e.duration }))).observe({ type: "longtask", buffered: true });
    new MutationObserver(() => {
      if (p.clockShown === null && [...document.querySelectorAll("output")].some((x) => x.textContent?.endsWith(`/ ${minutes}분`))) p.clockShown = now();
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, MINUTES);
}
const go = (page: Page, url: string) =>
  page.evaluate((u) => (window as unknown as { next: { router: { push: (u: string) => void } } }).next.router.push(u), url);
const ms = (xs: number[]) => xs.map((x) => Math.round(x)).join(", ");

test("the first sync after 36 hours away, and opening that battle as a replay", async ({ page }) => {
  test.skip(!process.env.MEASURE_SYNC, "MEASURE_SYNC=1 일 때만 잰다");
  test.setTimeout(600_000);
  await install(page);
  await page.clock.install();
  await page.goto("/lobby");
  await page.getByRole("radio", { name: new RegExp(`^${ko.lobby.kinds.solo}`) }).check();
  await page.getByLabel(ko.lobby.speed).selectOption("1");
  await page.getByLabel(ko.lobby.sides).selectOption({ label: ko.lobby.sideOptions.host_attacker });
  await page.getByRole("button", { name: ko.lobby.create, exact: true }).click();
  await page.getByRole("button", { name: ko.lobby.room.setReady, exact: true }).click();
  await page.getByRole("radio", { name: /^국군/ }).check();
  for (const [name, count] of ARMY) for (let i = 0; i < count; i++) await page.getByRole("button", { name: a.more(name), exact: true }).click();
  await page.getByRole("radio", { name: new RegExp(`^${a.command.modes.builtin}`) }).check();
  await page.getByRole("button", { name: a.submit }).click();
  await expect(page).toHaveURL(/\/battle\?match=[^&]+$/);
  const matchId = new URL(page.url()).searchParams.get("match")!;
  await page.clock.fastForward("05:01"); // 배치 시간을 넘겨 자동 배치
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(ko.battle.title);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5_000);

  await probe(page, (p) => void (p.syncs = []));
  await page.clock.fastForward((MINUTES + 10) * 1000);
  await expect(page.getByText(ko.battle.ended)).toBeVisible({ timeout: 60_000 });
  await page.clock.resume();
  await page.waitForTimeout(500);
  const { syncs, tasks } = await probe(page, (p) => ({ syncs: p.syncs, tasks: p.tasks }));
  // 이 sync 하나가 끝까지 따라잡았다: 앞선 응답이 있으면 멈춘 시각 근처의 것이다
  const ended = syncs.findIndex((s) => s.phase === "ended"), first = syncs[ended];
  for (const s of syncs.slice(0, ended)) expect(s.gameTime).toBeLessThan(30);
  const longest = Math.max(...tasks.filter((x) => x.start + x.ms >= first.from && x.start <= first.from + first.ms).map((x) => x.ms));

  const opens: number[] = [], blocked: number[] = [];
  for (let i = 0; i < 5; i++) {
    await go(page, "/lobby");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(ko.lobby.title);
    const from = await probe(page, (p) => ((p.clockShown = null), (p.tasks = []), p.now()));
    await go(page, `/replay?match=${matchId}`);
    await expect.poll(() => probe(page, (p) => p.clockShown), { timeout: 60_000 }).not.toBeNull();
    await page.waitForTimeout(300);
    const shown = await probe(page, (p) => ({ at: p.clockShown!, tasks: p.tasks }));
    opens.push(shown.at - from);
    blocked.push(Math.max(0, ...shown.tasks.filter((x) => x.start < shown.at).map((x) => x.ms)));
  }
  const duration = await probe(page, (p) => p.duration);
  console.log(`첫 sync ${Math.round(first.ms)} ms | 그동안 가장 긴 작업 ${Math.round(longest)} ms | 게임 분 ${duration} | 앞선 응답 ${JSON.stringify(syncs.slice(0, ended).map((s) => s.gameTime))}`);
  console.log(`재생 화면이 뜨기까지 ${ms(opens)} ms | 가장 긴 작업 ${ms(blocked)} ms`);
  expect(duration).toBe(MINUTES);
});

test("from opening the page to the first sync", async ({ browser, baseURL }) => {
  test.skip(!process.env.MEASURE_SYNC, "MEASURE_SYNC=1 일 때만 잰다");
  test.setTimeout(120_000);
  const rows = [];
  for (let i = 0; i < 7; i++) {
    const context = await browser.newContext({ storageState: { cookies: [], origins: [{ origin: baseURL!, localStorage: [{ name: "dcp.dev.signIn", value: "1" }] }] } });
    const page = await context.newPage();
    await install(page);
    await page.addInitScript(() => {
      const w = window as unknown as { __ready: number | null }, stream = WebAssembly.instantiateStreaming, now = performance.now.bind(performance);
      w.__ready = null;
      WebAssembly.instantiateStreaming = async (...args: Parameters<typeof stream>) => {
        const r = await stream(...args);
        w.__ready = now();
        return r;
      };
    });
    await page.goto("/battle?match=demo");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(ko.battle.title);
    const row = await page.evaluate(() => {
      const w = window as unknown as { __probe: Probe; __ready: number };
      const file = performance.getEntriesByType("resource").find((e) => e.name.endsWith(".wasm")) as PerformanceResourceTiming;
      const s = w.__probe.syncs[0];
      return { fetch: file.startTime, ready: w.__ready, sync: s.from + s.ms, bytes: file.transferSize };
    });
    rows.push(row);
    await context.close();
  }
  console.log(`탐색 시작부터 | .wasm 요청 ${ms(rows.map((r) => r.fetch))} | ready() ${ms(rows.map((r) => r.ready))} | 첫 sync의 응답 ${ms(rows.map((r) => r.sync))} ms | 받은 크기 ${rows[0].bytes} B`);
});
