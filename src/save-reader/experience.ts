export const MAX_LEVEL = 99;

/** Index 0 je level 1. */
const THRESHOLDS: readonly number[] = buildThresholds();

function buildThresholds(): number[] {
  const thresholds = [0];
  let points = 0;
  for (let level = 1; level < MAX_LEVEL; level++) {
    points += Math.floor(level + 300 * 2 ** (level / 7));
    thresholds.push(Math.floor(points / 4));
  }
  return thresholds;
}

/** Techniky v Agility mají vlastní, strmější křivku a nižší strop. */
export const MAX_TECHNIQUE_LEVEL = 40;

/** Deník zvířete v Huntingu má vlastní křivku. */
const MAX_JOURNAL_LEVEL = 25;

function experienceForJournalLevel(level: number): number {
  const first = 2 ** (1 / 7);
  const growth = (100 * (2 ** (level / 3.5) - first)) / (first - 1);
  return Math.floor((level * level - level + growth) / 12);
}

export function journalLevelForExperience(experience: number): number {
  let level = 1;
  while (level < MAX_JOURNAL_LEVEL && experience >= experienceForJournalLevel(level + 1)) level++;
  return level;
}

/** Souhlasí s hodností v guildě v historii savů, viz docs/03-design-plan.md. */
export function experienceForTechniqueLevel(level: number): number {
  const first = 2 ** (4 / 13);
  const growth = (600 * (2 ** (level / 3.25) - first)) / (first - 1);
  return Math.floor((level * level - level + growth) / 6);
}

export function techniqueLevelForExperience(experience: number): number {
  let level = 1;
  while (level < MAX_TECHNIQUE_LEVEL && experience >= experienceForTechniqueLevel(level + 1)) {
    level++;
  }
  return level;
}

/**
 * Převod XP na level. Součet levelů souhlasil s celkovým levelem v hlavičce
 * u 14 savů; nejvyšší level ve vzorcích byl 73, vyšší hodnoty ověřené nejsou.
 */
export function levelForExperience(experience: number): number {
  let level = 1;
  while (level < MAX_LEVEL && experience >= experienceForLevel(level + 1)) level++;
  return level;
}

export function experienceForLevel(level: number): number {
  const threshold = THRESHOLDS[level - 1];
  if (threshold === undefined) throw new RangeError(`Level ${level} je mimo rozsah.`);
  return threshold;
}
