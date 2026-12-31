import type {
  Chore,
  EnemyReport,
  GearCheck,
  GoalPlan,
  Measurement,
  NextAdvice,
  PassiveAdvice,
  RunAlert,
  RunCheck,
  SkillAdvice,
  SkillCoverage,
  UnattendedAdvice,
  UpgradeReport,
} from "./advice.js";
import type { AutomationStatus } from "./automation.js";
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
  /** Druh vybavení. Null u věcí, které se neoblékají. */
  slot: GameId | null;
  /** Kolik HP vyléčí v boji. Null u věcí, které se nejedí. */
  healing: number | null;
}

/** Nepřítel, kterého jde vybrat na obrazovce vybavení. */
export interface EnemySummary {
  id: GameId;
  name: string;
  /** Null u nepřátel, kteří jsou jen v dungeonu. */
  area: string | null;
  /** Co z něj padá. */
  drops: GameId[];
}

/** Dungeony a nedokončené questy, které jde zvolit jako cíl. */
export interface GoalOptions {
  dungeons: { id: GameId; name: string }[];
  quests: { id: GameId; name: string }[];
}

/** Typ `data` pro každý endpoint. */
export interface ApiRoutes {
  "GET /api/characters": CharacterSummary[];
  "GET /api/state": GameState;
  "GET /api/items": Record<GameId, ItemSummary>;
  "GET /api/enemies": EnemySummary[];
  "GET /api/advice/next": NextAdvice;
  "GET /api/advice/unattended": UnattendedAdvice;
  "GET /api/advice/skills": SkillCoverage;
  "GET /api/advice/skill": SkillAdvice;
  "GET /api/advice/passive": PassiveAdvice & { tips: Chore[] };
  "GET /api/advice/gear": GearCheck;
  "GET /api/advice/upgrades": UpgradeReport;
  "GET /api/advice/enemies": EnemyReport;
  "GET /api/measurements": Measurement[];
  "GET /api/runs": RunCheck[];
  "GET /api/alert": RunAlert | null;
  "GET /api/goals": GoalOptions;
  "POST /api/goals/plan": GoalPlan;
  /** Co dělá právě běžící dlouhý výpočet, nejnovější poslední. */
  "GET /api/progress": string[];
  /** Null bez místního doplňku. */
  "GET /api/automation": AutomationStatus | null;
  "POST /api/automation/watch": AutomationStatus;
  "POST /api/automation/launch": AutomationStatus;
  "POST /api/automation/stop": AutomationStatus;
}

/** Zprávy z `GET /api/events` (Server-Sent Events). */
export type ServerEvent =
  | { type: "state-changed"; savedAt: IsoDateTime }
  | { type: "state-stale"; savedAt: IsoDateTime; reason: string };
