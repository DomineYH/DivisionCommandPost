// 없는 기능은 「준비 중」이고 누를 수 없다 (ADR 0002 결정 7). 화면이 뜰 때 요청하는 것은 그리지 않는다
import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ko } from "@/messages/ko";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), useParams: () => ({ code: "ABC", roomId: "r1" }) }));
beforeEach(() => vi.resetModules());
afterEach(() => vi.unstubAllEnvs());

const real = () => vi.stubEnv("NEXT_PUBLIC_GAME_API", "");
const shown = <P extends object>(c: FunctionComponent<P>, props: P) => renderToStaticMarkup(createElement(c, props));
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const off = (html: string, tag: string) =>
  [...html.matchAll(tag === "label" ? /<label.*?<\/label>/g : /<button.*?<\/button>/g)].map(([x]) => [text(x), /\sdisabled=""/.test(x)]);
const soon = ko.ui.soon;

test("only solo practice can be picked, and it is the first choice", async () => {
  real();
  const { FIRST_KIND, Kinds } = await import("@/components/lobby/CreateRoom");
  const { kinds } = ko.lobby;
  expect(FIRST_KIND).toBe("solo");
  const labels = off(shown(Kinds, { value: FIRST_KIND, onPick: () => {} }), "label") as [string, boolean][];
  expect(labels.map(([t, disabled]) => [t.split(" ")[0] === "혼자" ? kinds.solo : t.split(" ")[0], t.endsWith(soon), disabled])).toEqual([
    [kinds.ranked, true, true], [kinds.friendly, true, true], [kinds.practice, true, true], [kinds.league, true, true], [kinds.solo, false, false],
  ]);
});

test("the lobby has no code, no open rooms and no queue", async () => {
  real();
  const html = shown((await import("@/components/lobby/Lobby")).Lobby, {});
  const { tabs, auto } = ko.lobby;
  expect(off(html, "button")).toEqual([[tabs.create, false], [`${tabs.code} · ${soon}`, true], [`${tabs.open} · ${soon}`, true]]);
  expect(text(html)).toContain(`${auto.title} ${soon}`);
});

test("a link to a room says so instead of joining", async () => {
  real();
  for (const page of [await import("../../app/lobby/join/[code]/page"), await import("../../app/lobby/room/[roomId]/page")]) {
    const html = shown(page.default, {});
    expect(text(html)).toBe(`${ko.lobby.room.title} ${soon} ${ko.lobby.room.toLobby}`);
    expect(html).toContain('href="/lobby"');
  }
});

test("an external AI cannot be picked, and there are no keys to register", async () => {
  real();
  const { CommandSetup, defaultCommand } = await import("@/components/army/CommandSetup");
  const { modes } = ko.army.command;
  expect(off(shown(CommandSetup, { kind: "solo", models: [], value: defaultCommand([], "solo"), onChange: () => {} }), "label")).toEqual([
    [modes.manual, false], [modes.builtin, false], [`${modes.external} · ${soon}`, true],
  ]);
  expect(text(shown((await import("@/components/account/ApiKeys")).ApiKeysCard, {}))).toBe(`${ko.account.keys.title} ${soon}`);
});

test("the fake server's build has all of them", async () => {
  const { Lobby } = await import("@/components/lobby/Lobby");
  const { FIRST_KIND, Kinds } = await import("@/components/lobby/CreateRoom");
  expect(FIRST_KIND).toBe("ranked");
  for (const html of [shown(Lobby, {}), shown(Kinds, { value: FIRST_KIND, onPick: () => {} })]) {
    expect(html).not.toContain(soon);
    expect(html).not.toContain("disabled");
  }
});
