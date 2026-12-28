import type { Diagnostic, IsoDateTime } from "./common.js";

/** Surový save po rozbalení. Zná strukturu, ne význam dat. */
export interface RawSave {
  version: number;
  header: RawSaveHeader;
  entities: ReadonlyMap<string, RawEntity>;
  /** Běžící komponenta z traileru. Null, pokud nic neběží nebo se nepodařila určit. */
  active: ActiveComponent | null;
  /** Data za poslední entitou, rozluštěná jen částečně. */
  trailer: Uint8Array;
}

export interface RawSaveHeader {
  /** GUID v podobě použité v názvu souboru. */
  characterId: string;
  characterName: string;
  savedAt: IsoDateTime;
  /** Zobrazovaný název aktivity, např. `Mining`. */
  activityName: string;
  /** Zobrazovaný název akce, např. `Gold Ore`. */
  actionName: string;
  totalLevel: number;
}

export interface ActiveComponent {
  entity: string;
  component: string;
}

export interface RawEntity {
  /** Délka 0 je platná: hra hodnoty dopočítává za běhu. */
  components: ReadonlyMap<string, Uint8Array>;
  /** Bajty za poslední komponentou, např. jeden bajt u skillů. */
  tail: Uint8Array;
}

export type SaveReadResult =
  { ok: true; save: RawSave; diagnostics: Diagnostic[] } | { ok: false; error: SaveReadError };

export interface SaveReadError {
  code: "NOT_FOUND" | "ACCESS_DENIED" | "DECOMPRESS_FAILED" | "INVALID_STRUCTURE";
  message: string;
  /** True, pokud mohl být soubor jen rozepsaný a má smysl čtení opakovat. */
  retryable: boolean;
}
