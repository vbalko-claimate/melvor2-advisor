import type { GameId } from "../contracts/common.js";
import type { Correction } from "../contracts/game-state.js";

/** Zvedne se při každé změně vzorců. Zkušenosti se starými vzorci už neplatí. */
export const MODEL_VERSION = 1;

/** Kolik dokončených akcí váží výpočet proti měření. */
const TRUST = 200;
/** Z menšího vzorku se appka neučí. */
const MIN_COMPLETIONS = 50;
/** Starší zkušenosti slábnou, aby se oprava přizpůsobila změnám ve hře. */
const MAX_COMPLETIONS = 5000;
/** Menší odchylku vysvětlí zaokrouhlení. */
const MIN_DEVIATION = 0.02;
const FACTOR_LIMITS = { min: 0.5, max: 2 };

/** Součet zkušeností s jednou akcí. */
export interface Lesson {
  skill: GameId;
  recipe: GameId;
  measuredXp: number;
  /** Kolik XP by za stejný čas dal výpočet bez oprav. */
  expectedXp: number;
  completions: number;
}

/** Přičte měření k tomu, co už appka ví. */
export function learn(lessons: readonly Lesson[], sample: Lesson): Lesson[] {
  if (!(sample.expectedXp > 0) || !(sample.completions > 0)) return [...lessons];
  const same = (entry: Lesson) => entry.skill === sample.skill && entry.recipe === sample.recipe;
  const merged = sum([...lessons.filter(same), sample]);
  const keep = Math.min(1, MAX_COMPLETIONS / merged.completions);
  return [
    ...lessons.filter((entry) => !same(entry)),
    {
      skill: sample.skill,
      recipe: sample.recipe,
      measuredXp: merged.measuredXp * keep,
      expectedXp: merged.expectedXp * keep,
      completions: merged.completions * keep,
    },
  ];
}

/**
 * Oprava vznikne, jen když odchylku nejde vysvětlit náhodou. Když se stejným směrem mýlí víc akcí
 * jednoho skillu, chybí ve výpočtu nejspíš něco společného a oprava platí pro celý skill.
 */
export function corrections(lessons: readonly Lesson[]): Correction[] {
  return [...new Set(lessons.map(({ skill }) => skill))].flatMap((skill) => {
    const own = lessons.filter((lesson) => lesson.skill === skill);
    const shared = sharedCorrection(own);
    const single = own.flatMap((lesson) => {
      const { recipe, completions } = lesson;
      if (!isConvincing(lesson)) return [];
      return [{ skill, recipe, completions, factor: blend(lesson, shared?.factor ?? 1) }];
    });
    return [...single, ...(shared ? [shared] : [])];
  });
}

function sharedCorrection(lessons: readonly Lesson[]): Correction | null {
  const usable = lessons.filter(({ completions }) => completions >= MIN_COMPLETIONS);
  const [first] = usable;
  if (!first || usable.length < 2) return null;
  const directions = new Set(usable.map((lesson) => Math.sign(ratio(lesson) - 1)));
  const total = sum(usable);
  if (directions.size > 1 || !isConvincing(total)) return null;
  const { completions } = total;
  return { skill: first.skill, recipe: null, completions, factor: blend(total, 1) };
}

type Totals = Omit<Lesson, "skill" | "recipe">;

const ratio = ({ measuredXp, expectedXp }: Totals): number => measuredXp / expectedXp;

/** Náhoda dokáže průměr z n dokončení posunout zhruba o 2 ÷ √n. */
function isConvincing(lesson: Totals): boolean {
  if (lesson.completions < MIN_COMPLETIONS) return false;
  const chance = 2 / Math.sqrt(lesson.completions);
  return Math.abs(ratio(lesson) - 1) > Math.max(MIN_DEVIATION, chance);
}

/** Čím víc dokončení, tím blíž je oprava naměřené hodnotě. */
function blend(lesson: Totals, prior: number): number {
  const { completions } = lesson;
  const factor = (ratio(lesson) * completions + prior * TRUST) / (completions + TRUST);
  return Math.min(FACTOR_LIMITS.max, Math.max(FACTOR_LIMITS.min, factor));
}

function sum(lessons: readonly Totals[]): Totals {
  const total = { measuredXp: 0, expectedXp: 0, completions: 0 };
  for (const { measuredXp, expectedXp, completions } of lessons) {
    total.measuredXp += measuredXp;
    total.expectedXp += expectedXp;
    total.completions += completions;
  }
  return total;
}
