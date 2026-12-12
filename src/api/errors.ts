import type { ApiErrorCode } from "@/api/types";

export class ApiError extends Error {
  constructor(
    readonly code: ApiErrorCode,
    readonly detail?: string,
  ) {
    super(code);
    this.name = "ApiError";
  }
}
