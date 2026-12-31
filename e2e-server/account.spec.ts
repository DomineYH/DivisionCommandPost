// 계정의 한 바퀴를 실제 서버와 진짜 Supabase Auth로 돈다 (#105). 구글은 자동 시험이 없다
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";

const t = ko.account;
const mail = `hong.gildong.${Date.now()}@example.com`;
const name = `홍길동${String(Date.now()).slice(-6)}`;

const h1 = (page: Page) => page.getByRole("heading", { level: 1 });
const press = (page: Page) => page.getByRole("button", { name: ko.confirm.submit, exact: true }).click();

// 이 글이 남아 있는 표
const holding = (text: string) =>
  execFileSync("psql", [process.env.TEST_ADMIN_URL!, "-XAt", "-v", "ON_ERROR_STOP=1", "-c",
    `select c.oid::regclass from pg_class c where relkind = 'r' and relnamespace in ('auth'::regnamespace, 'game'::regnamespace, 'public'::regnamespace)
      and query_to_xml(format('select from %s t where strpos(t::text, %L) > 0', c.oid::regclass, '${text}'), false, false, '')::text ~ '<row' order by 1`,
  ], { encoding: "utf8" }).split("\n").filter(Boolean);

const messages = async (): Promise<{ ID: string }[]> => (await (await fetch(`${process.env.TEST_MAILBOX}/api/v1/messages`)).json()).messages;

// 첫 화면에서 링크를 청하고, 새로 온 메일의 링크를 준다
async function askForLink(page: Page) {
  const before = (await messages()).length;
  await page.goto("/");
  await page.getByLabel(t.signIn.email).fill(mail);
  await page.getByRole("button", { name: t.signIn.emailSubmit }).click();
  await expect(page.getByRole("heading", { name: t.signIn.sentTitle })).toBeVisible();
  await expect.poll(async () => (await messages()).length).toBe(before + 1);
  const [{ ID }] = await messages(); // 새것이 앞이다
  const { HTML } = await (await fetch(`${process.env.TEST_MAILBOX}/api/v1/message/${ID}`)).json();
  const link = /href="([^"]+)"/.exec(HTML)![1].replaceAll("&amp;", "&");
  expect(link).toMatch(/^http:\/\/127\.0\.0\.1:3100\/auth\/confirm#token_hash=[\w-]+&type=email$/);
  return link;
}

const session = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("dcp.auth")!) as { access_token: string; user: { id: string } });

test("an account from the first link to the withdrawal", async ({ page, context }) => {
  test.setTimeout(120_000);
  const ask = async (token: string | null, method: string, path: string, data?: object) => {
    const r = await context.request.fetch(`/api${path}`, { method, data, headers: token ? { authorization: `Bearer ${token}` } : {} });
    return { status: r.status(), text: await r.text() };
  };

  await page.goto("/");
  await page.getByLabel(t.signIn.email).fill("nope");
  await page.getByRole("button", { name: t.signIn.emailSubmit }).click();
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(t.signIn.emailInvalid);

  // 링크를 여는 것만으로는 아무 데도 묻지 않는다
  const link = await askForLink(page);
  const opened = await context.newPage();
  const asked: string[] = [];
  opened.on("request", (r) => /\/auth\/v1\/|\/api\//.test(r.url()) && asked.push(r.url()));
  await opened.goto(link);
  await expect(opened.getByRole("button", { name: ko.confirm.submit, exact: true })).toBeVisible();
  await expect(opened).toHaveURL("/auth/confirm");
  await opened.waitForLoadState("networkidle");
  expect(asked).toEqual([]);
  await press(opened);
  await expect(h1(opened)).toHaveText(t.name.title);

  // 메일을 청한 탭의 「계속」도 이어진다. 이름과 로그인은 새로 고쳐도 남는다
  await page.getByRole("button", { name: t.signIn.confirm }).click();
  await page.getByLabel(t.name.label).fill(name);
  await page.getByRole("button", { name: t.name.save }).click();
  await expect(h1(page)).toHaveText(ko.lobby.title);
  await page.reload();
  await expect(h1(page)).toHaveText(ko.lobby.title);

  const first = await session(page);
  const loadout = { name: "기본", faction: "rok", units: [{ typeId: "rok-reg", count: 2 }] };
  expect((await ask(first.access_token, "POST", "/loadouts", loadout)).status).toBe(200);
  expect(await ask(null, "GET", "/me")).toEqual({ status: 401, text: '{"code":"unauthenticated"}' });

  await opened.goto(link);
  await press(opened);
  await expect(opened.getByRole("main").getByRole("alert")).toHaveText(ko.confirm.used);

  // 나갔다 다시 들어와도 같은 사람이고 이름과 편성이 있다
  await page.goto("/settings");
  await page.getByRole("button", { name: t.signOut }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: t.signIn.title })).toBeVisible();
  await page.goto(await askForLink(page));
  await press(page);
  await expect(h1(page)).toHaveText(ko.lobby.title);
  const { access_token: token, user } = await session(page);
  expect(user.id).toBe(first.user.id);
  const [me, saved] = [await ask(token, "GET", "/me"), await ask(token, "GET", "/loadouts")];
  expect(JSON.parse(me.text)).toEqual({ userId: user.id, displayName: name });
  expect(JSON.parse(saved.text)).toEqual([expect.objectContaining(loadout)]);
  expect(me.text + saved.text).not.toContain("@");

  // 탈퇴: 다른 탭도 저절로 로그아웃되고, 이메일은 DB 어디에도 없고, 옛 토큰은 아무것도 열지 못한다
  expect(holding(mail)).toEqual(expect.arrayContaining(["auth.users", "auth.identities", "auth.audit_log_entries"]));
  await opened.goto("/lobby");
  await expect(h1(opened)).toHaveText(ko.lobby.title);
  await page.goto("/settings");
  await page.getByRole("button", { name: t.accountCard.withdraw, exact: true }).click();
  await page.getByRole("button", { name: t.accountCard.confirm }).click();
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: t.signIn.title })).toBeVisible();
  await expect(h1(opened)).toHaveText(t.signInNeeded);
  expect(holding(mail)).toEqual([]);
  expect(holding(user.id)).toEqual(["game.profiles"]);
  for (const [method, path] of [["GET", "/me"], ["DELETE", "/me"], ["GET", "/loadouts"], ["DELETE", "/loadouts/x"]])
    expect(await ask(token, method, path), `${method} ${path}`).toEqual({ status: 401, text: '{"code":"unauthenticated"}' });

  // 같은 이메일로 다시 오면 새 사람이다
  await page.goto(await askForLink(page));
  await press(page);
  await expect(h1(page)).toHaveText(t.name.title);
  expect((await session(page)).user.id).not.toBe(user.id);
});
