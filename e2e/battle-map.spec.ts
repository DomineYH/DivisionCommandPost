import { expect, test } from "@playwright/test";
import { ko } from "@/messages/ko";

test("battle map draws with the legend for the three enemy marks and fog", async ({ page }) => {
  await page.goto("/battle");
  const map = page.getByRole("img", { name: ko.map.label });
  // 세션 확인 → sync·지도·도감 → Pixi 청크를 차례로 받은 뒤에야 캔버스가 생긴다
  await expect(map.locator("canvas")).toBeVisible({ timeout: 15_000 });
  const legend = page.getByRole("region", { name: ko.map.legend.title });
  for (const item of [ko.map.legend.identified, ko.map.legend.unidentified, ko.map.legend.ghost, ko.map.legend.fog])
    await expect(legend.getByText(item)).toBeVisible();
});

// 각본 전투는 게임 시각이 흘러 매 프레임 그린다. CI의 소프트웨어 GL에서도 입력이 바로 닿도록 멈춘 고정 자료로 확인한다.
test("map clicks and right-clicks are passed out as hex events, and label modes toggle", async ({ page }) => {
  await page.goto("/battle?fixture=20");
  const canvas = page.getByRole("img", { name: ko.map.label }).locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 15_000 });
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!;
  const at = { x: box.width / 2, y: box.height / 3 };
  await canvas.click({ position: at });
  await expect(page.locator("output")).toHaveText(/^클릭 칸 \(\d+, \d+\)$/);
  await canvas.click({ position: at, button: "right" });
  await expect(page.locator("output")).toHaveText(/^우클릭 칸 \(\d+, \d+\)$/);
  const labels = page.getByRole("group", { name: ko.map.labels.title });
  await labels.getByRole("button", { name: ko.map.labels.detail }).click();
  await expect(labels.getByRole("button", { name: ko.map.labels.detail })).toHaveAttribute("aria-pressed", "true");
});

// F-5: 드래그 중 포인터가 취소되면(pointercancel) 그 뒤 마우스를 움직여도 지도가 끌려가지 않는다.
// 소프트웨어 GL에서는 화면을 여는 일과 지도를 끄는 일이 몇 초씩 걸려, 한 번 열고 한 번만 끈다.
test("a cancelled pointer ends the drag", async ({ page }) => {
  await page.goto("/battle?fixture=20");
  const canvas = page.getByRole("img", { name: ko.map.label }).locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 15_000 });
  const box = (await canvas.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const output = page.locator("output");
  // 오른쪽으로 60px 끌면 가운데에 올 칸
  await page.mouse.click(x - 60, y, { button: "right" });
  await expect(output).toHaveText(/^우클릭 칸 \(\d+, \d+\)$/);
  const dragged = (await output.textContent())!;
  await page.mouse.click(x, y, { button: "right" });
  await expect(output).not.toHaveText(dragged);
  await page.mouse.down();
  await page.mouse.move(x + 60, y);
  await canvas.dispatchEvent("pointercancel", { pointerId: 1, isPrimary: true });
  await page.mouse.move(x + 260, y + 100, { steps: 5 });
  await page.mouse.up();
  await page.mouse.click(x, y, { button: "right" });
  await expect(output).toHaveText(dragged);
});

// F-1: 지도 모듈(Pixi)을 받는 사이에 화면을 떠나도 오류가 없고 WebGL 컨텍스트가 남지 않는다.
test("leaving the battle screen while the map module is still loading leaks nothing", async ({ page }) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __gl: WebGLRenderingContext[] };
    const get = HTMLCanvasElement.prototype.getContext;
    w.__gl = [];
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...args: Parameters<typeof get>) {
      const ctx = get.apply(this, args);
      const gl = ctx as unknown as WebGLRenderingContext;
      if (ctx && /webgl/.test(String(args[0])) && !w.__gl.includes(gl)) w.__gl.push(gl);
      return ctx;
    } as typeof get;
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/lobby");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(ko.lobby.title);
  const nav = page.getByRole("navigation", { name: ko.nav.label });
  // 이제부터 받는 코드 청크(전투 화면, 지도 장면, Pixi)를 늦춘다
  await page.route("**/_next/static/chunks/**", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  for (let i = 0; i < 2; i++) {
    await nav.getByRole("link", { name: ko.battle.title, exact: true }).click();
    await expect(page.getByRole("img", { name: ko.map.label })).toBeAttached({ timeout: 15_000 });
    await nav.getByRole("link", { name: ko.lobby.title, exact: true }).click();
    await expect(page).toHaveURL("/lobby");
  }
  await page.waitForTimeout(5000);
  expect(errors).toEqual([]);
  const live = await page.evaluate(() => (window as unknown as { __gl: WebGLRenderingContext[] }).__gl.filter((g) => !g.isContextLost()).length);
  expect(live).toBe(0);
  await expect(page.locator("canvas")).toHaveCount(0);
});

// 수용 기준 2의 측정. 하드웨어 가속 여부에 따라 값이 달라 CI에서는 돌리지 않는다: MEASURE_FPS=1 npx playwright test battle-map
test("frame rate with 200 markers and detailed labels while zooming and panning", async ({ page }) => {
  test.skip(!process.env.MEASURE_FPS, "MEASURE_FPS=1 일 때만 잰다");
  test.setTimeout(600_000);
  // 프레임마다 rAF 콜백(Pixi ticker 포함)이 메인 스레드를 쓴 시간. GPU와 무관한 JS 몫이다.
  await page.addInitScript(() => {
    const w = window as unknown as { __busy: Map<number, number> };
    const raf = window.requestAnimationFrame.bind(window);
    w.__busy = new Map();
    window.requestAnimationFrame = (f) =>
      raf((t) => {
        const a = performance.now();
        f(t);
        w.__busy.set(t, (w.__busy.get(t) ?? 0) + performance.now() - a);
      });
  });
  await page.goto("/battle?fixture=200");
  await page.getByRole("button", { name: ko.map.labels.detail }).click();
  const canvas = page.getByRole("img", { name: ko.map.label }).locator("canvas");
  await expect(canvas).toBeVisible();
  await canvas.scrollIntoViewIfNeeded();
  const renderer = await page.evaluate(() => {
    const gl = document.createElement("canvas").getContext("webgl2");
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    return ext ? gl!.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown";
  });
  const box = (await canvas.boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const runs = [];
  for (let run = 0; run < 3; run++) {
    await page.evaluate(() => {
      const w = window as unknown as { __frames: number[]; __stop: boolean; __busy: Map<number, number> };
      w.__busy.clear();
      w.__frames = [];
      w.__stop = false;
      const tick = (t: number) => {
        w.__frames.push(t);
        if (!w.__stop) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    // 확대: 프레임마다 커서 자리 휠 하나. 이동: 실제 마우스 드래그.
    const zoom = (deltaY: number) =>
      page.evaluate(async ({ x, y, deltaY }) => {
        const c = document.querySelector("canvas")!;
        for (let i = 0; i < 15; i++) {
          c.dispatchEvent(new WheelEvent("wheel", { deltaY, clientX: x, clientY: y, cancelable: true }));
          await new Promise(requestAnimationFrame);
        }
      }, { x: cx, y: cy, deltaY });
    await zoom(-60);
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx - 300, cy - 150, { steps: 20 });
    await page.mouse.move(cx + 200, cy + 100, { steps: 20 });
    await page.mouse.up();
    await zoom(60);
    const [frames, busy] = await page.evaluate(() => {
      const w = window as unknown as { __frames: number[]; __stop: boolean; __busy: Map<number, number> };
      w.__stop = true;
      return [w.__frames, [...w.__busy.values()].sort((a, b) => a - b)];
    });
    const gaps = frames.slice(1).map((t, i) => t - frames[i]).sort((a, b) => a - b);
    const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
    runs.push({
      frames: gaps.length,
      seconds: +((frames.at(-1)! - frames[0]) / 1000).toFixed(2),
      fps: +(1000 / mean).toFixed(1),
      p95ms: +gaps[Math.floor(gaps.length * 0.95)].toFixed(1),
      over20ms: gaps.filter((g) => g > 20).length,
      mainThreadP50ms: +busy[busy.length >> 1].toFixed(1),
      mainThreadP95ms: +busy[Math.floor(busy.length * 0.95)].toFixed(1),
    });
  }
  console.log(JSON.stringify({ renderer, viewport: page.viewportSize(), runs }));
});
