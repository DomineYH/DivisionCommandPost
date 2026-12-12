import { expect, test } from "vitest";
import { ApiError, type ApiErrorCode } from "@/api";
import { authLost, errorText } from "@/components/account/errors";
import { ko } from "@/messages/ko";

const ALL: Record<ApiErrorCode, true> = {
  unauthenticated: true, forbidden: true, invalid_request: true, rate_limited: true, unavailable: true,
  room_not_found: true, room_full: true, room_closed: true, match_not_found: true, match_ended: true,
  wrong_phase: true, not_your_turn: true, invalid_loadout: true, invalid_deploy: true,
  external_ai_not_allowed: true, key_missing: true, name_taken: true, name_invalid: true, replay_not_ready: true,
};

test("a code the form knows gets the form's text; every other error gets the common text, never the raw code or message", () => {
  const known = { name_taken: "이미 쓰는 이름이다." };
  expect(errorText(new ApiError("name_taken", "detail-x"), known)).toBe("이미 쓰는 이름이다.");
  for (const code of Object.keys(ALL) as ApiErrorCode[]) {
    if (code === "name_taken") continue;
    const text = errorText(new ApiError(code, "detail-x"), known);
    expect(text).toBe(ko.account.errorGeneric);
  }
  expect(errorText(new Error("boom"), known)).toBe(ko.account.errorGeneric);
  expect(errorText("boom", known)).toBe(ko.account.errorGeneric);
});

// 12: 키 요청이 로그인 끊김으로 실패하면 세션을 다시 읽는다(그 판정만)
test("only an unauthenticated error means the session was lost", () => {
  for (const code of Object.keys(ALL) as ApiErrorCode[]) expect(authLost(new ApiError(code)), code).toBe(code === "unauthenticated");
  expect(authLost(new Error("unauthenticated"))).toBe(false);
});
