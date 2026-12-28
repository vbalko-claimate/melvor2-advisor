import type { ActionAdvice, NextStep, NextStepOptions } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState, SkillState } from "../contracts/game-state.js";
import { experienceForLevel, MAX_LEVEL } from "../save-reader/experience.js";
import { canSustain, skillAdvice, supportedSkills } from "./skill-advice.js";

const MAX_STEPS = 3;
const HOUR_MS = 3_600_000;
/** Výchozí odhad důležitosti. Součet je 1, cíl převáží všechno ostatní dohromady. */
const WEIGHTS: Record<NextStep["reason"], number> = {
  goal: 0.52,
  unlock: 0.24,
  supplies: 0.144,
  lagging: 0.096,
};
/** Vzdálenější odemknutí už důvodem není. */
const UNLOCK_HORIZON_MS = 4 * HOUR_MS;
/** Menší zlepšení za odemykání nestojí. */
const MIN_GAIN = 0.1;
/** Zásoby na tuhle dobu dostanou plné skóre. */
const FULL_SUPPLIES_MS = HOUR_MS;

type Reason = Pick<NextStep, "reason" | "reasonText" | "estimatedMs" | "targetLevel"> & {
  /** Síla důvodu 0–1 před vážením. */
  strength: number;
};

/** Nejvýše tři návrhy napříč skilly, z každého skillu jeden. Bez důvodu se skill nenavrhne. */
export function nextSteps(
  state: GameState,
  data: GameData,
  { excludedSkills, goalPlan }: NextStepOptions,
): NextStep[] {
  const levels = state.skills.flatMap(({ level }) => level ?? []);
  const averageLevel = levels.reduce((sum, level) => sum + level, 0) / Math.max(1, levels.length);
  const wanted = new Map(
    (goalPlan?.status === "planned" ? goalPlan.steps : []).flatMap(({ ready, training }) =>
      ready && training ? [[training.skill, training.level] as const] : [],
    ),
  );
  return supportedSkills(data)
    .filter((skill) => !excludedSkills.includes(skill))
    .flatMap((skill) => stepFor(skill, state, data, averageLevel, wanted.get(skill) ?? null) ?? [])
    .sort((a, b) => b.score - a.score || a.action.skill.localeCompare(b.action.skill))
    .slice(0, MAX_STEPS);
}

function stepFor(
  id: GameId,
  state: GameState,
  data: GameData,
  averageLevel: number,
  goalLevel: number | null,
): NextStep | null {
  const skill = state.skills.find((entry) => entry.id === id);
  if (!skill || skill.level === null || skill.level >= MAX_LEVEL) return null;
  const advice = skillAdvice(state, data, id, "xpPerHour");
  const action = advice?.actions.find(({ recipe }) => recipe === advice.recommended);
  if (!advice || !action) return null;

  const reasons = [
    goalLevel === null ? null : goalReason(skill, goalLevel, action),
    unlockReason(skill, action, advice.upcoming),
    suppliesReason(action),
    laggingReason(skill, skill.level, action, averageLevel),
  ].flatMap((reason) => reason ?? []);
  const weighted = ({ reason, strength }: Reason) => WEIGHTS[reason] * strength;
  const [main] = reasons.toSorted((a, b) => weighted(b) - weighted(a));
  if (!main) return null;
  const { reason, reasonText, estimatedMs, targetLevel } = main;
  const score = reasons.reduce((sum, entry) => sum + weighted(entry), 0);
  return { action, reason, reasonText, estimatedMs, targetLevel, score };
}

function goalReason(skill: SkillState, level: number, action: ActionAdvice): Reason {
  const untilLevel = timeToLevel(skill, level, action);
  const reachable = lastsFor(action, untilLevel);
  return {
    reason: "goal",
    reasonText: `Tvůj cíl potřebuje level ${level}, teď máš ${skill.level}.`,
    estimatedMs: reachable ? untilLevel : (action.supplies?.lastsForMs ?? untilLevel),
    targetLevel: reachable ? level : null,
    strength: 1,
  };
}

/** Nejbližší level, který odemkne výrazně lepší akci, na kterou jsou suroviny. */
function unlockReason(
  skill: SkillState,
  action: ActionAdvice,
  upcoming: readonly ActionAdvice[],
): Reason | null {
  const gainOf = (next: ActionAdvice) => next.xpPerHour.result / action.xpPerHour.result - 1;
  const [nearest] = upcoming
    .filter((next) => gainOf(next) >= MIN_GAIN && canSustain(next))
    .flatMap((next) => {
      const level = onlyMissingLevel(next);
      return level === null ? [] : { name: next.name, level, gain: gainOf(next) };
    })
    .sort((a, b) => a.level - b.level || b.gain - a.gain);
  if (!nearest) return null;
  const { name, level, gain } = nearest;
  const estimatedMs = timeToLevel(skill, level, action);
  if (estimatedMs >= UNLOCK_HORIZON_MS || !lastsFor(action, estimatedMs)) return null;
  return {
    reason: "unlock",
    reasonText: `Na levelu ${level} odemkneš ${name}: o ${Math.round(gain * 100)} % víc XP za hodinu.`,
    estimatedMs,
    targetLevel: level,
    strength: 1 - estimatedMs / UNLOCK_HORIZON_MS,
  };
}

function suppliesReason({ supplies }: ActionAdvice): Reason | null {
  if (!supplies) return null;
  return {
    reason: "supplies",
    reasonText: "Suroviny už máš v bance.",
    estimatedMs: supplies.lastsForMs,
    targetLevel: null,
    strength: Math.min(1, supplies.lastsForMs / FULL_SUPPLIES_MS),
  };
}

function laggingReason(
  skill: SkillState,
  level: number,
  action: ActionAdvice,
  averageLevel: number,
): Reason | null {
  if (level >= averageLevel) return null;
  const untilLevel = timeToLevel(skill, level + 1, action);
  const reachable = lastsFor(action, untilLevel);
  return {
    reason: "lagging",
    reasonText: `Zaostává: máš level ${level}, průměr tvých skillů je ${Math.round(averageLevel)}.`,
    estimatedMs: reachable ? untilLevel : (action.supplies?.lastsForMs ?? untilLevel),
    targetLevel: reachable ? level + 1 : null,
    strength: 1 - level / averageLevel,
  };
}

/** Level, který akci odemkne. Null, pokud jí chybí i něco jiného nebo to appka neumí ověřit. */
function onlyMissingLevel({ skill, requirements }: ActionAdvice): number | null {
  let target: number | null = null;
  for (const { requirement, status } of requirements) {
    if (status === "met") continue;
    if (status === "unknown" || requirement.type !== "level" || requirement.skill !== skill) {
      return null;
    }
    target = Math.max(target ?? 0, requirement.level);
  }
  return target;
}

const timeToLevel = ({ experience }: SkillState, level: number, { xpPerHour }: ActionAdvice) =>
  (Math.max(0, experienceForLevel(level) - experience) / xpPerHour.result) * HOUR_MS;

const lastsFor = ({ supplies }: ActionAdvice, duration: number): boolean =>
  !supplies || supplies.lastsForMs >= duration;
