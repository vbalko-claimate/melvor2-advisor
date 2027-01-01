import type { GameId, Quantity } from "../../src/contracts/common.js";
import type {
  AttackStance,
  CombatRules,
  Enemy,
  EquipmentInfo,
  GameData,
  Item,
  Modifier,
} from "../../src/contracts/game-data.js";
import type { EquippedItem, GameState } from "../../src/contracts/game-state.js";
import type { GearOptions } from "../../src/engine/gear.js";
import { normalizeGameData } from "../../src/game-data/normalize.js";
import { decodeState } from "../../src/save-reader/decode-state.js";
import { parseRawSave } from "../../src/save-reader/parse-save.js";
import { id, sourceData } from "./game-data-source.js";
import { writeRawSave } from "./save-writer.js";

/** Malá bojová data: dva styly, pár zbraní a jeden nepřítel. */
export const NORMAL = id("Normal");
export const quantities = (values: Record<string, number>): Quantity[] =>
  Object.entries(values).map(([name, quantity]) => ({ id: id(name), quantity }));
export const bonus = (name: string, value: number): Modifier => ({
  stat: { type: id("Character"), name },
  value,
  target: { entity: id("Combat"), component: "Player" },
  scope: [],
  perLevelOf: null,
  condition: null,
  unsupportedCondition: false,
});

export interface Gear {
  stats?: Record<string, number>;
  modifiers?: Modifier[];
  info?: Partial<EquipmentInfo>;
}

export const gear = (
  name: string,
  type: string,
  { stats = {}, modifiers = [], info }: Gear,
): Item => ({
  id: id(name),
  name,
  sellsFor: null,
  tool: null,
  bait: null,
  food: null,
  healing: null,
  trap: null,
  equipment: {
    type: id(type),
    occupiesSlots: [],
    requirements: [],
    stats: quantities(stats),
    ratings: { power: [], protection: [] },
    bonuses: { modifiers, effects: [], unsupportedEffects: 0 },
    weaponType: null,
    damageType: NORMAL,
    element: id("Neutral"),
    attacks: [],
    ammoType: null,
    requiredAmmoType: null,
    ...info,
  },
});
export const weapon = (name: string, weaponType: string, setup: Gear): Item =>
  gear(name, "Weapon", { ...setup, info: { weaponType: id(weaponType), ...setup.info } });

export const stance = (name: string, style: string): AttackStance => ({
  id: id(name),
  name,
  style: id(style),
  accuracyStat: id(`${name}AttackBonus`),
  evasionStat: id(`${name}DefenceBonus`),
  experience: [],
  bonuses: { modifiers: [], effects: [], unsupportedEffects: 0 },
});
export const strength = (level: string, stat: string) => ({
  intervalStat: id("AttackInterval"),
  armourStat: id("Armour"),
  wardStat: id("MaximumWard"),
  hitpointsLevel: id("Hitpoints"),
  accuracyLevels: [{ level: id(level), ratio: 1 }],
  evasionLevels: [{ level: id("Defence"), ratio: 1 }],
  maxHit: { type: "strength" as const, stat: id(stat), levels: [{ level: id(level), ratio: 1 }] },
  usesSpells: false,
});
export const combat: CombatRules = {
  slots: ["Helmet", "Ammo", "Weapon", "Torso", "Offhand"].map((name) => ({
    id: id(name),
    type: id(name),
  })),
  prayerSlots: [],
  beltSlots: [],
  styles: new Map([
    [id("Melee"), strength("Attack", "MeleeStrengthBonus")],
    [id("Ranged"), strength("Ranged", "RangedStrengthBonus")],
  ]),
  stances: new Map(
    [stance("Slash", "Melee"), stance("Stab", "Melee"), stance("Accurate", "Ranged")].map(
      (entry) => [entry.id, entry],
    ),
  ),
  weaponStances: new Map<GameId, GameId[]>([
    [id("Sword"), [id("Stab"), id("Slash")]],
    [id("Bow"), [id("Accurate")]],
  ]),
  stats: new Map(),
  spells: new Map(),
  attacks: new Map(),
  effects: new Map(),
  passives: new Map(),
  areas: new Map(),
  matchups: [],
};

export const rat = (changes: Partial<Enemy> = {}): Enemy => ({
  id: id("Rat"),
  name: "Rat",
  levels: quantities({ Hitpoints: 30, Attack: 20, Strength: 20, Defence: 10 }),
  stats: quantities({ AttackInterval: 3000, StabDefenceBonus: 40 }),
  ratings: { power: [], protection: [] },
  damageType: NORMAL,
  element: id("Neutral"),
  stances: [{ stance: id("Slash"), weight: 1 }],
  attacks: [],
  passives: [],
  requirements: [],
  drops: [],
  currencyRewards: [],
  ...changes,
});

export const sword = weapon("Sword", "Sword", {
  stats: { AttackInterval: 2400, MeleeStrengthBonus: 10 },
});
export const twoHanded = weapon("Greatsword", "Sword", {
  stats: { AttackInterval: 3200, MeleeStrengthBonus: 60 },
  info: { occupiesSlots: [id("Offhand")] },
});
export const bow = weapon("Bow", "Bow", {
  stats: { AttackInterval: 2400, RangedStrengthBonus: 10 },
  info: { requiredAmmoType: id("Arrows") },
});
export const ammo = (name: string, type: string, power: number) =>
  gear(name, "Ammo", { stats: { RangedStrengthBonus: power }, info: { ammoType: id(type) } });

export interface Setup {
  items: Item[];
  /** Kolik kusů je v bance. Bez udání jeden, střeliva 5000. */
  amounts?: Record<string, number>;
  worn?: EquippedItem[];
  enemy?: Partial<Enemy>;
  data?: Partial<GameData>;
  state?: Partial<GameState>;
  options?: GearOptions;
}

export const base = normalizeGameData(sourceData(), "test");
export const empty = decodeState(parseRawSave(writeRawSave({ entities: {} })));

export function setUp({ items, amounts = {}, worn = [], enemy, data, state }: Setup) {
  const foe = rat(enemy);
  const known: GameData = {
    ...base,
    items: new Map(items.map((item) => [item.id, item])),
    enemies: new Map([[foe.id, foe]]),
    setBonuses: [],
    combat,
    ...data,
  };
  const own: GameState = {
    ...empty,
    skills: ["Hitpoints", "Attack", "Strength", "Defence", "Ranged"].map((name) => ({
      id: id(name),
      level: 30,
      experience: 0,
    })),
    bank: items.map((item) => ({
      id: item.id,
      quantity: amounts[item.name] ?? (item.equipment?.ammoType ? 5000 : 1),
      tab: 0,
    })),
    equipment: worn,
    ...state,
  };
  return { own, known, foe };
}

export const worn = (slot: string, item: string | null): EquippedItem => ({
  slot: id(slot),
  item: item ? id(item) : null,
  quantity: 1,
  occupiedByOtherSlot: false,
});
