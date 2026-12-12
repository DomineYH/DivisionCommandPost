import { ApiError } from "@/api";
import { ko } from "@/messages/ko";

// 서버 거부는 코드(편성 거부는 그 사유)에 맞춘 고정 문구로만 그린다
export function armyError(e: unknown): string {
  const t = ko.army.errors;
  if (!(e instanceof ApiError)) return t.generic;
  const key = e.code === "invalid_loadout" ? e.detail : e.code;
  return key && key in t ? t[key as keyof typeof t] : t.generic;
}
