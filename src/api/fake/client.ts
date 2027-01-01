import type { Board, GameApi, LoadoutId, MatchId, Provider, Replay, Session, Side, Unsubscribe, UserId } from "@/api/types";
import { ApiError } from "@/api/errors";
import { aiLog } from "@/api/fake/commander";
import { SIDES, acceptCommands, control, finish, syncResponse } from "@/api/fake/battle";
import { aiModels, catalog, leaderboard, mapOf, maps, myRecord, typeOf } from "@/api/fake/data";
import * as rooms from "@/api/fake/rooms";
import type { FakeServer } from "@/api/fake/server";

export const GOOGLE_USER = "user-google" as UserId;
const PROVIDERS: Provider[] = ["anthropic", "google"];
const BOARDS: Board[] = ["pvp", "ai_league", "vs_builtin"];

// 응답이 JSON으로 왕복해도 같은 값인지 확인하고 복제한다. undefined·NaN·Date·Map·클래스가 섞이면 바로 드러난다.
export function jsonCopy<T>(x: T): T {
  const check = (v: unknown, path: string): void => {
    if (v === null || typeof v === "string" || typeof v === "boolean") return;
    if (typeof v === "number" && Number.isFinite(v)) return;
    if (Array.isArray(v)) return v.forEach((e, i) => check(e, `${path}[${i}]`));
    const proto = typeof v === "object" ? Object.getPrototypeOf(v) : undefined;
    if (proto === Object.prototype || proto === null) {
      for (const [k, e] of Object.entries(v as object)) check(e, `${path}.${k}`);
      return;
    }
    throw new Error(`JSON으로 왕복할 수 없는 값: ${path}`);
  };
  if (x === undefined) return x;
  check(x, "$");
  return JSON.parse(JSON.stringify(x));
}
// 요청도 HTTP처럼 JSON으로 건넌다. 화면이 넘긴 객체를 서버가 쥐지 않는다.
const viaJson = <T>(x: T): T => (x === undefined || typeof x === "function" ? x : JSON.parse(JSON.stringify(x)));

type Impl = {
  [K in keyof GameApi]: (...a: Parameters<GameApi[K]>) => K extends "onNotify" ? Unsubscribe : Awaited<ReturnType<GameApi[K]>>;
};

export function makeClient(srv: FakeServer, start: UserId | null): GameApi {
  let me = start;
  let pendingEmail: string | null = null;
  if (me) srv.user(me);
  const auth = () => {
    if (!me) throw new ApiError("unauthenticated");
    return me;
  };
  const session = (): Session | null => (me ? { userId: me, displayName: srv.user(me).displayName } : null);
  const user = () => srv.user(auth());
  const matchFor = (matchId: MatchId, as?: Side) => {
    const userId = auth();
    const m = srv.matches.get(matchId);
    const mine = m ? SIDES.filter((s) => m.sides[s].userId === userId) : [];
    if (!m || mine.length === 0) throw new ApiError("match_not_found"); // 남의 전투도 "없음": 존재가 새지 않게
    if (as !== undefined && mine.length < 2) throw new ApiError("forbidden");
    if (as !== undefined && !SIDES.includes(as)) throw new ApiError("invalid_request");
    const now = srv.clock.now();
    srv.advance(m, now);
    return { m, side: as ?? mine[0], userId, now };
  };

  const impl: Impl = {
    session() {
      if (pendingEmail) {
        me = srv.emailUserId(pendingEmail); // 가짜: 확인 메일을 바로 누른 것으로 본다
        srv.user(me);
        pendingEmail = null;
      }
      return session();
    },
    signIn(req) {
      if (req?.method === "google") {
        me = GOOGLE_USER;
        srv.user(me);
        pendingEmail = null;
        return { status: "signed_in", session: session()! };
      }
      if (req?.method === "link") {
        if (req.token === "used") throw new ApiError("invalid_request"); // 가짜: 이 값만 못 쓰는 링크다
        me = srv.emailUserId(`link:${req.token}`);
        srv.user(me);
        return { status: "signed_in", session: session()! };
      }
      if (req?.method !== "email" || !/^[^@\s]+@[^@\s]+$/.test(String(req.email))) throw new ApiError("invalid_request");
      me = null;
      pendingEmail = req.email;
      return { status: "pending" };
    },
    signOut() {
      me = null;
      pendingEmail = null;
    },
    withdraw() {
      srv.users.delete(user().id);
      me = null;
    },
    setDisplayName(name) {
      const u = user();
      const n = String(name ?? "").trim();
      if (n.length < 2 || n.length > 12) throw new ApiError("name_invalid");
      const taken = [...srv.users.values()].some((x) => x.id !== u.id && x.displayName?.toLowerCase() === n.toLowerCase());
      if (taken) throw new ApiError("name_taken");
      u.displayName = n;
      return session()!;
    },
    keyStatus() {
      const u = user();
      return PROVIDERS.map((provider) => ({ provider, registered: u.keys.has(provider), registeredAt: u.keys.get(provider) ?? null }));
    },
    putKey(provider, key) {
      const u = user();
      // 키 원문은 형식만 보고 버린다. 서버 상태·응답·오류 detail 어디에도 남기지 않는다
      if (!PROVIDERS.includes(provider) || typeof key !== "string" || key.trim().length < 8) throw new ApiError("invalid_request");
      u.keys.set(provider, new Date(srv.clock.now()).toISOString());
    },
    deleteKey(provider) {
      if (!PROVIDERS.includes(provider)) throw new ApiError("invalid_request");
      user().keys.delete(provider);
    },

    createRoom: (req) => rooms.roomView(srv, rooms.createRoom(srv, auth(), req)),
    joinRoom: (req) => rooms.roomView(srv, rooms.joinRoom(srv, auth(), req?.code)),
    room(roomId) {
      const userId = auth();
      const r = srv.rooms.get(roomId);
      if (!r || !(r.settings.public || r.members.some((x) => x.userId === userId))) throw new ApiError("room_not_found");
      return rooms.roomView(srv, r);
    },
    openRooms: () => (auth(), rooms.openRooms(srv)),
    setReady: (roomId, ready) => rooms.roomView(srv, rooms.setReady(srv, auth(), roomId, ready)),
    leaveRoom: (roomId) => rooms.leaveRoom(srv, auth(), roomId),
    enterQueue: () => rooms.enterQueue(srv, auth()),
    leaveQueue: () => rooms.leaveQueue(srv, auth()),
    queueStatus: () => rooms.queueStatus(srv, auth()),

    // 가짜 서버의 1인 대전은 방을 거친다
    createSolo() {
      throw new ApiError("unavailable", "not_yet");
    },
    submitLoadout(matchId, req) {
      const { m, side, userId } = matchFor(matchId, req?.as);
      rooms.submitLoadout(srv, m, side, userId, req);
    },
    submitDeploy(matchId, req) {
      const { m, side, now } = matchFor(matchId, req?.as);
      rooms.submitDeploy(srv, m, side, req, now);
    },
    sync(matchId, req = {}) {
      const { m, side, now } = matchFor(matchId, req.as);
      if (req.since !== undefined && !/^\d+$/.test(String(req.since))) throw new ApiError("invalid_request");
      const acks = acceptCommands(srv, m, side, req.commands ?? [], now);
      return syncResponse(m, side, acks, req.since, now, srv.delaySec);
    },
    control(matchId, req) {
      const { m, side, userId, now } = matchFor(matchId, req?.as);
      return control(srv, m, side, userId, req, now);
    },
    resign(matchId, req) {
      const { m, side } = matchFor(matchId);
      if (m.phase === "ended") throw new ApiError("match_ended");
      if (req && m.phase !== req.during) throw new ApiError("wrong_phase");
      if (m.phase === "loadout") return finish(srv, m, "void", null);
      if (m.phase !== "battle") throw new ApiError("wrong_phase");
      finish(srv, m, "resign", side);
    },
    replay(matchId): Replay {
      const { m } = matchFor(matchId);
      if (m.phase !== "ended") throw new ApiError("replay_not_ready");
      if (!m.sim) throw new ApiError("match_ended"); // 전투 없이 끝난 경기는 기록이 없다
      const side = (s: Side) => ({
        displayName: m.sides[s].displayName,
        faction: m.sides[s].faction!,
        loadout: m.sides[s].loadout ?? [],
        deployment: m.deployment[s],
      });
      // 코어의 전투만 재생 입력·해시를 남긴다. 각본 대역(테스트)의 기록은 판이 달라 openReplay가 열지 않는다
      const { rule, data } = m.sim.versions;
      return {
        matchId: m.id,
        ruleVersion: rule,
        dataVersion: data,
        seed: m.seed,
        mapId: m.mapId,
        season: m.season,
        sides: { attacker: side("attacker"), defender: side("defender") },
        commands: m.replay.map((c) => structuredClone(c)),
        duration: m.sim.time,
        end: { reason: m.end!.reason, by: m.end!.resigned },
        commanders: m.commanders ?? { attacker: m.sides.attacker.setup.mode, defender: m.sides.defender.setup.mode },
        inputs: m.sim.inputs(),
        endHash: m.sim.hash(),
      };
    },
    aiLog(matchId) {
      const { m, side } = matchFor(matchId);
      return aiLog(m, side);
    },

    maps: () => maps().map((m) => ({ id: m.id, name: m.name, subtitle: m.subtitle })),
    map(mapId) {
      const m = mapOf(mapId);
      if (!m) throw new ApiError("invalid_request");
      return m;
    },
    catalog,
    aiModels: () => aiModels,
    leaderboard(board, season) {
      if (!BOARDS.includes(board)) throw new ApiError("invalid_request");
      return leaderboard(board, season);
    },
    myRecord: () => (auth(), myRecord),
    savedLoadouts: () => user().loadouts,
    saveLoadout(req) {
      const u = user();
      const name = String(req?.name ?? "").trim();
      if (!name || name.length > 30 || !catalog().factions.some((f) => f.id === req.faction) || !Array.isArray(req.units))
        throw new ApiError("invalid_request");
      // 카탈로그에 없는 typeId(엔진 이전의 rok-inf 등)는 사용 불가 판정이다. 새 id로 몰래 바꾸지 않는다(C8)
      if (req.units.some((l) => typeOf(l?.typeId)?.faction !== req.faction)) throw new ApiError("invalid_loadout", "unknown_unit");
      const saved = { id: srv.nextId("loadout") as LoadoutId, name, faction: req.faction, units: req.units };
      u.loadouts.push(saved);
      return saved;
    },
    deleteLoadout(id) {
      const u = user();
      u.loadouts = u.loadouts.filter((l) => l.id !== id);
    },

    onNotify(channel, cb) {
      const none = () => {};
      if (!me || typeof cb !== "function") return none;
      if (channel?.kind === "lobby") return srv.notifier.subscribe("lobby", cb);
      if (channel?.kind === "room") {
        const r = srv.rooms.get(channel.roomId);
        return r?.members.some((x) => x.userId === me) ? srv.notifier.subscribe(`room:${r.id}`, cb) : none;
      }
      if (channel?.kind !== "match") return none;
      const m = srv.matches.get(channel.matchId);
      const mine = m ? SIDES.filter((s) => m.sides[s].userId === me) : [];
      const side = channel.side === undefined ? mine[0] : mine.length === 2 ? channel.side : undefined;
      return m && side && mine.includes(side) ? srv.notifier.subscribe(`match:${m.id}:${side}`, cb) : none;
    },
  };

  const api = {} as Record<string, unknown>;
  for (const [name, fn] of Object.entries(impl) as [string, (...a: unknown[]) => unknown][]) {
    api[name] = name === "onNotify" ? fn : async (...args: unknown[]) => jsonCopy(await fn(...args.map(viaJson)));
  }
  return api as unknown as GameApi;
}
