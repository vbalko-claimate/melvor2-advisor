import type { GoalPlan, GoalStep } from "../contracts/advice.js";
import type { GameState, ToolbeltSlot } from "../contracts/game-state.js";
import { measurer } from "./step-progress.js";

/**
 * Posune hotový plán k novějšímu savu: kolik chybí a jak dlouho to potrvá. Vrátí null,
 * když se nějaký krok splnil. Pak se mění i pořadí a plán je potřeba sestavit znovu.
 */
export function refreshPlan(plan: GoalPlan, state: GameState): GoalPlan | null {
  if (plan.status === "impossible") return plan;
  const amountOf = measurer(state);
  const steps: GoalStep[] = [];
  for (const step of plan.steps) {
    const { measure, making, fight, estimatedMs } = step;
    if (step.done || !measure) {
      steps.push(step);
      continue;
    }
    const { source, target } = measure;
    const current = amountOf(source);
    if (current >= target) return null;
    // Vyšší level čeká na nižší, do té doby začíná na jeho konci.
    const value = source.type === "experience" ? Math.max(current, measure.value) : current;
    const share = (target - value) / (target - measure.value);
    const gained = value - measure.value;
    steps.push({
      ...step,
      measure: { ...measure, value },
      estimatedMs: estimatedMs === null ? null : estimatedMs * share,
      making: making && { ...making, quantity: Math.max(1, Math.ceil(making.quantity - gained)) },
      fight: fight && { ...fight, kills: Math.max(1, Math.ceil(fight.kills * share)) },
    });
  }
  const open = steps.filter(({ done }) => !done);
  return {
    ...plan,
    steps,
    estimatedMs: open.reduce((sum, { estimatedMs }) => sum + (estimatedMs ?? 0), 0),
  };
}

/** Co může změnit cestu k cíli. Zásoby tu nejsou, ty se mění pořád a hlídá je průběh kroků. */
export function planSituation(state: GameState): string {
  const worn = (list: readonly ToolbeltSlot[]) => list.map(({ slot, item }) => [slot, item]);
  return JSON.stringify([
    state.skills.map(({ level }) => level),
    state.techniques.map(({ level }) => level),
    state.hunting,
    worn(state.equipment),
    state.loadouts.map(({ equipment }) => worn(equipment)),
    state.toolbelts.map(({ skill, slots, loadouts }) => [
      skill,
      worn(slots),
      loadouts.map((loadout) => worn(loadout.slots)),
    ]),
    state.prayers,
    state.food,
    state.spell,
    state.stances,
    state.shopPurchases,
    state.pets,
    state.astrologyNodes,
    state.completedGuildTasks,
    state.slayerTasks.map(({ master, enemy, total, active }) => [master, enemy, total, active]),
    state.quests.map(({ quest, status, steps }) => [
      quest,
      status,
      steps.map(({ tasks }) => tasks.map(({ done, goals }) => [done, goals.map((g) => g.done)])),
    ]),
  ]);
}
