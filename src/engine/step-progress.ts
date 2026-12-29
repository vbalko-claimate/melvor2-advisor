import type { StepSource } from "../contracts/advice.js";
import type { GameState } from "../contracts/game-state.js";
import { ownedQuantities } from "./owned.js";
import { statisticValue } from "./requirements.js";

/** Čte ze stavu hry čísla, podle kterých se pozná průběh kroků. Stejně počítá plán i stránka. */
export function measurer(state: GameState): (source: StepSource) => number {
  const owned = ownedQuantities(state);
  for (const { id, quantity } of state.currencies) owned.set(id, quantity);
  return (source) => {
    switch (source.type) {
      case "item":
        return owned.get(source.item) ?? 0;
      case "experience":
        return state.skills.find(({ id }) => id === source.skill)?.experience ?? 0;
      case "slayerTask": {
        const tasks = state.slayerTasks.filter(({ enemy }) => enemy === source.enemy);
        const open = tasks.filter(({ killed, total }) => killed < total);
        return (open.find(({ active }) => active) ?? open[0] ?? tasks[0])?.killed ?? 0;
      }
      case "statistic":
        return statisticValue(state, source.statistic, source.object);
      case "questGoal": {
        const quest = state.quests.find((entry) => entry.quest === source.quest);
        const goals = quest?.steps[source.step]?.tasks[source.task]?.goals;
        return goals?.find(({ id }) => id === source.goal)?.progress ?? 0;
      }
    }
  };
}
