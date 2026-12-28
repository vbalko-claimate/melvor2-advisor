import type { RunCheck } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import type { Run } from "./run-log.js";

const HOUR_MS = 3_600_000;
/** Menší rozdíl v rychlosti vysvětlí náhoda a levely získané cestou. */
const TOLERANCE = 0.1;
/** Kratší prostoj je jen čas, než si hráč všimne. */
const MIN_IDLE_MS = 10 * 60_000;

/** Porovná, co appka na začátku běhu čekala, s tím, co se stalo. */
export function checkRun({ run, isOpen }: { run: Run; isOpen: boolean }): RunCheck {
  const { entity, recipe, name, from, to, ranMs, otherMs, gained, estimate } = run;
  const hours = ranMs / HOUR_MS;
  const idleMs = Math.max(0, Date.parse(to) - Date.parse(from) - ranMs - otherMs);
  const expected = new Map(estimate?.perHour.map(({ skill, value }) => [skill, value * hours]));
  const skills = expected.size > 0 ? [...expected.keys()] : gained[entity] ? [entity] : [];
  const progress = skills.map((skill) => ({
    skill,
    experience: gained[skill] ?? 0,
    expected: expected.get(skill) ?? null,
  }));
  const total = (value: (entry: (typeof progress)[number]) => number) =>
    progress.reduce((sum, entry) => sum + value(entry), 0);
  const planned = total((entry) => entry.expected ?? 0);
  const deviation = planned > 0 ? total(({ experience }) => experience) / planned - 1 : null;
  return {
    entity,
    recipe,
    name,
    from,
    to,
    isOpen,
    ranMs,
    idleMs: idleMs >= MIN_IDLE_MS ? idleMs : 0,
    expectedLastsForMs: estimate?.lastsForMs ?? null,
    progress: progress.sort((a, b) => b.experience - a.experience || byId(a.skill, b.skill)),
    deviation,
    ...verdictOf(ranMs, idleMs, estimate?.lastsForMs ?? null, deviation),
  };
}

const byId = (a: GameId, b: GameId): number => a.localeCompare(b);

function verdictOf(
  ranMs: number,
  idleMs: number,
  lastsForMs: number | null,
  deviation: number | null,
): Pick<RunCheck, "verdict" | "verdictText"> {
  if (deviation === null) {
    return { verdict: "unknown", verdictText: "Odhad k tomu appka nemá, takže není co porovnat." };
  }
  if (idleMs >= MIN_IDLE_MS) {
    const isExpected = lastsForMs !== null && ranMs >= lastsForMs * (1 - TOLERANCE);
    return isExpected
      ? { verdict: "expected", verdictText: "Skončilo, když podle odhadu měly dojít zásoby." }
      : {
          verdict: "stopped",
          verdictText: "Skončilo dřív, než appka čekala. Důvod ze savu nepozná.",
        };
  }
  if (deviation < -TOLERANCE) return { verdict: "slower", verdictText: "Šlo to pomaleji." };
  if (deviation > TOLERANCE) return { verdict: "faster", verdictText: "Šlo to rychleji." };
  return { verdict: "expected", verdictText: "Odhad sedí." };
}
