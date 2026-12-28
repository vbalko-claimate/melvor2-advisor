import type {
  ActionAdvice,
  FightOption,
  Gap,
  GoalStep,
  UnattendedAdvice,
  UnattendedOption,
  UnattendedOptions,
} from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState, SkillState } from "../contracts/game-state.js";
import { experienceForLevel, levelForExperience, MAX_LEVEL } from "../save-reader/experience.js";
import { COMBAT } from "./fighters.js";
import { plainName } from "./names.js";
import { fightLasts } from "./next-steps.js";
import { canSustain, skillAdvice, supportedSkills } from "./skill-advice.js";

const HOUR_MS = 3_600_000;
/** S vyššími levely se akce zrychlují a zásoby ubývají rychleji. */
const SUPPLY_RESERVE = 1.1;
/** Cíl převáží, když zabere celou dobu. Součet je 1. */
const WEIGHTS = { goal: 0.5, gap: 0.2, slayerTask: 0.15, progress: 0.15 };
/** Zranění appka nepočítá, takže neví, jestli postava dobu bez dozoru přežije. */
const INJURIES: Record<GameId, string> = {
  "MelvorBase:Agility": "Při pádu se postava zraní a po smrti trénink skončí.",
  "MelvorBase:Thieving": "Nezdar postavu zraní a appka neumí spočítat, jestli to přežije.",
};

type Progress = UnattendedOption["progress"];

/** Rozpracovaná možnost. Skóre závisí i na ostatních, takže se počítá až nakonec. */
interface Candidate {
  option: UnattendedOption;
  /** Jakou část doby zabere to, co potřebuje cíl nebo úkol. */
  goal: number;
  task: number;
  /** Jak moc pomůže něčemu, co chybí jinde. */
  gap: number;
  /** O kolik levelů včetně zlomků stoupne skill, který postoupí nejvíc. */
  levels: number;
  isLasting: boolean;
}

/** Co nechat běžet danou dobu bez zásahu. Jedna akce z každého skillu a jeden souboj. */
export function unattended(
  state: GameState,
  data: GameData,
  { durationMs, excludedSkills, goalPlan, fights = [], gaps = [] }: UnattendedOptions,
): Omit<UnattendedAdvice, "fights" | "gaps" | "chores"> {
  const ready = goalPlan?.status === "planned" ? goalPlan.steps.filter((step) => step.ready) : [];
  const unsuitable: UnattendedAdvice["unsuitable"] = [];
  const groups: Candidate[][] = [];
  for (const skill of supportedSkills(data)) {
    const known = state.skills.find(({ id }) => id === skill);
    if (excludedSkills.includes(skill) || !known) continue;
    if (known.level === null || known.level >= MAX_LEVEL) continue;
    const reason = INJURIES[skill];
    if (reason) {
      unsuitable.push({ skill, reason });
      continue;
    }
    const usable = (skillAdvice(state, data, skill, "xpPerHour")?.actions ?? []).filter(
      (action) =>
        action.availability === "met" && action.xpPerHour.result > 0 && canSustain(action),
    );
    if (usable.length === 0) {
      unsuitable.push({ skill, reason: "Žádná odemčená akce nevydrží ani 10 minut." });
      continue;
    }
    groups.push(usable.map((action) => skillCandidate(known, action, durationMs, ready, gaps)));
  }
  if (!excludedSkills.includes(COMBAT)) {
    groups.push(fights.map((fight) => fightCandidate(fight, state, durationMs, ready, gaps)));
  }

  const most = Math.max(...groups.flat().map(({ levels }) => levels), 0);
  const scored = groups.map((group) =>
    group
      .map((candidate) => ({ ...candidate, option: withScore(candidate, most) }))
      .sort((a, b) => b.option.score - a.option.score || b.levels - a.levels || byName(a, b)),
  );
  const lasting = scored.flatMap((group) => group.find(({ isLasting }) => isLasting) ?? []);
  const tooShort = scored.flatMap((group) => {
    // Kratší akce stojí za zmínku, jen když by dala víc než ta, která vydrží.
    const [best] = group;
    return best && !best.isLasting ? best : [];
  });
  const listed = (candidates: Candidate[]) =>
    candidates
      .toSorted((a, b) => b.option.score - a.option.score || byName(a, b))
      .map(({ option }) => option);
  return { durationMs, options: listed(lasting), tooShort: listed(tooShort), unsuitable };
}

const subject = ({ option }: Candidate): string =>
  option.kind === "skill" ? option.action.recipe : option.option.enemy;
const byName = (a: Candidate, b: Candidate): number => subject(a).localeCompare(subject(b));

function withScore({ option, goal, gap, task, levels }: Candidate, most: number): UnattendedOption {
  const progress = most > 0 ? levels / most : 0;
  const score =
    WEIGHTS.goal * goal +
    WEIGHTS.gap * gap +
    WEIGHTS.slayerTask * task +
    WEIGHTS.progress * progress;
  return { ...option, score };
}

function skillCandidate(
  skill: SkillState,
  action: ActionAdvice,
  durationMs: number,
  ready: readonly GoalStep[],
  gaps: readonly Gap[],
): Candidate {
  const lasts = action.supplies?.lastsForMs ?? Infinity;
  const runs = Math.min(durationMs, lasts);
  const rate = action.xpPerHour.result;
  const { progress, levels } = progressOf([{ skill, rate }], runs);
  const goal = trainingFor(ready, skill, rate, runs, durationMs);
  const gap = gapFor(gaps, [{ skill, rate }], runs, durationMs, action);
  return {
    option: {
      kind: "skill",
      action,
      reasonText: goal?.text ?? gap?.text ?? null,
      lastsForMs: limited(lasts),
      progress,
      score: 0,
    },
    goal: goal?.share ?? 0,
    gap: gap?.share ?? 0,
    task: 0,
    levels,
    isLasting: lasts >= durationMs * SUPPLY_RESERVE,
  };
}

function fightCandidate(
  option: FightOption,
  state: GameState,
  durationMs: number,
  ready: readonly GoalStep[],
  gaps: readonly Gap[],
): Candidate {
  const { fight, style } = option.gear;
  const lasts = fightLasts(option);
  const runs = Math.min(durationMs, lasts);
  const kills = (fight.killsPerHour * runs) / HOUR_MS;
  const trained = fight.experiencePerHour.flatMap(({ skill: id, value }) => {
    const skill = state.skills.find((entry) => entry.id === id);
    return skill && value > 0 ? [{ skill, rate: value }] : [];
  });
  const { progress, levels } = progressOf(trained, runs);
  const killShare = (count: number) =>
    Math.min(count, kills) / fight.killsPerHour / (durationMs / HOUR_MS);

  const goals = trained.flatMap(
    ({ skill, rate }) => trainingFor(ready, skill, rate, runs, durationMs) ?? [],
  );
  for (const step of ready) {
    if (step.fight?.enemy !== option.enemy) continue;
    if (step.fight.style && step.fight.style !== style) continue;
    goals.push({
      share: killShare(step.fight.kills),
      text: "Souboje s ním potřebuje tvůj cíl.",
    });
  }
  const [goal] = goals.sort((a, b) => b.share - a.share);
  const gap = gapFor(gaps, trained, runs, durationMs, null);
  const [left] = state.slayerTasks
    .filter(({ enemy, killed, total }) => enemy === option.enemy && killed < total)
    .map(({ killed, total }) => total - killed)
    .sort((a, b) => b - a);
  const taskText = left ? `Máš na něj slayer úkol, zbývá ${left} zabití.` : null;
  return {
    option: {
      kind: "fight",
      option,
      kills,
      reasonText: goal?.text ?? gap?.text ?? taskText,
      lastsForMs: limited(lasts),
      progress,
      score: 0,
    },
    goal: goal?.share ?? 0,
    gap: gap?.share ?? 0,
    task: left ? killShare(left) : 0,
    levels,
    isLasting: lasts >= durationMs * SUPPLY_RESERVE,
  };
}

/** Infinity by JSON nepřenesl. */
const limited = (lasts: number): number | null => (lasts >= Number.MAX_SAFE_INTEGER ? null : lasts);

function trainingFor(
  ready: readonly GoalStep[],
  skill: SkillState,
  rate: number,
  runs: number,
  durationMs: number,
): { share: number; text: string } | null {
  const target = Math.max(
    1,
    ...ready.flatMap(({ training }) => (training?.skill === skill.id ? training.level : [])),
  );
  const needed = experienceForLevel(target) - skill.experience;
  if (needed <= 0) return null;
  return {
    share: Math.min((needed / rate) * HOUR_MS, runs) / durationMs,
    text: `Tvůj cíl potřebuje ${plainName(skill.id)} na levelu ${target}.`,
  };
}

/** Co z chybějícího jinde se za tu dobu stihne. Část cesty se počítá poměrně. */
function gapFor(
  gaps: readonly Gap[],
  trained: readonly { skill: SkillState; rate: number }[],
  runs: number,
  durationMs: number,
  action: ActionAdvice | null,
): { share: number; text: string } | null {
  const found = gaps.flatMap(({ need, reasonText, strength }) => {
    if (need.type === "item") {
      const { skill, recipe } = need.source;
      if (action?.skill !== skill || action.recipe !== recipe) return [];
      // Krátké shánění noc nevyplní, level naopak zůstane, i když přijde brzy.
      const share = (strength * Math.min(need.estimatedMs, runs)) / durationMs;
      return [{ share, text: reasonText }];
    }
    const own = trained.find(({ skill }) => skill.id === need.skill);
    const missing = own ? experienceForLevel(need.level) - own.skill.experience : 0;
    if (!own || missing <= 0) return [];
    const needed = (missing / own.rate) * HOUR_MS;
    return [{ share: strength * Math.min(1, runs / needed), text: reasonText }];
  });
  return found.sort((a, b) => b.share - a.share)[0] ?? null;
}

/** Počítá s dnešní rychlostí po celou dobu. */
function progressOf(
  trained: readonly { skill: SkillState; rate: number }[],
  runs: number,
): { progress: Progress; levels: number } {
  const entries = trained
    .map(({ skill, rate }) => {
      const experience = (rate * runs) / HOUR_MS;
      const from = exactLevel(skill.experience);
      const to = exactLevel(skill.experience + experience);
      const fromLevel = Math.floor(from);
      return {
        gained: to - from,
        entry: { skill: skill.id, experience, fromLevel, toLevel: Math.floor(to) },
      };
    })
    .sort((a, b) => b.gained - a.gained || a.entry.skill.localeCompare(b.entry.skill));
  return { progress: entries.map(({ entry }) => entry), levels: entries[0]?.gained ?? 0 };
}

/** Level i s částí cesty k dalšímu. */
function exactLevel(experience: number): number {
  const level = levelForExperience(experience);
  if (level >= MAX_LEVEL) return MAX_LEVEL;
  const from = experienceForLevel(level);
  return level + (experience - from) / (experienceForLevel(level + 1) - from);
}
