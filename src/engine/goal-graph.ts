import type {
  Activity,
  ExtraStep,
  FightEstimate,
  FightLoadout,
  GoalFight,
  GoalTraining,
  PlanChoices,
  StepSource,
} from "../contracts/advice.js";
import type { GameId, Quantity } from "../contracts/common.js";
import type {
  Dungeon,
  Enemy,
  GameData,
  Quest,
  QuestGoal,
  QuestTask,
  Recipe,
  Requirement,
  StatisticCondition,
} from "../contracts/game-data.js";
import type { GameState, QuestProgress, SlayerTask } from "../contracts/game-state.js";
import { experienceForLevel, MAX_LEVEL } from "../save-reader/experience.js";
import { Acquirer } from "./acquisition.js";
import { production } from "./action-advice.js";
import { type BonusPool, collectBonuses } from "./bonuses.js";
import { type Scout, SHORTAGES } from "./enemies.js";
import { findArea } from "./fight.js";
import { Supplier } from "./fight-supplies.js";
import { loadoutFor } from "./loadout.js";
import { enemyName, itemName, plainName } from "./names.js";
import type { Outfit, Outfitter } from "./outfitting.js";
import { ownedQuantities } from "./owned.js";
import { passiveAdvice } from "./passive.js";
import { avoidedEnemies, missingOf, recipeId, sourceId } from "./plan-choices.js";
import type { Preparation } from "./preparation.js";
import { checkRequirements, statisticValue } from "./requirements.js";
import { canSustain, skillAdvice, supportedSkills, unsupportedReason } from "./skill-advice.js";
import { Trainer } from "./training.js";

const HOUR = 3_600_000;
/** Spotřeba je průměr. S rezervou suroviny před koncem tréninku nedojdou kvůli smůle. */
const MATERIAL_RESERVE = 1.05;
/** U kolika nejslibnějších nepřátel se kvůli kořisti počítá souboj. */
const ENEMY_LIMIT = 4;
const HITPOINTS: GameId = "MelvorBase:Hitpoints";
const GOLD: GameId = "MelvorBase:GoldPieces";
const SLAYER_COINS: GameId = "MelvorBase:SlayerCoins";
const FARMING: GameId = "MelvorBase:Farming";
const COMBAT_SKILL: GameId = "MelvorBase:Combat";
const HERBLORE: GameId = "MelvorBase:Herblore";
const ENEMY_KILLED: GameId = "MelvorBase:CombatEnemyKilled";
const ENEMY_TASKS: GameId = "MelvorBase:EnemyTasksCompleted";
const MASTER_TASKS: GameId = "MelvorBase:SlayerMasterTasksCompleted";
const ITEM_FOUND: GameId = "MelvorBase:BankItemFound";
const HERBLORE_GAINED: GameId = "MelvorBase:HerbloreItemGained";
export const DUNGEON_COMPLETED: GameId = "MelvorBase:CombatDungeonCompleted";

/** Jeden způsob, jak uzel splnit. Musí platit všechny podmínky a být všechny suroviny. */
export interface Route {
  /** Co udělat, např. „Vyrob“ nebo „Kup“. Jen u předmětů. */
  verb: string;
  /** Čas jednoho provedení. Null, když ho appka nezná. */
  ms: number | null;
  /** Kolik kusů dá jedno provedení, u náhodné kořisti v průměru. */
  yields: number;
  /** Na jedno provedení. */
  needs: Quantity[];
  requires: string[];
  /** Náhodná kořist se nezaokrouhluje na celá provedení. */
  random: boolean;
  /** S dnešním vybavením to nejspíš nepůjde. */
  risky: boolean;
  /** Kolik soubojů s jedním nepřítelem znamená jedno provedení. */
  fight: GoalFight | null;
  /** V čem na nepřítele jít. */
  loadout: FightLoadout | null;
  /** Co jde vypnout, aby plán hledal jinou cestu. Prázdné, když to přímo chce cíl nebo quest. */
  activities: Activity[];
  /** Činnost ve skillu, která to dá. */
  recipe: Pick<Recipe, "skill" | "id" | "name"> | null;
  note: (runs: number) => string | null;
}

/** Předmět, nebo podmínka, která je buď splněná, nebo ne. */
export interface GoalNode {
  key: string;
  item: GameId | null;
  /** Měna se nepočítá na kusy. */
  currency: boolean;
  met: boolean;
  /** Jen spojuje jiné uzly, hráč s ní nic nedělá. */
  hidden: boolean;
  label: string;
  routes: Route[];
  /** Proč uzel žádnou cestu nemá. */
  blocked: string | null;
  /** Stejná věc na různé výši, např. dva levely jednoho skillu. */
  ladder: { group: string; height: number } | null;
  training?: GoalTraining;
  /** Počítadlo ve hře. Předměty a levely ho mají i bez něj. */
  counter?: { source: StepSource; target: number };
}

/** Jak se připravit na souboje, na které hráč teď nemá. */
export type Preparations = ReadonlyMap<string, readonly Preparation[]>;

export const fightKey = ({ enemy, style }: Pick<GoalFight, "enemy" | "style">): string =>
  `${enemy} ${style ?? ""}`;

const HOPELESS = "podle výpočtu na to nestačí ani 128 hodin přípravy";

const extraKey = ({ item, until }: ExtraStep): string => `extra:${item}:${until}`;
export const itemKey = (item: GameId): string => `item:${item}`;

export const count = (value: number): string =>
  Math.ceil(value - 1e-9)
    .toString()
    .replace(/\B(?=(\d{3})+$)/g, "\u00a0");

/** Zaokrouhlená doba, např. „1 h 20 min“. */
const duration = (ms: number): string => {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [hours > 0 && `${count(hours)} h`, rest > 0 && `${rest} min`].filter(Boolean).join(" ");
};

/** Nedokončený slayer úkol na nepřítele. Přednost má ten zrovna vybraný. */
export function openTask(state: GameState, enemy: GameId): SlayerTask | null {
  const tasks = state.slayerTasks.filter(
    (task) => task.enemy === enemy && task.killed < task.total,
  );
  return tasks.find(({ active }) => active) ?? tasks[0] ?? null;
}

const times = (value: number): string => (value > 1 ? `, ${count(value)}×` : "");

const route = (changes: Partial<Route>): Route => ({
  verb: "Získej",
  ms: null,
  yields: 1,
  needs: [],
  requires: [],
  random: false,
  risky: false,
  fight: null,
  loadout: null,
  activities: [],
  recipe: null,
  note: () => null,
  ...changes,
});

/** Převede pevný počet provedení na jediný krok. */
function repeated(source: Route, runs: number): Route {
  return {
    ...source,
    ms: source.ms === null ? null : source.ms * runs,
    yields: 1,
    fight: source.fight && { ...source.fight, kills: source.fight.kills * runs },
    needs: source.needs.map(({ id, quantity }) => ({ id, quantity: quantity * runs })),
    note: () => source.note(runs),
  };
}

/** Postupně staví uzly, na kterých cíl závisí. Zahrne i to, co má hráč teprve odemknout. */
export class GoalGraph {
  readonly #state: GameState;
  readonly #data: GameData;
  readonly #scout: Scout;
  readonly #allDrops: boolean;
  readonly #preparations: Preparations;
  readonly #trainer: Trainer;
  /** Null, když se zásoby na souboje nemají plánovat. */
  readonly #supplier: Supplier | null;
  /** Jestli mají být suroviny na trénink vlastní kroky. */
  readonly #materials: boolean;
  readonly #outfitter: Outfitter | null;
  readonly #nodes = new Map<string, GoalNode>();
  readonly #builders = new Map<string, () => GoalNode>();
  readonly #recipes = new Map<GameId, Recipe[]>();
  readonly #pools = new Map<GameId, BonusPool>();
  readonly #allRecipes: GameData["recipes"];
  /** Přípravy od hráče, které ještě nejsou hotové. */
  readonly #extras: ExtraStep[] = [];
  #crops: ReadonlyMap<GameId, number> | null = null;
  readonly #made = new Map<Recipe, Omit<Route, "yields"> & { products: Quantity[] }>();
  readonly #quests = new Set<GameId>();
  /** Nasazení předmětu a co je k němu potřeba. */
  readonly #equips = new Map<string, { item: GameId; requirements: Requirement[] }>();

  constructor(
    state: GameState,
    data: GameData,
    scout: Scout,
    /** Kořist z boje i u věcí, které jde získat jinak. Počítá se mnohem déle. */
    {
      allDrops = false,
      preparations = new Map(),
      supplies = false,
      materials = false,
      choices = {},
      recipes = data.recipes,
      outfitter = null,
    }: {
      allDrops?: boolean;
      preparations?: Preparations;
      supplies?: boolean;
      materials?: boolean;
      choices?: PlanChoices;
      /** Všechny recepty i s vypnutými. Bez nich by nešlo splnit, co přímo chce quest. */
      recipes?: GameData["recipes"];
      /** Bez něj se na trénink bojových skillů nic nového nevyrábí. */
      outfitter?: Outfitter | null;
    } = {},
  ) {
    const acquirer = new Acquirer(state, data, scout);
    this.#supplier = supplies ? new Supplier(state, data, acquirer) : null;
    this.#materials = materials;
    this.#outfitter = outfitter;
    this.#preparations = preparations;
    this.#allDrops = allDrops;
    this.#state = state;
    this.#data = data;
    this.#scout = scout;
    this.#trainer = new Trainer(state, data, scout, acquirer, avoidedEnemies(choices));
    this.#allRecipes = recipes;
    for (const extra of choices.prepare ?? []) {
      if (missingOf(state, extra) > 0) this.#extras.push(extra);
    }
    for (const recipe of [...data.recipes.values()].flatMap((own) => [...own.values()])) {
      for (const item of new Set(recipe.products.map((product) => product.item))) {
        this.#recipes.set(item, [...(this.#recipes.get(item) ?? []), recipe]);
      }
    }
  }

  node(key: string): GoalNode {
    let node = this.#nodes.get(key);
    if (!node) {
      const build = this.#builders.get(key);
      if (!build) throw new Error(`Neznámý uzel ${key}.`);
      node = build();
      this.#nodes.set(key, node);
      for (const extra of this.#extras) if (extra.before === key) this.#prepare(node, extra);
    }
    return node;
  }

  /** Přípravy, jejichž krok v plánu není, se udělají před cílem. Vrátí, jestli nějaké byly. */
  adopt(root: string, planned: ReadonlySet<string>): boolean {
    const lost = this.#extras.filter((extra) => !planned.has(extraKey(extra)));
    for (const extra of lost) this.#prepare(this.node(root), extra);
    return lost.length > 0;
  }

  #prepare(node: GoalNode, extra: ExtraStep): void {
    const key = extraKey(extra);
    const { item } = extra;
    const owned = ownedQuantities(this.#state).get(item) ?? 0;
    const needs = [{ id: item, quantity: owned + missingOf(this.#state, extra) }];
    this.#add(key, "Vlastní příprava", false, [route({ ms: 0, needs })], true);
    node.routes = node.routes.map((own) => ({ ...own, requires: [...own.requires, key] }));
  }

  item(item: GameId): string {
    const key = itemKey(item);
    this.#register(key, () => ({
      key,
      item,
      currency: !this.#data.items.has(item),
      met: false,
      hidden: false,
      label: itemName(item, this.#data),
      routes: this.#data.items.has(item) ? this.#itemRoutes(item) : [this.#currency(item)],
      blocked: "appka pro to nezná žádný zdroj",
      ladder: null,
    }));
    return key;
  }

  /** Jedna výhra, i kdyby jich hráč už několik měl. */
  victory(id: GameId): string {
    const key = `victory:${id}`;
    const enemy = this.#data.enemies.get(id);
    const hopeless = this.#preparations.get(fightKey({ enemy: id, style: null }))?.length === 0;
    const label = `Poraz ${enemyName(id, this.#data)}`;
    const routes = () => (enemy && !hopeless ? this.#kill(enemy) : []);
    this.#add(key, label, false, routes, false, hopeless ? HOPELESS : undefined);
    return key;
  }

  /** Zbytek slayer úkolu v jedné sestavě, se kterou ho jde celý dobít. */
  slayerTask(id: GameId): string {
    const key = `slayerTask:${id}`;
    const enemy = this.#data.enemies.get(id);
    const task = openTask(this.#state, id);
    const left = task ? task.total - task.killed : 0;
    const hopeless = this.#preparations.get(fightKey({ enemy: id, style: null }))?.length === 0;
    const reason = `${HOPELESS}, nebo na tolik soubojů nejde sehnat jídlo`;
    const label = `Dodělej slayer úkol: ${count(left)}× ${enemyName(id, this.#data)}`;
    const routes = () =>
      enemy && !hopeless
        ? this.#kill(enemy, null, left).map((source) => {
            const total = repeated(source, left);
            const choice = task?.active ? null : "Vyber si ho nejdřív u Slayer mastera.";
            return {
              ...total,
              note: () => [choice, total.note(1)].filter(Boolean).join(" ") || null,
            };
          })
        : [];
    const source: StepSource = { type: "slayerTask", enemy: id };
    const counter = task ? { source, target: task.total } : undefined;
    this.#add(key, label, task === null, routes, false, hopeless ? reason : undefined, counter);
    return key;
  }

  /** Jedno provedení akce se vším, co k ní chybí. */
  action(skill: GameId, id: GameId): string {
    const key = `action:${skill}:${id}`;
    const recipe = this.#allRecipes.get(skill)?.get(id);
    this.#add(key, `${plainName(skill)}: ${recipe?.name ?? plainName(id)}`, false, () => {
      if (!recipe) return [];
      const { products: _, ...made } = this.#production(recipe);
      return [{ ...made, yields: 1, note: () => "Od téhle chvíle ji můžeš dělat." }];
    });
    return key;
  }

  require(requirement: Requirement): string {
    const { key, build } = this.#describe(requirement);
    this.#register(key, () => {
      const [result] = checkRequirements([requirement], this.#state, this.#data);
      const met = result?.status === "met";
      const node: GoalNode = {
        key,
        item: null,
        currency: false,
        met,
        hidden: false,
        label: key,
        routes: [],
        blocked: null,
        ladder: null,
        ...build(met),
      };
      if (result?.status !== "unknown" || node.hidden) return node;
      const unsure = "Appka neumí ověřit, jestli to už nemáš.";
      const routes = node.routes.map((own) => ({
        ...own,
        note: (runs: number) => [own.note(runs), unsure].filter(Boolean).join(" "),
      }));
      return { ...node, routes };
    });
    return key;
  }

  #register(key: string, build: () => GoalNode): void {
    if (!this.#builders.has(key)) this.#builders.set(key, build);
  }

  #requireAll(requirements: readonly Requirement[]): string[] {
    return requirements.map((requirement) => this.require(requirement));
  }

  /** Splněný uzel cestu nepotřebuje, proto se dostane jen popis. */
  #describe(requirement: Requirement): {
    key: string;
    build: (met: boolean) => Partial<GoalNode>;
  } {
    const data = this.#data;
    switch (requirement.type) {
      case "level": {
        const { skill, level } = requirement;
        const group = `level:${skill}`;
        return {
          key: `${group}:${level}`,
          build: (met) => ({
            label: `Vytrénuj ${plainName(skill)} na level ${level}`,
            ladder: { group, height: level },
            training: { skill, level },
            blocked: `nejvyšší level je ${MAX_LEVEL}`,
            routes: met || level > MAX_LEVEL ? [] : this.#trainings(skill, level),
          }),
        };
      }
      case "shopPurchase": {
        const { purchase, amount } = requirement;
        return {
          key: `buy:${purchase}:${amount}`,
          build: (met) => {
            const offer = data.offers.find(({ id }) => id === purchase);
            const owned = this.#state.shopPurchases.find(({ id }) => id === purchase);
            const missing = amount - (owned?.quantity ?? 0);
            const name = data.shopPurchases.get(purchase)?.name ?? plainName(purchase);
            const buy =
              offer &&
              route({ ms: 0, needs: offer.costs, requires: this.#unless(met, offer.requirements) });
            return {
              label: `Kup v obchodě ${name}${amount > 1 ? ` (${amount}×)` : ""}`,
              blocked: "obchod to nenabízí",
              routes: buy && !met ? [repeated(buy, missing)] : [],
            };
          },
        };
      }
      case "masteryGuildRank": {
        const { skill, rank } = requirement;
        const name = data.guilds.get(skill)?.ranks.find(({ id }) => id === rank)?.name;
        return {
          key: `rank:${skill}:${rank}`,
          build: () => ({
            label: `Získej v guildě ${plainName(skill)} hodnost ${name ?? plainName(rank)}`,
            routes: [route({ note: () => "Body jsou za úkoly guildy." })],
          }),
        };
      }
      case "toolEquipped": {
        const { skill, item } = requirement;
        return this.#equip(`tool:${skill}:${item}`, item, "do opasku", data.items.get(item)?.tool);
      }
      case "itemEquipped": {
        const { item } = requirement;
        return this.#equip(`wear:${item}`, item, "na sebe", data.items.get(item)?.equipment);
      }
      case "techniqueLevel": {
        const { technique: id, level } = requirement;
        const technique = data.techniques.get(id);
        const group = `technique:${id}`;
        const cap = technique?.levelCap ?? 0;
        return {
          key: `${group}:${level}`,
          build: (met) => ({
            label: `Vytrénuj techniku ${technique?.name ?? plainName(id)} na level ${level}`,
            ladder: { group, height: level },
            blocked: `nejvyšší level techniky je ${cap}`,
            routes:
              met || level > cap
                ? []
                : [
                    route({
                      requires: this.#requireAll(technique?.requirements ?? []),
                      note: () => "Roste na tratích, které tuhle techniku používají.",
                    }),
                  ],
          }),
        };
      }
      case "statistic":
        return this.#statistic(requirement);
      case "questComplete": {
        const quest = data.quests.get(requirement.quest);
        return {
          key: `quest:${requirement.quest}`,
          build: (met) => ({
            label: `Dokonči quest ${quest?.name ?? plainName(requirement.quest)}`,
            blocked: this.#missingQuest(),
            routes: met || !quest ? [] : this.#questRoutes(quest),
          }),
        };
      }
      case "questStepActive": {
        const { quest: id, step, task } = requirement;
        const quest = data.quests.get(id);
        return {
          key: `during:${id}:${step}:${task ?? ""}`,
          build: (met) => {
            const progress = this.#progress(id);
            const over = progress?.status === "complete" || (progress?.steps[step]?.done ?? false);
            const label = `Krok ${step + 1} questu ${quest?.name ?? plainName(id)}`;
            if (met || over || !progress || !quest) {
              const blocked = over ? "tenhle krok questu už máš za sebou" : this.#missingQuest();
              return { label, hidden: true, blocked };
            }
            this.#buildQuest(quest, progress);
            const requires = this.#before(quest, step, task ?? 0);
            return { label, hidden: true, routes: [route({ ms: 0, requires })] };
          },
        };
      }
      case "anyOf": {
        const options = requirement.options.map((option) => this.require(option));
        return {
          key: `any:${options.join("|")}`,
          build: (met) => ({
            label: options.map((key) => this.node(key).label).join(" nebo "),
            hidden: true,
            routes: met ? [] : options.map((key) => route({ ms: 0, requires: [key] })),
          }),
        };
      }
      case "unsupported":
        return {
          key: `unknown:${requirement.sourceType}`,
          build: () => ({
            label: `Splň podmínku ${plainName(requirement.sourceType as GameId)}`,
            routes: [route({})],
          }),
        };
    }
  }

  #unless(met: boolean, requirements: readonly Requirement[]): string[] {
    return met ? [] : this.#requireAll(requirements);
  }

  /** Trénink v tom, co hráč má, a u boje i v tom, co si může nejdřív vyrobit. */
  #trainings(skill: GameId, level: number): Route[] {
    const isFought = !this.#allRecipes.has(skill);
    const outfits = isFought ? (this.#outfitter?.outfits(skill, level) ?? []) : [];
    return [this.#training(skill, level), ...outfits.map((outfit) => this.#outfitted(outfit))];
  }

  #outfitted({ gear, items, itemsMs, ms, todayMs }: Outfit): Route {
    const { enemy, player } = gear.fight;
    const name = enemyName(enemy, this.#data);
    const stance = this.#data.combat.stances.get(player.stance)?.name;
    const names = items.map((item) => itemName(item, this.#data)).join(", ");
    const today =
      todayMs === null
        ? "V tom, co už máš, to bezpečně nejde."
        : `V tom, co už máš, by trval asi ${duration(todayMs)}.`;
    return route({
      ms,
      needs: items.map((id) => ({ id, quantity: 1 })),
      loadout: this.#scout.loadout(gear),
      activities: [{ id: sourceId("enemy", enemy), name }],
      note: () =>
        `Nejrychleji: ${name} (postoj ${stance}). Nejdřív si pořiď ${names}, zabere to asi ${duration(itemsMs)}. Trénink pak potrvá asi ${duration(ms)}. ${today}`,
    });
  }

  #training(skill: GameId, level: number): Route {
    const training = this.#trainer.train(skill, level);
    if (!training) {
      const known = this.#data.recipes.get(skill)?.size ?? 0;
      const isLimited = known < (this.#allRecipes.get(skill)?.size ?? 0);
      const reason = "Ze zapnutých činností ho teď trénovat nejde.";
      return route({ note: () => (isLimited ? reason : this.#background(skill, level)) });
    }
    const phases = training.phases.map(({ action, from }, index) =>
      index === 0 ? action : `od levelu ${from} ${action}`,
    );
    const activities = new Map(training.phases.map(({ activity }) => [activity.id, activity]));
    const needs = this.#materials ? this.#shortages(training.costs) : [];
    const gathered = needs.length > 0 ? " Suroviny, které na to chybí, plán připraví předem." : "";
    return route({
      ms: this.#materials ? training.ownMs : training.ms,
      needs,
      activities: [...activities.values()],
      note: () => `Nejrychleji: ${phases.join(", ")}.${gathered}`,
    });
  }

  /** Suroviny, na které zásoby nestačí. Peníze trénink jen utrácí, shánět je nemusí. */
  #shortages(costs: readonly Quantity[]): Quantity[] {
    const owned = ownedQuantities(this.#state);
    return costs
      .filter(({ id, quantity }) => this.#data.items.has(id) && quantity > (owned.get(id) ?? 0))
      .map(({ id, quantity }) => ({ id, quantity: Math.ceil(quantity * MATERIAL_RESERVE) }));
  }

  /** Farming a Ranching rostou samy, takže do času cíle nepatří. Stačí říct, kdy to asi bude. */
  #background(skill: GameId, level: number): string {
    const passive = passiveAdvice(this.#state, this.#data, skill);
    if (!passive) return unsupportedReason(skill);
    const experience = this.#state.skills.find(({ id }) => id === skill)?.experience ?? 0;
    const missing = Math.max(0, experienceForLevel(level) - experience);
    const { runningXpPerHour: speed } = passive;
    if (speed <= 0) return "Roste na pozadí, ale teď tam nic neběží.";
    const hours = Math.ceil(missing / speed);
    return `Roste na pozadí. Tím, co tam běží teď, to potrvá asi ${count(hours)} h.`;
  }

  /** Jak dlouho na pozadí roste jedna úroda. */
  #growth(id: GameId, skill: GameId | null): string {
    if (skill !== FARMING) return "";
    this.#crops ??= new Map(
      passiveAdvice(this.#state, this.#data, skill)?.groups.flatMap(({ options }) =>
        options.map((option) => [option.id, option.growMs] as const),
      ),
    );
    const ms = this.#crops.get(id);
    return ms ? ` Jedna úroda roste na pozadí ${count(ms / HOUR)} h.` : "";
  }

  #equip(
    key: string,
    item: GameId,
    where: string,
    rules: { requirements: Requirement[] } | null | undefined,
  ) {
    const requirements = rules?.requirements ?? [];
    this.#equips.set(key, { item, requirements });
    const build = (met: boolean): Partial<GoalNode> => ({
      label: `Dej ${where} ${itemName(item, this.#data)}`,
      routes: met
        ? []
        : [
            route({
              ms: 0,
              needs: [{ id: item, quantity: 1 }],
              requires: this.#requireAll(requirements),
            }),
          ],
    });
    return { key, build };
  }

  /** Nasazení kusu, který vznikne dřív v tomtéž questu, takže se nevyrábí podruhé. */
  #equipMade(key: string, quest: GameId, requirements: Requirement[], goals: string[]): string {
    const own = `${key}@${quest}`;
    const requires = [...goals, ...this.#requireAll(requirements)];
    this.#add(own, this.node(key).label, false, [route({ ms: 0, requires })]);
    return own;
  }

  #statistic({ statistic, object, value }: StatisticCondition) {
    const group = `stat:${statistic}:${object ?? ""}`;
    const data = this.#data;
    const missing = value - statisticValue(this.#state, statistic, object);
    const name = object ? itemName(object, data) : "";
    const build = (met: boolean): Partial<GoalNode> => {
      const ladder = { group, height: value };
      const enemy = object && data.enemies.get(object);
      if (statistic === ENEMY_KILLED && enemy) {
        const label = `Poraz ${count(value)}× ${enemy.name}`;
        const routes = met ? [] : this.#kill(enemy).map((own) => repeated(own, missing));
        return { label, ladder, routes };
      }
      if (statistic === ENEMY_TASKS && enemy) {
        const requires = this.#unless(met, this.#access(enemy));
        return {
          label: `Dokonči ${count(value)}× slayer úkol na ${enemy.name}`,
          ladder,
          routes: [route({ requires, note: () => "Úkol se losuje, čas proto odhadnout nejde." })],
        };
      }
      if (statistic === MASTER_TASKS && object) {
        const master = data.slayerMasters.get(object);
        return {
          label: `Dokonči ${count(value)}× slayer úkol od ${master?.name ?? plainName(object)}`,
          ladder,
          routes: [
            route({
              requires: this.#unless(met, master?.requirements ?? []),
              note: () => (met ? null : `Zbývá ${count(missing)}.`),
            }),
          ],
        };
      }
      const dungeon = object && data.dungeons.get(object);
      if (statistic === DUNGEON_COMPLETED && dungeon) {
        return {
          label: `Dokonči ${value > 1 ? `${count(value)}× ` : ""}dungeon ${dungeon.name}`,
          ladder,
          routes: met ? [] : [repeated(this.#dungeon(dungeon), missing)],
        };
      }
      if (statistic === HERBLORE_GAINED && object) {
        return {
          label: `Uvař celkem ${count(value)}× ${name}`,
          ladder,
          blocked: "appka na to nezná recept",
          routes: met ? [] : this.#fresh(HERBLORE, object, missing),
        };
      }
      if (statistic === ITEM_FOUND && object && value === 1) {
        const needs = met ? [] : [{ id: object, quantity: 1 }];
        return { label: `Najdi ${name}`, hidden: true, routes: [route({ ms: 0, needs })] };
      }
      const what = plainName(statistic);
      return {
        label: `Splň statistiku ${what}${name && ` (${name})`}: ${count(value)}`,
        ladder,
        routes: [route({ note: () => (met ? null : `Zbývá ${count(missing)}.`) })],
      };
    };
    const counter = {
      source: { type: "statistic" as const, statistic, object: object ?? null },
      target: value,
    };
    return { key: `${group}:${value}`, build: (met: boolean) => ({ ...build(met), counter }) };
  }

  #access(enemy: Enemy): Requirement[] {
    return [...(findArea(this.#data, enemy.id)?.requirements ?? []), ...enemy.requirements];
  }

  /** Jedno zabití. `kills` je celý počet, když je předem známý. Nepřítel jen z dungeonu se počítá jako celý průchod. */
  #kill(enemy: Enemy, style: GameId | null = null, kills = 1): Route[] {
    const known = this.#preparations.get(fightKey({ enemy: enemy.id, style }));
    if (!known) return [this.#plainKill(enemy, style, kills)];
    if (known.length > 0) {
      return known.map((preparation) => this.#prepared(enemy, style, preparation, kills));
    }
    const plain = this.#plainKill(enemy, style, null);
    return [{ ...plain, ms: null, risky: true, note: () => `Pozor: ${HOPELESS}.` }];
  }

  /** Souboj, který po přípravě jde vyhrát s jídlem. */
  #prepared(enemy: Enemy, style: GameId | null, preparation: Preparation, kills: number): Route {
    const { fight, items, levels, uses } = preparation;
    const owned = ownedQuantities(this.#state);
    const untrained = levels.filter(
      ({ skill, level }) => (this.#state.skills.find(({ id }) => id === skill)?.level ?? 1) < level,
    );
    const isMissing = items.some(({ id }) => !owned.has(id)) || untrained.length > 0;
    const food = this.#supplier?.food() ?? preparation.food?.item ?? null;
    const loadout = loadoutFor(preparation, food, this.#state, this.#data);
    const requires = this.#requireAll(this.#access(enemy));
    if (isMissing) {
      const key = `ready:${enemy.id}:${preparation.style}`;
      const equips = items.flatMap(
        ({ id }) => this.#data.items.get(id)?.equipment?.requirements ?? [],
      );
      const wanted = levels.map((level): Requirement => ({ type: "level", ...level }));
      const own = route({
        ms: 0,
        needs: items,
        requires: [...new Set(this.#requireAll([...wanted, ...equips]))],
        loadout,
      });
      this.#add(key, `Obleč se na ${enemy.name}`, false, () => [own]);
      requires.push(key);
    }
    const note = (runs: number) => this.#meal(preparation, runs);
    const prepared = new Set(items.map(({ id }) => id));
    const { needs, stock } = this.#supplies(
      enemy.id,
      preparation.style,
      fight,
      uses,
      kills,
      prepared,
    );
    requires.push(...stock);
    return route({
      ms: HOUR / fight.killsPerHour,
      needs,
      requires,
      fight: { enemy: enemy.id, style, kills: 1 },
      loadout,
      note,
    });
  }

  #meal({ fight, food }: Preparation, runs: number): string {
    // Jídlo, které plán doplňuje, má přednost před zásobou jiného.
    const item = this.#supplier?.food() ?? food?.item;
    const healing = item && this.#data.items.get(item)?.healing;
    if (!healing || fight.damageTakenPerKill <= 0) return "Zvládneš to i bez jídla.";
    const pieces = count((fight.damageTakenPerKill * runs) / healing);
    const minutes = count(Math.max(1, fight.killTimeMs / 60_000));
    return `Jeden souboj trvá asi ${minutes} min. Bez jídla ho nemusíš přežít, sníš přibližně ${pieces}× ${itemName(item, this.#data)}.`;
  }

  #plainKill(enemy: Enemy, style: GameId | null, kills: number | null = 0): Route {
    if (!findArea(this.#data, enemy.id)) {
      const dungeon = [...this.#data.dungeons.values()].find(({ waves }) =>
        waves.some(({ enemies }) => enemies.some((entry) => entry.enemy === enemy.id)),
      );
      if (dungeon) return this.#dungeon(dungeon);
    }
    const requires = this.#requireAll(this.#access(enemy));
    const styles = this.#scout.styles(enemy.id);
    const gear = style ? styles.find((entry) => entry.style === style) : styles[0];
    const how = style && `Musíš použít styl ${plainName(style)}.`;
    if (!gear) {
      const reason = "S dnešním vybavením ho nejde porazit do hodiny.";
      const fight = { enemy: enemy.id, style, kills: 1 };
      return route({
        requires,
        risky: true,
        fight,
        note: () => [how, reason].filter(Boolean).join(" "),
      });
    }
    const risky = gear.safety === "unsafe";
    // Na souboj, který by postava nepřežila ani s jídlem, nemá smysl nic vyrábět.
    const isWorthIt =
      this.#supplier !== null &&
      kills !== null &&
      this.#scout.risks(gear, true).every((text) => SHORTAGES.includes(text));
    const { needs, stock, isComplete } = isWorthIt
      ? this.#supplies(enemy.id, gear.style, gear.fight, this.#scout.uses(gear), kills)
      : { needs: [], stock: [], isComplete: false };
    requires.push(...stock);
    // Zásoby, které plán doplní, už riziko nejsou.
    const [risk] = this.#scout
      .risks(gear)
      .filter((text) => !isComplete || !SHORTAGES.includes(text));
    const note = [how, risk].filter(Boolean).join(" ") || null;
    const ms = HOUR / gear.fight.killsPerHour;
    const fight = { enemy: enemy.id, style, kills: 1 };
    const loadout = this.#scout.loadout(gear);
    return route({ ms, needs, requires, risky, fight, loadout, note: () => note });
  }

  /** Jídlo, runy a střelivo na souboje. Zásobu navíc nese skrytý uzel, aby se nenásobila. */
  #supplies(
    enemy: GameId,
    style: GameId,
    fight: FightEstimate,
    uses: readonly Quantity[],
    kills: number,
    prepared?: ReadonlySet<GameId>,
  ): { needs: Quantity[]; stock: string[]; isComplete: boolean } {
    if (!this.#supplier) return { needs: [], stock: [], isComplete: false };
    const { perKill, stock, isComplete } = this.#supplier.forFight(fight, uses, kills, prepared);
    if (stock.length === 0) return { needs: perKill, stock: [], isComplete };
    const key = `stock:${enemy}:${style}:${kills}`;
    this.#add(key, "Zásoby na souboje", false, [route({ ms: 0, needs: stock })], true);
    return { needs: perKill, stock: [key], isComplete };
  }

  /** Každý souboj se počítá v nejlepší sestavě na daného nepřítele. */
  #dungeon(dungeon: Dungeon): Route {
    let ms: number | null = 0;
    let risky = false;
    for (const { enemies, count: repeats } of dungeon.waves) {
      const total = enemies.reduce((sum, { weight }) => sum + weight, 0);
      for (const { enemy, weight } of enemies) {
        const gear = this.#scout.gear(enemy);
        if (!gear || gear.safety === "unsafe") risky = true;
        const share = (repeats * weight) / total;
        ms = gear && ms !== null ? ms + (share * HOUR) / gear.fight.killsPerHour : null;
      }
    }
    const notes = [
      risky ? "Některý souboj s dnešním vybavením nemusíš přežít." : null,
      "Efekty dungeonu a střídání výbavy odhad nezná.",
    ];
    const requires = this.#requireAll(dungeon.requirements);
    return route({ ms, requires, risky, note: () => notes.filter(Boolean).join(" ") });
  }

  #currency(id: GameId): Route {
    if (id !== GOLD) {
      const slayer = id === SLAYER_COINS ? "Jsou za slayer úkoly." : null;
      return route({ note: () => slayer });
    }
    const [best] = supportedSkills(this.#data)
      .flatMap((skill) => skillAdvice(this.#state, this.#data, skill, "gpPerHour")?.actions ?? [])
      .filter((action) => action.availability === "met" && canSustain(action))
      .flatMap(({ skill, name, gpPerHour }) =>
        gpPerHour && gpPerHour.result > 0 ? [{ skill, name, rate: gpPerHour.result }] : [],
      )
      .sort((a, b) => b.rate - a.rate);
    if (!best) return route({});
    const how = `Nejvíc teď vydělá ${plainName(best.skill)}: ${best.name}. Pomůže i prodej z banky.`;
    return route({ ms: HOUR, yields: best.rate, random: true, note: () => how });
  }

  #itemRoutes(item: GameId): Route[] {
    const has = (list: readonly Quantity[]) => list.find(({ id }) => id === item)?.quantity ?? 0;
    const offers = this.#data.offers.flatMap(({ id, type, items, costs, requirements }) => {
      if (has(items) <= 0) return [];
      const requires = this.#requireAll(requirements);
      const verb = type === "shop" ? "Kup" : "Vylepši na";
      const activities = [
        { id: sourceId("offer", id), name: `${verb} ${itemName(item, this.#data)}` },
      ];
      return [route({ verb, ms: 0, yields: has(items), needs: costs, requires, activities })];
    });
    const dungeons = [...this.#data.dungeons.values()].flatMap((dungeon) => {
      if (has(dungeon.rewards) <= 0) return [];
      const own = this.#dungeon(dungeon);
      const note = (runs: number) => `Dungeon ${dungeon.name}, ${count(runs)}×. ${own.note(runs)}`;
      const activities = [{ id: sourceId("dungeon", dungeon.id), name: dungeon.name }];
      return [{ ...own, yields: has(dungeon.rewards), note, activities }];
    });
    const routes = [
      ...(this.#recipes.get(item) ?? []).flatMap((recipe) => this.#craft(recipe, item)),
      ...offers,
      ...this.#gathered(item, null),
      ...dungeons,
    ];
    return routes.length > 0 && !this.#allDrops ? routes : [...routes, ...this.#drops(item)];
  }

  #craft(recipe: Recipe, item: GameId): Route[] {
    const { products, ...made } = this.#production(recipe);
    const yields = products.reduce((sum, own) => sum + (own.id === item ? own.quantity : 0), 0);
    if (yields <= 0) return [];
    // Náhodná kořist není výroba, i když pochází z receptu.
    const main = recipe.products.some((own) => own.item === item && own.group === "main");
    return [
      {
        ...made,
        activities: [{ id: recipeId(recipe.skill, recipe.id), name: recipe.name }],
        yields,
        random: !main,
        verb: main && recipe.ingredients.length > 0 ? "Vyrob" : "Získej",
      },
    ];
  }

  #production(recipe: Recipe): Omit<Route, "yields"> & { products: Quantity[] } {
    const known = this.#made.get(recipe);
    if (known) return known;
    const { skill, name } = recipe;
    const pool = this.#pools.get(skill) ?? collectBonuses(this.#state, this.#data, skill);
    this.#pools.set(skill, pool);
    const result = production(recipe, this.#state, this.#data, pool, { locked: true });
    const average = recipe.products.map(({ item, minQuantity, maxQuantity, chance }) => ({
      id: item,
      quantity: ((minQuantity + maxQuantity) / 2) * chance,
    }));
    const made = {
      ...route({
        ms: result?.ms ?? null,
        needs: result?.cost ?? recipe.ingredients,
        requires: this.#requireAll(recipe.requirements),
        recipe,
        note: () => `${plainName(skill)}: ${name}.`,
      }),
      products: result?.products ?? average,
    };
    this.#made.set(recipe, made);
    return made;
  }

  /** Truhly a skilly bez modelu. */
  #gathered(item: GameId, skill: GameId | null): Route[] {
    return this.#data.origins.flatMap((origin) => {
      const yields = origin.products.reduce(
        (sum, { id, quantity }) => sum + (id === item ? quantity : 0),
        0,
      );
      if (yields <= 0 || (skill && origin.skill !== skill)) return [];
      const chest = origin.type === "chest";
      return [
        route({
          ms: chest ? 0 : null,
          activities: [{ id: sourceId("origin", origin.id), name: origin.name }],
          yields,
          needs: origin.costs,
          requires: this.#requireAll(origin.requirements),
          random: true,
          note: (runs) =>
            chest
              ? `Otevři truhlu ${origin.name}, v průměru ${count(runs)}×.`
              : `${plainName(origin.skill ?? COMBAT_SKILL)}: ${origin.name}.${this.#growth(origin.id, origin.skill)}`,
        }),
      ];
    });
  }

  /** Zamčení nepřátelé přijdou na řadu, jen když mezi dostupnými není bezpečný. */
  #drops(item: GameId): Route[] {
    const average = (enemy: Enemy) =>
      enemy.drops.reduce(
        (sum, drop) =>
          sum +
          (drop.item === item ? ((drop.minQuantity + drop.maxQuantity) / 2) * drop.chance : 0),
        0,
      );
    const promise = (enemy: Enemy) =>
      average(enemy) / (enemy.levels.find(({ id }) => id === HITPOINTS)?.quantity ?? 1);
    const enemies = [...this.#data.enemies.values()]
      .filter((enemy) => average(enemy) > 0 && findArea(this.#data, enemy.id))
      .sort((a, b) => promise(b) - promise(a));
    const best = (locked: boolean) =>
      enemies
        .filter((enemy) => (this.#scout.locked(enemy) !== null) === locked)
        .slice(0, ENEMY_LIMIT);
    const routes = this.#lootFrom(best(false), item);
    return routes.some(({ risky }) => !risky)
      ? routes
      : [...routes, ...this.#lootFrom(best(true), item)];
  }

  #lootFrom(enemies: readonly Enemy[], item: GameId): Route[] {
    return enemies.flatMap((enemy) => {
      const kill = this.#plainKill(enemy, null);
      const gear = this.#scout.gear(enemy.id);
      const loot = gear
        ? this.#scout.loot(enemy, gear)
        : enemy.drops.map((drop) => ({
            id: drop.item,
            quantity: ((drop.minQuantity + drop.maxQuantity) / 2) * drop.chance,
          }));
      const yields = loot.reduce((sum, { id, quantity }) => sum + (id === item ? quantity : 0), 0);
      if (yields <= 0) return [];
      const every = Math.round(1 / yields);
      const chance = every > 1 ? `, padá asi z každého ${count(every)}` : "";
      const note = (runs: number) =>
        [`Zabíjej ${enemy.name}${chance}. Zbývá zhruba ${count(runs)} zabití.`, kill.note(runs)]
          .filter(Boolean)
          .join(" ");
      const activities = [{ id: sourceId("enemy", enemy.id), name: enemy.name }];
      return [{ ...kill, yields, random: true, note, activities }];
    });
  }

  /** Nové kusy z daného skillu. To, co už je v bance, se nepočítá. */
  #fresh(skill: GameId, item: GameId, missing: number): Route[] {
    const routes =
      skill === COMBAT_SKILL
        ? this.#drops(item)
        : [
            ...(this.#recipes.get(item) ?? [])
              .filter((recipe) => recipe.skill === skill)
              .flatMap((recipe) => this.#craft(recipe, item)),
            ...this.#gathered(item, skill),
          ];
    return routes.map((own) => {
      const runs = missing / own.yields;
      return repeated(own, own.random ? runs : Math.ceil(runs - 1e-9));
    });
  }

  #progress(quest: GameId): QuestProgress | undefined {
    return this.#state.quests.find((entry) => entry.quest === quest);
  }

  #missingQuest(): string {
    return this.#state.quests.length > 0
      ? "tenhle quest hra zatím nenabízí"
      : "postup questů se ze savu nepodařilo přečíst";
  }

  #questRoutes(quest: Quest): Route[] {
    const progress = this.#progress(quest.id);
    if (!progress) return [];
    this.#buildQuest(quest, progress);
    const last = quest.steps.length;
    return [route({ ms: 0, requires: this.#before(quest, last, 0) })];
  }

  /** Úkol před daným místem. Na začátku questu jsou to podmínky celého questu. */
  #before(quest: Quest, step: number, task: number): string[] {
    const keys = quest.steps.flatMap(({ tasks }, index) =>
      tasks.flatMap((_, position) =>
        index < step || (index === step && position < task)
          ? [taskKey(quest.id, index, position)]
          : [],
      ),
    );
    const last = keys.at(-1);
    return last ? [last] : this.#requireAll(quest.requirements);
  }

  /** Staví quest najednou, protože pozdější úkoly používají věci z dřívějších. */
  #buildQuest(quest: Quest, progress: QuestProgress): void {
    if (this.#quests.has(quest.id)) return;
    this.#quests.add(quest.id);
    /** Co quest teprve vyrobí a který cíl to dá. */
    const supply = new Map<GameId, { quantity: number; goals: string[] }>();
    const takeSupply = (own: Route): Route => {
      const requires = own.requires.map((key) => {
        const equip = this.#equips.get(key);
        const made = equip && supply.get(equip.item);
        if (!equip || !made || this.node(key).met) return key;
        return this.#equipMade(key, quest.id, equip.requirements, made.goals);
      });
      const needs = own.needs.flatMap(({ id, quantity }) => {
        const known = supply.get(id);
        if (!known || known.quantity <= 0) return [{ id, quantity }];
        const used = Math.min(known.quantity, quantity);
        known.quantity -= used;
        requires.push(...known.goals);
        return quantity - used > 1e-9 ? [{ id, quantity: quantity - used }] : [];
      });
      return { ...own, needs, requires };
    };
    for (const [stepIndex, step] of quest.steps.entries()) {
      for (const [taskIndex, task] of step.tasks.entries()) {
        const known = progress.steps[stepIndex]?.tasks[taskIndex];
        const done = progress.status === "complete" || (known?.done ?? false);
        const key = taskKey(quest.id, stepIndex, taskIndex);
        const before = done ? [] : this.#before(quest, stepIndex, taskIndex);
        const prefix = `Quest ${quest.name} (${stepIndex + 1}/${quest.steps.length}):`;
        const goals = task.goals.map((goal) => {
          const own = known?.goals.find(({ id }) => id === goal.id);
          const met = done || (own?.done ?? false);
          const missing = Math.max(1, goal.count - (own?.progress ?? 0));
          const goalKey = `${key}:${goal.id}`;
          const { label, routes, output } = this.#questGoal(goal, met, missing);
          const ready = routes.map((entry) => ({
            ...entry,
            requires: [...before, ...entry.requires],
          }));
          // Přednost má cesta, která se liší jen spotřebou. Zásoby questu se odečtou jednou.
          const [only] = ready;
          const chosen = ready.length === 1 && only ? [takeSupply(only)] : ready;
          if (output && !met) {
            const stock = supply.get(output) ?? { quantity: 0, goals: [] };
            supply.set(output, {
              quantity: stock.quantity + missing,
              goals: [...stock.goals, goalKey],
            });
          }
          const source: StepSource = {
            type: "questGoal",
            quest: quest.id,
            step: stepIndex,
            task: taskIndex,
            goal: goal.id,
          };
          const counter = { source, target: goal.count };
          this.#add(goalKey, `${prefix} ${label}`, met, chosen, false, undefined, counter);
          return goalKey;
        });
        this.#addTask(task, key, prefix, done, before, goals, takeSupply);
      }
    }
  }

  #addTask(
    task: QuestTask,
    key: string,
    prefix: string,
    done: boolean,
    before: string[],
    goals: string[],
    takeSupply: (route: Route) => Route,
  ): void {
    const list = task.costs
      .map(({ id, quantity }) => `${count(quantity)}× ${itemName(id, this.#data)}`)
      .join(", ");
    const silent = !list && (goals.length > 0 || task.conditions.length > 0);
    const requires = [...before, ...goals, ...this.#unless(done, task.conditions)];
    const routes = done ? [] : [takeSupply(route({ ms: 0, needs: task.costs, requires }))];
    const label = list ? `odevzdej ${list}` : "pokračuj v rozhovoru";
    this.#add(key, `${prefix} ${label}`, done, routes, silent);
  }

  #add(
    key: string,
    label: string,
    met: boolean,
    routes: Route[] | (() => Route[]),
    hidden = false,
    blocked = "appka nezná způsob, jak to splnit",
    counter?: GoalNode["counter"],
  ): void {
    this.#register(key, () => ({
      key,
      item: null,
      currency: false,
      met,
      hidden,
      label,
      routes: met ? [] : typeof routes === "function" ? routes() : routes,
      blocked,
      ladder: null,
      ...(counter && { counter }),
    }));
  }

  /** `output` je předmět, který splněný cíl nechá v bance. */
  #questGoal(
    goal: QuestGoal,
    met: boolean,
    missing: number,
  ): { label: string; routes: Route[]; output: GameId | null } {
    const data = this.#data;
    const build = (own: () => Route[]) => (met ? [] : own());
    switch (goal.type) {
      case "item":
        return {
          label: `získej ${count(goal.count)}× ${itemName(goal.item, data)}`,
          routes: build(() => {
            const routes = this.#fresh(goal.skill, goal.item, missing);
            if (routes.length > 0) return routes;
            const skill = plainName(goal.skill);
            return [route({ note: () => `Dává to ${skill}, ale appka neví, která činnost.` })];
          }),
          output: goal.item,
        };
      case "kill": {
        const enemy = data.enemies.get(goal.enemy);
        return {
          label: `poraz ${count(goal.count)}× ${enemyName(goal.enemy, data)}`,
          routes: build(() =>
            enemy ? this.#kill(enemy, goal.style).map((own) => repeated(own, missing)) : [],
          ),
          output: null,
        };
      }
      case "recipe": {
        const recipe = this.#allRecipes.get(goal.skill)?.get(goal.recipe);
        const main = recipe?.products.find(({ group }) => group === "main")?.item ?? null;
        const name = recipe?.name ?? plainName(goal.recipe);
        return {
          label: `${plainName(goal.skill)} – ${name}${times(goal.count)}`,
          routes: build(() => {
            if (!recipe) return [];
            const { products, ...made } = this.#production(recipe);
            const yields = products.find(({ id }) => id === main)?.quantity ?? 1;
            const runs = goal.perOutput ? Math.ceil(missing / yields - 1e-9) : missing;
            return [repeated({ ...made, yields: 1 }, runs)];
          }),
          output: main,
        };
      }
      case "dungeon": {
        const dungeon = data.dungeons.get(goal.dungeon);
        return {
          label: `dokonči dungeon ${dungeon?.name ?? plainName(goal.dungeon)}`,
          routes: build(() => (dungeon ? [repeated(this.#dungeon(dungeon), missing)] : [])),
          output: null,
        };
      }
      case "other": {
        const origin = data.origins.find(
          ({ id, skill }) => id === goal.object && skill === goal.skill,
        );
        const name = origin?.name ?? (goal.object ? plainName(goal.object) : null);
        const own = () =>
          route({
            needs: origin?.costs ?? [],
            requires: this.#requireAll(origin?.requirements ?? []),
            note: () => (origin ? null : "Podmínky téhle činnosti appka nezná."),
          });
        return {
          label: `${plainName(goal.skill)}${name ? ` – ${name}` : ""}${times(goal.count)}`,
          routes: build(() => [repeated(own(), missing)]),
          output: null,
        };
      }
    }
  }
}

const taskKey = (quest: GameId, step: number, task: number): string =>
  `quest:${quest}:${step}:${task}`;
