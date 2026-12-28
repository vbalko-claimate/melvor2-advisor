import { readJson, writeJson } from "./json-file.js";
import type { RunHistory } from "./run-log.js";

/** Zvedne se při každé změně tvaru. Starší záznamy se pak nenačtou. */
const VERSION = 1;

export interface RunStore {
  load(): Promise<Map<string, RunHistory>>;
  save(characters: ReadonlyMap<string, RunHistory>): Promise<void>;
}

/** Soubor mimo složku hry. */
export function fileRunStore(path: string): RunStore {
  return {
    async load() {
      const stored = await readJson(path);
      if (!isRecord(stored) || stored.version !== VERSION || !isRecord(stored.characters)) {
        return new Map();
      }
      const valid = Object.entries(stored.characters).filter(
        (entry): entry is [string, RunHistory] => isHistory(entry[1]),
      );
      return new Map(valid);
    },
    save: (characters) =>
      writeJson(path, { version: VERSION, characters: Object.fromEntries(characters) }),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function isHistory(value: unknown): boolean {
  if (!isRecord(value) || !Array.isArray(value.closed)) return false;
  const { open, last, closed } = value;
  const isSnapshot =
    isRecord(last) && [last.times, last.experience, last.equipment].every(isRecord);
  return (last === null || isSnapshot) && (open === null || isRun(open)) && closed.every(isRun);
}

function isRun(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.gained)) return false;
  const { entity, name, from, to, ranMs, otherMs, estimate } = value;
  return (
    [entity, name, from, to].every((entry) => typeof entry === "string") &&
    [ranMs, otherMs].every((entry) => typeof entry === "number") &&
    (estimate === null || (isRecord(estimate) && Array.isArray(estimate.perHour)))
  );
}
