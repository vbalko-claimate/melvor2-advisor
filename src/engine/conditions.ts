import type { GameId } from "../contracts/common.js";
import type { AttackStance, CombatArea, FightCondition } from "../contracts/game-data.js";
import type { EquippedItem, GameState } from "../contracts/game-state.js";

/** Okolnosti souboje, na kterých závisí bonusy s podmínkou. */
export interface Situation {
  stance: Pick<AttackStance, "id" | "style">;
  spell: GameId | null;
  enemy: GameId;
  /** Null, když se neví, kde souboj je. */
  area: Pick<CombatArea, "id" | "category"> | null;
  prayers: GameId[];
  slayerTasks: Pick<GameState["slayerTasks"][number], "enemy">[];
  /** Null, dokud se sestava teprve skládá. */
  equipment: EquippedItem[] | null;
}

/** Null, když to z toho, co appka ví, určit nejde. */
export function isConditionMet(condition: FightCondition, now: Situation): boolean | null {
  switch (condition.type) {
    case "slayerTask": {
      // Stačí úkol od kteréhokoli mastera, nejen od toho naposledy zvoleného.
      const hasTask = now.slayerTasks.some(({ enemy }) => enemy === now.enemy);
      return hasTask && (condition.style === null || condition.style === now.stance.style);
    }
    case "area": {
      if (!now.area) return null;
      const { area, category } = condition;
      if (area !== null && area !== now.area.id) return false;
      if (category === null) return true;
      return now.area.category === null ? null : category === now.area.category;
    }
    case "prayer":
      return condition.prayer === null
        ? now.prayers.length > 0
        : now.prayers.includes(condition.prayer);
    case "stance":
      return condition.stance === now.stance.id;
    case "style":
      return condition.style === now.stance.style;
    case "spell":
      return condition.spell === now.spell;
    case "slotEquipped":
      return (
        now.equipment?.some(
          ({ slot, item, occupiedByOtherSlot }) =>
            slot === condition.slot && item !== null && !occupiedByOtherSlot,
        ) ?? null
      );
  }
}
