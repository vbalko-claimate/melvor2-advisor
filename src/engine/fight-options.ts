import type {
  FightEstimate,
  FightOption,
  GearAdvice,
  GoalPlan,
  WantedFights,
} from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { chooseEnemies, needsFood, Scout } from "./enemies.js";
import { toOption } from "./fight-setup.js";
import { avoidedEnemies } from "./plan-choices.js";

/** Kolik nejslibnějších soubojů se přepočítá ve správném postoji. */
const FIGHT_LIMIT = 4;

/** Co z plánu jde začít hned a může to splnit souboj. */
export function wantedFights(plan: GoalPlan | null): WantedFights {
  const ready = plan?.status === "planned" ? plan.steps.filter((step) => step.ready) : [];
  const avoid = plan ? avoidedEnemies(plan.goal) : [];
  return {
    ...(avoid.length > 0 && { avoid }),
    skills: ready.flatMap(({ training }) => training?.skill ?? []),
    enemies: ready.flatMap(({ fight }) =>
      fight ? [{ enemy: fight.enemy, style: fight.style }] : [],
    ),
  };
}

/** Souboje, které jde teď vést bez dozoru. K cíli přidá i vhodný postoj, styl a souboje s jídlem. */
export function fightOptions(
  state: GameState,
  data: GameData,
  wanted: WantedFights,
  scout = new Scout(state, data),
): FightOption[] {
  const options = new Map<string, FightOption>();
  const add = (gear: GearAdvice, withFood = false) => {
    const { enemy, player } = gear.fight;
    const key = `${enemy} ${player.style} ${player.stance}`;
    // Souboj, který potřebuje cíl, smí stát na jídle, takže mu stačí míň příprav.
    if (options.has(key) && !(withFood && options.get(key)?.setup.length)) return;
    options.set(key, toOption(gear, state, data, scout, withFood));
  };
  const avoid = wanted.avoid ?? [];
  for (const { gear } of chooseEnemies(state, data, { type: "xp" }, scout).recommended) {
    if (!avoid.includes(gear.fight.enemy)) add(gear);
  }
  for (const { enemy, style } of wanted.enemies) {
    const gear = safeFight(enemy, style, data, scout);
    if (gear) add(gear, true);
  }
  for (const skill of wanted.skills) {
    const gear = bestFightFor(skill, data, scout, avoid);
    if (gear) add(gear);
  }
  return [...options.values()];
}

/**
 * Souboj s jedním nepřítelem, který potřebuje cíl. Bez jídla ho postava přežít nemusí,
 * ale přednost má styl, se kterým ho přežije, a pak ten, na který je oblečená.
 */
export function safeFight(
  id: GameId,
  style: GameId | null,
  data: GameData,
  scout: Scout,
): GearAdvice | null {
  const enemy = data.enemies.get(id);
  if (!enemy || scout.locked(enemy)) return null;
  const options = scout
    .styles(id)
    .filter((gear) => (!style || gear.style === style) && scout.risks(gear, true).length === 0);
  return (
    options.find((gear) => !needsFood(gear)) ??
    options.find(({ changes }) => changes.length === 0) ??
    options[0] ??
    null
  );
}

/** Souboj s nejvíc XP v jednom skillu. Jen nepřátelé, se kterými jde bojovat bez dozoru. */
export function bestFightFor(
  skill: GameId,
  data: GameData,
  scout: Scout,
  avoid: readonly GameId[] = [],
): GearAdvice | null {
  const useful = [...data.combat.stances.values()].flatMap(({ id, style, experience }) => {
    const share = experience.find((entry) => entry.skill === skill)?.perDamage ?? 0;
    return share > 0 ? [{ id, style, share }] : [];
  });
  if (useful.length === 0) return null;
  const enemies = [...data.enemies.values()].filter(
    (enemy) => !avoid.includes(enemy.id) && !scout.locked(enemy),
  );
  scout.survey(enemies);
  const options = enemies
    .flatMap((enemy) => scout.styles(enemy.id))
    .filter((gear) => scout.risks(gear).length === 0)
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
  let best: GearAdvice | null = null;
  for (const { gear, stance } of options) {
    const fight = gear.fight.player.stance === stance ? gear.fight : scout.inStance(gear, stance);
    if (fight && experienceIn(fight, skill) > (best ? experienceIn(best.fight, skill) : 0)) {
      best = { ...gear, fight };
    }
  }
  return best;
}

export const experienceIn = ({ experiencePerHour }: FightEstimate, skill: GameId): number =>
  experiencePerHour.find((entry) => entry.skill === skill)?.value ?? 0;
