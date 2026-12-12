import { expect, test, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";
import { Recorder, marker, needles, scan, shortMarker } from "./leak";

const k = ko.account.keys;

const keyRow = (page: Page) =>
  page
    .getByRole("table", { name: k.caption })
    .getByRole("row")
    .filter({ has: page.getByRole("rowheader", { name: k.providers.anthropic, exact: true }) });
const keyInput = (page: Page) => page.getByLabel(`${k.providers.anthropic} ${k.inputLabel}`);
const nav = (page: Page, title: string) =>
  page.getByRole("navigation", { name: ko.nav.label }).getByRole("link", { name: title, exact: true }).click();
// 편집이 끝났다: 입력이 사라지고 행이 "등록됨 · 날짜 등록 / 교체 / 삭제"만 보인다(허용 목록)
async function saved(page: Page) {
  await expect(page.locator("input[type=password]")).toHaveCount(0);
  const row = keyRow(page);
  await expect(row.getByRole("button", { name: k.replace })).toBeVisible();
  const text = (await row.innerText()).replace(/\s+/g, " ").trim();
  // 실패해도 받은 글자를 찍지 않고, 실패 산출물에 남지 않게 페이지를 비운다(11)
  const allowed = new RegExp(`^${k.providers.anthropic} ${k.registered} · \\d{4}-\\d{2}-\\d{2} ${k.registeredOn} ${k.replace} ${k.remove}$`);
  const ok = allowed.test(text);
  if (!ok) await page.goto("about:blank");
  expect(ok, "row text is only the allowed labels").toBe(true);
}

test("L2: the scanner finds a planted marker on every surface it reads, under that surface's name", async ({ page, context }) => {
  const rec = new Recorder(page);
  const planted: Record<string, string> = {};
  const plant = (surface: string) => (planted[surface] = marker().full);
  for (const s of [
    "navigation.url", "dom", "inputValue", "localStorage", "sessionStorage", "cookie", "indexedDB",
    "cache.requestUrl", "cache.requestHeaders", "cache.responseHeaders", "cache.responseBody",
    "historyState", "windowName", "url", "console", "pageerror",
    "request.url", "request.headers", "request.body", "response.headers", "response.body",
  ])
    plant(s);
  planted.cookies = planted.cookie;

  await page.route("**/leak-probe", (r) => r.fulfill({ headers: { "x-probe": planted["response.headers"] }, body: planted["response.body"] }));
  await page.goto(`/units?probe=${planted["navigation.url"]}`);
  // 다음 문서로 옮기기 전에 앞 문서의 응답 본문을 다 읽는다(13). 메뉴 링크 미리 가져오기는 로드 뒤에 시작하므로 네트워크가 잠잠해질 때까지 먼저 기다린다
  await page.waitForLoadState("networkidle");
  await rec.settled();
  await page.goto("/settings");
  await expect(keyRow(page)).toBeVisible();
  await page.evaluate(async (p) => {
    document.body.setAttribute("data-probe", p.dom);
    const input = document.createElement("input");
    input.value = p.inputValue;
    document.body.append(input);
    localStorage.setItem("probe", p.localStorage);
    sessionStorage.setItem("probe", p.sessionStorage);
    document.cookie = `probe=${p.cookie}; path=/`;
    await new Promise<void>((done, fail) => {
      const open = indexedDB.open("probe", 1);
      open.onupgradeneeded = () => open.result.createObjectStore("s");
      open.onerror = () => fail(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction("s", "readwrite");
        tx.objectStore("s").put({ v: p.indexedDB }, "k");
        tx.oncomplete = () => (open.result.close(), done());
        tx.onerror = () => fail(tx.error);
      };
    });
    const cache = await caches.open("probe");
    await cache.put(new Request(`/probe-a?${p["cache.requestUrl"]}`), new Response("x"));
    await cache.put(new Request("/probe-b", { headers: { "x-probe": p["cache.requestHeaders"] } }), new Response("x"));
    await cache.put(new Request("/probe-c"), new Response("x", { headers: { "x-probe": p["cache.responseHeaders"] } }));
    await cache.put(new Request("/probe-d"), new Response(p["cache.responseBody"]));
    history.replaceState({ ...history.state, probe: p.historyState }, "");
    window.name = p.windowName;
    console.log(p.console);
    setTimeout(() => {
      throw new Error(p.pageerror);
    });
    const posted = await fetch(`/probe-request?${p["request.url"]}`, { method: "POST", headers: { "x-probe": p["request.headers"] }, body: p["request.body"] });
    await posted.text();
    await (await fetch("/leak-probe")).text();
    history.replaceState(history.state, "", `?probe=${p.url}`);
  }, planted);
  // 수집이 실패하면 그 이유가 받은 값으로 보인다
  const surfacesWith = (m: string) => rec.snapshot(page, context).then((s) => scan(s, [m]), (e: Error) => [e.message]);
  await expect.poll(() => surfacesWith(planted.pageerror)).toContain("pageerror");

  const snap = await rec.snapshot(page, context);
  expect(Object.keys(snap).sort(), "every surface has a control").toEqual(Object.keys(planted).sort());
  for (const [surface, m] of Object.entries(planted)) expect(scan(snap, needles(m)), surface).toContain(surface);
  // 8자 창·Base64 바늘도 실제로 잡는다
  const part = marker();
  await page.evaluate((s) => localStorage.setItem("part", s), part.secret.slice(5, 14));
  await page.evaluate((s) => sessionStorage.setItem("b64", btoa(s)), part.full);
  const again = await rec.snapshot(page, context);
  expect(scan(again, needles(part.full, part.secret))).toEqual(expect.arrayContaining(["localStorage", "sessionStorage"]));
});

test("L1: a key typed into settings is found nowhere but its own input, and nowhere at all after submitting", async ({ page, context }) => {
  const rec = new Recorder(page);
  const first = marker();
  const second = marker();
  const short = shortMarker();
  const one = needles(first.full, first.secret);
  const both = [...one, ...needles(second.full, second.secret)];
  // 판정은 표면 이름만 내놓는다. 누설을 찾으면 페이지를 비운 뒤 실패한다: 실패 산출물(페이지 스냅숏)에 표지가 남지 않게(11)
  const check = async (when: string, ns: string[], allowed: string[] = []) => {
    const found = scan(await rec.snapshot(page, context), ns);
    if (found.join() !== allowed.join()) await page.goto("about:blank");
    expect(found, `surfaces holding the key at ${when}`).toEqual(allowed);
  };

  await page.goto("/settings");
  const row = keyRow(page);
  await row.getByRole("button", { name: k.register }).click();
  await keyInput(page).fill(first.full);
  await check("T0 typed, not submitted", one, ["inputValue"]);

  await row.getByRole("button", { name: k.save }).click();
  await saved(page);
  await check("T1 registered", one);

  await nav(page, ko.units.title);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(ko.units.title);
  await nav(page, ko.settings.title);
  await saved(page);
  await check("T2 left and came back", one);

  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(ko.units.title);
  await page.goForward();
  await saved(page);
  await check("T3 back and forward", one);

  await row.getByRole("button", { name: k.replace }).click();
  await keyInput(page).fill(second.full);
  await row.getByRole("button", { name: k.save }).click();
  await saved(page);
  await check("T4 replaced", both);

  await row.getByRole("button", { name: k.replace }).click();
  await keyInput(page).fill(short);
  await row.getByRole("button", { name: k.save }).click();
  const alert = row.getByRole("alert");
  await expect(alert).toBeVisible();
  await check("T5 malformed key", [...both, short]); // UI 단언보다 먼저: 오류 문구에 키가 붙었으면 여기서 표면 이름으로 실패한다
  expect((await alert.innerText()) === k.invalid, "fixed error text").toBe(true);
  expect((await keyInput(page).inputValue()) === "", "input cleared").toBe(true);
  await row.getByRole("button", { name: k.cancel }).click();
  await saved(page);

  await row.getByRole("button", { name: k.remove }).click();
  await row.getByRole("button", { name: k.remove }).click();
  await expect(row).toContainText(k.unregistered);
  await check("T6 deleted", [...both, short]);

  await page.reload();
  await expect(keyRow(page)).toContainText(k.unregistered);
  await check("T7 reloaded", [...both, short]);
  test.info().annotations.push({ type: "aborted response bodies", description: String(rec.abortedBodies) });
});
