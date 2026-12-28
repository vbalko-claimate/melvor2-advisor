import { brotliDecompressSync, constants } from "node:zlib";
import { BinaryReadError, BinaryReader } from "../binary/binary-reader.js";
import type { ActiveComponent, RawEntity, RawSave, SaveReadResult } from "../contracts/save.js";

export const KNOWN_SAVE_VERSIONS: ReadonlySet<number> = new Set([33, 34]);

/** Skutečné savy mají po rozbalení kolem 2 MB. Limit chrání před poškozeným vstupem. */
const MAX_UNPACKED_BYTES = 64 * 1024 * 1024;

const TICKS_PER_MS = 10_000n;
const UNIX_EPOCH_TICKS = 621_355_968_000_000_000n;
const TICKS_MASK = 0x3fff_ffff_ffff_ffffn;

/** Rozbalí a rozebere celý soubor savu. */
export function parseSaveFile(file: Uint8Array): SaveReadResult {
  let unpacked: Uint8Array;
  try {
    unpacked = brotliDecompressSync(file, {
      // Hra stream neukončuje, výchozí nastavení by proto skončilo chybou.
      finishFlush: constants.BROTLI_OPERATION_FLUSH,
      maxOutputLength: MAX_UNPACKED_BYTES,
    });
  } catch {
    return failure("DECOMPRESS_FAILED", "Save se nepodařilo rozbalit.");
  }

  try {
    const save = parseRawSave(unpacked);
    return {
      ok: true,
      save,
      diagnostics: KNOWN_SAVE_VERSIONS.has(save.version)
        ? []
        : [
            {
              severity: "warning",
              code: "UNKNOWN_SAVE_VERSION",
              path: "save",
              message: `Verze savu ${save.version} není ověřená.`,
            },
          ],
    };
  } catch (error) {
    if (error instanceof BinaryReadError) return failure("INVALID_STRUCTURE", error.message);
    throw error;
  }
}

/** Rozebere už rozbalený save. Při chybné struktuře vyhodí `BinaryReadError`. */
export function parseRawSave(bytes: Uint8Array): RawSave {
  const reader = new BinaryReader(bytes);
  const version = reader.int32();
  const characterId = formatGuid(reader.bytes(16));
  const characterName = reader.string();
  reader.string(); // Význam neznámý, ve všech vzorcích stejný text.
  const savedAt = decodeDateTime(reader.uint64());
  const activityName = reader.string();
  reader.string(); // Ikona aktivity.
  const actionName = reader.string();
  reader.string(); // Ikona akce.
  const totalLevel = reader.int32();
  reader.bytes(17); // GP a Slayer Coins jsou i v peněžence, poslední bajt je neznámý.

  const entities = new Map<string, RawEntity>();
  const entityCount = reader.count();
  for (let index = 0; index < entityCount; index++) {
    const name = reader.string();
    entities.set(name, parseEntity(new BinaryReader(reader.bytes(reader.count()))));
  }

  const trailer = reader.rest();
  return {
    version,
    header: { characterId, characterName, savedAt, activityName, actionName, totalLevel },
    entities,
    active: parseActive(trailer),
    trailer,
  };
}

function parseEntity(reader: BinaryReader): RawEntity {
  const components = new Map<string, Uint8Array>();
  const count = reader.count();
  for (let index = 0; index < count; index++) {
    const name = reader.string();
    components.set(name, reader.bytes(reader.count()));
  }
  return { components, tail: reader.rest() };
}

/** Trailer není nutný pro stav postavy, jeho chyba proto čtení nezastaví. */
function parseActive(trailer: Uint8Array): ActiveComponent | null {
  try {
    const reader = new BinaryReader(trailer);
    if (reader.int32() !== 1) return null;
    return { entity: reader.string(), component: reader.string() };
  } catch (error) {
    if (error instanceof BinaryReadError) return null;
    throw error;
  }
}

/** .NET ukládá první tři části GUID jako little-endian. */
function formatGuid(bytes: Uint8Array): string {
  const hex = (...indexes: number[]) =>
    indexes.map((index) => (bytes[index] ?? 0).toString(16).padStart(2, "0")).join("");
  return [hex(3, 2, 1, 0), hex(5, 4), hex(7, 6), hex(8, 9), hex(10, 11, 12, 13, 14, 15)].join("-");
}

/** .NET `DateTime.ToBinary`: dva horní bity jsou druh času, zbytek jsou ticky v UTC. */
function decodeDateTime(raw: bigint): string {
  const date = new Date(Number(((raw & TICKS_MASK) - UNIX_EPOCH_TICKS) / TICKS_PER_MS));
  if (Number.isNaN(date.getTime())) throw new BinaryReadError("Neplatný čas uložení.");
  return date.toISOString();
}

function failure(code: "DECOMPRESS_FAILED" | "INVALID_STRUCTURE", message: string): SaveReadResult {
  return { ok: false, error: { code, message, retryable: true } };
}
