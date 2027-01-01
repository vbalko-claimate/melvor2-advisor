import type {
  ActionAdvice,
  FightOption,
  FightStep,
  Gap,
  GoalMaking,
  GoalStep,
  NextStep,
  NextStepOptions,
  SkillStep,
} from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState, SkillState } from "../contracts/game-state.js";
import { experienceForLevel, MAX_LEVEL } from "../save-reader/experience.js";
import { experienceIn } from "./fight-options.js";
import { COMBAT } from "./fighters.js";
import { plainName } from "./names.js";
import { recipeId } from "./plan-choices.js";
import { canSustain, skillAdvice, supportedSkills } from "./skill-advice.js";

const MAX_STEPS = 3;
const HOUR_MS = 3_600_000;
/**
 * Výchozí odhad důležitosti. Cíl převáží všechno ostatní dohromady, hned za ním je to, co chybí jinde.
 * Slayer úkol je u boje totéž co odemknutí u skillů, takže součet je u obojího 1.
 */
const WEIGHTS: Record<NextStep["reason"], number> = {
  goal: 0.52,
  gap: 0.2,
  slayerTask: 0.14,
  unlock: 0.14,
  supplies: 0.084,
  lagging: 0.056,
};
/** Vzdálenější odemknutí už důvodem není. */
const UNLOCK_HORIZON_MS = 4 * HOUR_MS;
/** Na level, který chybí jinde, stojí za to počkat déle. */
const GAP_HORIZON_MS = 24 * HOUR_MS;
/** I dlouhý slayer úkol je důvod, jen slabší. */
const MIN_TASK_STRENGTH = 0.25;
/** Menší zlepšení za odemykání nestojí. */
const MIN_GAIN = 0.1;
/** Zásoby na tuhle dobu dostanou plné skóre. */
const FULL_SUPPLIES_MS = HOUR_MS;

type Reason = Pick<NextStep, "reason" | "reasonText" | "estimatedMs" | "targetLevel"> & {
  /** Síla důvodu 0–1 před vážením. */
  strength: number;
};

/** Nejvýše tři návrhy, z každého skillu jeden a jeden souboj. Bez důvodu se nic nenavrhne. */
export function nextSteps(
  state: GameState,
  data: GameData,
  { excludedSkills, goalPlan, fights = [], gaps = [] }: NextStepOptions,
): NextStep[] {
  const levels = state.skills.flatMap(({ level }) => level ?? []);
  const averageLevel = levels.reduce((sum, level) => sum + level, 0) / Math.max(1, levels.length);
  const ready = goalPlan?.status === "planned" ? goalPlan.steps.filter((step) => step.ready) : [];
  /** Na tuhle činnost plán chystá suroviny. */
  const planned = new Map(
    ready.flatMap(({ training, activities }) =>
      training ? [[training.skill, activities?.[0]?.id ?? null] as const] : [],
    ),
  );
  const wanted = new Map(
    ready.flatMap(({ training }) => (training ? [[training.skill, training.level] as const] : [])),
  );
  const makings = ready.flatMap(({ making, description, estimatedMs }) =>
    making ? [{ ...making, description, estimatedMs }] : [],
  );
  const fight = excludedSkills.includes(COMBAT)
    ? null
    : fightStep(fights, state, averageLevel, wanted, ready, gaps);
  const skills: NextStep[] = supportedSkills(data)
    .filter((skill) => !excludedSkills.includes(skill))
    .flatMap(
      (skill) =>
        stepFor(
          skill,
          state,
          data,
          averageLevel,
          wanted.get(skill) ?? null,
          planned.get(skill) ?? null,
          makings,
          gaps,
        ) ?? [],
    );
  return [...skills, ...(fight ? [fight] : [])]
    .sort((a, b) => b.score - a.score || subject(a).localeCompare(subject(b)))
    .slice(0, MAX_STEPS);
}

/** Čeho se návrh týká: skill, nebo boj jako celek. */
const subject = (step: NextStep): GameId => (step.kind === "skill" ? step.action.skill : COMBAT);

function stepFor(
  id: GameId,
  state: GameState,
  data: GameData,
  averageLevel: number,
  goalLevel: number | null,
  planned: string | null,
  makings: readonly Making[],
  gaps: readonly Gap[],
): SkillStep | null {
  const skill = state.skills.find((entry) => entry.id === id);
  if (!skill || skill.level === null || skill.level >= MAX_LEVEL) return null;
  const advice = skillAdvice(state, data, id, "xpPerHour");
  if (!advice) return null;
  const { level } = skill;
  const best = advice.actions.find(({ recipe }) => recipe === advice.recommended);
  const trained =
    advice.actions.find(
      ({ recipe, availability, supplies }) =>
        recipeId(id, recipe) === planned && availability === "met" && !supplies?.missing.length,
    ) ?? best;
  const items = gaps.flatMap(({ need, ...gap }) =>
    need.type === "item" && need.source.skill === id ? [{ need, ...gap }] : [],
  );
  const makingOf = (action: ActionAdvice) =>
    action.supplies?.missing.length
      ? undefined
      : makings.find((entry) => entry.skill === id && entry.recipe === action.recipe);
  const stepWith = (action: ActionAdvice): SkillStep | null => {
    const isBest = action === best;
    const [item] = items
      .filter(({ need }) => need.source.recipe === action.recipe)
      .sort((a, b) => b.strength - a.strength);
    const making = makingOf(action);
    // Cíl se počítá jen jednou, i když ho akce posouvá víc způsoby.
    const reasons = [
      making
        ? makingReason(making)
        : goalLevel === null || action !== trained
          ? null
          : goalReason(skill, goalLevel, action),
      isBest ? unlockReason(skill, action, advice.upcoming) : null,
      isBest ? levelGapReason(skill, level, action, gaps) : null,
      item ? itemGapReason(item) : null,
      suppliesReason(action),
      laggingReason(skill, level, action, averageLevel),
    ].flatMap((reason) => reason ?? []);
    const main = strongest(reasons);
    if (!main) return null;
    const { reason, reasonText, estimatedMs, targetLevel } = main;
    const targetItem =
      reason === "goal" && making
        ? { id: making.item, quantity: making.quantity }
        : reason === "gap" && targetLevel === null && item
          ? { id: item.need.item, quantity: item.need.quantity }
          : null;
    return {
      kind: "skill",
      action,
      targetItem,
      reason,
      reasonText,
      estimatedMs,
      targetLevel,
      score: scoreOf(reasons),
    };
  };
  // Kvůli plánu nebo chybějícímu předmětu může vyhrát i akce, která nedává nejvíc XP.
  const useful = advice.actions.filter(
    (action) =>
      action === best ||
      (goalLevel !== null && action === trained) ||
      makingOf(action) ||
      items.some(({ need }) => need.source.recipe === action.recipe),
  );
  const [first] = useful
    .flatMap((action) => stepWith(action) ?? [])
    .sort((a, b) => b.score - a.score);
  return first ?? null;
}

type Making = GoalMaking & Pick<GoalStep, "description" | "estimatedMs">;

function makingReason({ description, estimatedMs }: Making): Reason {
  return {
    reason: "goal",
    reasonText: `Další krok tvého plánu: ${description}.`,
    estimatedMs: estimatedMs ?? 0,
    targetLevel: null,
    strength: 1,
  };
}

/** Nejsilnější level, který chybí jinde a dá se v rozumné době natrénovat. */
function levelGapReason(
  skill: SkillState,
  current: number,
  action: ActionAdvice,
  gaps: readonly Gap[],
): Reason | null {
  const reasons = gaps.flatMap(({ need, reasonText, strength }): Reason[] => {
    if (need.type !== "level" || need.skill !== skill.id || need.level <= current) return [];
    const needed = timeToLevel(skill, need.level, action);
    if (needed >= GAP_HORIZON_MS) return [];
    const lasts = action.supplies?.lastsForMs ?? Infinity;
    const isReachable = needed <= lasts;
    return [
      {
        reason: "gap",
        reasonText,
        estimatedMs: Math.min(needed, lasts),
        targetLevel: isReachable ? need.level : null,
        // Když zásoby nestačí, posune se hráč jen o část cesty.
        strength: gapStrength(strength, needed) * Math.min(1, lasts / Math.max(1, needed)),
      },
    ];
  });
  return strongest(reasons) ?? null;
}

const gapStrength = (strength: number, neededMs: number): number =>
  strength * Math.max(MIN_TASK_STRENGTH, 1 - neededMs / GAP_HORIZON_MS);

function itemGapReason({ need, reasonText, strength }: ItemGap): Reason | null {
  const needed = need.estimatedMs;
  if (needed >= GAP_HORIZON_MS) return null;
  return {
    reason: "gap",
    reasonText,
    estimatedMs: needed,
    targetLevel: null,
    strength: gapStrength(strength, needed),
  };
}

const weighted = ({ reason, strength }: Pick<Reason, "reason" | "strength">) =>
  WEIGHTS[reason] * strength;
const strongest = <T extends Reason>(reasons: T[]): T | undefined =>
  reasons.toSorted((a, b) => weighted(b) - weighted(a))[0];
const scoreOf = (reasons: readonly Reason[]): number =>
  reasons.reduce((sum, entry) => sum + weighted(entry), 0);

type ItemGap = Gap & { need: Extract<Gap["need"], { type: "item" }> };

type FightReason = Reason & Pick<FightStep, "targetSkill" | "targetKills">;

/** Nejlepší souboj podle stejných důvodů jako u skillů. Při shodě rozhodne XP za hodinu. */
function fightStep(
  options: readonly FightOption[],
  state: GameState,
  averageLevel: number,
  wanted: ReadonlyMap<GameId, number>,
  ready: readonly GoalStep[],
  gaps: readonly Gap[],
): FightStep | null {
  const best = new Map<GameId, number>();
  for (const { skill, value } of options.flatMap(({ gear }) => gear.fight.experiencePerHour)) {
    best.set(skill, Math.max(value, best.get(skill) ?? 0));
  }
  const total = ({ gear }: FightOption) =>
    gear.fight.experiencePerHour.reduce((sum, { value }) => sum + value, 0);
  const steps = options.flatMap((option): FightStep[] => {
    const trained = state.skills.flatMap((skill) => {
      const xpPerHour = experienceIn(option.gear.fight, skill.id);
      if (xpPerHour <= 0 || skill.level === null || skill.level >= MAX_LEVEL) return [];
      return [
        { skill, level: skill.level, xpPerHour, share: xpPerHour / (best.get(skill.id) ?? 1) },
      ];
    });
    const lasts = fightLasts(option);
    /** Do levelu, nebo jen do konce zásob. */
    const until = (skill: SkillState, level: number, xpPerHour: number) => {
      const ms = (Math.max(0, experienceForLevel(level) - skill.experience) / xpPerHour) * HOUR_MS;
      const reachable = ms <= lasts;
      return {
        estimatedMs: Math.min(ms, lasts),
        targetLevel: reachable ? level : null,
        targetSkill: reachable ? skill.id : null,
        targetKills: null,
      };
    };
    const kills = (count: number) => {
      const ms = (count / option.gear.fight.killsPerHour) * HOUR_MS;
      const targetKills = ms <= lasts ? count : null;
      return {
        estimatedMs: Math.min(ms, lasts),
        targetLevel: null,
        targetSkill: null,
        targetKills,
      };
    };
    const reasons: FightReason[] = [];

    const goals: FightReason[] = trained.flatMap(({ skill, level, xpPerHour, share }) => {
      const target = wanted.get(skill.id);
      if (target === undefined || target <= level) return [];
      const name = plainName(skill.id);
      const reasonText = `Tvůj cíl potřebuje ${name} na levelu ${target}, teď máš ${level}.`;
      return [{ reason: "goal", reasonText, strength: share, ...until(skill, target, xpPerHour) }];
    });
    for (const { fight } of ready) {
      const { style } = option.gear;
      if (fight?.enemy !== option.enemy || (fight.style && fight.style !== style)) continue;
      const reasonText = "Souboje s ním potřebuje tvůj cíl.";
      goals.push({ reason: "goal", reasonText, strength: 1, ...kills(fight.kills) });
    }
    // Cíl se počítá jen jednou, i když ho souboj posouvá víc způsoby.
    const goal = strongest(goals);
    if (goal) reasons.push(goal);

    const levelGaps = trained.flatMap(({ skill, level, xpPerHour, share }) =>
      gaps.flatMap(({ need, reasonText, strength }): FightReason[] => {
        if (need.type !== "level" || need.skill !== skill.id || need.level <= level) return [];
        const left = until(skill, need.level, xpPerHour);
        const missing = experienceForLevel(need.level) - skill.experience;
        const needed = (missing / xpPerHour) * HOUR_MS;
        if (needed >= GAP_HORIZON_MS) return [];
        const covered = Math.min(1, left.estimatedMs / Math.max(1, needed));
        const force = gapStrength(strength, needed) * covered * share;
        return [{ reason: "gap", reasonText, strength: force, ...left }];
      }),
    );
    const gap = strongest(levelGaps);
    if (gap) reasons.push(gap);

    const [task] = state.slayerTasks
      .filter(({ enemy, killed, total: size }) => enemy === option.enemy && killed < size)
      .sort((a, b) => a.total - a.killed - (b.total - b.killed));
    if (task) {
      const left = kills(task.total - task.killed);
      reasons.push({
        reason: "slayerTask",
        reasonText: `Máš na něj slayer úkol, hotovo je ${task.killed} z ${task.total}.`,
        strength: Math.max(MIN_TASK_STRENGTH, 1 - left.estimatedMs / UNLOCK_HORIZON_MS),
        ...left,
      });
    }

    if (Number.isFinite(lasts)) {
      reasons.push({
        reason: "supplies",
        reasonText: suppliesText(option),
        estimatedMs: lasts,
        targetLevel: null,
        targetSkill: null,
        targetKills: null,
        strength: Math.min(1, lasts / FULL_SUPPLIES_MS),
      });
    }

    const [behind] = trained
      .filter(({ level }) => level < averageLevel)
      .map((entry) => ({ ...entry, strength: (1 - entry.level / averageLevel) * entry.share }))
      .sort((a, b) => b.strength - a.strength);
    if (behind) {
      const { skill, level, xpPerHour, strength } = behind;
      const average = Math.round(averageLevel);
      const reasonText = `${plainName(skill.id)} zaostává: máš level ${level}, průměr tvých skillů je ${average}.`;
      reasons.push({
        reason: "lagging",
        reasonText,
        strength,
        ...until(skill, level + 1, xpPerHour),
      });
    }

    const main = strongest(reasons);
    if (!main) return [];
    const { strength: _, ...shown } = main;
    return [{ kind: "fight", option, ...shown, score: scoreOf(reasons) }];
  });
  const [first] = steps.sort(
    (a, b) =>
      b.score - a.score ||
      total(b.option) - total(a.option) ||
      a.option.enemy.localeCompare(b.option.enemy),
  );
  return first ?? null;
}

/**
 * Na jak dlouho vystačí jídlo i střelivo. Bez spotřeby napořád.
 * Počítá se s jídlem, které bude nasazené: když nasazené nestačí, radí se to nejlepší z banky.
 */
export const fightLasts = ({ food, wornFood, setup, gear, aidsLastMs }: FightOption): number =>
  Math.min(
    (setup.length === 0 ? wornFood : food)?.lastsForMs ?? Infinity,
    gear.supplies?.lastsForMs ?? Infinity,
    aidsLastMs ?? Infinity,
  );

function suppliesText({ food, gear }: FightOption): string {
  if (!food) return "Střelivo nebo runy už máš.";
  return gear.supplies ? "Jídlo i střelivo nebo runy už máš." : "Jídlo už máš v bance.";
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
