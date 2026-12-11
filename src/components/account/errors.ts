import { ApiError, type ApiErrorCode } from "@/api";
import { ko } from "@/messages/ko";

// 화면에는 오류 코드에 맞춘 고정 문구만 그린다. error.message·detail은 그리지 않는다
export function errorText(e: unknown, known: Partial<Record<ApiErrorCode, string>>): string {
  return (e instanceof ApiError && known[e.code]) || ko.account.errorGeneric;
}

// 요청이 로그인 끊김으로 실패했다: 화면은 세션을 다시 읽어 로그인 화면으로 돌아간다
export const authLost = (e: unknown) => e instanceof ApiError && e.code === "unauthenticated";
