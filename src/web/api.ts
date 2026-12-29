import type { ApiErrorCode, ApiResponse, ApiRoutes } from "../contracts/api.js";
import { track } from "./pending.js";

type GetRoute = Extract<keyof ApiRoutes, `GET ${string}`>;
type PostRoute = Extract<keyof ApiRoutes, `POST ${string}`>;
type PathOf<R extends keyof ApiRoutes> = R extends `${string} ${infer Path}` ? Path : never;
type Parameters = Record<string, string | readonly string[]>;

export interface ApiFailure {
  code: ApiErrorCode | "OFFLINE";
  message: string;
}

export type ApiResult<T> =
  { ok: true; data: T; stateSavedAt: string | null } | { ok: false; error: ApiFailure };

/** Pravidelné dotazy na pozadí. Kvůli nim stránka nehlásí, že počítá. */
const QUIET: ReadonlySet<string> = new Set(["/api/automation", "/api/progress"]);

export const get = <R extends GetRoute>(
  path: PathOf<R>,
  parameters: Parameters = {},
  signal?: AbortSignal,
) => {
  const work = send<R>(path, parameters, signal ? { signal } : {});
  return QUIET.has(path) ? work : track(work);
};

export const post = <R extends PostRoute>(
  path: PathOf<R>,
  parameters: Parameters,
  body: unknown,
  signal?: AbortSignal,
) =>
  track(
    send<R>(path, parameters, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      ...(signal && { signal }),
    }),
  );

async function send<R extends keyof ApiRoutes>(
  path: string,
  parameters: Parameters,
  options: RequestInit,
): Promise<ApiResult<ApiRoutes[R]>> {
  try {
    const query = new URLSearchParams(
      Object.entries(parameters).flatMap(([name, value]) => [value].flat().map((v) => [name, v])),
    );
    const response = await fetch(`${path}?${query}`, options);
    return (await response.json()) as ApiResponse<ApiRoutes[R]>;
  } catch {
    return { ok: false, error: { code: "OFFLINE", message: "Server rádce neodpovídá." } };
  }
}
