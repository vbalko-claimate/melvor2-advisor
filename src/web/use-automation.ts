import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { AutomationStatus, LaunchRequest, WatchRequest } from "../contracts/automation.js";
import { type ApiFailure, type ApiResult, get, post } from "./api.js";

const POLL_MS = 3_000;

export interface Automation {
  status: AutomationStatus;
  watch(request: WatchRequest): Promise<ApiFailure | null>;
  launch(request: LaunchRequest): Promise<ApiFailure | null>;
  stop(): Promise<ApiFailure | null>;
}

/** Null, když k rádci není připojený místní doplněk. */
export const AutomationContext = createContext<Automation | null>(null);
export const useAutomation = (): Automation | null => useContext(AutomationContext);

/** Sleduje doplněk. Bez něj se zeptá jen jednou, připojuje se při startu serveru. */
export function useAutomationSource(characterId: string | null): Automation | null {
  const [status, setStatus] = useState<AutomationStatus | null>(null);

  useEffect(() => {
    let active = true;
    let timer = 0;
    const load = async () => {
      const result = await get<"GET /api/automation">("/api/automation");
      if (!active) return;
      if (result.ok) setStatus(result.data);
      if (!result.ok || result.data) timer = window.setTimeout(load, POLL_MS);
    };
    load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  const settle = useCallback((result: ApiResult<AutomationStatus>): ApiFailure | null => {
    if (!result.ok) return result.error;
    setStatus(result.data);
    return null;
  }, []);

  if (!status || !characterId) return null;
  const character = { character: characterId };
  return {
    status,
    watch: async (request) =>
      settle(await post<"POST /api/automation/watch">("/api/automation/watch", character, request)),
    launch: async (request) =>
      settle(
        await post<"POST /api/automation/launch">("/api/automation/launch", character, request),
      ),
    stop: async () =>
      settle(await post<"POST /api/automation/stop">("/api/automation/stop", character, null)),
  };
}
