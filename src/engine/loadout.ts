import type { FightEstimate, FightLoadout, GearAdvice } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { EquippedItem, GameState } from "../contracts/game-state.js";
import { COMBAT } from "./fighters.js";
import { plainName } from "./names.js";

/**
 * Všechno, s čím výpočet souboje počítal. Vybavení, postoj, kouzlo a jídlo vybírá appka,
 * modlitby a opasek bere tak, jak je má hráč zapnuté.
 */
export function loadoutFor(
  gear: Pick<GearAdvice, "style" | "equipment"> & { fight: FightEstimate },
  food: GameId | null,
  state: GameState,
  data: GameData,
): FightLoadout {
  const { stance } = gear.fight.player;
  const type = weaponType(gear.equipment, data);
  return {
    style: gear.style,
    equipment: gear.equipment,
    stance: {
      id: stance,
      name: data.combat.stances.get(stance)?.name ?? plainName(stance),
      weaponType: type,
      preset: (type && data.combat.weaponStances.get(type)?.[0]) ?? null,
    },
    spell: gear.fight.spell,
    prayers: state.prayers,
    toolbelt: state.toolbelts.find(({ skill }) => skill === COMBAT)?.slots ?? [],
    food,
  };
}

export const weaponType = (equipment: readonly EquippedItem[], data: GameData): GameId | null =>
  equipment
    .map(({ item }) => item && data.items.get(item)?.equipment?.weaponType)
    .find((type) => type != null) || null;
