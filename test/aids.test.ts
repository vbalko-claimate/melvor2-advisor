import { describe, expect, it } from "vitest";
import type { Item, Modifier, Prayer } from "../src/contracts/game-data.js";
import type { GameState } from "../src/contracts/game-state.js";
import { aidsLast, aidsOf } from "../src/engine/aids.js";
import { fightOptions } from "../src/engine/fight-options.js";
import { bestGear } from "../src/engine/gear.js";
import {
  bonus,
  combat,
  quantities,
  type Setup,
  setUp,
  sword,
  worn,
} from "./support/combat-data.js";
import { id } from "./support/game-data-source.js";

const COMBAT = id("Combat");
const own = (modifiers: Modifier[]) => ({ modifiers, effects: [], unsupportedEffects: 0 });
const prayer = (name: string, modifiers: Modifier[], changes: Partial<Prayer> = {}): Prayer => ({
  id: id(name),
  name,
  bonuses: own(modifiers),
  type: id("CombatPrayer"),
  requirements: [],
  cost: { id: id("PrayerPoints"), quantity: 1 },
  uses: [{ per: "ownAttack", chance: 1 }],
  ...changes,
});
const potion = (name: string, modifiers: Modifier[]): Item => ({
  ...sword,
  id: id(name),
  name,
  equipment: null,
  tool: {
    type: id("CombatPotion"),
    requirements: [],
    bonuses: own(modifiers),
    consumable: true,
    uses: [{ per: "ownAttack", chance: 1 }],
  },
});

const power = prayer("Power", [bonus("PercentMaxHit", 0.5)]);
const weak = prayer("Weak", [bonus("PercentMaxHit", 0.2)]);
const ward = prayer("Ward", [bonus("AttackDamageNegationChance", 0.95)], {
  uses: [{ per: "enemyAttack", chance: 1 }],
});
const level = (wanted: number) => [
  { type: "level" as const, skill: id("Hitpoints"), level: wanted },
];
const rules = {
  ...combat,
  prayerSlots: [
    { id: id("First"), type: id("CombatPrayer"), requirements: [] },
    { id: id("Second"), type: id("CombatPrayer"), requirements: level(50) },
  ],
  beltSlots: [{ id: id("Potion"), type: id("CombatPotion"), requirements: [] }],
};
const belt = (item: string | null, quantity = 0): GameState["toolbelts"] => [
  {
    skill: COMBAT,
    slots: [{ slot: id("Potion"), item: item === null ? null : id(item), quantity }],
    loadouts: [],
  },
];
function setUpWith(prayers: Prayer[], points: number, setup: Partial<Setup> = {}) {
  return setUp({
    items: [sword],
    worn: [worn("Weapon", "Sword")],
    ...setup,
    data: {
      combat: rules,
      prayers: new Map(prayers.map((entry) => [entry.id, entry])),
      ...setup.data,
    },
    state: {
      currencies: quantities({ PrayerPoints: points }),
      toolbelts: belt(null),
      ...setup.state,
    },
  });
}
function chosen(...args: Parameters<typeof setUpWith>) {
  const { own: state, known, foe } = setUpWith(...args);
  const best = bestGear(state, known, foe.id)?.styles.find(({ style }) => style === id("Melee"));
  if (!best) throw new Error("chybí sestava");
  return best.fight;
}

describe("modlitby a opasek", () => {
  it("vybere modlitbu, která souboj zrychlí nejvíc, a počítá s ní", () => {
    const plain = chosen([], 10_000);
    const fight = chosen([weak, power], 10_000);
    expect(fight.prayers).toEqual([power.id]);
    expect(fight.killsPerHour).toBeGreaterThan(plain.killsPerHour * 1.1);
  });

  it("nevybere, na co nemá hráč level ani body aspoň na hodinu", () => {
    const high = { ...power, requirements: level(60) };
    expect(chosen([high, weak], 10_000).prayers).toEqual([weak.id]);
    expect(chosen([power], 100).prayers).toEqual([]);
    expect(chosen([power], 0).prayers).toEqual([]);
    // Ani zapnutá modlitba nevydrží bez bodů.
    expect(chosen([power], 100, { state: { prayers: [power.id] } }).prayers).toEqual([]);
  });

  it("druhou modlitbu přidá, až když je slot odemčený", () => {
    const skills = [{ id: id("Hitpoints"), level: 50, experience: 0 }];
    expect(chosen([weak, power], 10_000).prayers).toHaveLength(1);
    const { own: state } = setUp({ items: [] });
    const grown = [...state.skills.filter((skill) => skill.id !== id("Hitpoints")), ...skills];
    expect(chosen([weak, power], 10_000, { state: { skills: grown } }).prayers).toHaveLength(2);
  });

  it("kvůli drobnému zlepšení zapnutou modlitbu nemění a zbytečnou vypne", () => {
    const similar = prayer("Similar", [bonus("PercentMaxHit", 0.51)]);
    const state = { prayers: [power.id] };
    expect(chosen([power, similar], 10_000, { state }).prayers).toEqual([power.id]);
    const useless = prayer("Useless", [bonus("PercentMaxHit", 0)]);
    expect(chosen([useless], 10_000, { state: { prayers: [useless.id] } }).prayers).toEqual([]);
  });

  it("dá do opasku lektvar z banky, jen když vystačí", () => {
    const elixir = potion("Elixir", [bonus("PercentMaxHit", 0.5)]);
    const items = [sword, elixir];
    const wearing = (amount: number, state: Partial<GameState> = {}) =>
      chosen([], 0, { items, amounts: { Elixir: amount }, state }).toolbelt[0]?.item;
    expect(wearing(5000)).toBe(elixir.id);
    expect(wearing(100)).toBeNull();
    expect(wearing(0, { toolbelts: belt("Elixir", 5000) })).toBe(elixir.id);
    expect(wearing(0, { toolbelts: belt("Elixir", 100) })).toBeNull();
  });

  it("spočítá, na jak dlouho vystačí body sdílené víc modlitbami", () => {
    const { own: state, known } = setUpWith([power, ward], 1000);
    const side = (attackIntervalMs: number) => ({ attackIntervalMs }) as never;
    const fight = {
      killTimeMs: 20_000,
      killsPerHour: 100,
      player: side(2000),
      opponent: side(4000),
    };
    const stock = new Map(
      quantities({ PrayerPoints: 3000 }).map((entry) => [entry.id, entry.quantity]),
    );
    const last = (...prayers: Prayer[]) =>
      aidsLast(
        { ...aidsOf(state), prayers: prayers.map((entry) => entry.id) },
        fight,
        known,
        stock,
      );
    expect(last(power)).toBe(3 * 3_600_000);
    expect(last(power, ward)).toBe(2 * 3_600_000);
    expect(last()).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("souboj, který stojí na modlitbě", () => {
  const strong = { levels: quantities({ Hitpoints: 30, Attack: 50, Strength: 50, Defence: 10 }) };
  const bread: Item = { ...sword, id: id("Bread"), name: "Bread", equipment: null, healing: 20 };
  const area = {
    id: id("Cellar"),
    name: "Cellar",
    category: null,
    enemies: [id("Rat")],
    requirements: [],
    passives: [],
    effect: null,
    darkness: 0,
  };
  const stances = new Map(
    [...combat.stances].map(([key, stance]) => [
      key,
      { ...stance, experience: [{ skill: id("Attack"), perDamage: 1 }] },
    ]),
  );
  const fighting = { ...rules, stances, areas: new Map([[area.id, area]]) };
  const option = (prayers: Prayer[], state: Partial<GameState> = {}) => {
    const setup = setUpWith(prayers, 10_000, {
      items: [sword, bread],
      amounts: { Bread: 50_000 },
      enemy: strong,
      data: { combat: fighting },
      state: { food: [{ entity: COMBAT, item: bread.id }], ...state },
    });
    return fightOptions(setup.own, setup.known, { skills: [], enemies: [] })[0];
  };

  it("bez zapnuté modlitby nezačne, s ní ano a hlídá, kdy body dojdou", () => {
    expect(option([])).toBeUndefined();
    const ready = option([ward], { prayers: [ward.id] });
    expect(ready?.setup).toEqual([]);
    expect(ready?.aidsLastMs).toBeGreaterThan(3_600_000);
    expect(option([ward])?.setup).toEqual(["zapni modlitbu Ward"]);
  });

  it("modlitba, která jen zrychluje, začátku nebrání", () => {
    const calm = option([ward, power], { prayers: [ward.id] });
    expect(calm?.setup).toEqual([]);
    const { own: state, known } = setUpWith([power], 10_000, {
      items: [sword, bread],
      amounts: { Bread: 50_000 },
      data: { combat: fighting },
      state: { food: [{ entity: COMBAT, item: bread.id }] },
    });
    const [fast] = fightOptions(state, known, { skills: [], enemies: [] });
    expect(fast).toMatchObject({ setup: [], aidsLastMs: null, loadout: { prayers: [power.id] } });
  });
});
