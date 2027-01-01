import { describe, expect, it } from "vitest";
import type { EnemyGoal } from "../src/contracts/advice.js";
import type { Enemy, GameData, Item, Recipe } from "../src/contracts/game-data.js";
import type { GameState } from "../src/contracts/game-state.js";
import { checkGear, chooseEnemies, Scout } from "../src/engine/enemies.js";
import { bestFightFor, fightOptions } from "../src/engine/fight-options.js";
import { bestGear } from "../src/engine/gear.js";
import { upgrades } from "../src/engine/upgrades.js";
import {
  combat,
  gear,
  quantities,
  rat,
  type Setup,
  setUp,
  stance,
  sword,
  weapon,
  worn,
} from "./support/combat-data.js";
import { id } from "./support/game-data-source.js";

const plain = (name: string, changes: Partial<Item> = {}): Item => ({
  ...gear(name, "Ring", {}),
  equipment: null,
  ...changes,
});
const bread = plain("Bread", { healing: 50 });
const pelt = plain("Pelt", { sellsFor: { id: id("GoldPieces"), quantity: 10 } });
const drop = (item: string, chance: number) => ({
  item: id(item),
  minQuantity: 1,
  maxQuantity: 3,
  chance,
  trigger: "completion" as const,
  group: "random" as const,
});

const WEAK: Partial<Enemy> = {
  levels: quantities({ Hitpoints: 5, Attack: 1, Strength: 1, Defence: 1 }),
  drops: [drop("Pelt", 0.5)],
  currencyRewards: [{ currency: id("GoldPieces"), minQuantity: 10, maxQuantity: 30, chance: 1 }],
};

const stances = new Map(
  [...combat.stances].map(([key, stance]) => [
    key,
    { ...stance, experience: [{ skill: id("Attack"), perDamage: 0.4 }] },
  ]),
);

/** Každý nepřítel dostane vlastní oblast. */
function world(enemies: Enemy[], setup: Partial<Setup> = {}, level = 1) {
  const areas = enemies.map((enemy) => ({
    id: id(`${enemy.name}Area`),
    name: `${enemy.name}Area`,
    category: null,
    enemies: [enemy.id],
    darkness: 0,
    passives: [],
    effect: null,
    requirements:
      enemy.name === "Locked"
        ? [{ type: "level" as const, skill: id("Attack"), level: 99 }]
        : [{ type: "level" as const, skill: id("Attack"), level }],
  }));
  return setUp({
    items: [sword, bread, pelt],
    amounts: { Bread: 5000 },
    ...setup,
    data: {
      enemies: new Map(enemies.map((enemy) => [enemy.id, enemy])),
      combat: { ...combat, stances, areas: new Map(areas.map((area) => [area.id, area])) },
      ...setup.data,
    },
  });
}
const named = (name: string, changes: Partial<Enemy> = {}) =>
  rat({ ...WEAK, ...changes, id: id(name), name });
const choose = ({ own, known }: ReturnType<typeof world>, goal: EnemyGoal) =>
  chooseEnemies(own, known, goal);
const ids = (list: { enemy: string }[]) => list.map(({ enemy }) => enemy.slice(11));

describe("fightOptions", () => {
  const NOTHING = { skills: [], enemies: [] };

  it("nabídne jen souboje vhodné bez dozoru", () => {
    const deadly = named("Deadly", {
      levels: quantities({ Hitpoints: 50, Attack: 200, Strength: 300, Defence: 1 }),
    });
    const { own, known } = world([deadly, named("Mouse"), named("Locked")]);
    const wanted = {
      skills: [],
      enemies: ["Deadly", "Locked", "Nic"].map((name) => ({ enemy: id(name), style: null })),
    };
    for (const request of [NOTHING, wanted]) {
      expect(fightOptions(own, known, request)).toMatchObject([
        { enemy: id("Mouse"), name: "Mouse", area: "MouseArea", food: { item: bread.id } },
      ]);
    }
  });

  it("řekne, co před soubojem změnit, a jídlo počítá jen to nasazené", () => {
    const cheese = plain("Cheese", { healing: 10 });
    const only = (state: Partial<GameState>) => {
      const { own, known } = world([named("Mouse")], {
        items: [sword, bread, cheese],
        amounts: { Bread: 5000, Cheese: 1 },
        state,
      });
      return fightOptions(own, known, NOTHING)[0];
    };
    const food = (item: string) => [{ entity: id("Combat"), item: id(item) }];
    const equipment = [worn("Weapon", "Sword")];

    expect(only({ food: food("Cheese") })?.setup).toEqual([
      "vezmi si Sword",
      "nasaď do boje jídlo Bread",
    ]);
    expect(only({ equipment })?.setup).toEqual(["nasaď do boje jídlo Bread"]);
    const ready = only({ equipment, food: food("Bread") });
    expect(ready).toMatchObject({ setup: [], wornFood: { item: bread.id } });
    expect(ready?.wornFood).toEqual(ready?.food);

    const stance = ready?.gear.fight.player.stance === id("Stab") ? "Slash" : "Stab";
    const stances = [{ weaponType: id("Sword"), stance: id(stance) }];
    const other = only({ equipment, food: food("Bread"), stances });
    expect(other?.stance.isChosen).toBe(other?.gear.fight.player.stance === id(stance));
  });

  it("souboj, který jde přežít jen s jídlem, přidá jen kvůli cíli", () => {
    const tough = named("Tough", {
      levels: quantities({ Hitpoints: 120, Attack: 20, Strength: 1, Defence: 1 }),
    });
    const { own, known } = world([tough]);
    const wanted = { skills: [], enemies: [{ enemy: tough.id, style: null }] };
    expect(fightOptions(own, known, NOTHING)).toEqual([]);
    expect(fightOptions(own, known, wanted)).toMatchObject([{ enemy: tough.id, needsFood: true }]);
    const hungry = world([tough], { amounts: { Bread: 1 } });
    expect(fightOptions(hungry.own, hungry.known, wanted)).toEqual([]);

    // Zásah těsně pod čtvrtinou zdraví je bez rezervy na krvácení a jed moc.
    const scout = new Scout(own, known);
    const [gear] = scout.styles(tough.id);
    if (!gear) throw new Error("bez sestavy");
    const hitting = (share: number) => {
      const hardestHitTaken = gear.fight.player.maxHitpoints * share;
      return scout.risks({ ...gear, fight: { ...gear.fight, hardestHitTaken } }, true);
    };
    expect(hitting(0.21)).toEqual([]);
    expect(hitting(0.24).join(" ")).toContain("Nejtvrdší zásah");
  });

  it("stejný souboj kvůli cíli nepřidá podruhé", () => {
    const { own, known } = world([named("Mouse")]);
    const wanted = { skills: [id("Attack")], enemies: [{ enemy: id("Mouse"), style: null }] };
    const options = fightOptions(own, known, wanted);
    const keys = options.map(({ enemy, gear }) => `${enemy} ${gear.fight.player.stance}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.length).toBeGreaterThan(0);
  });

  it("na trénink najde vhodný postoj, i když ho u slibnějších soubojů zbraň neumí", () => {
    const block = stance("Block", "Melee");
    const trained = [{ skill: id("Defence"), perDamage: 0.4 }];
    const scimitar = weapon("Scimitar", "Scimitar", {
      stats: { AttackInterval: 2400, MeleeStrengthBonus: 30 },
    });
    const evading = (stat: string) => quantities({ AttackInterval: 3000, [stat]: 2000 });
    const slashed = ["A", "B", "C", "D", "E"].map((name) =>
      named(name, { stats: evading("StabDefenceBonus") }),
    );
    const stabbed = named("Stabbed", { stats: evading("SlashDefenceBonus") });
    const { own, known } = world([...slashed, stabbed], {
      items: [sword, scimitar, bread],
    });
    const data: GameData = {
      ...known,
      combat: {
        ...known.combat,
        stances: new Map([...stances, [block.id, { ...block, experience: trained }]]),
        weaponStances: new Map([
          [id("Sword"), [id("Stab"), block.id]],
          [id("Scimitar"), [id("Slash")]],
        ]),
      },
    };
    const scout = new Scout(own, data);
    const held = (enemy: string) =>
      scout.gear(id(enemy))?.equipment.find(({ slot }) => slot === id("Weapon"))?.item;
    expect([held("A"), held("Stabbed")]).toEqual([scimitar.id, sword.id]);

    const best = bestFightFor(id("Defence"), data, scout);
    expect(best?.fight.player.stance).toBe(block.id);
    expect(best?.equipment.find(({ slot }) => slot === id("Weapon"))?.item).toBe(sword.id);
  });
});

describe("chooseEnemies", () => {
  it("nebezpečného nepřítele nedoporučí a řekne proč", () => {
    const deadly = named("Deadly", {
      levels: quantities({ Hitpoints: 50, Attack: 200, Strength: 300, Defence: 1 }),
    });
    const report = choose(world([deadly, named("Mouse")]), { type: "xp" });
    expect(ids(report.recommended)).not.toContain("Deadly");
    expect(report.risky[0]).toMatchObject({ enemy: id("Deadly") });
    expect(report.risky[0]?.risks.join(" ")).toContain("Nejtvrdší zásah");
  });

  it("bez jídla není doporučený ani slabý nepřítel, který zraňuje", () => {
    const report = choose(world([named("Mouse")], { amounts: { Bread: 0 } }), { type: "xp" });
    expect(report.recommended).toEqual([]);
    expect(report.risky[0]?.risks).toEqual(["V bance nemáš žádné jídlo."]);
    const fed = choose(world([named("Mouse")]), { type: "xp" });
    expect(ids(fed.recommended)).toEqual(["Mouse"]);
    const [mouse] = fed.recommended;
    // 5000 chlebů po 50.
    const hours = (5000 * 50) / (mouse?.gear.fight.damageTakenPerHour ?? 0);
    expect(mouse?.food).toMatchObject({ item: bread.id });
    expect((mouse?.food?.lastsForMs ?? 0) / 3_600_000).toBeCloseTo(hours);
  });

  it("zamčené oblasti a dungeony vyjmenuje s důvodem", () => {
    const { own, known } = world([named("Mouse"), named("Locked")]);
    const boss = named("Boss");
    const enemies = new Map([...known.enemies, [boss.id, boss]]);
    const { recommended, unavailable } = chooseEnemies(own, { ...known, enemies }, { type: "xp" });
    expect(ids(recommended)).toEqual(["Mouse"]);
    expect(ids(unavailable)).toEqual(["Locked", "Boss"]);
    expect(unavailable[0]?.reason).toContain("odemčenou");
    expect(unavailable[1]?.reason).toContain("dungeonu");
  });

  it("GP počítá z peněz i prodejní ceny kořisti", () => {
    const [mouse] = choose(world([named("Mouse")]), { type: "gp" }).recommended;
    // Průměrně 20 GP a polovina případů po dvou kožešinách za 10.
    const kills = mouse?.gear.fight.killsPerHour ?? 0;
    expect((mouse?.valuePerHour ?? 0) / kills).toBeCloseTo(30);
  });

  it("nepřítele bez zisku uvede s důvodem", () => {
    const poor = named("Poor", { drops: [], currencyRewards: [] });
    const { recommended, unavailable } = choose(world([poor]), { type: "gp" });
    expect(recommended).toEqual([]);
    expect(unavailable).toEqual([{ enemy: poor.id, reason: "K tomuhle cíli nic nepřináší." }]);
  });

  it("u dropu a slayer úkolu odhadne čas", () => {
    const enemies = [named("Mouse"), named("Bird", { drops: [] })];
    const drops = choose(world(enemies), { type: "drop", item: pelt.id });
    expect(ids(drops.recommended)).toEqual(["Mouse"]);
    const [mouse] = drops.recommended;
    // Kus na zabití, tedy přesně jeden souboj i s prodlevou.
    const cycle = 3_600_000 / (mouse?.gear.fight.killsPerHour ?? 0);
    expect(mouse?.estimatedMs).toBeCloseTo(cycle);

    const task = { master: id("Kuren"), enemy: id("Bird"), killed: 5, total: 25, active: true };
    const tasks = world(enemies, { state: { slayerTasks: [task] } });
    const [bird] = choose(tasks, { type: "slayerTask" }).recommended;
    expect(bird).toMatchObject({ enemy: id("Bird"), task });
    const each = 3_600_000 / (bird?.gear.fight.killsPerHour ?? 0);
    expect(bird?.estimatedMs).toBeCloseTo(20 * each);
  });
});

describe("checkGear", () => {
  const check = ({ own, known }: ReturnType<typeof world>, enemy: Enemy) => {
    const report = bestGear(own, known, enemy.id);
    if (!report) throw new Error("bez výsledku");
    return checkGear(report, enemy, new Scout(own, known));
  };

  it("doporučí styl, jen když se hodí k hraní bez dozoru", () => {
    const mouse = named("Mouse");
    const fed = check(world([mouse]), mouse);
    expect(fed).toMatchObject({ recommended: fed.styles[0]?.style, locked: null });
    const hungry = check(world([mouse], { amounts: { Bread: 0 } }), mouse);
    expect(hungry.recommended).toBeNull();
    expect(hungry.idle[0]?.risks).toEqual(["V bance nemáš žádné jídlo."]);
  });

  it("u zamčeného nepřítele řekne důvod", () => {
    const locked = named("Locked");
    expect(check(world([locked]), locked).locked).toContain("odemčenou");
  });
});

describe("upgrades", () => {
  const strong = weapon("Strong", "Sword", {
    stats: { AttackInterval: 2400, MeleeStrengthBonus: 80 },
  });
  const locked = weapon("LockedSword", "Sword", {
    stats: { AttackInterval: 2400, MeleeStrengthBonus: 300 },
    info: { requirements: [{ type: "level", skill: id("Attack"), level: 99 }] },
  });
  const bar = plain("Bar");
  const target = named("Mouse", { levels: quantities({ Hitpoints: 40, Attack: 1, Defence: 1 }) });
  const find = (data: Partial<GameData>, amounts: Record<string, number> = {}) => {
    const items = [sword, bread, pelt, strong, locked, bar];
    const owned = { Strong: 0, LockedSword: 0, Bar: 0, Pelt: 0, Bread: 5000, ...amounts };
    const setup = world([target, named("Bird", { drops: [drop("Bar", 1)] })], {
      items,
      amounts: owned,
      data,
    });
    const own = { ...setup.own, bank: setup.own.bank.filter(({ quantity }) => quantity > 0) };
    const report = upgrades(own, setup.known, target.id);
    if (!report) throw new Error("bez výsledku");
    return report;
  };
  const upgrade: GameData["offers"] = [
    {
      id: id("StrongUpgrade"),
      type: "upgrade",
      items: [{ id: strong.id, quantity: 1 }],
      costs: [{ id: bar.id, quantity: 4 }],
      requirements: [],
    },
  ];

  it("navrhne kus se způsobem získání, chybějícími surovinami a časem", () => {
    const { upgrades: found } = find({ offers: upgrade });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      item: strong.id,
      source: { type: "upgrade", id: id("StrongUpgrade") },
      missing: [{ id: bar.id, quantity: 4 }],
    });
    expect(found[0]?.gain).toBeGreaterThan(0.1);
    // Čtyři kusy po dvou z každého ptáka jsou dva souboje.
    expect(found[0]?.estimatedMs).toBeGreaterThan(0);
    expect(find({ offers: upgrade }, { Bar: 4 }).upgrades[0]).toMatchObject({
      missing: [],
      estimatedMs: 0,
    });
  });

  it("výrobu, na kterou chybí úroveň, nenabídne", () => {
    const recipe = (level: number) =>
      ({
        id: id("StrongRecipe"),
        name: "Strong",
        skill: id("Smithing"),
        kind: "artisan",
        category: null,
        subcategory: null,
        location: null,
        baseExperience: 1,
        intervalMs: { min: 2000, max: 2000 },
        brewing: null,
        steps: 1,
        ingredients: [],
        products: [
          { ...drop("Strong", 1), minQuantity: 1, maxQuantity: 1, group: "main" as const },
        ],
        currencyRewards: [],
        requirements: [{ type: "level", skill: id("Attack"), level }],
        nodeHealth: null,
        difficulty: null,
        obstacles: [],
        hunt: null,
      }) satisfies Recipe;
    const recipes = (level: number): GameData["recipes"] =>
      new Map([[id("Smithing"), new Map([[id("StrongRecipe"), recipe(level)]])]]);
    expect(find({ offers: [], recipes: recipes(1) }).upgrades[0]).toMatchObject({
      source: { type: "craft", skill: id("Smithing") },
      estimatedMs: 2000,
    });
    const late = find({ offers: [], recipes: recipes(99) });
    expect(late.upgrades).toEqual([]);
    expect(late.unreachable.map(({ item }) => item)).toEqual([strong.id]);
  });

  it("nákup bez peněz nemá odhad času", () => {
    const offers: GameData["offers"] = [
      {
        id: id("StrongShop"),
        type: "shop",
        items: [{ id: strong.id, quantity: 1 }],
        costs: [{ id: id("GoldPieces"), quantity: 500 }],
        requirements: [],
      },
    ];
    expect(find({ offers }).upgrades[0]).toMatchObject({
      source: { type: "shop" },
      missing: [{ id: id("GoldPieces"), quantity: 500 }],
      estimatedMs: null,
    });
  });
});
