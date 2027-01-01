// 실제 서버로 도는 시험이 함께 쓰는 것: 시험 DB, 메일함, 로그인
import { execFileSync } from "node:child_process";
import { expect, type Page } from "@playwright/test";
import { ko } from "@/messages/ko";

const t = ko.account;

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

// 처음 온 사람으로 로그인하고 이름을 정해 로비에 선다
export async function newPlayer(page: Page) {
  const id = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-9);
  await page.goto(await askForLink(page, `player.${id}@example.com`));
  await press(page);
  await page.getByLabel(t.name.label).fill(`지휘관${id}`);
  await page.getByRole("button", { name: t.name.save }).click();
  await expect(h1(page)).toHaveText(ko.lobby.title);
}
