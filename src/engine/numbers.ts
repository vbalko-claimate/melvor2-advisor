export const clamp = (chance: number): number => Math.min(1, Math.max(0, chance));

/** Hra zaokrouhluje dolů. Tolerance chrání před nepřesností součtu zlomků. */
export const floor = (value: number): number => Math.max(0, Math.floor(value + 1e-9));

const NUMBERS = new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 });
export const formatted = (value: number): string => NUMBERS.format(value);

/** Počet s podstatným jménem ve správném tvaru. */
export const count = (value: number, one: string, few: string, many: string): string =>
  `${formatted(value)} ${value === 1 ? one : value > 1 && value < 5 ? few : many}`;
