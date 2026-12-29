import type { FightOption, GearAdvice } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { MIN_IDLE_MS, needsFood, type Scout } from "./enemies.js";
import { enemyName, itemName, plainName } from "./names.js";

/** Souboj i s tím, co mu chybí k puštění. */
export function toOption(
  gear: GearAdvice,
  state: GameState,
  data: GameData,
  scout: Scout,
): FightOption {
  const { enemy, area, player } = gear.fight;
  return {
    enemy,
    name: enemyName(enemy, data),
    area: (area && data.combat.areas.get(area)?.name) ?? null,
    gear,
    food: scout.food(gear),
    wornFood: scout.wornFood(gear),
    needsFood: needsFood(gear),
    stance: {
      name: data.combat.stances.get(player.stance)?.name ?? plainName(player.stance),
      isChosen: chosenStance(gear, state, data) === player.stance,
    },
    setup: setupFor(gear, state, data, scout),
  };
}

/** Postoj, ve kterém by postava s touhle zbraní bojovala. Bez volby platí první. */
function chosenStance(
  { equipment }: GearAdvice,
  state: GameState,
  data: GameData,
): GameId | undefined {
  const type = equipment
    .map(({ item }) => item && data.items.get(item)?.equipment?.weaponType)
    .find(Boolean);
  if (!type) return undefined;
  const chosen = state.stances.find(({ weaponType }) => weaponType === type)?.stance;
  return chosen ?? data.combat.weaponStances.get(type)?.[0];
}

/** Co musí hráč udělat, než souboj začne. Prázdné, když může jít tak, jak je. */
function setupFor(gear: GearAdvice, state: GameState, data: GameData, scout: Scout): string[] {
  const { changes, fight } = gear;
  const name = (id: GameId) => itemName(id, data);
  const put = changes.flatMap(({ to }) => (to ? name(to) : []));
  // Slot, který má zůstat prázdný, třeba štít k obouruční zbrani.
  const off = changes.flatMap(({ from, to }) => (from && !to ? name(from) : []));
  const steps: string[] = [];
  if (put.length > 0) steps.push(`vezmi si ${put.join(", ")}`);
  if (off.length > 0) steps.push(`sundej ${off.join(", ")}`);
  if (fight.spell && fight.spell !== state.spell) {
    steps.push(`vyber kouzlo ${data.combat.spells.get(fight.spell)?.name ?? name(fight.spell)}`);
  }
  // Postava jí jen nasazené jídlo, zásoba jiného v bance ji nezachrání.
  const [best, worn] = [scout.food(gear), scout.wornFood(gear)];
  if (best && (worn?.lastsForMs ?? 0) < MIN_IDLE_MS) {
    steps.push(`nasaď do boje jídlo ${name(best.item)}`);
  }
  return steps;
}
