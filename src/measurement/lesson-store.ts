import { readJson, writeJson } from "./json-file.js";
import { type Lesson, MODEL_VERSION } from "./learning.js";

interface Memory {
  model: number;
  /** Otisk herních dat, se kterými zkušenosti vznikly. */
  gameData: string;
  characters: Record<string, Lesson[]>;
}

/** Kam si server ukládá zkušenosti z měření. */
export interface LessonStore {
  load(gameData: string): Promise<Map<string, Lesson[]>>;
  save(gameData: string, characters: ReadonlyMap<string, Lesson[]>): Promise<void>;
}

/** Soubor mimo složku hry. Po aktualizaci hry nebo změně vzorců se začíná znovu. */
export function fileLessonStore(path: string): LessonStore {
  return {
    async load(gameData) {
      const memory = parse(await readJson(path));
      if (memory?.model !== MODEL_VERSION || memory.gameData !== gameData) return new Map();
      return new Map(Object.entries(memory.characters));
    },
    async save(gameData, characters) {
      const memory: Memory = {
        model: MODEL_VERSION,
        gameData,
        characters: Object.fromEntries(characters),
      };
      await writeJson(path, memory);
    },
  };
}

function parse(stored: unknown): Memory | null {
  const value = stored as Partial<Memory> | null;
  if (!value || typeof value.characters !== "object" || !value.characters) return null;
  const valid = Object.values(value.characters).every(
    (lessons) => Array.isArray(lessons) && lessons.every(isLesson),
  );
  return valid ? (value as Memory) : null;
}

function isLesson(value: unknown): value is Lesson {
  if (typeof value !== "object" || value === null) return false;
  const { skill, recipe, measuredXp, expectedXp, completions } = value as Record<string, unknown>;
  const ids = [skill, recipe].every((id) => typeof id === "string");
  const numbers = [measuredXp, expectedXp, completions];
  return ids && numbers.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);
}
