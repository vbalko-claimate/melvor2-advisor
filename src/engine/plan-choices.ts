import type { Activity, ExtraStep, Goal, PlanChoices } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { statisticValue } from "./requirements.js";

const ITEM_FOUND: GameId = "MelvorBase:BankItemFound";

type Source = "enemy" | "offer" | "origin" | "dungeon";
/** Klíč cíle i s úpravami plánu, nezávislý na pořadí polí. */
export const goalKey = (goal: Goal): string =>
  JSON.stringify(Object.entries(goal).sort(([a], [b]) => (a < b ? -1 : 1)));
/** Klíč cíle bez úprav plánu. */
export const targetKey = ({ avoid: _, prepare: __, ...target }: Goal): string => goalKey(target);

export const recipeId = (skill: GameId, recipe: GameId): string => `recipe ${skill} ${recipe}`;
export const sourceId = (type: Source, id: GameId): string => `${type} ${id}`;

/** Vypnutá činnost zmizí z cest, ze kterých jde vybírat. Co přímo chce quest, to v datech zůstane. */
export function withoutAvoided(data: GameData, avoid: readonly Activity[] = []): GameData {
  if (avoid.length === 0) return data;
  const ids = new Set(avoid.map(({ id }) => id));
  const recipes = [...data.recipes].map(
    ([skill, own]) =>
      [skill, new Map([...own].filter(([id]) => !ids.has(recipeId(skill, id))))] as const,
  );
  const enemies = [...data.enemies].map(
    ([id, enemy]) =>
      [id, ids.has(sourceId("enemy", id)) ? { ...enemy, drops: [] } : enemy] as const,
  );
  const dungeons = [...data.dungeons].map(
    ([id, dungeon]) =>
      [id, ids.has(sourceId("dungeon", id)) ? { ...dungeon, rewards: [] } : dungeon] as const,
  );
  return {
    ...data,
    recipes: new Map(recipes),
    enemies: new Map(enemies),
    dungeons: new Map(dungeons),
    offers: data.offers.map((offer) =>
      ids.has(sourceId("offer", offer.id)) ? { ...offer, items: [] } : offer,
    ),
    origins: data.origins.map((origin) =>
      ids.has(sourceId("origin", origin.id)) ? { ...origin, products: [] } : origin,
    ),
  };
}

/** Nepřátelé, se kterými hráč trénovat nechce. */
export const avoidedEnemies = ({ avoid = [] }: PlanChoices): GameId[] =>
  avoid.flatMap(({ id }) => (id.startsWith("enemy ") ? [id.slice("enemy ".length) as GameId] : []));

/** Kolik kusů postava za celou hru získala. Spotřebou neklesá, hotová příprava se proto nevrátí. */
const found = (state: GameState, item: GameId): number => statisticValue(state, ITEM_FOUND, item);

/** Příprava, po které bude v bance aspoň daný počet. */
export function extraStep(
  state: GameState,
  before: string,
  item: GameId,
  quantity: number,
): ExtraStep {
  const owned = state.bank.find(({ id }) => id === item)?.quantity ?? 0;
  return { before, item, quantity, until: found(state, item) + Math.max(0, quantity - owned) };
}

/** Kolik kusů ještě zbývá získat. */
export const missingOf = (state: GameState, { item, until }: ExtraStep): number =>
  Math.max(0, until - found(state, item));
