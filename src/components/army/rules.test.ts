import { expect, test } from "vitest";
import { ApiError } from "@/api";
import { armyError } from "@/components/army/rules";
import { ko } from "@/messages/ko";

const t = ko.army.errors;

test("a refused loadout shows the refusal's reason; other refusals show their code's text", () => {
  expect(armyError(new ApiError("invalid_loadout", "credit_exceeded"))).toBe(t.credit_exceeded);
  expect(armyError(new ApiError("invalid_loadout", "cap_exceeded"))).toBe(t.cap_exceeded);
  expect(armyError(new ApiError("invalid_loadout", "league_fixed"))).toBe(t.league_fixed);
  expect(armyError(new ApiError("external_ai_not_allowed"))).toBe(t.external_ai_not_allowed);
  expect(armyError(new ApiError("wrong_phase"))).toBe(t.wrong_phase);
});

test("unknown reasons and non-API errors fall back to the generic text", () => {
  expect(armyError(new ApiError("invalid_loadout", "something_new"))).toBe(t.generic);
  expect(armyError(new ApiError("invalid_loadout"))).toBe(t.generic);
  expect(armyError(new ApiError("rate_limited"))).toBe(t.generic);
  expect(armyError(new Error("credit_exceeded"))).toBe(t.generic);
});
