// 실제 서버의 어댑터. auth-js는 진짜이고 Supabase Auth와 /api만 흉내 낸다 (#105, 계획 5.2의 표)
import { createHash } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { serverApi } from "@/api/server";
import type { AiLog, BattleEvent, Command, ControlRequest, CreateSoloRequest, DeployRequest, LoadoutRequest, MatchId } from "@/api/types";
import { createOutbox } from "@/components/battle/outbox";

const AUTH = "https://x.supabase.co/auth/v1";
const KEY = "dcp.auth";
const ME = { userId: "u1", displayName: "칠곡의밤" };

type Asked = { method: string; url: string; bearer: string | null; body: unknown };
type Reply = { status?: number; body?: unknown } | "down" | "silent";

let asked: Asked[];
let replies: Record<string, Reply | ((a: Asked) => Reply | Promise<Reply>)>; // "메서드 경로" → 답. 없으면 끊긴 것이다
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
  // PKCE의 해시를 그 자리에서 답한다. 진짜는 다른 스레드에서 진짜 시간으로 돌아, 가짜 시계가 앞서가거나 늦은 답이 다음 시험에 섞인다
  vi.spyOn(crypto.subtle, "digest").mockImplementation(async (_, data) => new Uint8Array(createHash("sha256").update(data as Uint8Array).digest()).buffer);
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
    const r = typeof found === "function" ? await found(a) : found;
    if (r === "down") throw new TypeError("fetch failed");
    if (r === "silent") return new Promise(() => {});
    return r.status === 204 ? new Response(null, { status: 204 }) : json(r.status ?? 200, r.body ?? {});
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// 가짜 시계를 돌리며 끝을 기다린다. ms는 화면이 기다릴 수 있는 시간이다. 답의 본문은 시계 밖에서 읽히므로 걸음마다 진짜로 쉰다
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
  await expect(server.room("r1" as never)).rejects.toMatchObject({ code: "unavailable", detail: "not_yet" });
  expect(asked).toEqual([]);
});

// CDN은 Authorization이 있는 요청의 답을 두지 않는다
test("the leaderboard is asked for without a token, signed in or not, and without touching Auth", async () => {
  signedIn("old", -10); // 갱신해야 하는 세션
  const board = { board: "vs_builtin", season: "2026-4", rows: [] };
  replies["GET /api/leaderboard?board=vs_builtin"] = { body: board };
  replies["GET /api/leaderboard?board=pvp&season=2026-3"] = { status: 503, body: { code: "unavailable" } };
  const server = serverApi();
  expect(await settled(server.leaderboard("vs_builtin"))).toEqual({ value: board });
  expect(await settled(server.leaderboard("pvp", "2026-3"))).toMatchObject({ code: "unavailable" });
  expect(api().map((a) => a.bearer)).toEqual([null, null]);
});

test("my record and a replay go to their endpoints", async () => {
  signedIn();
  const [record, replay] = [{ boards: [], matches: [] }, { matchId: "m1" }];
  replies["GET /api/me/record"] = { body: record };
  replies["GET /api/matches/m1/replay"] = { body: replay };
  const server = serverApi();
  expect(await settled(server.myRecord())).toEqual({ value: record });
  expect(await settled(server.replay("m1" as MatchId))).toEqual({ value: replay });
  expect(asked.map((a) => a.bearer)).toEqual(["Bearer t1", "Bearer t1"]);
  replies["GET /api/matches/m1/replay"] = { status: 409, body: { code: "replay_not_ready" } };
  expect(await settled(server.replay("m1" as MatchId))).toMatchObject({ code: "replay_not_ready" });
});

// 전투 (#106). 서버는 since와 after 뒤의 것만 준다
const M = "m1" as MatchId;
const SYNC = "POST /api/matches/m1/sync";
const CONTROL = "POST /api/matches/m1/control";
const event = (seq: number): BattleEvent => ({ seq, at: seq, kind: "shelling", hex: { q: 1, r: 1 }, by: "enemy" });
const battle = (from: number, to: number, acks: unknown[] = []) => ({
  body: { phase: "battle", acks, cursor: String(to), events: Array.from({ length: to - from }, (_, i) => event(from + 1 + i)) },
});
const seqs = (r: unknown) => (r as { value: { events: BattleEvent[] } }).value.events.map((e) => e.seq);
const sinceOf = (a: Asked) => (a.body as { since?: string }).since;

test("a match goes to its endpoints", async () => {
  signedIn();
  const solo: CreateSoloRequest = { mapId: "dabu" as never, season: "summer", speed: 2, credits: 100, sides: "random" };
  const loadout: LoadoutRequest = { faction: "rok", units: [], command: { mode: "manual" } };
  const deploy: DeployRequest = { placements: [], draft: true };
  replies["POST /api/matches"] = { body: { matchId: "m1", resumed: true } };
  for (const step of ["loadout", "deploy", "resign"]) replies[`POST /api/matches/m1/${step}`] = { status: 204 };
  const server = serverApi();
  expect(await settled(server.createSolo(solo))).toEqual({ value: { matchId: "m1", resumed: true } });
  expect(await settled(server.submitLoadout(M, loadout))).toEqual({ value: undefined });
  expect(await settled(server.submitDeploy(M, deploy))).toEqual({ value: undefined });
  expect(await settled(server.resign(M, { during: "loadout" }))).toEqual({ value: undefined });
  expect(await settled(server.resign(M))).toEqual({ value: undefined });
  expect(asked.map((a) => a.body)).toEqual([solo, loadout, deploy, { during: "loadout" }, {}]);
});

test("a sync asks for the new events only and gives them all, each once, however the answers overlap", async () => {
  signedIn();
  const server = serverApi();
  replies[SYNC] = battle(0, 3);
  expect(seqs(await settled(server.sync(M)))).toEqual([1, 2, 3]);

  // 두 요청이 함께 3 뒤를 묻고, 더 많이 아는 답이 먼저 온다
  let late!: (r: Reply) => void;
  replies[SYNC] = () => new Promise<Reply>((ok) => (late = ok));
  const slow = server.sync(M);
  await vi.waitUntil(() => late);
  replies[SYNC] = battle(3, 6);
  expect(seqs(await settled(server.sync(M)))).toEqual([1, 2, 3, 4, 5, 6]);
  late(battle(3, 4));
  expect(seqs(await settled(slow))).toEqual([1, 2, 3, 4, 5, 6]);

  replies[SYNC] = battle(6, 6);
  expect(seqs(await settled(server.sync(M)))).toEqual([1, 2, 3, 4, 5, 6]);
  expect(asked.map(sinceOf)).toEqual(["0", "3", "3", "6"]);
});

test("the events are kept for each match, and let go when its battle is over", async () => {
  signedIn();
  const server = serverApi();
  replies[SYNC] = battle(0, 3);
  replies["POST /api/matches/m2/sync"] = battle(0, 1);
  await settled(server.sync(M));
  expect(seqs(await settled(server.sync("m2" as MatchId)))).toEqual([1]);
  replies[SYNC] = { body: { phase: "ended", acks: [] } };
  expect(await settled(server.sync(M))).toEqual({ value: { phase: "ended", acks: [] } });
  await settled(server.sync(M));
  expect(asked.map(sinceOf)).toEqual(["0", "0", "3", "0"]);
});

test("a sync carries 200 commands at most; the outbox sends the rest with the next one", async () => {
  signedIn();
  const server = serverApi();
  const sent = () => (asked.at(-1)!.body as { commands?: Command[] }).commands?.map((c) => c.id);
  replies[SYNC] = (a) => battle(0, 0, ((a.body as { commands?: Command[] }).commands ?? []).map((c) => ({ id: c.id, accepted: true, appliesInMs: 0 })));
  const box = createOutbox();
  const ids = Array.from({ length: 250 }, (_, i) => `c${i}`);
  box.add(ids.map((id) => ({ id, unitId: "u1", type: "stop" }) as Command));
  await settled(box.sync((req) => server.sync(M, req)));
  expect(sent()).toEqual(ids.slice(0, 200));
  await settled(box.sync((req) => server.sync(M, req)));
  expect(sent()).toEqual(ids.slice(200));
  expect(box.commands).toEqual([]);
});

const pace = (id: string, paused: boolean) => ({ id, kind: "pace", paused }) as ControlRequest;
const controls = () => asked.filter((a) => a.url.endsWith("/control")).map((a) => (a.body as ControlRequest).id);

test("controls go one at a time and a lost one is sent again with its id", async () => {
  signedIn();
  const answers: Reply[] = ["down", { status: 429, body: "<html>" }, { status: 503, body: { code: "unavailable" } }];
  replies[CONTROL] = (a) => answers.shift() ?? { body: { id: (a.body as ControlRequest).id, accepted: true, appliesInMs: 0 } };
  const server = serverApi();
  const [first, second] = [server.control(M, pace("stop", true)), server.control(M, pace("go", false))];
  expect(await settled(second)).toMatchObject({ value: { id: "go", accepted: true } });
  expect(await settled(first)).toMatchObject({ value: { id: "stop", accepted: true } });
  expect(controls()).toEqual(["stop", "stop", "stop", "stop", "go"]);
});

test("a control that is never answered is given up after five times, and the next one goes", async () => {
  signedIn();
  replies[CONTROL] = (a) =>
    (a.body as ControlRequest).id === "stop" ? { status: 503, body: { code: "unavailable" } } : { body: { id: "go", accepted: true, appliesInMs: 0 } };
  const server = serverApi();
  const [first, second] = [server.control(M, pace("stop", true)), server.control(M, pace("go", false))];
  expect(await settled(first)).toMatchObject({ code: "unavailable" });
  expect(await settled(second)).toMatchObject({ value: { id: "go", accepted: true } });
  expect(controls()).toEqual(["stop", "stop", "stop", "stop", "stop", "go"]);
});

test("a control that is refused is not sent again, and the next one goes", async () => {
  signedIn();
  replies[CONTROL] = { status: 409, body: { code: "match_ended" } };
  const server = serverApi();
  const both = [server.control(M, pace("stop", true)), server.control(M, pace("go", false))];
  for (const p of both) expect(await settled(p)).toMatchObject({ code: "match_ended" });
  expect(controls()).toEqual(["stop", "go"]);
});

test("the AI log asks for what comes after its length and joins by place, also while the battle ends", async () => {
  signedIn();
  const summary = { calls: 0, avgResponseMs: null, fallbacks: 0, tokens: 0 };
  const entry = (at: number): AiLog["entries"][number] => ({ at, commander: "builtin", unitId: "u1" as never, command: "move", hex: null, reason: "" });
  const from = (a: Asked) => Number(new URL(a.url, "https://game.test").searchParams.get("after"));
  let total = 2;
  const answer = (a: Asked) => ({ body: { entries: Array.from({ length: total - from(a) }, (_, i) => entry(from(a) + i)), summary } });
  for (let n = 0; n < 10; n++) replies[`GET /api/matches/m1/ai-log?after=${n}`] = answer;
  const server = serverApi();
  const ats = (r: unknown) => (r as { value: AiLog }).value.entries.map((e) => e.at);
  expect(await settled(server.aiLog(M))).toEqual({ value: { entries: [entry(0), entry(1)], summary } });
  total = 4;
  const [a, b] = [server.aiLog(M), server.aiLog(M)];
  expect([ats(await settled(a)), ats(await settled(b))]).toEqual([[0, 1, 2, 3], [0, 1, 2, 3]]);
  total = 5;
  replies[SYNC] = { body: { phase: "ended", acks: [] } };
  const [log] = [server.aiLog(M), server.sync(M)];
  expect(ats(await settled(log))).toEqual([0, 1, 2, 3, 4]);
  expect(asked.filter((x) => x.method === "GET").map(from)).toEqual([0, 2, 2, 4]);
});
