import type { FightLoadout } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { EquippedItem, GameState } from "../contracts/game-state.js";
import { nameFromId } from "./format.js";
import { COMBAT } from "./plan-state.js";

export interface OutfitRow {
  key: string;
  label: string;
  wanted: string;
  /** Co má postava teď. */
  now: string;
  differs: boolean;
}

const EMPTY = "prázdný";

/** Celá výbava na souboj řádek po řádku, porovnaná s tím, co má postava zrovna teď. */
export function outfitRows(
  { equipment, stance, spell, prayers, toolbelt, food }: FightLoadout,
  state: GameState,
  nameOf: (id: GameId) => string,
): OutfitRow[] {
  const rows: OutfitRow[] = [];
  const add = (key: string, label: string, wanted: string, now: string, differs = wanted !== now) =>
    rows.push({ key, label, wanted, now, differs });
  const named = (id: GameId | null | undefined, none = EMPTY) => (id ? nameOf(id) : none);
  const worn = (entry: EquippedItem | undefined) =>
    entry?.occupiedByOtherSlot ? "obsazený zbraní" : named(entry?.item);

  const slots = new Set([...equipment, ...state.equipment].map(({ slot }) => slot));
  for (const slot of slots) {
    const isIt = (entry: EquippedItem) => entry.slot === slot;
    const [wanted, now] = [equipment.find(isIt), state.equipment.find(isIt)];
    const itemOf = (entry = wanted) => (entry?.occupiedByOtherSlot ? null : (entry?.item ?? null));
    const differs = itemOf() !== (now ? itemOf(now) : null);
    add(slot, nameFromId(slot).replace(/ ?Slot ?/, " "), worn(wanted), worn(now), differs);
  }

  const chosen =
    state.stances.find((entry) => entry.weaponType === stance.weaponType)?.stance ?? stance.preset;
  const isChosen = chosen === stance.id;
  const current = chosen ? nameFromId(chosen) : "nezvolený";
  add("stance", "Postoj", stance.name, isChosen ? stance.name : current, !isChosen);
  if (spell) add("spell", "Kouzlo", nameOf(spell), named(state.spell, "žádné"));

  const names = (ids: readonly GameId[]) => ids.map(nameOf).sort().join(", ") || "žádná";
  add("prayers", "Modlitby", names(prayers), names(state.prayers));

  const belt = state.toolbelts.find(({ skill }) => skill === COMBAT)?.slots ?? [];
  for (const { slot, item } of toolbelt) {
    const label = `Opasek: ${nameFromId(slot).replace(/^Combat /, "")}`;
    add(slot, label, named(item), named(belt.find((entry) => entry.slot === slot)?.item));
  }

  const eaten = state.food.find(({ entity }) => entity === COMBAT)?.item;
  const wantedFood = named(food, "není potřeba");
  add("food", "Jídlo", wantedFood, named(eaten, "žádné"), food !== null && food !== eaten);
  return rows;
}
