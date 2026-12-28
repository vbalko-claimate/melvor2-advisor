import type { ApiErrorCode, ApiResponse, ApiRoutes } from "../contracts/api.js";

type GetRoute = Extract<keyof ApiRoutes, `GET ${string}`>;
type PathOf<R extends GetRoute> = R extends `GET ${infer Path}` ? Path : never;

export interface ApiFailure {
  code: ApiErrorCode | "OFFLINE";
  message: string;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: ApiFailure };

export async function get<R extends GetRoute>(
  path: PathOf<R>,
  parameters: Record<string, string> = {},
): Promise<ApiResult<ApiRoutes[R]>> {
  try {
    const query = new URLSearchParams(parameters);
    const response = await fetch(`${path}?${query}`);
    return (await response.json()) as ApiResponse<ApiRoutes[R]>;
  } catch {
    return { ok: false, error: { code: "OFFLINE", message: "Server rádce neodpovídá." } };
  }
}
