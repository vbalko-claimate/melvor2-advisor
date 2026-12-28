import type { GameId } from "../contracts/common.js";
import type { SkillState } from "../contracts/game-state.js";
import { experienceForLevel, MAX_LEVEL } from "../save-reader/experience.js";

const number = new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 });

export const formatNumber = (value: number): string => number.format(value);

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
  const days = Math.floor(hours / 24);
  return days < 5 ? `${days} dny` : `${days} dní`;
}

/** Postup k dalšímu levelu. Null na nejvyšším nebo neznámém levelu. */
export function levelProgress({ experience, level }: SkillState) {
  if (level === null || level >= MAX_LEVEL) return null;
  const from = experienceForLevel(level);
  const to = experienceForLevel(level + 1);
  return { remaining: Math.ceil(to - experience), fraction: (experience - from) / (to - from) };
}
