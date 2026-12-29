import type { ActionAdvice, Activity } from "../contracts/advice.js";
import type { GameId, Quantity } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { experienceForLevel, MAX_LEVEL } from "../save-reader/experience.js";
import type { Acquirer } from "./acquisition.js";
import { production } from "./action-advice.js";
import { collectBonuses } from "./bonuses.js";
import type { Scout } from "./enemies.js";
import { bestFightFor, experienceIn } from "./fight-options.js";
import { enemyName } from "./names.js";
import { recipeId, sourceId } from "./plan-choices.js";
import { skillAdvice } from "./skill-advice.js";

const HOUR = 3_600_000;

export interface Training {
  /** I se sháněním surovin. */
  ms: number;
  /** Jen samotný trénink. */
  ownMs: number;
  /** Kolik surovin se průměrně spotřebuje. Měny jen tehdy, když je jich dost. */
  costs: Quantity[];
  /** Co dělat a od jaké úrovně. */
  phases: { action: string; from: number; activity: Activity }[];
}

interface Stage {
  to: number;
  action: string;
  activity: Activity;
  msPerXp: number;
  ownMsPerXp: number;
  costsPerXp: Quantity[];
  /** Co zbude v bance na další úsek. */
  stock: ReadonlyMap<GameId, number>;
}

/** Odhaduje, jak dlouho trvá dostat skill na danou úroveň. */
export class Trainer {
  readonly #state: GameState;
  readonly #data: GameData;
  readonly #scout: Scout;
  readonly #acquirer: Acquirer;
  readonly #stages = new Map<string, Stage | null>();
  readonly #fights = new Map<
    GameId,
    { action: string; activity: Activity; xpPerHour: number } | null
  >();

  readonly #avoid: readonly GameId[];

  constructor(
    state: GameState,
    data: GameData,
    scout: Scout,
    acquirer: Acquirer,
    /** Nepřátelé, se kterými se trénovat nemá. */
    avoid: readonly GameId[] = [],
  ) {
    this.#avoid = avoid;
    this.#state = state;
    this.#data = data;
    this.#scout = scout;
    this.#acquirer = acquirer;
  }

  /** Null, když pro skill není výpočet nebo není co teď trénovat. */
  train(skill: GameId, target: number): Training | null {
    const known = this.#state.skills.find(({ id }) => id === skill);
    if (!known?.level) return null;
    const { experience, level } = known;
    if (this.#data.recipes.has(skill)) return this.#byActions(skill, experience, level, target);
    const fight = this.#byFighting(skill);
    if (!fight) return null;
    const missing = experienceForLevel(target) - experience;
    const ms = (missing / fight.xpPerHour) * HOUR;
    return {
      ms,
      ownMs: ms,
      costs: [],
      phases: [{ action: fight.action, from: level, activity: fight.activity }],
    };
  }

  #byActions(skill: GameId, experience: number, level: number, target: number): Training | null {
    const training: Training = { ms: 0, ownMs: 0, costs: [], phases: [] };
    const costs = new Map<GameId, number>();
    let xp = experience;
    let stock: ReadonlyMap<GameId, number> = this.#acquirer.stock();
    for (let from = level; from < target; ) {
      const stage = this.#stage(skill, xp, from, stock);
      if (!stage) return null;
      const to = Math.min(target, stage.to);
      const end = experienceForLevel(to);
      training.ms += stage.msPerXp * (end - xp);
      training.ownMs += stage.ownMsPerXp * (end - xp);
      for (const { id, quantity } of stage.costsPerXp) {
        costs.set(id, (costs.get(id) ?? 0) + quantity * (end - xp));
      }
      if (training.phases.at(-1)?.action !== stage.action) {
        training.phases.push({ action: stage.action, from, activity: stage.activity });
      }
      from = to;
      xp = end;
      stock = stage.stock;
    }
    return { ...training, costs: [...costs].map(([id, quantity]) => ({ id, quantity })) };
  }

  /** Nejrychlejší akce od dané úrovně, dokud se neodemkne další. */
  #stage(
    skill: GameId,
    xp: number,
    from: number,
    stock: ReadonlyMap<GameId, number>,
  ): Stage | null {
    const key = `${skill} ${from}`;
    const known = this.#stages.get(key);
    if (known !== undefined) return known;
    const skills = this.#state.skills.map((entry) =>
      entry.id === skill ? { ...entry, experience: xp, level: from } : entry,
    );
    const state = { ...this.#state, skills };
    const advice = skillAdvice(state, this.#data, skill, "xpPerHour");
    const unlocks = (advice?.upcoming ?? [])
      .flatMap(({ requirements }) => requirements)
      .flatMap(({ requirement }) =>
        requirement.type === "level" && requirement.skill === skill ? requirement.level : [],
      );
    const to = Math.min(MAX_LEVEL, ...unlocks.filter((unlock) => unlock > from));
    const missing = experienceForLevel(to) - xp;
    const best = advice && this.#bestAction(advice.actions, state, missing, stock);
    const stage = best && {
      to,
      action: best.action,
      activity: best.activity,
      stock: best.stock,
      msPerXp: best.ms / missing,
      ownMsPerXp: best.ownMs / missing,
      costsPerXp: best.costs.map(({ id, quantity }) => ({ id, quantity: quantity / missing })),
    };
    this.#stages.set(key, stage);
    return stage;
  }

  #bestAction(
    actions: ActionAdvice[],
    state: GameState,
    xp: number,
    stock: ReadonlyMap<GameId, number>,
  ) {
    let best: {
      action: string;
      activity: Activity;
      ms: number;
      ownMs: number;
      costs: Quantity[];
      stock: ReadonlyMap<GameId, number>;
    } | null = null;
    for (const { skill, recipe: id, name, availability, xpPerHour } of actions) {
      const ms = (xp / xpPerHour.result) * HOUR;
      // Akce jdou od nejrychlejší, pomalejší už nemůžou vyhrát ani bez surovin.
      if (best && ms >= best.ms) break;
      const recipe = this.#data.recipes.get(skill)?.get(id);
      if (availability !== "met" || xpPerHour.result <= 0 || !recipe) continue;
      const pool = collectBonuses(state, this.#data, skill);
      const made = production(recipe, state, this.#data, pool);
      if (!made) continue;
      const runs = ms / made.ms;
      const costs = made.cost.map((cost) => ({ ...cost, quantity: cost.quantity * runs }));
      const left = new Map(stock);
      const total = ms + this.#acquirer.gather(costs, left);
      if (Number.isFinite(total) && (!best || total < best.ms)) {
        const activity = { id: recipeId(skill, id), name };
        best = { action: name, activity, ms: total, ownMs: ms, costs, stock: left };
      }
    }
    return best;
  }

  #byFighting(skill: GameId) {
    const known = this.#fights.get(skill);
    if (known !== undefined) return known;
    const best = bestFightFor(skill, this.#data, this.#scout, this.#avoid);
    const stance = best && this.#data.combat.stances.get(best.fight.player.stance)?.name;
    const fight = best && {
      action: `${enemyName(best.fight.enemy, this.#data)} (postoj ${stance})`,
      activity: {
        id: sourceId("enemy", best.fight.enemy),
        name: enemyName(best.fight.enemy, this.#data),
      },
      xpPerHour: experienceIn(best.fight, skill),
    };
    this.#fights.set(skill, fight);
    return fight;
  }
}
