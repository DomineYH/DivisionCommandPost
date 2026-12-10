import { ApiError, type ApiErrorCode } from "@/api";
import { ko } from "@/messages/ko";

// 화면에는 오류 코드에 맞춘 고정 문구만 그린다. error.message·detail은 그리지 않는다
export function errorText(e: unknown, known: Partial<Record<ApiErrorCode, string>>): string {
  return (e instanceof ApiError && known[e.code]) || ko.account.errorGeneric;
}
