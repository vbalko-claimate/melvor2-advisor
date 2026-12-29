import type { Activity, ExtraStep, Goal, GoalTarget } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";

const isId = (value: unknown): value is GameId => typeof value === "string" && value.includes(":");
const isCount = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) > 0;

/** Víc úprav jednoho plánu nedává smysl a cíl se posílá i v adrese. */
export const CHOICE_LIMIT = 20;
const TEXT_LIMIT = 200;

/** Ověří tvar cíle z dotazu nebo z úložiště prohlížeče. Neznámé klíče zahodí. */
export function parseGoal(value: unknown): Goal | null {
  const target = parseTarget(value);
  if (!target) return null;
  const { avoid, prepare } = value as Record<string, unknown>;
  const activities = listOf(avoid, parseActivity);
  const extras = listOf(prepare, parseExtra);
  return {
    ...target,
    ...(activities.length > 0 && { avoid: activities }),
    ...(extras.length > 0 && { prepare: extras }),
  };
}

/** Úprava, která nedává smysl, se vynechá. Cíl kvůli ní neplatný není. */
function listOf<T>(value: unknown, parse: (entry: Record<string, unknown>) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, CHOICE_LIMIT).flatMap((entry) => {
    const parsed = typeof entry === "object" && entry !== null ? parse(entry) : null;
    return parsed === null ? [] : [parsed];
  });
}

const isText = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= TEXT_LIMIT;

const parseActivity = ({ id, name }: Record<string, unknown>): Activity | null =>
  isText(id) && isText(name) ? { id, name } : null;

const parseExtra = ({
  before,
  item,
  quantity,
  until,
}: Record<string, unknown>): ExtraStep | null =>
  isText(before) && isId(item) && isCount(quantity) && isCount(until)
    ? { before, item, quantity, until }
    : null;

function parseTarget(value: unknown): GoalTarget | null {
  if (typeof value !== "object" || value === null) return null;
  const { type, skill, level, item, quantity, dungeon, quest, enemy, recipe } = value as Record<
    string,
    unknown
  >;
  switch (type) {
    case "level":
      return isId(skill) && isCount(level) ? { type, skill, level } : null;
    case "item":
      return isId(item) && isCount(quantity) ? { type, item, quantity } : null;
    case "dungeon":
      return isId(dungeon) ? { type, dungeon } : null;
    case "quest":
      return isId(quest) ? { type, quest } : null;
    case "enemy":
    case "slayerTask":
      return isId(enemy) ? { type, enemy } : null;
    case "action":
      return isId(skill) && isId(recipe) ? { type, skill, recipe } : null;
    default:
      return null;
  }
}
