import type { RunAlert } from "../contracts/advice.js";
import type { IsoDateTime } from "../contracts/common.js";
import type { RunHistory } from "./run-log.js";

/** Kratší pauza je přepínání akcí. */
const MIN_IDLE_MS = 60_000;
/** Kdy před koncem zásob se ozvat. */
const ENDING_MS = 10 * 60_000;

/** Akce skončila, nebo jí brzy dojdou zásoby. */
export function alertFor(
  { open, idleSince }: RunHistory,
  savedAt: IsoDateTime,
  remainingMs: number | null,
): RunAlert | null {
  if (idleSince) {
    const isLong = Date.parse(savedAt) - Date.parse(idleSince) >= MIN_IDLE_MS;
    if (!isLong) return null;
    return { kind: "stopped", name: open?.name ?? null, since: idleSince, remainingMs: null };
  }
  if (!open || remainingMs === null || remainingMs >= ENDING_MS) return null;
  return { kind: "ending", name: open.name, since: open.from, remainingMs };
}
