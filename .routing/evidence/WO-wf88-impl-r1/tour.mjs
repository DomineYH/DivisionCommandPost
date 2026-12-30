// 실행 중인 앱에서 편성(일본 방어, 중국 공격) → 배치 → 전투 → 결과 → 리플레이를 돌고, 보이는 부분의 합이 총점인지 셈한다
import { createRequire } from "node:module";
import assert from "node:assert/strict";
const { chromium } = createRequire("/home/dominelinux/wt/DivisionCommandPost/wf-88/package.json")("@playwright/test");
const [base, out] = process.argv.slice(2);
const browser = await chromium.launch();
const origins = [{ origin: base, localStorage: [{ name: "dcp.dev.signIn", value: "1" }, { name: "dcp.dev.delaySec", value: "0" }] }];
const page = await (await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 }, storageState: { cookies: [], origins } })).newPage();
page.setDefaultTimeout(30_000);
page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
page.on("console", (m) => m.type() === "error" && console.log("CONSOLE", m.text()));
const button = (name) => page.getByRole("button", { name, exact: true });
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, " ").trim();
const sum = (line) => [...line.slice(line.indexOf(":")).matchAll(/ (\d+)(?= |$)/g)].reduce((n, m) => n + +m[1], 0);

async function army(sides) {
  await page.getByRole("radio", { name: /^혼자 연습/ }).check();
  await page.getByLabel("크레딧").selectOption("100");
  await page.getByLabel("공방 배정").selectOption({ label: sides });
  await button("방 만들기").click();
  await button("준비").click();
  await page.waitForURL(/\/army\?match=/);
  await page.getByLabel("남은 크레딧").waitFor();
}
const buy = async (unit, n) => { for (let i = 0; i < n; i++) await page.getByRole("button", { name: `${unit} 하나 더` }).click(); };
const left = () => text(page.getByLabel("남은 크레딧"));

async function fight(name, faction) {
  await page.getByRole("button", { name: /편성 완료/ }).click();
  await page.waitForURL(/\/battle\?match=/);
  await page.getByRole("button", { name: /배치/ }).last().waitFor();
  console.log(name, "배치:", await text(page.getByRole("heading", { level: 1 })));
  await shot(`${name}-deploy`);
  await page.getByRole("button", { name: /배치 (완료|확정)|확정/ }).first().click();
  const score = page.getByText(/^아군 \d+ : \d+ 적$/);
  await score.waitFor();
  await page.clock.fastForward(60_000);
  await score.hover();
  const total = await text(score), parts = (await page.getByRole("tooltip").locator("div").allInnerTexts()).map((s) => s.trim());
  console.log(name, "상태 막대:", total, "|", parts.join(" | "));
  assert.deepEqual(total.match(/\d+/g).map(Number), parts.map(sum));
  await shot(`${name}-status-bar`);
  await page.clock.fastForward(36 * 60 * 60_000);
  await page.getByText("전투가 끝났다.").waitFor({ timeout: 90_000 });
  await page.getByRole("link", { name: "결과 보기" }).click();
  const rows = page.getByRole("region", { name: "점수 내역" }).getByRole("row");
  await rows.first().waitFor();
  const table = await rows.evaluateAll((rs) => rs.slice(1).map((r) => [...r.children].map((c) => c.textContent)));
  console.log(name, "결과:", JSON.stringify(table), "|", await text(page.locator("[aria-current=true]")));
  const last = table.at(-1);
  for (const k of [1, 2]) assert.equal(table.slice(0, -1).reduce((n, r) => n + +r[k], 0), +last[k]);
  await shot(`${name}-result`);
  await page.getByRole("link", { name: "리플레이 보기" }).click();
  const slider = page.getByRole("slider");
  await slider.waitFor({ timeout: 90_000 });
  await page.getByRole("radio", { name: "전체" }).or(button("전체")).first().click();
  await slider.focus();
  await page.keyboard.press("End");
  await page.getByText(/^전투 끝/).waitFor({ timeout: 90_000 });
  const facts = page.getByRole("region", { name: "점수" });
  const totals = (await facts.getByRole("definition").allInnerTexts()).map(Number);
  console.log(name, "리플레이:", await text(facts));
  const mine = faction === "attacker" ? [+last[1], +last[2]] : [+last[2], +last[1]];
  assert.deepEqual(totals, mine);
  await shot(`${name}-replay`);
}

await page.clock.install();
await page.goto("/lobby");
await army("방장이 방어");
console.log("방어 라디오:", (await page.getByRole("group", { name: "진영" }).locator("label").allInnerTexts()).map((s) => s.replace(/\s+/g, " ")).join(" | "));
for (const f of ["국군", "일본군"]) { await page.getByRole("radio", { name: new RegExp(`^${f}`) }).check(); console.log(f, "남은 크레딧", await left()); }
await buy("보병연대 (3개 대대)", 3);
await shot("army-ija-defender");
await fight("ija-defender", "defender");
await page.getByRole("navigation").getByRole("link", { name: "로비", exact: true }).click();
await army("방장이 공격");
console.log("공격 라디오:", (await page.getByRole("group", { name: "진영" }).locator("label").allInnerTexts()).map((s) => s.replace(/\s+/g, " ")).join(" | "));
await page.getByRole("radio", { name: /^중국군/ }).check();
console.log("중국군 남은 크레딧", await left());
await buy("보병연대 (3개 대대)", 3);
await shot("army-pva-attacker");
await fight("pva-attacker", "attacker");
await browser.close();
console.log("모두 맞음");
