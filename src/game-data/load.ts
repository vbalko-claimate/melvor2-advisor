import { stat } from "node:fs/promises";
import { BinaryReadError } from "../binary/binary-reader.js";
import type { GameDataResult } from "../contracts/game-data.js";
import { normalizeGameData } from "./normalize.js";
import { PckError, readPckFile } from "./pck.js";
import { SourceShapeError } from "./source.js";

const DATA_FILE = "Data/Packages/MelvorBase.json";

/** Drží herní data v paměti a znovu je načte, až když se změní balík hry. */
export class GameDataLoader {
  readonly #path: string;
  #cached: { fingerprint: string; result: Promise<GameDataResult> } | null = null;

  constructor(path: string) {
    this.#path = path;
  }

  async load(): Promise<GameDataResult> {
    let fingerprint: string;
    try {
      const { size, mtimeMs } = await stat(this.#path);
      fingerprint = `${size}-${mtimeMs}`;
    } catch (error) {
      return fileFailure(error);
    }
    if (this.#cached?.fingerprint !== fingerprint) {
      this.#cached = { fingerprint, result: loadGameData(this.#path, fingerprint) };
    }
    const cached = this.#cached;
    const result = await cached.result;
    // Chyba může být dočasná, třeba během aktualizace hry.
    if (!result.ok && this.#cached === cached) this.#cached = null;
    return result;
  }
}

async function loadGameData(path: string, fingerprint: string): Promise<GameDataResult> {
  try {
    const text = (await readPckFile(path, DATA_FILE)).toString("utf8").replace(/^\uFEFF/, "");
    return { ok: true, data: normalizeGameData(JSON.parse(text), fingerprint) };
  } catch (error) {
    if (error instanceof PckError || error instanceof BinaryReadError) {
      return { ok: false, error: { code: "UNSUPPORTED_PACKAGE", message: error.message } };
    }
    if (error instanceof SourceShapeError || error instanceof SyntaxError) {
      const message = "Herní data mají neznámý tvar.";
      return { ok: false, error: { code: "INVALID_DATA", message } };
    }
    return fileFailure(error);
  }
}

function fileFailure(error: unknown): GameDataResult {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOENT") {
    return { ok: false, error: { code: "NOT_FOUND", message: "Datový balík hry neexistuje." } };
  }
  if (code === "EACCES" || code === "EPERM") {
    const message = "K datovému balíku hry chybí oprávnění.";
    return { ok: false, error: { code: "ACCESS_DENIED", message } };
  }
  throw error;
}
