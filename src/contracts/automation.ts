import type { Goal } from "./advice.js";
import type { GameId, IsoDateTime } from "./common.js";

/** Co má místní doplněk hlídat. */
export interface WatchRequest {
  hours: number;
  /** Co nemá pouštět: vyřazené z návrhů i jen z automatiky. */
  excludedSkills: GameId[];
  /** Jen zapisuje, co by pustil. */
  dryRun: boolean;
  goal: Goal | null;
  /** Pustí první krok plánu hned, i místo běžící akce. */
  startNow: boolean;
  /** Krok, kterým má plán začít. Jen se `startNow`, jinak ho vybere doplněk. */
  first?: LaunchRequest;
}

/** Akce, kterou má pustit hned místo té běžící. */
export interface LaunchRequest {
  skill: GameId;
  name: string;
  /** Kolik kusů ještě chybí. Doplněk podle toho může výrobu omezit. */
  product?: { id: GameId; quantity: number };
  /** Level, na kterém má trénink skončit. */
  level?: number;
}

export interface AutomationRun {
  startedAt: IsoDateTime;
  /** Null, když jen pouští jednu akci. */
  endsAt: IsoDateTime | null;
  dryRun: boolean;
  /** Plán, podle kterého jede. */
  goal: Goal | null;
  /** Akce, kterou právě pouští. */
  launching: string | null;
}

export interface AutomationStatus {
  /** Skilly, které doplněk umí. */
  skills: GameId[];
  run: AutomationRun | null;
  /** Od nejnovějšího. */
  log: { at: string; text: string }[];
}

/** Kde má doplněk rádce najít a pro koho pracuje. */
export interface AutomationContext {
  advisorUrl: string;
  characterId: string;
}

/**
 * Místní doplněk, který umí hru ovládat. Rádce žádný neobsahuje, jen ho umí připojit.
 * `watch` a `launch` vrátí důvod odmítnutí, nebo null.
 */
export interface AutomationAddon {
  status(): Promise<AutomationStatus>;
  watch(request: WatchRequest, context: AutomationContext): Promise<string | null>;
  launch(request: LaunchRequest, context: AutomationContext): Promise<string | null>;
  stop(): Promise<void>;
}
