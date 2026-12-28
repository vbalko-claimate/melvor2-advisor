/** ID herního objektu včetně jmenného prostoru, např. `MelvorBase:OakLog`. */
export type GameId = `${string}:${string}`;

/** Čas v ISO 8601, UTC. */
export type IsoDateTime = string;

export type DurationMs = number;

/** Míra důvěry ve výpočet. `verified` smí nastavit jen porovnání s měřením nebo kontrolní sadou. */
export type Confidence = "verified" | "estimate" | "unsupported";

export interface Quantity {
  id: GameId;
  quantity: number;
}

export interface Diagnostic {
  severity: "info" | "warning" | "error";
  code:
    | "UNKNOWN_SAVE_VERSION"
    | "COMPONENT_MISSING"
    | "COMPONENT_DECODE_FAILED"
    | "COMPONENT_NOT_FULLY_READ"
    | "UNKNOWN_GAME_ID"
    | "INVALID_GAME_OBJECT"
    | "UNSUPPORTED_REQUIREMENT"
    | "UNSUPPORTED_MODIFIER";
  /** Místo problému, např. `MelvorBase:Bank/Inventory`. Nikdy neobsahuje osobní údaje. */
  path: string;
  message: string;
}
