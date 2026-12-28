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
