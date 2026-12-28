import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import type { SaveReadResult } from "../contracts/save.js";
import { parseSaveFile } from "./parse-save.js";

export interface ReadSaveOptions {
  attempts?: number;
  retryDelayMs?: number;
}

/** Přečte save. Rozepsaný soubor zkusí po chvíli znovu. */
export async function readSave(
  path: string,
  { attempts = 4, retryDelayMs = 250 }: ReadSaveOptions = {},
): Promise<SaveReadResult> {
  for (let attempt = 1; ; attempt++) {
    const result = await readOnce(path);
    if (result.ok || !result.error.retryable || attempt >= attempts) return result;
    await delay(retryDelayMs);
  }
}

async function readOnce(path: string): Promise<SaveReadResult> {
  let file: Uint8Array;
  try {
    file = await readFile(path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      // Hra může soubor při ukládání na okamžik vyměnit.
      const message = "Soubor se savem neexistuje.";
      return { ok: false, error: { code: "NOT_FOUND", message, retryable: true } };
    }
    if (code === "EACCES" || code === "EPERM") {
      const message = "K souboru se savem chybí oprávnění.";
      return { ok: false, error: { code: "ACCESS_DENIED", message, retryable: false } };
    }
    throw error;
  }
  return parseSaveFile(file);
}
