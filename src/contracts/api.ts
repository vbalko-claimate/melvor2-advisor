import type {
  EnemyAdvice,
  GearAdvice,
  GoalPlan,
  Measurement,
  NextStep,
  SkillAdvice,
  UpgradeAdvice,
} from "./advice.js";
import type { GameId, IsoDateTime, Quantity } from "./common.js";
import type { GameState } from "./game-state.js";

export type ApiErrorCode =
  | "GAME_NOT_FOUND"
  | "SAVE_NOT_FOUND"
  | "STATE_NOT_READY"
  | "INVALID_REQUEST"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "UNKNOWN_ID"
  | "UNSUPPORTED"
  | "INTERNAL";

export type ApiResponse<T> =
  | { ok: true; data: T; stateSavedAt: IsoDateTime | null }
  | { ok: false; error: { code: ApiErrorCode; message: string } };

export interface CharacterSummary {
  characterId: string;
  characterName: string;
  savedAt: IsoDateTime;
}

/** Co UI potřebuje vědět o předmětu, aby ho mohlo zobrazit. */
export interface ItemSummary {
  name: string;
  sellPrice: Quantity | null;
}

/** Typ `data` pro každý endpoint. */
export interface ApiRoutes {
  "GET /api/characters": CharacterSummary[];
  "GET /api/state": GameState;
  "GET /api/items": Record<GameId, ItemSummary>;
  "GET /api/advice/next": NextStep[];
  /** Skilly, pro které `GET /api/advice/skill` umí poradit. */
  "GET /api/advice/skills": GameId[];
  "GET /api/advice/skill": SkillAdvice;
  "GET /api/advice/gear": GearAdvice[];
  "GET /api/advice/upgrades": UpgradeAdvice[];
  "GET /api/advice/enemies": EnemyAdvice[];
  "GET /api/measurements": Measurement[];
  "POST /api/goals/plan": GoalPlan;
}

/** Zprávy z `GET /api/events` (Server-Sent Events). */
export type ServerEvent =
  | { type: "state-changed"; savedAt: IsoDateTime }
  | { type: "state-stale"; savedAt: IsoDateTime; reason: string };
