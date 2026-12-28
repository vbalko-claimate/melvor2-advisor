import { describe, expect, it } from "vitest";
import type { FightEstimate } from "../src/contracts/advice.js";
import type { GameData, Item } from "../src/contracts/game-data.js";
import type { EquippedItem, GameState } from "../src/contracts/game-state.js";
import { estimateFight } from "../src/engine/fight.js";
import { bestGear } from "../src/engine/gear.js";
import {
  ammo,
  bonus,
  bow,
  combat,
  gear,
  quantities,
  type Setup,
  setUp,
  sword,
  twoHanded,
  weapon,
  worn,
} from "./support/combat-data.js";
import { id } from "./support/game-data-source.js";

function search(setup: Setup) {
  const { own, known, foe } = setUp(setup);
  const report = bestGear(own, known, foe.id, setup.options);
  if (!report) throw new Error("hledání nic nevrátilo");
  return report;
}
const names = (equipment: EquippedItem[]) =>
  equipment.flatMap(({ item, occupiedByOtherSlot }) =>
    item && !occupiedByOtherSlot ? [item.replace("MelvorBase:", "")] : [],
  );
const byStyle = (report: ReturnType<typeof search>, style: string) => {
  const found = report.styles.find((entry) => entry.style === id(style));
  if (!found) throw new Error(`chybí styl ${style}`);
  return found;
};

/** Všechny kombinace bez jakéhokoli vyřazování. */
function tryEverything(setup: Setup): FightEstimate {
  const { own, known, foe } = setUp(setup);
  const results: FightEstimate[] = [];
  const go = (index: number, equipment: EquippedItem[]) => {
    const slot = combat.slots[index];
    if (!slot) {
      for (const stanceId of [id("Slash"), id("Stab")]) {
        const stances = [{ weaponType: id("Sword"), stance: stanceId }];
        const result = estimateFight({ ...own, equipment, stances }, known, foe.id);
        if (result) results.push(result);
      }
      return;
    }
    go(index + 1, equipment);
    const wielded = equipment.map(({ item }) => item && known.items.get(item)?.equipment);
    if (wielded.some((entry) => entry?.occupiesSlots.includes(slot.id))) return;
    for (const item of setup.items) {
      if (item.equipment?.type !== slot.type) continue;
      go(index + 1, [...equipment, worn(slot.id.slice(11), item.name)]);
    }
  };
  go(0, []);
  const survives = ({ survivalChance }: FightEstimate) => survivalChance >= 0.999;
  const [best] = results.sort(
    (a, b) =>
      Number(survives(b)) - Number(survives(a)) ||
      (survives(a) ? 0 : b.survivalChance - a.survivalChance) ||
      b.killsPerHour - a.killsPerHour ||
      a.damageTakenPerKill - b.damageTakenPerKill,
  );
  if (!best) throw new Error("žádná kombinace");
  return best;
}

/** Malý opakovatelný generátor, aby se neúspěch dal zopakovat. */
function randomItems(seed: number): Item[] {
  let state = seed;
  const next = (from: number, to: number) => {
    state = (state * 48271) % 2147483647;
    return from + (state % (to - from + 1));
  };
  const armour = ["Helmet", "Torso", "Offhand"].flatMap((type) =>
    [1, 2, 3].map((index) =>
      gear(`${type}${index}`, type, {
        stats: {
          SlashAttackBonus: next(-10, 30),
          SlashDefenceBonus: next(-10, 40),
          MeleeStrengthBonus: next(-5, 25),
        },
        modifiers: next(0, 2) === 0 ? [bonus("FlatMaxHitpoints", next(1, 10))] : [],
      }),
    ),
  );
  return [sword, twoHanded, ...armour];
}

describe("bestGear", () => {
  it.each([1, 2, 3, 4, 5, 6])("najde totéž co úplné prohledání (výběr %i)", (seed) => {
    const setup: Setup = {
      items: randomItems(seed),
      // Lichý výběr má slabého nepřítele, sudý nebezpečného.
      enemy: seed % 2 ? {} : { levels: quantities({ Hitpoints: 60, Attack: 60, Strength: 60 }) },
    };
    const found = byStyle(search(setup), "Melee");
    const expected = tryEverything(setup);
    expect(found.exhaustive).toBe(true);
    expect(found.fight.survivalChance).toBeCloseTo(expected.survivalChance, 2);
    expect(found.fight.killsPerHour).toBeGreaterThanOrEqual(expected.killsPerHour * 0.995);
  });

  it("obouruční zbraň nechá druhou ruku prázdnou", () => {
    const shield = gear("Shield", "Offhand", { stats: { SlashDefenceBonus: 5 } });
    const { equipment } = byStyle(search({ items: [twoHanded, shield] }), "Melee");
    expect(names(equipment)).toEqual(["Greatsword"]);
    expect(equipment.find(({ slot }) => slot === id("Offhand"))).toMatchObject({
      item: twoHanded.id,
      occupiedByOtherSlot: true,
    });
  });

  it("vynechá kusy, na které chybí úroveň", () => {
    const best = weapon("Best", "Sword", {
      stats: { AttackInterval: 2400, MeleeStrengthBonus: 200 },
      info: { requirements: [{ type: "level", skill: id("Attack"), level: 31 }] },
    });
    expect(names(byStyle(search({ items: [sword, best] }), "Melee").equipment)).toEqual(["Sword"]);
  });

  it("k luku vybere správné střelivo a řekne, na jak dlouho vystačí", () => {
    const items = [bow, ammo("Arrow", "Arrows", 5), ammo("Bolt", "Bolts", 90)];
    const { equipment, supplies } = byStyle(search({ items }), "Ranged");
    expect(names(equipment)).toEqual(["Arrow", "Bow"]);
    expect(supplies?.item).toBe(id("Arrow"));
    // 5000 střel po 2,4 s a k tomu prodlevy mezi souboji.
    expect(supplies?.lastsForMs).toBeGreaterThan(5000 * 2400);
  });

  it("bez zásoby střeliva styl nenabídne a řekne proč", () => {
    const items = [bow, ammo("Arrow", "Arrows", 5)];
    const report = search({ items, amounts: { Arrow: 100 } });
    expect(report.styles.map(({ style }) => style)).not.toContain(id("Ranged"));
    const missing = report.unavailable.find(({ style }) => style === id("Ranged"));
    expect(missing?.reason).toContain("střelivo");
  });

  it("bonus setu převáží silnější jednotlivé kusy", () => {
    const parts = [
      gear("SetHelmet", "Helmet", { stats: { MeleeStrengthBonus: 1 } }),
      gear("SetTorso", "Torso", { stats: { MeleeStrengthBonus: 1 } }),
    ];
    const strong = [
      gear("StrongHelmet", "Helmet", { stats: { MeleeStrengthBonus: 8 } }),
      gear("StrongTorso", "Torso", { stats: { MeleeStrengthBonus: 8 } }),
    ];
    const setBonuses: GameData["setBonuses"] = [
      {
        id: id("Set"),
        name: "Set",
        items: parts.map((item) => item.id),
        tiers: [
          {
            itemCount: 2,
            bonuses: { modifiers: [bonus("FlatMaxHit", 90)], effects: [], unsupportedEffects: 0 },
          },
        ],
      },
    ];
    const items = [sword, ...parts, ...strong];
    const pick = (data: Partial<GameData>) =>
      names(byStyle(search({ items, data }), "Melee").equipment);
    expect(pick({ setBonuses })).toEqual(["SetHelmet", "Sword", "SetTorso"]);
    expect(pick({})).toEqual(["StrongHelmet", "Sword", "StrongTorso"]);
  });

  it("použije i kusy z uložených sestav a vypíše změny po slotech", () => {
    const old = gear("OldHelmet", "Helmet", { stats: { MeleeStrengthBonus: 1 } });
    const stored = gear("StoredHelmet", "Helmet", { stats: { MeleeStrengthBonus: 30 } });
    const { own, known, foe } = setUp({
      items: [sword, old, stored],
      worn: [worn("Weapon", "Sword"), worn("Helmet", "OldHelmet")],
      state: { bank: [] },
    });
    const [loadout] = own.loadouts;
    const loadouts = [{ ...loadout, equipment: [worn("Helmet", "StoredHelmet")] }];
    const report = bestGear({ ...own, loadouts } as GameState, known, foe.id);
    expect(report && byStyle(report, "Melee").changes).toEqual([
      { slot: id("Helmet"), from: old.id, to: stored.id },
    ]);
    expect(report?.current?.fight.killsPerHour).toBeLessThan(
      report?.styles[0]?.fight.killsPerHour ?? 0,
    );
  });

  it("nebezpečný souboj označí a u neznámých efektů neručí za bezpečí", () => {
    const deadly = { levels: quantities({ Hitpoints: 200, Attack: 200, Strength: 300 }) };
    expect(byStyle(search({ items: [sword], enemy: deadly }), "Melee").safety).toBe("unsafe");
    const weak = { levels: quantities({ Hitpoints: 1, Attack: 1, Strength: 1, Defence: 1 }) };
    expect(byStyle(search({ items: [sword], enemy: weak }), "Melee").safety).toBe("safe");
    const passive = {
      id: id("Curse"),
      name: "Curse",
      bonuses: { modifiers: [], effects: [], unsupportedEffects: 1 },
    };
    const report = search({
      items: [sword],
      enemy: { ...weak, passives: [passive.id] },
      data: { combat: { ...combat, passives: new Map([[passive.id, passive]]) } },
    });
    expect(byStyle(report, "Melee").safety).toBe("unknown");
  });

  it("po vypršení času vrátí použitelnou sestavu a přizná neúplnost", () => {
    const items = [
      sword,
      ...["Helmet", "Torso", "Offhand"].flatMap((type) =>
        Array.from({ length: 9 }, (_, index) =>
          gear(`${type}${index}`, type, {
            stats: { SlashAttackBonus: index * 3, SlashDefenceBonus: 30 - index * 3 },
          }),
        ),
      ),
    ];
    let time = 0;
    const report = search({ items, options: { now: () => ++time, searchMs: 0 } });
    const found = byStyle(report, "Melee");
    expect(found.exhaustive).toBe(false);
    expect(found.fight.winnable).toBe(true);
    expect(names(found.equipment)).toHaveLength(4);
    expect(byStyle(search({ items }), "Melee").exhaustive).toBe(true);
  });

  it("neznámý nepřítel nemá žádnou radu", () => {
    const { own, known } = setUp({ items: [sword] });
    expect(bestGear(own, known, id("Nobody"))).toBeNull();
  });
});
