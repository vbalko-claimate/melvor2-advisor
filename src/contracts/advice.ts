import type { Confidence, DurationMs, GameId, IsoDateTime, Quantity } from "./common.js";
import type { GameData, Requirement } from "./game-data.js";
import type { EquippedItem, GameState } from "./game-state.js";

export type RequirementStatus = "met" | "unmet" | "unknown";

export interface RequirementResult {
  requirement: Requirement;
  status: RequirementStatus;
}

/** Rozpis jednoho čísla (UC-06). */
export interface Explanation {
  formulaId: string;
  confidence: Confidence;
  base: number;
  applied: { source: string; stat: string; value: number }[];
  notApplied: { source: string; reason: string }[];
  result: number;
}

export type SkillMetric = "xpPerHour" | "gpPerHour";

export interface ActionAdvice {
  skill: GameId;
  recipe: GameId;
  name: string;
  /** Průměrný čas a XP jednoho dokončení, např. pokáceného stromu nebo pokusu o uvaření. */
  msPerCompletion: DurationMs;
  xpPerCompletion: number;
  /** Šance, že dokončení něco dá. Pod 1 jen u Cookingu a Thievingu. */
  successChance: number;
  availability: RequirementStatus;
  requirements: RequirementResult[];
  xpPerHour: Explanation;
  /** Null, pokud akce nic prodejného neprodukuje. */
  gpPerHour: Explanation | null;
  /** Nástroj, který akce vyžaduje a spotřebovává. Taková akce nejde dělat nepřetržitě. */
  consumedTool: GameId | null;
  /** Akce se nejspíš často nepovede a skutečná rychlost může být mnohem nižší. */
  risky: boolean;
  /** Null u akcí bez surovin. */
  supplies: Supplies | null;
}

export interface Supplies {
  /** Co chybí k jednomu dokončení. */
  missing: Quantity[];
  /** Na jak dlouho vystačí zásoby v bance. */
  lastsForMs: DurationMs;
}

export interface SkillAdvice {
  skill: GameId;
  metric: SkillMetric;
  /** Hlavní rada: nejlepší akce, která jde jistě dělat delší dobu. */
  recommended: GameId | null;
  /** Akce s `availability` `met` nebo `unknown`, seřazené sestupně podle metriky. */
  actions: ActionAdvice[];
  /** Akce s `availability` `unmet`, od nejbližšího odemknutí. */
  upcoming: ActionAdvice[];
  /** Názvy akcí, které appka spočítat neumí. */
  withoutModel: string[];
  /** Vlivy, které appka nepočítá, takže ve výpočtu můžou chybět. */
  unreadSources: string[];
}

/** Skilly, které appka umí porovnat, a důvody u ostatních. */
export interface SkillCoverage {
  supported: GameId[];
  unsupported: { skill: GameId; reason: string }[];
}

export interface NextStep {
  action: ActionAdvice;
  reason: "unlock" | "supplies" | "lagging";
  reasonText: string;
  /** Čas do `targetLevel`, nebo do spotřebování surovin. */
  estimatedMs: DurationMs;
  /** Null, pokud suroviny dojdou dřív, než by hráč dosáhl dalšího levelu, nebo o level nejde. */
  targetLevel: number | null;
  /** Skóre 0–1 podle design plánu. */
  score: number;
}

export interface Measurement {
  skill: GameId;
  recipe: GameId;
  from: IsoDateTime;
  to: IsoDateTime;
  samples: number;
  xpPerHour: number;
  /** Kolik času ve hře měření pokrývá. */
  durationMs: DurationMs;
  /** (naměřeno − spočteno) ÷ spočteno. Null bez výpočtu. */
  deviation: number | null;
}

export type CombatStyle = "melee" | "ranged" | "magic";

export interface GearAdvice {
  enemy: GameId;
  style: CombatStyle;
  equipment: EquippedItem[];
  hitChance: Explanation;
  maxHit: Explanation;
  killTimeMs: DurationMs;
  damageTakenPerHour: number;
  safety: "safe" | "unsafe" | "unknown";
  /** False, pokud výpočet skončil na časovém limitu. */
  exhaustive: boolean;
}

export interface UpgradeAdvice {
  item: GameId;
  slot: GameId;
  source: "craft" | "shop" | "upgrade" | "drop";
  missing: Quantity[];
  estimatedMs: DurationMs | null;
  /** Relativní zlepšení doby zabití, 0.1 znamená o 10 % rychleji. */
  gain: number;
}

export type EnemyGoal =
  { type: "xp" } | { type: "gp" } | { type: "slayerTask" } | { type: "drop"; item: GameId };

export interface EnemyAdvice {
  enemy: GameId;
  gear: GearAdvice;
  valuePerHour: number;
  /** Jen u cíle `drop`. */
  expectedDropMs: DurationMs | null;
}

export type Goal =
  | { type: "level"; skill: GameId; level: number }
  | { type: "item"; item: GameId; quantity: number }
  | { type: "dungeon"; dungeon: GameId }
  | { type: "quest"; quest: GameId };

export type GoalPlan =
  | { status: "planned"; goal: Goal; steps: GoalStep[] }
  | { status: "impossible"; goal: Goal; reason: string };

export interface GoalStep {
  id: string;
  /** ID kroků, které musí být hotové dřív. */
  dependsOn: string[];
  description: string;
  estimatedMs: DurationMs | null;
  done: boolean;
}

export interface NextStepOptions {
  excludedSkills: readonly GameId[];
}

/** Čisté funkce: stejné vstupy dají vždy stejný výsledek. */
export interface AdviceEngine {
  /** Null u skillu bez modelu. */
  skillAdvice(
    state: GameState,
    data: GameData,
    skill: GameId,
    metric: SkillMetric,
  ): SkillAdvice | null;
  /** Vrací nejvýše tři návrhy. */
  nextSteps(state: GameState, data: GameData, options: NextStepOptions): NextStep[];
  bestGear(state: GameState, data: GameData, enemy: GameId): GearAdvice[];
  upgrades(state: GameState, data: GameData, enemy: GameId): UpgradeAdvice[];
  enemies(state: GameState, data: GameData, goal: EnemyGoal): EnemyAdvice[];
  planGoal(state: GameState, data: GameData, goal: Goal): GoalPlan;
}
