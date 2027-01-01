// 실제 서버로 도는 시험이 함께 쓰는 것: 시험 DB, 메일함, 로그인
import { execFileSync } from "node:child_process";
import { expect, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";

const t = ko.account, l = ko.lobby;

export const h1 = (page: Page) => page.getByRole("heading", { level: 1 });
export const press = (page: Page) => page.getByRole("button", { name: ko.confirm.submit, exact: true }).click();

// 관리자 연결로 돌린 SQL의 줄들
export const sql = (text: string) =>
  execFileSync("psql", [process.env.TEST_ADMIN_URL!, "-XAtq", "-v", "ON_ERROR_STOP=1", "-c", text], { encoding: "utf8", maxBuffer: 1 << 26 }).split("\n").filter(Boolean);

// 그 주소로 온 메일, 새것이 앞이다. 다른 시험 파일이 나란히 돌며 같은 메일함을 쓴다
async function messages(mail: string): Promise<{ ID: string }[]> {
  const all: { ID: string; To: { Address: string }[] }[] = (await (await fetch(`${process.env.TEST_MAILBOX}/api/v1/messages`)).json()).messages;
  return all.filter((m) => m.To.some((x) => x.Address === mail));
}

// 첫 화면에서 링크를 청하고, 새로 온 메일의 링크를 준다
export async function askForLink(page: Page, mail: string) {
  const before = (await messages(mail)).length;
  await page.goto("/");
  await page.getByLabel(t.signIn.email).fill(mail);
  await page.getByRole("button", { name: t.signIn.emailSubmit }).click();
  await expect(page.getByRole("heading", { name: t.signIn.sentTitle })).toBeVisible();
  await expect.poll(async () => (await messages(mail)).length).toBe(before + 1);
  const [{ ID }] = await messages(mail);
  const { HTML } = await (await fetch(`${process.env.TEST_MAILBOX}/api/v1/message/${ID}`)).json();
  const link = /href="([^"]+)"/.exec(HTML)![1].replaceAll("&amp;", "&");
  expect(link).toMatch(/^http:\/\/127\.0\.0\.1:3100\/auth\/confirm#token_hash=[\w-]+&type=email$/);
  return link;
}

// 처음 온 사람으로 로그인하고 이름을 정해 로비에 선다. 그 이름을 준다
export async function newPlayer(page: Page) {
  const id = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-9);
  await page.goto(await askForLink(page, `player.${id}@example.com`));
  await press(page);
  const name = `지휘관${id}`;
  await page.getByLabel(t.name.label).fill(name);
  await page.getByRole("button", { name: t.name.save }).click();
  await expect(h1(page)).toHaveText(l.title);
  return name;
}

export const canvas = (page: Page) => page.getByRole("img", { name: ko.map.label }).locator("canvas");
export const resign = (page: Page) => page.getByRole("button", { name: ko.battle.resign.open, exact: true });
export const ended = (page: Page) => page.getByRole("link", { name: ko.battle.toResult });

// 로비에서 편성 화면까지. 시드를 고정해 돌릴 때마다 같은 전투다
export async function create(page: Page) {
  await page.goto("/lobby");
  await page.getByLabel(l.speed).selectOption("1");
  await page.getByLabel(l.sides).selectOption({ label: l.noRooms.sideOptions.host_attacker });
  await page.getByRole("button", { name: l.noRooms.create, exact: true }).click();
  await expect(page).toHaveURL(/\/army\?match=[^&]+$/);
  const id = new URL(page.url()).searchParams.get("match")!;
  sql(`update game.matches set seed = 106 where id = '${id}'`);
  return id;
}

export async function loadout(page: Page, mode: "manual" | "builtin") {
  const a = ko.army;
  await page.getByRole("radio", { name: /^국군/ }).check();
  for (const name of ["보병연대 (3개 대대)", "보병연대 (3개 대대)", "105mm 포병대대 (M3)", "수색중대"]) await page.getByRole("button", { name: a.more(name), exact: true }).click();
  await page.getByRole("radio", { name: a.command.modes[mode], exact: true }).check();
  await page.getByRole("button", { name: a.submit }).click();
}

export async function battle(page: Page, mode: "manual" | "builtin") {
  const id = await create(page);
  await loadout(page, mode);
  await page.getByRole("button", { name: ko.deploy.submit }).click();
  await expect(canvas(page)).toBeVisible({ timeout: 15_000 });
  return id;
}
