import type {
  Goal,
  GoalFight,
  GoalPlan,
  GoalStep,
  StepMeasure,
  StepSource,
} from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData, Requirement } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { experienceForLevel } from "../save-reader/experience.js";
import { Acquirer } from "./acquisition.js";
import { Scout } from "./enemies.js";
import { bestFightFor, safeFight } from "./fight-options.js";
import { toOption } from "./fight-setup.js";
import { Supplier } from "./fight-supplies.js";
import {
  count,
  DUNGEON_COMPLETED,
  fightKey,
  GoalGraph,
  type GoalNode,
  itemKey,
  openTask,
  type Preparations,
  type Route,
} from "./goal-graph.js";
import { enemyName } from "./names.js";
import { Outfitter } from "./outfitting.js";
import { ownedQuantities } from "./owned.js";
import { avoidedEnemies, withoutAvoided } from "./plan-choices.js";
import { type ItemCost, type Preparation, Preparer } from "./preparation.js";
import { type Report, silent } from "./progress.js";
import { measurer } from "./step-progress.js";

/** Přirážka za neznámý čas nebo příliš silného nepřítele, ať má přednost jistější cesta. */
const UNKNOWN_MS = 20 * 3_600_000;
/** Kolik soubojů z jednoho plánu se připravuje. Na další dojde, až budou blíž. */
const MAX_PREPARED = 2;
const KILL_STEP = 20;
/** Kvůli kratšímu doplňování zásob se jiná sestava nehledá. */
const EASY_SUPPLY_MS = 3_600_000;
const PREPARATION_MS = 15 * 60_000;

/** Nejlevnější známé splnění uzlu. Vše, na čem závisí, má nižší pořadí. */
interface Solution {
  rank: number;
  /** Co je potřeba jednou, např. levely. */
  lock: number;
  /** Čas na jeden další kus. */
  unit: number;
  cost: number;
  /** Zdroj neexistuje, jde jen spotřebovat zásoby. */
  stockOnly: boolean;
}

interface Choice {
  node: GoalNode;
  quantity: number;
  runs: number;
  /** Null u splněného uzlu. */
  route: Route | null;
}

/** Sestaví kroky k cíli. Každý závisí jen na stavu a na krocích před sebou. */
export function planGoal(
  state: GameState,
  allData: GameData,
  goal: Goal,
  scout = new Scout(state, allData),
  cache = new PreparationCache(),
  report: Report = silent,
): GoalPlan {
  const invalid = validate(goal, state, allData);
  if (invalid) return { status: "impossible", goal, reason: invalid };
  const data = withoutAvoided(allData, goal.avoid);
  const { recipes } = allData;
  let costs: ItemCost | null = null;
  const cost: ItemCost = (item) => {
    if (!costs) {
      report("Zjišťuji, za jak dlouho jde sehnat které vybavení.");
      scout.survey([...data.enemies.values()]);
      costs = itemCosts(state, data, scout);
    }
    return costs(item);
  };
  const outfitter = new Outfitter(state, data, scout, avoidedEnemies(goal), report);
  const attempt = (preparations: Preparations) => {
    // Když to jinak nejde, vynechají se suroviny na trénink, pak se zkusí i kořist z boje
    // a nakonec plán bez zásob na souboje.
    const variants = [
      { supplies: true, materials: true },
      { supplies: true },
      { supplies: true, materials: true, allDrops: true },
      { supplies: true, allDrops: true },
      { allDrops: true },
    ];
    let plan: GoalPlan | null = null;
    for (const variant of variants) {
      report(variant.allDrops ? "Procházím i kořist z boje." : "Procházím cesty k cíli.");
      const graph = new GoalGraph(state, data, scout, {
        ...variant,
        preparations,
        choices: goal,
        recipes,
        outfitter,
      });
      plan = new Planner(state, graph).plan(goal);
      if (plan.status === "planned") return plan;
    }
    return plan as GoalPlan;
  };
  const plan = attempt(new Map());
  const hard = hardFights(plan, scout);
  const final =
    hard.length > 0
      ? attempt(
          prepareFor(
            hard,
            state,
            data,
            scout,
            cost,
            cache,
            report,
            JSON.stringify(goal.avoid ?? []),
          ),
        )
      : plan;
  report("Vybírám souboje bezpečné bez dozoru.");
  if (final.status === "impossible" && goal.avoid?.length) {
    const reason = `${final.reason} Některé činnosti jsou vypnuté, zkus je vrátit.`;
    return { ...final, reason };
  }
  return withCombat(final, state, data, scout);
}

/** Ke krokům na řadě doplní souboj bez dozoru, který je splní. */
function withCombat(plan: GoalPlan, state: GameState, data: GameData, scout: Scout): GoalPlan {
  if (plan.status !== "planned") return plan;
  const steps = plan.steps.map((step) => {
    const { ready, fight, training } = step;
    if (!ready) return step;
    const gear = fight
      ? safeFight(fight.enemy, fight.style, data, scout)
      : training && bestFightFor(training.skill, data, scout, avoidedEnemies(plan.goal));
    if (!gear) return step;
    const { name, setup, needsFood, loadout } = toOption(gear, state, data, scout);
    return { ...step, combat: { name, setup, needsFood }, loadout };
  });
  return { ...plan, steps };
}

/** Souboje z plánu, na které hráč teď nemá. */
function hardFights(plan: GoalPlan, scout: Scout): GoalFight[] {
  const steps = plan.status === "planned" ? plan.steps : [];
  return steps
    .flatMap(({ done, fight }) => (fight && !done ? fight : []))
    .filter(({ enemy, style }) => {
      const gear = scout.styles(enemy).find((entry) => !style || entry.style === style);
      return !gear || gear.safety === "unsafe";
    });
}

/** Příprava na jeden souboj trvá vteřiny, proto se hledá jen pro první z nich. */
function prepareFor(
  fights: readonly GoalFight[],
  state: GameState,
  data: GameData,
  scout: Scout,
  cost: ItemCost,
  cache: PreparationCache,
  report: Report,
  avoided: string,
): Preparations {
  const found = new Map<string, readonly Preparation[]>();
  const supplier = new Supplier(state, data, new Acquirer(state, data, scout));
  const preparer = new Preparer(state, data, scout, cost, supplier, report);
  let searched = 0;
  for (const fight of fights) {
    const { enemy, style } = fight;
    const kills = roundedKills(fight.kills);
    const key = fightKey(fight);
    const name = enemyName(enemy, data);
    report(`${name}: zkouším, co máš teď.`);
    const today = preparer.today(enemy, kills, style);
    report(`${name}: počítám jídlo, runy a střelivo.`);
    const supplyMs = today.map((entry) => supplier.missingMs(entry.fight, entry.uses, kills));
    // Když by zásoby trvaly dlouho, může se vyplatit lepší sestava. Vybere ji až plán.
    const isEasy = supplyMs.some((ms) => ms <= EASY_SUPPLY_MS);
    if (today.length > 0) found.set(key, today);
    if (!isEasy && searched < MAX_PREPARED) {
      searched += 1;
      const prepared = cache.get(state, `${key} ${kills} ${avoided}`, () =>
        preparer.prepare(enemy, kills, style),
      );
      found.set(key, [...today, ...prepared]);
    }
  }
  return found;
}

/** U dlouhých úkolů po dvaceti, aby se příprava nehledala znovu po každém zabití. */
const roundedKills = (kills: number) =>
  kills > KILL_STEP ? Math.ceil(kills / KILL_STEP) * KILL_STEP : Math.max(1, Math.ceil(kills));

/** Nalezená příprava platí dál, i když se save mění. Co už je hotové, pozná plán sám. */
export class PreparationCache {
  readonly #entries = new Map<string, { savedAt: number; found: Preparation[] }>();

  get({ characterId, savedAt }: GameState, key: string, find: () => Preparation[]): Preparation[] {
    const full = `${characterId} ${key}`;
    const now = Date.parse(savedAt);
    const known = this.#entries.get(full);
    if (known && Math.abs(now - known.savedAt) < PREPARATION_MS) return known.found;
    const found = find();
    this.#entries.set(full, { savedAt: now, found });
    return found;
  }
}

function validate(goal: Goal, state: GameState, data: GameData): string | null {
  const isCount = (value: number) => Number.isSafeInteger(value) && value > 0;
  switch (goal.type) {
    case "level":
      if (!isCount(goal.level)) return "Level musí být kladné celé číslo.";
      return state.skills.some(({ id }) => id === goal.skill) ? null : "Tenhle skill v savu není.";
    case "item":
      if (!isCount(goal.quantity)) return "Počet musí být kladné celé číslo.";
      return data.items.has(goal.item) ? null : "Tenhle předmět v herních datech není.";
    case "dungeon":
      return data.dungeons.has(goal.dungeon) ? null : "Tenhle dungeon v herních datech není.";
    case "quest":
      return data.quests.has(goal.quest) ? null : "Tenhle quest v herních datech není.";
    case "enemy":
      return data.enemies.has(goal.enemy) ? null : "Tenhle nepřítel v herních datech není.";
    case "slayerTask":
      return openTask(state, goal.enemy)
        ? null
        : `Slayer úkol na ${enemyName(goal.enemy, data)} teď nemáš, nebo už je splněný.`;
    case "action":
      return data.recipes.get(goal.skill)?.has(goal.recipe)
        ? null
        : "Tahle akce v herních datech není.";
  }
}

function toRequirement(goal: Extract<Goal, { type: "level" | "dungeon" | "quest" }>): Requirement {
  switch (goal.type) {
    case "level":
      return goal;
    case "dungeon": {
      const object = goal.dungeon;
      return { type: "statistic", statistic: DUNGEON_COMPLETED, object, value: 1 };
    }
    case "quest":
      return { type: "questComplete", quest: goal.quest };
  }
}

/** Odhad času na jeden kus. Co jde získat hned, počítá i se zásobami v bance. */
export function itemCosts(state: GameState, data: GameData, scout: Scout): ItemCost {
  const acquirer = new Acquirer(state, data, scout);
  const items = [...data.items.values()].filter(({ equipment }) => equipment).map(({ id }) => id);
  const solved = new Planner(state, new GoalGraph(state, data, scout)).costs(items);
  return (item) => {
    const now = acquirer.acquire(item, 1)?.estimatedMs ?? Number.POSITIVE_INFINITY;
    return Math.min(now, solved.get(item) ?? Number.POSITIVE_INFINITY);
  };
}

class Planner {
  readonly #graph: GoalGraph;
  readonly #state: GameState;
  readonly #owned: ReadonlyMap<GameId, number>;

  constructor(state: GameState, graph: GoalGraph) {
    this.#graph = graph;
    this.#state = state;
    const owned = ownedQuantities(state);
    for (const { id, quantity } of state.currencies) owned.set(id, quantity);
    this.#owned = owned;
  }

  /** Čas na jeden kus od nuly. Chybí u věcí, které získat nejde. */
  costs(items: readonly GameId[]): Map<GameId, number> {
    const nodes = this.#reachable(items.map((item) => this.#graph.item(item)));
    const solutions = this.#solve(nodes, null, new Set(nodes.keys()));
    return new Map(
      items.flatMap((item) => {
        const cost = solutions.get(itemKey(item))?.cost;
        return cost === undefined ? [] : [[item, cost] as const];
      }),
    );
  }

  plan(goal: Goal): GoalPlan {
    const root = this.#root(goal);
    const quantity = goal.type === "item" ? goal.quantity : 1;
    let nodes = this.#reachable([root]);
    /** Věci bez zdroje, kterých hráč nemá dost. */
    const exhausted = new Set<string>();
    while (true) {
      const solutions = this.#solve(nodes, root, exhausted);
      if (!solutions.has(root)) {
        return { status: "impossible", goal, reason: this.#explain(root, nodes, solutions) };
      }
      const choices = this.#choose(nodes, solutions, root, quantity);
      if (typeof choices === "string") {
        exhausted.add(choices);
        continue;
      }
      if (choices.get(root)?.route && this.#graph.adopt(root, new Set(choices.keys()))) {
        nodes = this.#reachable([root]);
        continue;
      }
      const steps = toSteps(choices, root, this.#state);
      const open = steps.filter(({ done }) => !done);
      return {
        status: "planned",
        goal,
        steps,
        estimatedMs: open.reduce((sum, { estimatedMs }) => sum + (estimatedMs ?? 0), 0),
        unknownSteps: open.filter(({ estimatedMs }) => estimatedMs === null).length,
      };
    }
  }

  #root(goal: Goal): string {
    switch (goal.type) {
      case "item":
        return this.#graph.item(goal.item);
      case "enemy":
        return this.#graph.victory(goal.enemy);
      case "slayerTask":
        return this.#graph.slayerTask(goal.enemy);
      case "action":
        return this.#graph.action(goal.skill, goal.recipe);
      default:
        return this.#graph.require(toRequirement(goal));
    }
  }

  #reachable(roots: string[]): Map<string, GoalNode> {
    const nodes = new Map<string, GoalNode>();
    const queue = [...roots];
    for (let key = queue.pop(); key !== undefined; key = queue.pop()) {
      if (nodes.has(key)) continue;
      const node = this.#graph.node(key);
      nodes.set(key, node);
      if (node.met) continue;
      for (const route of node.routes) {
        queue.push(...route.requires, ...route.needs.map(({ id }) => this.#graph.item(id)));
      }
    }
    return nodes;
  }

  /**
   * Přidává uzly od nejlevnějšího a jen takové, které mají všechno potřebné už vyřešené.
   * Díky tomu žádné řešení nezávisí samo na sobě a cyklus prostě zůstane nevyřešený.
   */
  #solve(
    nodes: ReadonlyMap<string, GoalNode>,
    /** Null vyřeší všechno, co jde. */
    root: string | null,
    exhausted: ReadonlySet<string>,
  ): Map<string, Solution> {
    const solutions = new Map<string, Solution>();
    const waiting = new Map<string, { key: string; route: Route; left: number }[]>();
    const open = new Map<string, Omit<Solution, "rank">>();
    const offer = (key: string, option: Omit<Solution, "rank">) => {
      const known = open.get(key);
      if (!solutions.has(key) && (!known || option.cost < known.cost)) open.set(key, option);
    };
    for (const [key, node] of nodes) {
      if (node.met) offer(key, { lock: 0, unit: 0, cost: 0, stockOnly: false });
      for (const route of node.met ? [] : node.routes) {
        const inputs = inputsOf(route);
        const entry = { key, route, left: inputs.size };
        for (const input of inputs) waiting.set(input, [...(waiting.get(input) ?? []), entry]);
        if (inputs.size === 0) offer(key, combine(node, route, solutions, this.#owned));
      }
    }
    while (root === null || !solutions.has(root)) {
      let next: string | null = null;
      let cost = Number.POSITIVE_INFINITY;
      for (const [key, option] of open) {
        if (option.cost < cost) [next, cost] = [key, option.cost];
      }
      if (next === null) {
        // Zbývá sáhnout na věci, které už nejde získat, ale hráč je má.
        for (const [key, { item }] of nodes) {
          if (!item || exhausted.has(key) || (this.#owned.get(item) ?? 0) <= 0) continue;
          offer(key, { lock: UNKNOWN_MS, unit: 0, cost: UNKNOWN_MS, stockOnly: true });
        }
        if (open.size === 0) break;
        continue;
      }
      const solved = open.get(next);
      open.delete(next);
      if (!solved) break;
      solutions.set(next, { ...solved, rank: solutions.size });
      for (const entry of waiting.get(next) ?? []) {
        entry.left -= 1;
        const node = nodes.get(entry.key);
        if (entry.left === 0 && node)
          offer(entry.key, combine(node, entry.route, solutions, this.#owned));
      }
    }
    return solutions;
  }

  /** Od cíle dolů sečte potřebu a vybere cesty. Vrátí klíč věci, na kterou zásoby nestačí. */
  #choose(
    nodes: ReadonlyMap<string, GoalNode>,
    solutions: ReadonlyMap<string, Solution>,
    root: string,
    quantity: number,
  ): Map<string, Choice> | string {
    const demand = new Map([[root, quantity]]);
    const choices = new Map<string, Choice>();
    /** Suroviny na trénink podle skillu. Vyšší level počítá i spotřebu do nižšího. */
    const trained = new Map<string, number>();
    const ordered = [...solutions].sort(([, a], [, b]) => b.rank - a.rank);
    for (const [key, solution] of ordered) {
      const wanted = demand.get(key);
      const node = nodes.get(key);
      if (wanted === undefined || !node) continue;
      const missing = node.item ? wanted - (this.#owned.get(node.item) ?? 0) : wanted;
      if (node.met || missing <= 1e-9) {
        choices.set(key, { node, quantity: wanted, runs: 0, route: null });
        continue;
      }
      if (solution.stockOnly) return key;
      let best: { route: Route; runs: number; cost: number } | null = null;
      for (const route of node.routes) {
        const usable = [...inputsOf(route)].every(
          (input) => (solutions.get(input)?.rank ?? Number.POSITIVE_INFINITY) < solution.rank,
        );
        if (!usable) continue;
        const exact = missing / route.yields;
        const runs = route.random ? exact : Math.ceil(exact - 1e-9);
        const cost = this.#price(route, runs, demand, solutions);
        if (!best || cost < best.cost) best = { route, runs, cost };
      }
      if (!best) throw new Error(`Uzel ${key} nemá použitelnou cestu.`);
      const { route, runs } = best;
      choices.set(key, { node, quantity: wanted, runs, route });
      for (const input of route.requires) demand.set(input, 1);
      for (const { id, quantity: each } of route.needs) {
        let added = each * runs;
        if (node.training) {
          const shared = `${node.training.skill} ${id}`;
          const counted = trained.get(shared) ?? 0;
          trained.set(shared, Math.max(counted, added));
          added = Math.max(0, added - counted);
        }
        demand.set(itemKey(id), (demand.get(itemKey(id)) ?? 0) + added);
      }
    }
    return choices;
  }

  /** Cena cesty se zásobami, které ještě nikdo nespotřeboval. */
  #price(
    route: Route,
    runs: number,
    demand: ReadonlyMap<string, number>,
    solutions: ReadonlyMap<string, Solution>,
  ): number {
    let cost = penalty(route) + (route.ms ?? 0) * runs;
    for (const input of route.requires) {
      if (!demand.has(input)) cost += solutions.get(input)?.lock ?? 0;
    }
    for (const { id, quantity } of route.needs) {
      const key = itemKey(id);
      const left = Math.max(0, (this.#owned.get(id) ?? 0) - (demand.get(key) ?? 0));
      const shortage = quantity * runs - left;
      const solution = solutions.get(key);
      if (shortage > 1e-9 && solution) cost += solution.lock + solution.unit * shortage;
    }
    return cost;
  }

  /** Jde po nevyřešených uzlech, dokud nenajde slepou uličku nebo kruh. */
  #explain(
    root: string,
    nodes: ReadonlyMap<string, GoalNode>,
    solutions: ReadonlyMap<string, Solution>,
  ): string {
    const path: string[] = [];
    let key = root;
    while (!path.includes(key)) {
      path.push(key);
      const node = nodes.get(key);
      const blocked = (node?.routes ?? [])
        .map((route) => [...inputsOf(route)].filter((input) => !solutions.has(input)))
        .sort((a, b) => a.length - b.length);
      const next = blocked[0]?.[0];
      if (!node || !next) {
        return `${this.#names(path, nodes)}: ${node?.blocked ?? "appka nezná způsob, jak to splnit"}.`;
      }
      key = next;
    }
    const circle = [...path.slice(path.indexOf(key)), key];
    return `Kruh, ze kterého nevede cesta: ${this.#names(circle, nodes)}.`;
  }

  #names(path: readonly string[], nodes: ReadonlyMap<string, GoalNode>): string {
    const names = path.flatMap((key) => {
      const node = nodes.get(key);
      return node && !node.hidden ? node.label : [];
    });
    // Dlouhý řetěz questů nic neříká, důležitý je cíl a místo, kde to vázne.
    return (names.length > 5 ? [names[0], "…", ...names.slice(-3)] : names).join(" → ");
  }
}

const inputsOf = ({ requires, needs }: Route): Set<string> =>
  new Set([...requires, ...needs.map(({ id }) => itemKey(id))]);

const penalty = ({ ms, risky }: Route): number =>
  (ms === null ? UNKNOWN_MS : 0) + (risky ? UNKNOWN_MS : 0);

function combine(
  { item, training }: GoalNode,
  route: Route,
  solutions: ReadonlyMap<string, Solution>,
  owned: ReadonlyMap<GameId, number>,
): Omit<Solution, "rank"> {
  // Společné předpoklady by se při sčítání počítaly opakovaně, proto se bere nejdražší.
  let lock = 0;
  let floor = 0;
  let work = route.ms ?? 0;
  for (const input of inputsOf(route)) {
    const solution = solutions.get(input);
    lock = Math.max(lock, solution?.lock ?? 0);
    floor = Math.max(floor, solution?.cost ?? 0);
  }
  for (const { id, quantity } of route.needs) {
    // Trénink se dělá jednou, takže na něj jdou použít zásoby.
    const missing = training ? Math.max(0, quantity - (owned.get(id) ?? 0)) : quantity;
    work += (solutions.get(itemKey(id))?.unit ?? 0) * missing;
  }
  lock += penalty(route);
  const unit = item ? work / route.yields : 0;
  if (!item) lock += work;
  return { lock, unit, cost: Math.max(floor, lock + unit), stockOnly: false };
}

/** Jeden kus nebo jedno splnění průběh nemá. */
function measureOf(
  { node, quantity }: Choice,
  lower: Choice | null,
  amountOf: (source: StepSource) => number,
): StepMeasure | null {
  const { item, training, counter } = node;
  const of = (source: StepSource, target: number, from = 0): StepMeasure => ({
    source,
    target,
    value: Math.min(target, Math.max(from, amountOf(source))),
  });
  if (item) return of({ type: "item", item }, Math.ceil(quantity - 1e-9));
  if (training) {
    // Vyšší level začíná tam, kde skončí předchozí krok stejného skillu.
    const from = lower?.route ? experienceForLevel(lower.node.ladder?.height ?? 1) : 0;
    const source: StepSource = { type: "experience", skill: training.skill };
    return of(source, experienceForLevel(training.level), from);
  }
  if (!counter) return null;
  const from = lower?.route ? (lower.node.counter?.target ?? 0) : 0;
  return of(counter.source, counter.target, from);
}

function toSteps(choices: ReadonlyMap<string, Choice>, root: string, state: GameState): GoalStep[] {
  const measure = measurer(state);
  const ladders = new Map<string, Choice[]>();
  for (const choice of choices.values()) {
    const group = choice.node.ladder?.group;
    if (group) ladders.set(group, [...(ladders.get(group) ?? []), choice]);
  }
  /** Nižší příčka stejného žebříku, např. dřívější level téhož skillu. */
  const below = new Map<string, Choice>();
  const superseded = new Set<string>();
  for (const rungs of ladders.values()) {
    rungs.sort((a, b) => (a.node.ladder?.height ?? 0) - (b.node.ladder?.height ?? 0));
    for (const [index, { node }] of rungs.entries()) {
      const lower = rungs[index - 1];
      if (lower) below.set(node.key, lower);
      // Splněná nižší příčka už nic neříká, stačí ta nejvyšší.
      if (lower && !rungs[index]?.route) superseded.add(lower.node.key);
    }
  }

  const steps = new Map<string, GoalStep>();
  /** Přidá krok i s předchůdci a vrátí ID, na kterých má záviset následující krok. */
  const visit = (key: string): string[] => {
    if (steps.has(key)) return [key];
    if (superseded.has(key)) return [];
    const choice = choices.get(key);
    if (!choice) return [];
    const { node, route, runs, quantity } = choice;
    const inputs = route ? [...inputsOf(route)].flatMap(visit) : [];
    if (node.hidden) return [...new Set(inputs)];
    const lower = below.get(key);
    const dependsOn = withoutImplied([...(lower ? visit(lower.node.key) : []), ...inputs], steps);
    const total = route?.ms == null ? null : route.ms * runs;
    const earlier = lower?.route ? lower.route.ms : 0;
    steps.set(key, {
      id: key,
      dependsOn,
      description: node.item
        ? `${route?.verb ?? "Připrav"} ${count(quantity)}${node.currency ? "" : "×"} ${node.label}`
        : node.label,
      note: route?.note(runs) ?? null,
      estimatedMs: route ? total && Math.max(0, total - (earlier ?? 0)) : null,
      done: route === null,
      ready: route !== null && dependsOn.every((id) => steps.get(id)?.done),
      training: node.training ?? null,
      fight: route?.fight ? { ...route.fight, kills: Math.ceil(route.fight.kills * runs) } : null,
      making:
        node.item && route?.recipe
          ? {
              skill: route.recipe.skill,
              recipe: route.recipe.id,
              name: route.recipe.name,
              item: node.item,
              quantity: Math.ceil(Math.min(quantity, runs * route.yields) - 1e-9),
            }
          : null,
      measure: route && measureOf(choice, lower ?? null, measure),
      activities: route?.activities ?? [],
      combat: null,
      loadout: route?.loadout ?? null,
    });
    return [key];
  };
  visit(root);
  return [...steps.values()];
}

/** Vynechá předchůdce, na které se čeká už kvůli jinému předchůdci. */
function withoutImplied(ids: string[], steps: ReadonlyMap<string, GoalStep>): string[] {
  const implied = new Set<string>();
  const queue = ids.flatMap((id) => steps.get(id)?.dependsOn ?? []);
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (implied.has(id)) continue;
    implied.add(id);
    queue.push(...(steps.get(id)?.dependsOn ?? []));
  }
  return [...new Set(ids)].filter((id) => !implied.has(id));
}
