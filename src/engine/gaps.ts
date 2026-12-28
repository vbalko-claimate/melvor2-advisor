import type { ActionAdvice, Gap, SkillAdvice } from "../contracts/advice.js";
import type { GameId, Quantity } from "../contracts/common.js";
import type { GameData, Recipe, Requirement } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { MAX_LEVEL } from "../save-reader/experience.js";
import { production } from "./action-advice.js";
import { collectBonuses } from "./bonuses.js";
import { COMBAT } from "./fighters.js";
import { ownedQuantities } from "./gear.js";
import { itemName, plainName } from "./names.js";
import { checkRequirements } from "./requirements.js";
import { canSustain, skillAdvice, supportedSkills } from "./skill-advice.js";

const HOUR_MS = 3_600_000;
const ASTROLOGY = "MelvorBase:Astrology" as GameId;
/** Menší zlepšení nestojí za přípravu. */
const MIN_GAIN = 0.1;
/** Na hodinu výroby se nevyplatí shánět suroviny déle. */
const MAX_GATHERING_MS = 2 * HOUR_MS;
/** Surovina suroviny, dál už se nehledá. */
const MAX_DEPTH = 3;
/** Jak moc která mezera brzdí, v pořadí od bodu, který teď leží ladem. */
const STRENGTH = { waitingNode: 1, quest: 0.8, nextNode: 0.7, equipment: 0.7 };

type LevelNeed = Extract<Requirement, { type: "level" }>;

/**
 * Levely a předměty, které hráči chybí jinde, než by je získal. Od nejsilnějších.
 * Vyřazené skilly nic nepotřebují, ale samy pomoct můžou.
 */
export function findGaps(
  state: GameState,
  data: GameData,
  excludedSkills: readonly GameId[] = [],
): Gap[] {
  const advices = supportedSkills(data).flatMap((skill) => {
    const level = state.skills.find(({ id }) => id === skill)?.level;
    if (level == null) return [];
    return skillAdvice(state, data, skill, "xpPerHour") ?? [];
  });
  const consumers = advices.filter(
    ({ skill }) =>
      !excludedSkills.includes(skill) &&
      (state.skills.find(({ id }) => id === skill)?.level ?? MAX_LEVEL) < MAX_LEVEL,
  );
  const gaps = [
    ...(excludedSkills.includes(ASTROLOGY) ? [] : nodeGaps(state, data)),
    ...questGaps(state, data),
    ...(excludedSkills.includes(COMBAT) ? [] : equipmentGaps(state, data)),
    ...consumers.flatMap(actionGaps),
    ...supplyGaps(consumers, state, data),
  ];
  /** Bližší level má přednost před vzdáleným. */
  const distance = ({ need }: Gap): number =>
    need.type === "level"
      ? need.level - (state.skills.find(({ id }) => id === need.skill)?.level ?? 0)
      : 0;
  return gaps.sort(
    (a, b) =>
      b.strength - a.strength ||
      distance(a) - distance(b) ||
      a.reasonText.localeCompare(b.reasonText),
  );
}

/** Podmínky, kterým chybí jen levely. Null, když chybí i něco jiného nebo nic. */
function missingLevels(
  requirements: readonly Requirement[],
  state: GameState,
  data: GameData,
): LevelNeed[] | null {
  const missing = checkRequirements(requirements, state, data).filter(
    ({ status }) => status !== "met",
  );
  const levels = missing.flatMap(({ requirement }) =>
    requirement.type === "level" ? requirement : [],
  );
  return levels.length > 0 && levels.length === missing.length ? levels : null;
}

const levelGap = ({ skill, level }: LevelNeed, reasonText: string, strength: number): Gap => ({
  need: { type: "level", skill, level },
  reasonText,
  strength,
});

/** Uzly astrologie, na které hráč má nebo brzy bude mít bod, ale chybí mu level. */
function nodeGaps(state: GameState, data: GameData): Gap[] {
  return state.constellations.flatMap(({ id, knowledge }) => {
    const constellation = data.constellations.get(id);
    if (!constellation || knowledge <= 0) return [];
    const { name, minorNodes, unlockKnowledge } = constellation;
    const locked = minorNodes.filter((node) => !state.astrologyNodes.includes(node));
    const earned = unlockKnowledge.filter((needed) => needed <= knowledge).length;
    const points = earned - (minorNodes.length - locked.length);
    const byLevel = new Map<GameId, LevelNeed & { node: string }>();
    let open = 0;
    for (const node of locked) {
      const requirements = data.astrologyNodes.get(node)?.requirements ?? [];
      const [need, ...others] = missingLevels(requirements, state, data) ?? [];
      if (!need) {
        const isOpen = checkRequirements(requirements, state, data).every(
          ({ status }) => status === "met",
        );
        if (isOpen) open += 1;
        continue;
      }
      const known = byLevel.get(need.skill);
      if (others.length > 0 || (known && known.level <= need.level)) continue;
      byLevel.set(need.skill, { ...need, node: plainName(node).replace(`${name} `, "") });
    }
    // Dokud jde bod dát jinam, nic nestojí. Další bod se počítá předem.
    if (points + 1 <= open || (points <= open && earned >= unlockKnowledge.length)) return [];
    const isWaiting = points > open;
    return [...byLevel.values()].map(({ node, ...need }) => {
      const when = isWaiting ? "Bod na něj už máš." : "Další bod už nepůjde dát jinam.";
      const text = `Uzel ${node} souhvězdí ${name} v Astrology potřebuje ${needText(need)}. ${when}`;
      return levelGap(need, text, isWaiting ? STRENGTH.waitingNode : STRENGTH.nextNode);
    });
  });
}

const needText = ({ skill, level }: LevelNeed): string => `${plainName(skill)} na levelu ${level}`;

/** Questy, které jde začít nebo dokončit, jakmile hráč dožene levely. */
function questGaps(state: GameState, data: GameData): Gap[] {
  return state.quests.flatMap(({ quest: id, status, steps }) => {
    const quest = data.quests.get(id);
    if (!quest || status === "complete") return [];
    const step = steps.findIndex(({ done }) => !done);
    const task = steps[step]?.tasks.findIndex(({ done }) => !done) ?? -1;
    const conditions =
      status === "active" ? quest.steps[step]?.tasks[task]?.conditions : quest.requirements;
    return (missingLevels(conditions ?? [], state, data) ?? []).map((need) =>
      levelGap(need, `Quest ${quest.name} potřebuje ${needText(need)}.`, STRENGTH.quest),
    );
  });
}

/** Vybavení, které hráč má, ale na které mu chybí level. Jen lepší, než co nosí. */
function equipmentGaps(state: GameState, data: GameData): Gap[] {
  const levelOf = (item: GameId | null): number =>
    Math.max(
      0,
      ...((item && data.items.get(item)?.equipment?.requirements) || []).flatMap((entry) =>
        entry.type === "level" ? entry.level : [],
      ),
    );
  const worn = new Map<GameId, number>();
  for (const { item } of state.equipment) {
    const type = item && data.items.get(item)?.equipment?.type;
    if (type) worn.set(type, Math.max(worn.get(type) ?? 0, levelOf(item)));
  }
  const nearest = new Map<GameId, { need: LevelNeed; name: string }>();
  for (const id of ownedQuantities(state).keys()) {
    const item = data.items.get(id);
    if (!item?.equipment) continue;
    const levels = missingLevels(item.equipment.requirements, state, data);
    const [need, ...others] = levels ?? [];
    if (!need || others.length > 0) continue;
    if (levelOf(id) <= (worn.get(item.equipment.type) ?? 0)) continue;
    const known = nearest.get(need.skill);
    if (!known || need.level < known.need.level) nearest.set(need.skill, { need, name: item.name });
  }
  return [...nearest.values()].map(({ need, name }) =>
    levelGap(need, `Máš ${name}, ale k nasazení potřebuješ ${needText(need)}.`, STRENGTH.equipment),
  );
}

const gainOf = (action: ActionAdvice, { actions, recommended }: SkillAdvice): number => {
  const best = actions.find(({ recipe }) => recipe === recommended);
  return best ? action.xpPerHour.result / best.xpPerHour.result - 1 : 1;
};

/** Lepší akce, které zamyká jen level v jiném skillu. */
function actionGaps(advice: SkillAdvice): Gap[] {
  return advice.upcoming.flatMap((action) => {
    const missing = action.requirements.flatMap(({ requirement, status }) =>
      status === "met" ? [] : requirement,
    );
    const gain = gainOf(action, advice);
    const isElsewhere = (entry: Requirement): entry is LevelNeed =>
      entry.type === "level" && entry.skill !== advice.skill;
    if (gain < MIN_GAIN || !missing.every(isElsewhere)) return [];
    const where = `${action.name} v ${plainName(advice.skill)}`;
    return missing.map((need) =>
      levelGap(need, `${where} potřebuje ${needText(need)}.`, Math.min(1, gain)),
    );
  });
}

interface Source {
  recipe: Recipe;
  /** Za jeden kus. */
  ms: number;
  cost: Quantity[];
}

/** Suroviny na nejlepší odemčenou akci, na kterou teď zásoby nevystačí ani hodinu. */
function supplyGaps(consumers: SkillAdvice[], state: GameState, data: GameData): Gap[] {
  const owned = ownedQuantities(state);
  const sources = new Map<GameId, Source | null>();
  const sourceOf = (item: GameId): Source | null => {
    const known = sources.get(item);
    if (known !== undefined) return known;
    const [best] = supportedSkills(data)
      .flatMap((skill) => {
        const making = [...(data.recipes.get(skill)?.values() ?? [])].filter(({ products }) =>
          products.some((product) => product.item === item),
        );
        if (making.length === 0) return [];
        const pool = collectBonuses(state, data, skill);
        return making.flatMap((recipe): Source[] => {
          const made = production(recipe, state, data, pool);
          const amount = made?.products
            .filter(({ id }) => id === item)
            .reduce((sum, { quantity }) => sum + quantity, 0);
          if (!made || !amount) return [];
          const cost = made.cost.map(({ id, quantity }) => ({ id, quantity: quantity / amount }));
          return [{ recipe, ms: made.ms / amount, cost }];
        });
      })
      .sort((a, b) => a.ms - b.ms);
    sources.set(item, best ?? null);
    return best ?? null;
  };

  /** Co z toho jde začít získávat hned. Null, když to celé sehnat nejde. */
  const resolve = (wanted: readonly Quantity[], depth: number): ItemNeed[] | null => {
    const needs: ItemNeed[] = [];
    for (const { id, quantity } of wanted) {
      const missing = Math.ceil(quantity - (owned.get(id) ?? 0));
      if (missing <= 0) continue;
      const source = depth < MAX_DEPTH ? sourceOf(id) : null;
      if (!source) return null;
      const inputs = source.cost.map((entry) => ({
        id: entry.id,
        quantity: entry.quantity * missing,
      }));
      const before = resolve(inputs, depth + 1);
      if (!before) return null;
      if (before.length > 0) {
        needs.push(...before);
        continue;
      }
      const { skill, id: recipe } = source.recipe;
      const estimatedMs = source.ms * missing;
      needs.push({
        type: "item",
        item: id,
        quantity: missing,
        source: { skill, recipe },
        estimatedMs,
      });
    }
    return needs;
  };

  return consumers.flatMap((advice) => {
    for (const action of advice.actions) {
      const gain = gainOf(action, advice);
      if (gain < MIN_GAIN) return [];
      const { supplies, availability } = action;
      const isWorth = supplies && canSustain({ ...action, supplies: null });
      if (availability !== "met" || !isWorth || supplies.lastsForMs >= HOUR_MS) continue;
      const recipe = data.recipes.get(advice.skill)?.get(action.recipe);
      const perHour = HOUR_MS / action.msPerCompletion;
      const hour = recipe?.ingredients.map(({ id, quantity }) => ({
        id,
        quantity: quantity * perHour,
      }));
      const needs = hour && resolve(hour, 0);
      if (!needs || needs.length === 0) continue;
      const gatheringMs = needs.reduce((sum, { estimatedMs }) => sum + estimatedMs, 0);
      if (gatheringMs > MAX_GATHERING_MS) continue;
      const names = [...new Set(needs.map(({ item }) => itemName(item, data)))].join(", ");
      const reasonText = `${action.name} v ${plainName(advice.skill)} čeká na suroviny: ${names}.`;
      // Čím déle se shání, tím menší část času zbude na samotnou výrobu.
      const strength = Math.min(1, gain) * (HOUR_MS / (HOUR_MS + gatheringMs));
      return needs.map((need) => ({ need, reasonText, strength }));
    }
    return [];
  });
}

type ItemNeed = Extract<Gap["need"], { type: "item" }>;
