export const clamp = (chance: number): number => Math.min(1, Math.max(0, chance));

/** Hra zaokrouhluje dolů. Tolerance chrání před nepřesností součtu zlomků. */
export const floor = (value: number): number => Math.max(0, Math.floor(value + 1e-9));
