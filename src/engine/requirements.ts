import type { RequirementResult, RequirementStatus } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type {
  GameData,
  Guild,
  GuildCondition,
  Requirement,
  StatisticCondition,
} from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";

export function checkRequirements(
  requirements: readonly Requirement[],
  state: GameState,
  data: GameData,
): RequirementResult[] {
  return requirements.map((requirement) => ({
    requirement,
    status: checkRequirement(requirement, state, data),
  }));
}

/** Nesplněný požadavek má přednost před neznámým, akce je pak určitě zamčená. */
export function combineStatuses(statuses: readonly RequirementStatus[]): RequirementStatus {
  if (statuses.includes("unmet")) return "unmet";
  return statuses.includes("unknown") ? "unknown" : "met";
}

function checkRequirement(
  requirement: Requirement,
  state: GameState,
  data: GameData,
): RequirementStatus {
  switch (requirement.type) {
    case "level":
      return checkLevel(state, requirement.skill, requirement.level);
    case "shopPurchase": {
      const owned = state.shopPurchases.find(({ id }) => id === requirement.purchase);
      return toStatus((owned?.quantity ?? 0) >= requirement.amount);
    }
    case "masteryGuildRank":
      return checkGuildRank(requirement.skill, requirement.rank, state, data);
    case "toolEquipped": {
      const toolbelt = state.toolbelts.find(({ skill }) => skill === requirement.skill);
      return toStatus(toolbelt?.slots.some(({ item }) => item === requirement.item) ?? false);
    }
    case "statistic":
      return checkStatistic(requirement, state);
    case "anyOf": {
      const results = requirement.options.map((option) => checkRequirement(option, state, data));
      if (results.includes("met")) return "met";
      return results.includes("unknown") ? "unknown" : "unmet";
    }
    case "questComplete": {
      const quest = state.quests.find((entry) => entry.quest === requirement.quest);
      return quest ? toStatus(quest.status === "complete") : "unknown";
    }
    case "questStepActive":
      return checkQuestStep(requirement, state);
    case "techniqueLevel":
      return toStatus(techniqueLevel(state, requirement.technique) >= requirement.level);
    case "itemEquipped":
      return toStatus(
        state.equipment.some(
          ({ item, occupiedByOtherSlot }) => item === requirement.item && !occupiedByOtherSlot,
        ),
      );
    case "unsupported":
      return "unknown";
  }
}

/** Úkoly i kroky jdou po sobě, běží tedy první nehotový. */
function checkQuestStep(
  { quest, step, task }: Extract<Requirement, { type: "questStepActive" }>,
  state: GameState,
): RequirementStatus {
  const progress = state.quests.find((entry) => entry.quest === quest);
  if (!progress) return "unknown";
  if (progress.status !== "active") return "unmet";
  const current = progress.steps.findIndex(({ done }) => !done);
  const running = progress.steps[current]?.tasks.findIndex(({ done }) => !done);
  return toStatus(current === step && (task === null || running === task));
}

/** Hodnost určuje podíl bodů za splněné úkoly. Neznámý úkol výsledek rozšíří na rozmezí. */
export function checkGuildRank(
  skill: GameId,
  rank: GameId,
  state: GameState,
  data: GameData,
): RequirementStatus {
  const guild = data.guilds.get(skill);
  const required = guild?.ranks.find(({ id }) => id === rank)?.pointShare;
  if (!guild || required === undefined) return "unknown";
  const { min, max } = guildPointShare(guild, state);
  if (min >= required) return "met";
  return max >= required ? "unknown" : "unmet";
}

/** Na hodnost se ptají stovky receptů, stav se přitom nemění. */
const guildShares = new WeakMap<GameState, Map<Guild, PointShare>>();

interface PointShare {
  min: number;
  max: number;
}

function guildPointShare(guild: Guild, state: GameState): PointShare {
  const shares = guildShares.get(state) ?? new Map<Guild, PointShare>();
  guildShares.set(state, shares);
  const share = shares.get(guild) ?? computePointShare(guild, state);
  shares.set(guild, share);
  return share;
}

function computePointShare(guild: Guild, state: GameState): PointShare {
  const completed = new Set(state.completedGuildTasks);
  let total = 0;
  let met = 0;
  let unknown = 0;
  for (const { id, points, condition } of guild.tasks) {
    total += points;
    const status = condition ? checkCondition(condition, state) : toStatus(completed.has(id));
    if (status === "met") met += points;
    if (status === "unknown") unknown += points;
  }
  return total > 0 ? { min: met / total, max: (met + unknown) / total } : { min: 0, max: 1 };
}

function checkCondition(condition: GuildCondition, state: GameState): RequirementStatus {
  switch (condition.type) {
    case "level":
      return checkLevel(state, condition.skill, condition.level);
    case "statistic":
      return checkStatistic(condition, state);
    case "astrologyNodes": {
      const unlocked = condition.nodes.filter((id) => state.astrologyNodes.includes(id));
      return toStatus(unlocked.length >= condition.count);
    }
    case "pet":
      // Bez jediného peta je úkol jistě nesplněný, jinak nevíme, ke kterému skillu pet patří.
      return state.pets.length === 0 ? "unmet" : "unknown";
    case "techniqueLevel":
      return toStatus(techniqueLevel(state, condition.technique) >= condition.level);
    case "techniqueCount": {
      const trained = state.techniques.filter(({ level }) => (level ?? 1) >= condition.level);
      return toStatus(trained.length >= condition.count);
    }
    case "journalCount": {
      const known = state.hunting.filter(({ journalLevel }) => journalLevel >= condition.level);
      return toStatus(known.length >= condition.count);
    }
    case "unsupported":
      return "unknown";
  }
}

export const techniqueLevel = (state: GameState, technique: GameId): number =>
  state.techniques.find(({ id }) => id === technique)?.level ?? 1;

/** Statistik jsou tisíce a podmínky se na ně ptají pořád dokola. */
const statisticIndexes = new WeakMap<GameState["statistics"], Map<string, number>>();

export function statisticValue(state: GameState, statistic: GameId, object: GameId | null): number {
  let index = statisticIndexes.get(state.statistics);
  if (!index) {
    index = new Map();
    for (const { values } of state.statistics) {
      for (const entry of values) {
        const key = `${entry.statistic} ${entry.object}`;
        if (!index.has(key)) index.set(key, entry.value);
      }
    }
    statisticIndexes.set(state.statistics, index);
  }
  return index.get(`${statistic} ${object}`) ?? 0;
}

const checkStatistic = (
  { statistic, object, value }: StatisticCondition,
  state: GameState,
): RequirementStatus => toStatus(statisticValue(state, statistic, object) >= value);

function checkLevel(state: GameState, skill: GameId, required: number): RequirementStatus {
  const level = state.skills.find(({ id }) => id === skill)?.level;
  return level == null ? "unknown" : toStatus(level >= required);
}

const toStatus = (met: boolean): RequirementStatus => (met ? "met" : "unmet");
