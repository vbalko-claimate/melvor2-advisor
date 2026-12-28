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
      const [first = "unknown"] = results;
      return results.every((status) => status === first) ? first : "unknown";
    }
    case "unsupported":
      return "unknown";
  }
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

function guildPointShare(guild: Guild, state: GameState): { min: number; max: number } {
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
    case "unsupported":
      return "unknown";
  }
}

function checkStatistic(
  { statistic, object, value }: StatisticCondition,
  state: GameState,
): RequirementStatus {
  const entry = state.statistics
    .flatMap(({ values }) => values)
    .find((known) => known.statistic === statistic && known.object === object);
  return toStatus((entry?.value ?? 0) >= value);
}

function checkLevel(state: GameState, skill: GameId, required: number): RequirementStatus {
  const level = state.skills.find(({ id }) => id === skill)?.level;
  return level == null ? "unknown" : toStatus(level >= required);
}

const toStatus = (met: boolean): RequirementStatus => (met ? "met" : "unmet");
