import type { ActionAdvice, FightEstimate } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { experienceForLevel, MAX_LEVEL } from "../save-reader/experience.js";
import type { Acquirer } from "./acquisition.js";
import { production } from "./action-advice.js";
import { collectBonuses } from "./bonuses.js";
import type { Scout } from "./enemies.js";
import { enemyName } from "./names.js";
import { skillAdvice } from "./skill-advice.js";

const HOUR = 3_600_000;
/** Kolik nejslibnějších soubojů se přepočítá ve správném postoji. */
const FIGHT_LIMIT = 4;

export interface Training {
  ms: number;
  /** Co dělat a od jaké úrovně. */
  phases: { action: string; from: number }[];
}

interface Stage {
  to: number;
  action: string;
  msPerXp: number;
}

/** Odhaduje, jak dlouho trvá dostat skill na danou úroveň. */
export class Trainer {
  readonly #state: GameState;
  readonly #data: GameData;
  readonly #scout: Scout;
  readonly #acquirer: Acquirer;
  readonly #stages = new Map<string, Stage | null>();
  readonly #fights = new Map<GameId, { action: string; xpPerHour: number } | null>();

  constructor(state: GameState, data: GameData, scout: Scout, acquirer: Acquirer) {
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
    return {
      ms: (missing / fight.xpPerHour) * HOUR,
      phases: [{ action: fight.action, from: level }],
    };
  }

  #byActions(skill: GameId, experience: number, level: number, target: number): Training | null {
    const training: Training = { ms: 0, phases: [] };
    let xp = experience;
    for (let from = level; from < target; ) {
      const stage = this.#stage(skill, xp, from);
      if (!stage) return null;
      const to = Math.min(target, stage.to);
      const end = experienceForLevel(to);
      training.ms += stage.msPerXp * (end - xp);
      if (training.phases.at(-1)?.action !== stage.action) {
        training.phases.push({ action: stage.action, from });
      }
      from = to;
      xp = end;
    }
    return training;
  }

  /** Nejrychlejší akce od dané úrovně, dokud se neodemkne další. */
  #stage(skill: GameId, xp: number, from: number): Stage | null {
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
    const best = advice && this.#bestAction(advice.actions, state, missing);
    const stage = best && { to, action: best.action, msPerXp: best.ms / missing };
    this.#stages.set(key, stage);
    return stage;
  }

  #bestAction(actions: ActionAdvice[], state: GameState, xp: number) {
    let best: { action: string; ms: number } | null = null;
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
      const total = ms + this.#acquirer.gather(costs);
      if (Number.isFinite(total) && (!best || total < best.ms)) best = { action: name, ms: total };
    }
    return best;
  }

  /** Jen nepřátelé, se kterými jde bojovat bez dozoru. */
  #byFighting(skill: GameId) {
    const known = this.#fights.get(skill);
    if (known !== undefined) return known;
    const { stances } = this.#data.combat;
    const useful = [...stances.values()].flatMap(({ id, style, experience }) => {
      const share = experience.find((entry) => entry.skill === skill)?.perDamage ?? 0;
      return share > 0 ? [{ id, style, share }] : [];
    });
    if (useful.length === 0) return null;
    const options = [...this.#data.enemies.values()]
      .filter((enemy) => !this.#scout.locked(enemy))
      .flatMap((enemy) => this.#scout.styles(enemy.id))
      .filter((gear) => this.#scout.risks(gear).length === 0)
      .flatMap((gear) =>
        useful
          .filter(({ style }) => style === gear.style)
          .map(({ id, share }) => {
            const { killsPerHour, opponent } = gear.fight;
            return { gear, stance: id, rough: killsPerHour * opponent.maxHitpoints * share };
          }),
      )
      .sort((a, b) => b.rough - a.rough)
      .slice(0, FIGHT_LIMIT);
    let best: { action: string; xpPerHour: number } | null = null;
    for (const { gear, stance } of options) {
      const fight =
        gear.fight.player.stance === stance ? gear.fight : this.#scout.inStance(gear, stance);
      const xpPerHour = fight ? experienceIn(fight, skill) : 0;
      if (xpPerHour > (best?.xpPerHour ?? 0)) {
        const name = enemyName(gear.fight.enemy, this.#data);
        best = { action: `${name} (postoj ${stances.get(stance)?.name})`, xpPerHour };
      }
    }
    this.#fights.set(skill, best);
    return best;
  }
}

const experienceIn = ({ experiencePerHour }: FightEstimate, skill: GameId): number =>
  experiencePerHour.find((entry) => entry.skill === skill)?.value ?? 0;
