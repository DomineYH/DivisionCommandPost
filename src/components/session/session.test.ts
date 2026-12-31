import { expect, test } from "vitest";
import type { GameApi, Session } from "@/api";
import { accessFor, routes } from "@/routes";
import { gate, sessionActions, type SessionState } from "@/components/session/session";

const named: Session = { userId: "u1" as never, displayName: "칠곡의밤" };
const unnamed: Session = { userId: "u1" as never, displayName: null };

test.each([
  ["public", { status: "loading" }, "content"],
  ["public", { status: "signedOut" }, "content"],
  ["public", { status: "signedIn", session: named }, "content"],
  ["public", { status: "signedIn", session: unnamed }, "nameStep"],
  ["public", { status: "error" }, "content"],
  ["signedIn", { status: "loading" }, "wait"],
  ["signedIn", { status: "signedOut" }, "signIn"],
  ["signedIn", { status: "signedIn", session: named }, "content"],
  ["signedIn", { status: "signedIn", session: unnamed }, "nameStep"],
  ["signedIn", { status: "error" }, "retry"],
] as const)("gate(%s, %o) is %s", (access, state, expected) => {
  expect(gate(access, state)).toBe(expected);
});

test("only the first screen, leaderboard, unit codex and the e-mail link are public; unlisted paths need sign-in", () => {
  expect(routes.filter((r) => accessFor(r.path) === "public").map((r) => r.path)).toEqual(["/", "/leaderboard", "/units", "/auth/confirm"]);
  expect(accessFor("/no-such-screen")).toBe("signedIn");
  expect(accessFor("/settings/extra")).toBe("signedIn");
});

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

function harness(api: Partial<GameApi>) {
  const states: SessionState[] = [];
  const actions = sessionActions(() => api as GameApi, (s) => states.push(s));
  return { actions, last: () => states.at(-1) };
}

test("a session() read that finishes after sign-out does not sign the user back in", async () => {
  const slow = deferred<Session | null>();
  const { actions, last } = harness({ session: () => slow.promise, signOut: async () => {} });
  const startup = actions.confirm();
  await actions.signOut();
  expect(last()).toEqual({ status: "signedOut" });
  slow.resolve(named);
  await startup;
  expect(last()).toEqual({ status: "signedOut" });
});

test("a display-name save that finishes after sign-out does not sign the user back in", async () => {
  const slow = deferred<Session>();
  const { actions, last } = harness({ setDisplayName: () => slow.promise, signOut: async () => {} });
  const save = actions.setDisplayName("칠곡의밤");
  await actions.signOut();
  slow.resolve(named);
  await save;
  expect(last()).toEqual({ status: "signedOut" });
});

test("confirm() reports false and stays signed out while the email link is not confirmed yet", async () => {
  const { actions, last } = harness({ session: async () => null });
  expect(await actions.confirm()).toBe(false);
  expect(last()).toEqual({ status: "signedOut" });
});

test("sign-in: signed_in sets the session, pending leaves the state alone", async () => {
  const google = harness({ signIn: async () => ({ status: "signed_in", session: unnamed }) });
  expect(await google.actions.signIn({ method: "google" })).toBe("signed_in");
  expect(google.last()).toEqual({ status: "signedIn", session: unnamed });

  const email = harness({ signIn: async () => ({ status: "pending" }) });
  expect(await email.actions.signIn({ method: "email", email: "a@b.c" })).toBe("pending");
  expect(email.last()).toBeUndefined();
});

test("a failed start-up read ends in a retryable error state instead of loading forever", async () => {
  let fail = true;
  const { actions, last } = harness({ session: async () => (fail ? Promise.reject(new Error("offline")) : named) });
  await actions.load();
  expect(last()).toEqual({ status: "error" });
  fail = false;
  await actions.load();
  expect(last()).toEqual({ status: "signedIn", session: named });
});

test("a failed sign-out rejects and leaves the session as it was", async () => {
  const { actions, last } = harness({ session: async () => named, signOut: () => Promise.reject(new Error("offline")) });
  await actions.load();
  await expect(actions.signOut()).rejects.toThrow();
  expect(last()).toEqual({ status: "signedIn", session: named });
});

test("withdrawing signs out; a failed one leaves the session as it was", async () => {
  let fail = true;
  const { actions, last } = harness({ session: async () => named, withdraw: async () => (fail ? Promise.reject(new Error("offline")) : undefined) });
  await actions.load();
  await expect(actions.withdraw()).rejects.toThrow();
  expect(last()).toEqual({ status: "signedIn", session: named });
  fail = false;
  await actions.withdraw();
  expect(last()).toEqual({ status: "signedOut" });
});
