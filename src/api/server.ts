// 실제 서버의 어댑터: 로그인은 Supabase Auth, 나머지는 /api(ADR 0002)
import { GoTrueClient, isAuthRetryableFetchError, type AuthError } from "@supabase/auth-js";
import { ready } from "@/api/core";
import { coreData } from "@/api/core/data";
import { ApiError } from "@/api/errors";
import { serverMatch } from "@/api/serverMatch";
import type { GameApi, MyRecord, SavedLoadout, Session } from "@/api/types";

const WAIT = 20_000;
const AUTH_WAIT = 10_000; // auth-js는 끊긴 동안 25초 넘게 다시 해 본다

// 아직 만들지 않은 것(M4, M5)
const notYet = async () => {
  throw new ApiError("unavailable", "not_yet");
};

function within<T>(p: Promise<T>): Promise<T> {
  return new Promise((ok, no) => {
    const t = setTimeout(() => no(new ApiError("unavailable")), AUTH_WAIT);
    p.then(ok, () => no(new ApiError("unavailable"))).finally(() => clearTimeout(t));
  });
}

function signInError(e: AuthError): ApiError {
  if (e.status === 429) return new ApiError("rate_limited");
  const wrong = ["validation_failed", "email_address_invalid", "otp_expired"].includes(String(e.code));
  return new ApiError(wrong ? "invalid_request" : "unavailable");
}

export function serverApi(): GameApi {
  const auth = new GoTrueClient({
    url: `${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1`,
    headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "" },
    storageKey: "dcp.auth",
    flowType: "pkce",
  });
  let returned = false;

  // 만들 때 주소의 ?code=를 세션으로 바꾼다(구글에서 돌아온 때). 실패는 한 번만 알리고 주소에서 지운다
  async function back() {
    if (returned) return;
    const { error } = await within(auth.initialize());
    returned = true;
    if (!error) return;
    window.history.replaceState(null, "", window.location.pathname);
    throw new ApiError("unavailable");
  }

  async function token(): Promise<string | null> {
    const { data, error } = await within(auth.getSession());
    if (error && isAuthRetryableFetchError(error)) throw new ApiError("unavailable");
    return data.session?.access_token ?? null;
  }

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const t = await token();
    if (t === null) throw new ApiError("unauthenticated");
    return request(method, path, body, t);
  }

  async function request<T>(method: string, path: string, body?: unknown, token?: string): Promise<T> {
    const r = await fetch(`/api${path}`, {
      method,
      headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body !== undefined && { "content-type": "application/json" }) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(WAIT),
    }).catch(() => null);
    if (r?.status === 204) return undefined as T;
    const json = await r?.json().catch(() => null);
    if (r?.ok && json !== null) return json;
    if (json?.code === "unauthenticated") void forget().catch(() => {});
    if (typeof json?.code === "string") throw new ApiError(json.code, json.detail);
    throw new ApiError(r?.status === 429 ? "rate_limited" : "unavailable");
  }

  const forget = () => within(auth.signOut({ scope: "local" })); // 저장된 세션을 먼저 지운다. 서버에 닿지 못해도 로그아웃이다

  async function session(): Promise<Session | null> {
    await back();
    if ((await token()) === null) return null;
    try {
      return await call<Session>("GET", "/me");
    } catch (e) {
      if (e instanceof ApiError && e.code === "unauthenticated") return null; // 다른 탭에서 탈퇴한 때 등
      throw e;
    }
  }

  return {
    session,
    async signIn(req) {
      if (req.method === "link") {
        const { error } = await within(auth.verifyOtp({ token_hash: req.token, type: "email" }));
        if (error) throw signInError(error);
        const me = await session();
        if (!me) throw new ApiError("unauthenticated");
        return { status: "signed_in", session: me };
      }
      const { error } = await within<{ error: AuthError | null }>(
        req.method === "google"
          ? auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${window.location.origin}/lobby` } })
          : auth.signInWithOtp({ email: req.email, options: { emailRedirectTo: `${window.location.origin}/lobby` } }),
      );
      if (error) throw signInError(error);
      return { status: "pending" };
    },
    signOut: async () => void (await forget()),
    async withdraw() {
      await call("DELETE", "/me");
      await forget().catch(() => {});
    },
    setDisplayName: (displayName) => call("PUT", "/me/name", { displayName }),
    savedLoadouts: () => call<SavedLoadout[]>("GET", "/loadouts"),
    saveLoadout: (req) => call("POST", "/loadouts", req),
    myRecord: () => call<MyRecord>("GET", "/me/record"),
    // 로그인했어도 토큰 없이 묻는다: CDN은 Authorization이 있는 요청의 답을 두지 않는다
    leaderboard: (board, season) => request("GET", `/leaderboard?${new URLSearchParams({ board, ...(season && { season }) })}`),
    deleteLoadout: (id) => call("DELETE", `/loadouts/${encodeURIComponent(id)}`),

    catalog: async () => (await ready(), coreData().catalog),
    maps: async () => (await ready(), coreData().maps.map(({ id, name, subtitle }) => ({ id, name, subtitle }))),
    map: async (id) => {
      await ready();
      const m = coreData().maps.find((x) => x.id === id);
      if (!m) throw new ApiError("invalid_request");
      return m;
    },
    aiModels: async () => [],
    onNotify(channel, cb) {
      if (channel.kind !== "session") return () => {};
      const { data } = auth.onAuthStateChange((event) => event === "SIGNED_OUT" && cb());
      return () => data.subscription.unsubscribe();
    },

    ...serverMatch(call),

    keyStatus: notYet,
    putKey: notYet,
    deleteKey: notYet,
    createRoom: notYet,
    joinRoom: notYet,
    room: notYet,
    openRooms: notYet,
    setReady: notYet,
    leaveRoom: notYet,
    enterQueue: notYet,
    leaveQueue: notYet,
    queueStatus: notYet,
  };
}
