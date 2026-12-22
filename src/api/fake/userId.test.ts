// 이메일로 로그인한 사용자의 ID(이슈 #41): 다른 계정이 받는 응답에 이메일이 실리지 않고, 다시 로그인해도 이어진다.
import { expect, test } from "vitest";
import type { GameApi, MapId, UserId } from "@/api/types";
import { ManualClock } from "@/api/fake/clock";
import { FakeServer } from "@/api/fake/server";
import { line, START } from "@/api/fake/testkit";

const HOST = "Hong.GilDong@Example.com";
const GUEST = "lim-kkeokjeong@example.org";
const OUTSIDER = "jang.gilsan@example.net";
const settings = { kind: "friendly", mapId: "dabu" as MapId, season: "summer", speed: 1, credits: 100, sides: "host_attacker", public: true } as const;

const newServer = () => new FakeServer({ clock: new ManualClock(START), delaySec: 1 });
async function signIn(api: GameApi, email: string) {
  await api.signIn({ method: "email", email });
  return (await api.session())!;
}
async function emailClient(srv: FakeServer, email: string) {
  const api = srv.clientFor();
  await signIn(api, email);
  return api;
}

// 방을 열어 두 사람이 준비를 마친다
async function startMatch(host: GameApi, guest: GameApi) {
  const room = await host.createRoom(settings);
  const joined = await guest.joinRoom({ code: room.code });
  const hostReady = await host.setReady(room.id, true);
  const started = await guest.setReady(room.id, true);
  return { room, joined, hostReady, started, matchId: started.matchId! };
}

test("no response to another account holds the email or its local part, from the open room to the replay", async () => {
  const srv = newServer();
  const host = await emailClient(srv, HOST);
  const guest = await emailClient(srv, GUEST);
  const outsider = await emailClient(srv, OUTSIDER);
  const seen: [string, unknown][] = [];
  const keep = <T>(label: string, response: T): T => {
    seen.push([label, response]);
    return response;
  };

  const open = await host.createRoom(settings);
  keep("room: outsider", await outsider.room(open.id));
  keep("openRooms", await outsider.openRooms());
  const { room, joined, hostReady, started, matchId } = await startMatch(host, guest);
  keep("joinRoom", joined);
  keep("setReady: host", hostReady);
  keep("setReady: guest", started);
  keep("room: outsider, started", await outsider.room(room.id));

  const syncBoth = async (phase: string) => {
    for (const [who, api] of [["host", host], ["guest", guest]] as const)
      expect(keep(`sync: ${who}, ${phase}`, await api.sync(matchId)).phase).toBe(phase);
  };
  await syncBoth("loadout");
  await host.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 1)], command: { mode: "manual" } });
  await guest.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-reg", 1)], command: { mode: "manual" } });
  await syncBoth("deploy");
  await guest.submitDeploy(matchId, { placements: [] });
  await host.submitDeploy(matchId, { placements: [] });
  await syncBoth("battle");
  await host.resign(matchId);
  await syncBoth("ended");
  keep("replay", await guest.replay(matchId));
  for (const board of ["pvp", "ai_league", "vs_builtin"] as const) keep(`leaderboard: ${board}`, await outsider.leaderboard(board));

  const needles = [HOST, GUEST, OUTSIDER].flatMap((email) => [email, email.split("@")[0]]).map((s) => s.toLowerCase());
  const leaks = seen.filter(([, r]) => needles.some((n) => JSON.stringify(r).toLowerCase().includes(n))).map(([label]) => label);
  expect(leaks).toEqual([]);
});

test("the id cannot be worked out from the email: it depends on the server, not on the address", async () => {
  const first = await signIn(newServer().clientFor(), HOST);
  const srv = newServer();
  await signIn(srv.clientFor(), GUEST);
  expect((await signIn(srv.clientFor(), HOST)).userId).not.toBe(first.userId);
});

test("signing in again with the same email, in any case, keeps the id, display name and saved loadouts", async () => {
  const srv = newServer();
  const api = srv.clientFor();
  const { userId } = await signIn(api, HOST);
  await api.setDisplayName("철원");
  const saved = await api.saveLoadout({ name: "기본", faction: "rok", units: [line("rok-reg", 1)] });
  await api.signOut();
  await signIn(srv.clientFor(), GUEST);
  for (const [client, email] of [[api, HOST], [api, HOST.toLowerCase()], [srv.clientFor(), HOST.toUpperCase()]] as const) {
    expect(await signIn(client, email)).toEqual({ userId, displayName: "철원" });
    expect(await client.savedLoadouts()).toEqual([saved]);
  }
});

test("different emails get different ids", async () => {
  const srv = newServer();
  const emails = [HOST, GUEST, OUTSIDER, "hong.gildong@example.org"];
  const ids = new Set<UserId>();
  for (const email of emails) ids.add((await signIn(srv.clientFor(), email)).userId);
  expect(ids.size).toBe(emails.length);
});

test("signing in by email does not shift room codes or battle seeds", async () => {
  const codeAndSeed = async (host: GameApi, guest: GameApi) => {
    const { room, matchId } = await startMatch(host, guest);
    await host.submitLoadout(matchId, { faction: "rok", units: [line("rok-reg", 1)], command: { mode: "manual" } });
    await guest.submitLoadout(matchId, { faction: "kpa", units: [line("kpa-reg", 1)], command: { mode: "manual" } });
    await guest.submitDeploy(matchId, { placements: [] });
    await host.submitDeploy(matchId, { placements: [] });
    await host.resign(matchId);
    return [room.code, (await host.replay(matchId)).seed];
  };
  const plain = newServer(), email = newServer();
  const expected = await codeAndSeed(plain.clientFor("u1" as UserId), plain.clientFor("u2" as UserId));
  expect(await codeAndSeed(await emailClient(email, HOST), await emailClient(email, GUEST))).toEqual(expected);
});
