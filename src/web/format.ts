import type { GameId } from "../contracts/common.js";
import type { SkillState } from "../contracts/game-state.js";
import { experienceForLevel, MAX_LEVEL } from "../save-reader/experience.js";

const number = new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 });

const decimal = new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 1 });
const signed = new Intl.NumberFormat("cs-CZ", {
  maximumFractionDigits: 1,
  signDisplay: "exceptZero",
});

export const formatNumber = (value: number): string => number.format(value);
export const formatDecimal = (value: number): string => decimal.format(value);

const PLAIN_STATS = new Set([
  "FlatCombatLevel",
  "FlatDarkness",
  "FlatDifficulty",
  "FlatEvasionRating",
  "FlatLight",
  "FlatMaxHit",
  "FlatMinHit",
  "FlatPerception",
  "FlatPowerRating",
  "FlatProficiency",
  "FlatProtectionRating",
  "FlatStealth",
  "FlatTrackingSteps",
]);
/** Procentní body, které hra ukládá jako celé číslo. */
const POINT_STATS = new Set(["FlatDiseaseProtection", "FlatPestProtection"]);

/** Bonus se znaménkem v jednotce, kterou stat má. */
export function formatBonus(stat: string, value: number): string {
  if (/^Flat.*Interval$/.test(stat)) return `${signed.format(value / 1000)} s`;
  if (stat === "IngredientValue") return `${signed.format(value)} GP`;
  if (POINT_STATS.has(stat)) return `${signed.format(value)} %`;
  if (PLAIN_STATS.has(stat)) return signed.format(value);
  // Bojový stat bývá počet bodů, jen vysávání apod. je podíl.
  if (stat === "FlatCombatStatValue" && Math.abs(value) >= 1) return signed.format(value);
  if (stat === "FlatMaxHealth" || stat.endsWith("Quantity")) return signed.format(value);
  return `${signed.format(value * 100)} %`;
}

export function formatDuration(milliseconds: number): string {
  const minutes = Math.max(1, Math.round(milliseconds / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  const hours = Math.floor(minutes / 60);
  if (hours >= 48) return formatDays(hours);
  return rest && hours < 10 ? `${hours} h ${rest} min` : `${hours} h`;
}

/** `MelvorBase:RingSlot1` → `Ring Slot 1` */
export function nameFromId(id: GameId): string {
  return id
    .slice(id.indexOf(":") + 1)
    .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
    .trim();
}

export function formatAge(milliseconds: number): string {
  const seconds = Math.max(0, Math.round(milliseconds / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h`;
  return formatDays(hours);
}

/** Zbývající čas kroku nebo plánu. */
export function formatLeft(milliseconds: number | null): string {
  if (milliseconds === null) return "čas neznám";
  return milliseconds > 0 ? formatDuration(milliseconds) : "hned";
}

function formatDays(hours: number): string {
  const days = Math.floor(hours / 24);
  return days < 5 ? `${days} dny` : `${formatNumber(days)} dní`;
}

/** Postup k dalšímu levelu. Null na nejvyšším nebo neznámém levelu. */
export function levelProgress({ experience, level }: SkillState) {
  if (level === null || level >= MAX_LEVEL) return null;
  const from = experienceForLevel(level);
  const to = experienceForLevel(level + 1);
  return { remaining: Math.ceil(to - experience), fraction: (experience - from) / (to - from) };
}

/** Datum a čas bez roku. */
export const formatMoment = (date: string): string =>
  new Date(date).toLocaleString("cs", {
    day: "numeric",
    month: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
