import type { Confidence, DurationMs, GameId, IsoDateTime, Quantity } from "./common.js";
import type { EquippedItem, GameState } from "./game-state.js";
import type { GameData, Requirement } from "./game-data.js";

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
  availability: RequirementStatus;
  requirements: RequirementResult[];
  xpPerHour: Explanation;
  /** Null, pokud akce nic prodejného neprodukuje. */
  gpPerHour: Explanation | null;
  /** Null u akcí bez surovin. */
  supplies: { missing: Quantity[]; lastsForMs: DurationMs } | null;
}

export interface SkillAdvice {
  skill: GameId;
  metric: SkillMetric;
  /** Akce s `availability` `met` nebo `unknown`, seřazené sestupně podle metriky. */
  actions: ActionAdvice[];
  /** Akce s `availability` `unmet`, od nejbližšího odemknutí. */
  upcoming: ActionAdvice[];
}

export interface NextStep {
  action: ActionAdvice;
  reason: "unlock" | "goal" | "supplies" | "lagging";
  reasonText: string;
  /** Null, pokud čas nejde odhadnout. */
  estimatedMs: DurationMs | null;
  /** Skóre 0–1 podle design plánu. */
  score: number;
}

export interface Measurement {
  skill: GameId;
  recipe: GameId | null;
  from: IsoDateTime;
  to: IsoDateTime;
  samples: number;
  xpPerHour: number;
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
  | { type: "xp" }
  | { type: "gp" }
  | { type: "slayerTask" }
  | { type: "drop"; item: GameId };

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
  excludedSkills: GameId[];
  goal: Goal | null;
}

/** Čisté funkce: stejné vstupy dají vždy stejný výsledek. */
export interface AdviceEngine {
  skillAdvice(state: GameState, data: GameData, skill: GameId, metric: SkillMetric): SkillAdvice;
  /** Vrací nejvýše tři návrhy. */
  nextSteps(state: GameState, data: GameData, options: NextStepOptions): NextStep[];
  bestGear(state: GameState, data: GameData, enemy: GameId): GearAdvice[];
  upgrades(state: GameState, data: GameData, enemy: GameId): UpgradeAdvice[];
  enemies(state: GameState, data: GameData, goal: EnemyGoal): EnemyAdvice[];
  planGoal(state: GameState, data: GameData, goal: Goal): GoalPlan;
}
