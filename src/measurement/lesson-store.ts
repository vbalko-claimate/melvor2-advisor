import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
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
      const memory = parse(await readText(path));
      if (memory?.model !== MODEL_VERSION || memory.gameData !== gameData) return new Map();
      return new Map(Object.entries(memory.characters));
    },
    async save(gameData, characters) {
      const memory: Memory = {
        model: MODEL_VERSION,
        gameData,
        characters: Object.fromEntries(characters),
      };
      await mkdir(dirname(path), { recursive: true });
      // Přejmenování je nedělitelné, takže pád uprostřed zápisu soubor nepoškodí.
      await writeFile(`${path}.tmp`, JSON.stringify(memory), "utf8");
      await rename(`${path}.tmp`, path);
    },
  };
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Poškozený soubor je jako žádný. */
function parse(text: string | null): Memory | null {
  try {
    const value = JSON.parse(text ?? "null") as Partial<Memory> | null;
    if (!value || typeof value.characters !== "object" || !value.characters) return null;
    const valid = Object.values(value.characters).every(
      (lessons) => Array.isArray(lessons) && lessons.every(isLesson),
    );
    return valid ? (value as Memory) : null;
  } catch {
    return null;
  }
}

function isLesson(value: unknown): value is Lesson {
  if (typeof value !== "object" || value === null) return false;
  const { skill, recipe, measuredXp, expectedXp, completions } = value as Record<string, unknown>;
  const ids = [skill, recipe].every((id) => typeof id === "string");
  const numbers = [measuredXp, expectedXp, completions];
  return ids && numbers.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);
}
