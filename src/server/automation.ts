import { access } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import type { AutomationAddon, LaunchRequest, WatchRequest } from "../contracts/automation.js";
import type { GameId } from "../contracts/common.js";
import { parseGoal } from "../engine/goal-input.js";

const MAX_WATCH_HOURS = 24;
const MAX_NAME = 80;
const METHODS = ["status", "watch", "launch", "stop"] as const;

/** Připojí místní doplněk. Když soubor chybí, automatika v rádci vůbec není. */
export async function loadAutomation(path: string): Promise<AutomationAddon | null> {
  try {
    await access(path);
  } catch {
    return null;
  }
  try {
    const addon = (await import(pathToFileURL(path).href)) as Record<string, unknown>;
    if (METHODS.every((name) => typeof addon[name] === "function")) {
      return addon as unknown as AutomationAddon;
    }
    console.error("Doplněk pro automatiku nemá všechny funkce, nepřipojuji ho.");
  } catch (error) {
    console.error(
      "Doplněk pro automatiku se nenačetl:",
      error instanceof Error ? error.message : "",
    );
  }
  return null;
}

/** Null, když požadavek nedává smysl. */
export function parseWatch(value: unknown): WatchRequest | null {
  if (!isRecord(value)) return null;
  const { hours, excludedSkills, dryRun, startNow } = value;
  if (typeof hours !== "number" || !(hours > 0 && hours <= MAX_WATCH_HOURS)) return null;
  if (!Array.isArray(excludedSkills) || !excludedSkills.every(isGameId)) return null;
  if (typeof dryRun !== "boolean" || typeof startNow !== "boolean") return null;
  const goal = value.goal === null ? null : parseGoal(value.goal);
  if (value.goal !== null && !goal) return null;
  if (startNow && !goal) return null;
  if (value.first === undefined) return { hours, excludedSkills, dryRun, goal, startNow };
  const first = parseLaunch(value.first);
  if (!first || !startNow) return null;
  return { hours, excludedSkills, dryRun, goal, startNow, first };
}

export function parseLaunch(value: unknown): LaunchRequest | null {
  if (!isRecord(value)) return null;
  const { skill, name, product, level } = value;
  if (!isGameId(skill) || typeof name !== "string" || !name || name.length > MAX_NAME) return null;
  if (level !== undefined && (!Number.isSafeInteger(level) || Number(level) < 1)) return null;
  const wanted = { skill, name, ...(level !== undefined && { level: Number(level) }) };
  if (product === undefined) return wanted;
  if (!isRecord(product)) return null;
  const { id, quantity } = product;
  if (!isGameId(id) || !Number.isSafeInteger(quantity) || Number(quantity) < 1) return null;
  return { ...wanted, product: { id, quantity: Number(quantity) } };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const isGameId = (value: unknown): value is GameId =>
  typeof value === "string" && /^\w+:\w+$/.test(value);
