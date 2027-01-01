import type { FightEstimate, FightLoadout, GearAdvice } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { EquippedItem, GameState } from "../contracts/game-state.js";
import { aidStock, aidsLast, withAids } from "./aids.js";
import { plainName } from "./names.js";

/** Všechno, s čím výpočet souboje počítal. */
export function loadoutFor(
  gear: Pick<GearAdvice, "style" | "equipment"> & { fight: FightEstimate },
  food: GameId | null,
  state: GameState,
  data: GameData,
): FightLoadout {
  const { stance } = gear.fight.player;
  const { prayers, toolbelt } = gear.fight;
  const type = weaponType(gear.equipment, data);
  const lasts = aidsLast(gear.fight, gear.fight, data, aidStock(state));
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
    prayers,
    toolbelt,
    aidsLastMs: Number.isFinite(lasts) ? lasts : null,
    food,
  };
}

/** Stav, ve kterém má postava na sobě doporučenou sestavu. */
export const inOutfit = (
  state: GameState,
  { equipment, fight }: Pick<GearAdvice, "equipment" | "fight">,
): GameState => ({ ...withAids(state, fight), equipment, spell: fight.spell });

export const weaponType = (equipment: readonly EquippedItem[], data: GameData): GameId | null =>
  equipment
    .map(({ item }) => item && data.items.get(item)?.equipment?.weaponType)
    .find((type) => type != null) || null;
