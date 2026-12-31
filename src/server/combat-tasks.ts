import type {
  EnemyGoal,
  EnemyReport,
  FightOption,
  GearCheck,
  Goal,
  GoalPlan,
  UpgradeReport,
  WantedFights,
} from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { type Crew, checkGear, chooseEnemies, Scout } from "../engine/enemies.js";
import { fightOptions } from "../engine/fight-options.js";
import { bestGear } from "../engine/gear.js";
import { PreparationCache, planGoal } from "../engine/goals.js";
import { type Report, silent } from "../engine/progress.js";
import { upgrades } from "../engine/upgrades.js";

export type CombatTask =
  | { type: "gear"; enemy: GameId }
  | { type: "upgrades"; enemy: GameId }
  | { type: "enemies"; goal: EnemyGoal }
  | { type: "fights"; wanted: WantedFights }
  | { type: "plan"; goal: Goal };

export type CombatResult<T extends CombatTask> = T extends { type: "gear" }
  ? GearCheck | null
  : T extends { type: "upgrades" }
    ? UpgradeReport | null
    : T extends { type: "plan" }
      ? GoalPlan
      : T extends { type: "fights" }
        ? FightOption[]
        : EnemyReport;

/** Data se posílají jen při změně, stav pokaždé. */
export interface CombatRequest {
  data: GameData | null;
  state: GameState;
  task: CombatTask;
}

/** Drží herní data a průzkum nepřátel, dokud se nezmění save. */
export class CombatTasks {
  readonly #crew: Crew | null;
  #data: GameData | null = null;
  #preparations = new PreparationCache();
  #scout: { key: string; scout: Scout } | null = null;

  constructor(crew: Crew | null = null) {
    this.#crew = crew;
  }

  run({ data, state, task }: CombatRequest, report: Report = silent): CombatResult<CombatTask> {
    if (data) {
      this.#data = data;
      this.#scout = null;
      this.#preparations = new PreparationCache();
    }
    if (!this.#data) throw new Error("Chybí herní data.");
    const scout = this.#scoutFor(state, this.#data);
    switch (task.type) {
      case "gear": {
        const report = bestGear(state, this.#data, task.enemy);
        const enemy = this.#data.enemies.get(task.enemy);
        return report && enemy ? checkGear(report, enemy, scout) : null;
      }
      case "upgrades":
        return upgrades(state, this.#data, task.enemy, scout);
      case "enemies":
        return chooseEnemies(state, this.#data, task.goal, scout);
      case "fights":
        return fightOptions(state, this.#data, task.wanted, scout);
      case "plan":
        return planGoal(state, this.#data, task.goal, scout, this.#preparations, report);
    }
  }

  #scoutFor(state: GameState, data: GameData): Scout {
    const key = `${state.characterId} ${state.savedAt}`;
    if (this.#scout?.key !== key) this.#scout = { key, scout: new Scout(state, data, this.#crew) };
    return this.#scout.scout;
  }
}
