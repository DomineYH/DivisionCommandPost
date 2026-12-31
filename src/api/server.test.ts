// 실제 서버의 어댑터. auth-js는 진짜이고 Supabase Auth와 /api만 흉내 낸다 (#105, 계획 5.2의 표)
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { serverApi } from "@/api/server";

const AUTH = "https://x.supabase.co/auth/v1";
const KEY = "dcp.auth";
const ME = { userId: "u1", displayName: "칠곡의밤" };

type Asked = { method: string; url: string; bearer: string | null; body: unknown };
type Reply = { status?: number; body?: unknown } | "down" | "silent";

let asked: Asked[];
let replies: Record<string, Reply | ((a: Asked) => Reply)>; // "메서드 경로" → 답. 없으면 끊긴 것이다
let storage: Map<string, string>;
let location: URL;

// auth-js는 이 머리글이 있어야 본문의 code를 읽는다
const json = (status: number, body: unknown) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "x-supabase-api-version": "2024-01-01" } });
const session = (token: string, expiresIn = 3600) => ({
  access_token: token,
  refresh_token: `refresh-${token}`,
  token_type: "bearer",
  expires_in: expiresIn,
  expires_at: Math.floor(Date.now() / 1000) + expiresIn,
  user: { id: "u1", email: "hong@example.com" },
});
const signedIn = (token = "t1", expiresIn?: number) => storage.set(KEY, JSON.stringify(session(token, expiresIn)));
const api = () => asked.filter((a) => a.url.startsWith("/api"));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  asked = [];
  replies = { "GET /api/me": { body: ME }, "POST /logout": { status: 204 } };
  storage = new Map();
  location = new URL("https://game.test/lobby");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://x.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "public-key");
  vi.stubGlobal("BroadcastChannel", undefined); // 한 시험의 로그아웃이 다른 시험의 탭에 가지 않게
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  });
  vi.stubGlobal("document", { visibilityState: "hidden" });
  vi.stubGlobal("window", {
    addEventListener: () => {},
    removeEventListener: () => {},
    history: { state: null, replaceState: (_: unknown, __: string, to: string) => (location = new URL(to, location)) },
    location: {
      get href() { return location.href; },
      get origin() { return location.origin; },
      get pathname() { return location.pathname; },
      assign: (to: string) => (location = new URL(to)),
    },
  });
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    const a = { method, url, bearer: headers.get("authorization"), body: init.body ? JSON.parse(String(init.body)) : undefined };
    asked.push(a);
    const path = url.replace(AUTH, "").replace(/[?&](scope|redirect_to)=[^&]*/g, "");
    const found = replies[`${method} ${path}`] ?? "down";
    const r = typeof found === "function" ? found(a) : found;
    if (r === "down") throw new TypeError("fetch failed");
    if (r === "silent") return new Promise(() => {});
    return r.status === 204 ? new Response(null, { status: 204 }) : json(r.status ?? 200, r.body ?? {});
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// 가짜 시계를 돌리며 끝을 기다린다. ms는 화면이 기다릴 수 있는 시간이다. 암호 연산은 시계 밖에서 끝나므로 걸음마다 진짜로 한 번 쉰다
async function settled<T>(p: Promise<T>, ms = 20_000) {
  let done: { value: T } | { code?: string; detail?: string } | undefined;
  p.then((value) => (done = { value }), (e) => (done = { code: e.code, detail: e.detail }));
  for (let t = 0; t <= ms && !done; t += 100) {
    for (let i = 0; i < 5 && !done; i++) await new Promise((r) => setImmediate(r));
    if (!done) await vi.advanceTimersByTimeAsync(100);
  }
  return done ?? "still waiting";
}

const REFRESH = "POST /token?grant_type=refresh_token";

test("without a stored session nobody is asked", async () => {
  expect(await settled(serverApi().session())).toEqual({ value: null });
  expect(asked).toEqual([]);
});

test("a stored session is sent as a bearer token and the server says who it is", async () => {
  signedIn();
  expect(await settled(serverApi().session())).toEqual({ value: ME });
  expect(asked).toEqual([{ method: "GET", url: "/api/me", bearer: "Bearer t1", body: undefined }]);
});

test("an expired token is refreshed first", async () => {
  signedIn("old", -10);
  replies[REFRESH] = () => ({ body: session("new") });
  expect(await settled(serverApi().session())).toEqual({ value: ME });
  expect(api().map((a) => a.bearer)).toEqual(["Bearer new"]);
});

test.each(["down", "silent", { status: 503 }] as const)("when Auth is out of reach (%o) it is no sign-out: unavailable within 10 s, and the session stays", async (reply) => {
  signedIn("old", -10);
  replies[REFRESH] = reply;
  expect(await settled(serverApi().session(), 10_000)).toMatchObject({ code: "unavailable" });
  expect(storage.has(KEY)).toBe(true);
  expect(api()).toEqual([]);
});

test("a refresh that was cut off is no sign-out for a request after it either: auth-js then answers with the failure at once", async () => {
  signedIn("old", -10);
  const server = serverApi();
  await settled(server.session(), 10_000);
  await vi.advanceTimersByTimeAsync(20_000); // auth-js가 25초 동안 다시 해 보고 그만둔 뒤
  asked = [];
  expect(await settled(server.session(), 0)).toMatchObject({ code: "unavailable" });
  expect(asked).toEqual([]);
  expect(storage.has(KEY)).toBe(true);
});

test("a refused refresh is a sign-out", async () => {
  signedIn("old", -10);
  replies[REFRESH] = { status: 400, body: { code: "refresh_token_not_found", message: "x" } };
  expect(await settled(serverApi().session())).toEqual({ value: null });
  expect(storage.has(KEY)).toBe(false);
});

test("when another tab refreshed first, its session is used", async () => {
  signedIn("old", -10);
  replies[REFRESH] = () => (signedIn("theirs"), { body: session("mine") });
  expect(await settled(serverApi().session())).toEqual({ value: ME });
  expect(api().map((a) => a.bearer)).toEqual(["Bearer theirs"]);
});

test("a session that the server does not take is forgotten, and the session channel tells", async () => {
  signedIn();
  replies["GET /api/me"] = { status: 401, body: { code: "unauthenticated" } };
  const server = serverApi();
  const [heard, gone] = [vi.fn(), vi.fn()];
  server.onNotify({ kind: "session" }, heard);
  server.onNotify({ kind: "session" }, gone)();
  expect(await settled(server.session())).toEqual({ value: null });
  expect(storage.has(KEY)).toBe(false);
  expect(heard).toHaveBeenCalledOnce();
  expect(gone).not.toHaveBeenCalled();
});

test.each([
  [{ status: 503, body: { code: "unavailable" } }, { code: "unavailable" }],
  [{ status: 409, body: { code: "name_taken" } }, { code: "name_taken" }],
  [{ status: 400, body: { code: "invalid_loadout", detail: "unknown_unit" } }, { code: "invalid_loadout", detail: "unknown_unit" }],
  [{ status: 429, body: "<html>" }, { code: "rate_limited" }],
  [{ status: 502, body: "<html>" }, { code: "unavailable" }],
  [{ status: 200, body: "<html>" }, { code: "unavailable" }],
  ["down", { code: "unavailable" }],
] as const)("the answer %o of a request becomes %o, and the session stays", async (reply, expected) => {
  signedIn();
  replies["PUT /api/me/name"] = reply;
  expect(await settled(serverApi().setDisplayName("칠곡"))).toEqual({ detail: undefined, ...expected });
  expect(storage.has(KEY)).toBe(true);
});

test("the name and the loadouts go to their endpoints", async () => {
  signedIn();
  const loadout = { name: "기본", faction: "rok", units: [] } as const;
  replies["PUT /api/me/name"] = { body: ME };
  replies["GET /api/loadouts"] = { body: [{ id: "l1", ...loadout }] };
  replies["POST /api/loadouts"] = { body: { id: "l1", ...loadout } };
  replies["DELETE /api/loadouts/l1"] = { status: 204 };
  const server = serverApi();
  expect(await settled(server.setDisplayName("칠곡의밤"))).toEqual({ value: ME });
  expect(await settled(server.savedLoadouts())).toEqual({ value: [{ id: "l1", ...loadout }] });
  expect(await settled(server.saveLoadout({ ...loadout, units: [] }))).toEqual({ value: { id: "l1", ...loadout } });
  expect(await settled(server.deleteLoadout("l1" as never))).toEqual({ value: undefined });
  expect(asked.map((a) => a.body)).toEqual([{ displayName: "칠곡의밤" }, undefined, loadout, undefined]);
});

test("Google sign-in leaves for Google with PKCE and comes back to the lobby", async () => {
  location = new URL("https://game.test/settings");
  expect(await settled(serverApi().signIn({ method: "google" }))).toEqual({ value: { status: "pending" } });
  expect(location.origin + location.pathname).toBe(`${AUTH}/authorize`);
  expect(Object.fromEntries(location.searchParams)).toMatchObject({ provider: "google", redirect_to: "https://game.test/lobby", code_challenge_method: "s256" });
});

const EXCHANGE = "POST /token?grant_type=pkce";

test("back from Google the code becomes a session and leaves the address", async () => {
  location = new URL("https://game.test/lobby?code=c1");
  storage.set(`${KEY}-code-verifier`, JSON.stringify("v1"));
  replies[EXCHANGE] = () => ({ body: session("t1") });
  expect(await settled(serverApi().session())).toEqual({ value: ME });
  expect(location.href).toBe("https://game.test/lobby");
});

test.each(["?error=access_denied&error_description=x", "?code=c1"])("a failed return (%s) is told once, then the sign-in screen is open", async (query) => {
  location = new URL(`https://game.test/lobby${query}`);
  storage.set(`${KEY}-code-verifier`, JSON.stringify("v1"));
  replies[EXCHANGE] = { status: 400, body: { code: "bad_code_verifier", message: "x" } };
  const server = serverApi();
  expect(await settled(server.session())).toMatchObject({ code: "unavailable" });
  expect(location.href).toBe("https://game.test/lobby");
  expect(await settled(server.session())).toEqual({ value: null });
});

test("an e-mail link is asked for; what goes wrong has the code that the screen knows", async () => {
  const send = (reply: Reply) => {
    replies["POST /otp"] = reply;
    return settled(serverApi().signIn({ method: "email", email: "hong@example.com" }));
  };
  expect(await send({})).toEqual({ value: { status: "pending" } });
  expect(asked[0].url).toContain(encodeURIComponent("https://game.test/lobby"));
  for (const [reply, code] of [
    [{ status: 400, body: { code: "validation_failed", message: "x" } }, "invalid_request"],
    [{ status: 400, body: { code: "email_address_invalid", message: "x" } }, "invalid_request"],
    [{ status: 400, body: { code: "email_address_not_authorized", message: "x" } }, "unavailable"],
    [{ status: 429, body: { code: "over_email_send_rate_limit", message: "x" } }, "rate_limited"],
    ["silent", "unavailable"],
  ] as const)
    expect(await send(reply), code).toMatchObject({ code });
});

test("the value of a link signs in once; a used or late one is an invalid request", async () => {
  replies["POST /verify"] = () => ({ body: session("t1") });
  const server = serverApi();
  expect(await settled(server.signIn({ method: "link", token: "h1" }))).toEqual({ value: { status: "signed_in", session: ME } });
  expect(asked[0].body).toMatchObject({ token_hash: "h1", type: "email" });
  replies["POST /verify"] = { status: 403, body: { code: "otp_expired", message: "x" } };
  expect(await settled(server.signIn({ method: "link", token: "h1" }))).toMatchObject({ code: "invalid_request" });
});

test("signing out is of this browser only, and works offline", async () => {
  signedIn();
  replies["POST /logout"] = "down";
  expect(await settled(serverApi().signOut())).toEqual({ value: undefined });
  expect(storage.has(KEY)).toBe(false);
  expect(asked[0].url).toBe(`${AUTH}/logout?scope=local`);
});

test("withdrawing asks the server first and then forgets the session; a failure keeps it", async () => {
  signedIn();
  replies["DELETE /api/me"] = { status: 503, body: { code: "unavailable" } };
  const server = serverApi();
  expect(await settled(server.withdraw())).toMatchObject({ code: "unavailable" });
  expect(storage.has(KEY)).toBe(true);
  replies["DELETE /api/me"] = { status: 204 };
  expect(await settled(server.withdraw())).toEqual({ value: undefined });
  expect(storage.has(KEY)).toBe(false);
});

test("maps and the codex come out of the core without a request; what is not there yet says so", async () => {
  vi.useRealTimers();
  const server = serverApi();
  const [first] = await server.maps();
  expect((await server.map(first.id)).name).toBe(first.name);
  await expect(server.map("nowhere" as never)).rejects.toMatchObject({ code: "invalid_request" });
  expect((await server.catalog()).factions).toHaveLength(4);
  expect(await server.aiModels()).toEqual([]);
  await expect(server.myRecord()).rejects.toMatchObject({ code: "unavailable", detail: "not_yet" });
  expect(asked).toEqual([]);
});
