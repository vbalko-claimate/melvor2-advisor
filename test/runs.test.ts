import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GameId } from "../src/contracts/common.js";
import type { GameState } from "../src/contracts/game-state.js";
import { alertFor } from "../src/measurement/run-alert.js";
import { checkRun } from "../src/measurement/run-check.js";
import { type Run, type RunEstimate, RunLog } from "../src/measurement/run-log.js";
import { fileRunStore } from "../src/measurement/run-store.js";
import { decodeState } from "../src/save-reader/decode-state.js";
import { parseRawSave } from "../src/save-reader/parse-save.js";
import { id } from "./support/game-data-source.js";
import { writeRawSave } from "./support/save-writer.js";

const HOUR = 3_600_000;
const [MINING, SMITHING] = [id("Mining"), id("Smithing")];
const empty = decodeState(parseRawSave(writeRawSave({ entities: {} })));

interface Point {
  /** Hodiny od začátku. */
  at: number;
  mined: number;
  smithed?: number;
  action?: string | null;
  entity?: GameId;
  gear?: string | null;
}

/** Mining dává 100 XP za hodinu. */
const point = ({
  at,
  mined,
  smithed = 0,
  action = "Gold",
  entity = MINING,
  gear = "Pick",
}: Point): GameState => ({
  ...empty,
  savedAt: new Date(at * HOUR).toISOString(),
  skills: [{ id: MINING, experience: 1000 + mined * 100, level: 1 }],
  statistics: [
    { skill: MINING, timeSpentMs: HOUR + mined * HOUR, values: [] },
    { skill: SMITHING, timeSpentMs: HOUR + smithed * HOUR, values: [] },
  ],
  equipment: [{ slot: id("Weapon"), item: gear && id(gear) }] as GameState["equipment"],
  activeAction: action === null ? null : { entity, name: action, recipe: id(action) },
});

const estimate: RunEstimate = { perHour: [{ skill: MINING, value: 100 }], lastsForMs: null };

/** Odhad dostane každý běh hned na začátku. */
function watch(points: Point[], expected: RunEstimate | null = estimate, log = new RunLog()) {
  for (const entry of points) {
    const { started } = log.record(point(entry));
    if (started) started.estimate = expected;
  }
  return log.long().map(checkRun);
}

describe("RunLog", () => {
  it("noc s vypnutou hrou i appkou připíše akci, která běžela", () => {
    const [night, ...others] = watch([
      { at: 0, mined: 0 },
      { at: 8, mined: 8 },
    ]);
    expect(others).toEqual([]);
    expect(night).toMatchObject({
      name: "Gold",
      isOpen: true,
      ranMs: 8 * HOUR,
      idleMs: 0,
      progress: [{ skill: MINING, experience: 800, expected: 800 }],
      verdict: "expected",
    });
  });

  it("navazuje na běh uložený před vypnutím appky", () => {
    const before = new RunLog();
    watch([{ at: 0, mined: 0 }], estimate, before);
    const stored = JSON.parse(JSON.stringify(before.history));
    const [night] = watch([{ at: 8, mined: 8 }], estimate, new RunLog(stored));
    expect(night).toMatchObject({ ranMs: 8 * HOUR, verdict: "expected" });
  });

  it("ráno začatá jiná akce noc jen ukončí", () => {
    const runs = watch([
      { at: 0, mined: 0 },
      { at: 8, mined: 7.9, smithed: 0.1, action: "Bar", entity: SMITHING },
      { at: 8.1, mined: 7.9, smithed: 0.2, action: "Bar", entity: SMITHING },
    ]);
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ isOpen: false, idleMs: 0, progress: [{ experience: 790 }] });
  });

  it("mezeru, ve které se dělalo víc věcí, nikomu nepřipíše", () => {
    const runs = watch([
      { at: 0, mined: 0 },
      { at: 3, mined: 3 },
      { at: 10, mined: 6, smithed: 4 },
    ]);
    expect(runs).toMatchObject([{ isOpen: false, ranMs: 3 * HOUR }]);
  });

  it("jiná akce ve stejném skillu po mezeře noc nepřevezme", () => {
    const runs = watch([
      { at: 0, mined: 0 },
      { at: 8, mined: 8, action: "Coal" },
    ]);
    expect(runs).toEqual([]);
  });

  it("výbava vyměněná během mezery zneplatní odhad, prázdný slot ne", () => {
    const night = (gear: string | null) =>
      watch([
        { at: 0, mined: 0 },
        { at: 8, mined: 8, gear },
      ])[0];
    expect(night("Better")).toMatchObject({ isOpen: false, deviation: null, verdict: "unknown" });
    expect(night(null)).toMatchObject({ isOpen: true, verdict: "expected" });
  });

  it("krátké běhy a návrat ke staršímu savu neukáže", () => {
    expect(
      watch([
        { at: 0, mined: 0 },
        { at: 1, mined: 1 },
      ]),
    ).toEqual([]);
    expect(
      watch([
        { at: 5, mined: 5 },
        { at: 0, mined: 0 },
      ]),
    ).toEqual([]);
  });
});

describe("checkRun", () => {
  const stopped = (lastsForMs: number | null) =>
    watch(
      [
        { at: 0, mined: 0 },
        { at: 3, mined: 3 },
        { at: 8, mined: 3, action: null },
      ],
      { ...estimate, lastsForMs },
    )[0];

  it("pozná, že akce skončila dřív, než měla", () => {
    expect(stopped(null)).toMatchObject({
      ranMs: 3 * HOUR,
      idleMs: 5 * HOUR,
      verdict: "stopped",
      // Rychlost se porovnává jen za dobu, kdy akce běžela.
      deviation: 0,
    });
    expect(stopped(6 * HOUR)).toMatchObject({ verdict: "stopped" });
  });

  it("konec zásob v čekanou dobu bere jako splněný odhad", () => {
    expect(stopped(3.1 * HOUR)).toMatchObject({ verdict: "expected" });
  });

  it("odchylku nad 10 % ohlásí a bez odhadu neporovnává", () => {
    const night = (value: number | null) =>
      watch(
        [
          { at: 0, mined: 0 },
          { at: 8, mined: 8 },
        ],
        value === null ? null : { ...estimate, perHour: [{ skill: MINING, value }] },
      )[0];
    expect(night(150)?.verdict).toBe("slower");
    expect(night(80)?.verdict).toBe("faster");
    expect(night(95)?.verdict).toBe("expected");
    expect(night(null)).toMatchObject({
      verdict: "unknown",
      progress: [{ experience: 800, expected: null }],
    });
  });
});

describe("alertFor", () => {
  const MINUTE = 1 / 60;
  const alertAfter = (points: Point[], remainingMs: number | null = null) => {
    const log = new RunLog();
    watch(points, estimate, log);
    const at = points.at(-1)?.at ?? 0;
    return alertFor(log.history, new Date(at * HOUR).toISOString(), remainingMs);
  };
  const running = [
    { at: 0, mined: 0 },
    { at: 1, mined: 1 },
  ];

  it("ozve se, až se minutu nic neděje, a pamatuje si, co běželo", () => {
    expect(alertAfter([...running, { at: 1 + 0.5 * MINUTE, mined: 1 }])).toBeNull();
    const stopped = [...running, { at: 1 + 0.5 * MINUTE, mined: 1 }];
    // Save může akci dál uvádět, nebo ji vynechat.
    for (const action of ["Gold", null]) {
      expect(alertAfter([...stopped, { at: 1 + 2 * MINUTE, mined: 1, action }])).toEqual({
        kind: "stopped",
        name: "Gold",
        since: new Date(HOUR).toISOString(),
        remainingMs: null,
      });
    }
  });

  it("po spuštění další akce zmizí", () => {
    const next = { at: 1.2, mined: 1, smithed: 0.1, action: "Bar", entity: SMITHING };
    expect(alertAfter([...running, { at: 1.1, mined: 1, action: null }, next])).toBeNull();
  });

  it("před koncem zásob upozorní předem", () => {
    expect(alertAfter(running, 20 * 60_000)).toBeNull();
    expect(alertAfter(running, 5 * 60_000)).toMatchObject({
      kind: "ending",
      name: "Gold",
      remainingMs: 5 * 60_000,
    });
    expect(alertAfter(running, null)).toBeNull();
  });

  it("dlouhá mezera s vypnutou hrou konec neznamená", () => {
    expect(alertAfter([...running, { at: 9, mined: 9 }])).toBeNull();
  });
});

describe("fileRunStore", () => {
  let folder: string;
  beforeEach(async () => {
    folder = await mkdtemp(join(tmpdir(), "runs-"));
  });
  afterEach(() => rm(folder, { recursive: true }));

  it("běhy přežijí restart a poškozený soubor je jako žádný", async () => {
    const path = join(folder, "app", "runs.json");
    const store = fileRunStore(path);
    expect(await store.load()).toEqual(new Map());
    const log = new RunLog();
    log.record(point({ at: 0, mined: 0 }));
    await store.save(new Map([["hero", log.history]]));
    expect((await store.load()).get("hero")).toEqual(log.history);

    const broken = { ...log.history, closed: [{ name: "Gold" } as Partial<Run>] };
    await writeFile(path, JSON.stringify({ version: 1, characters: { hero: broken } }));
    expect(await store.load()).toEqual(new Map());
    await writeFile(path, "{");
    expect(await store.load()).toEqual(new Map());
  });
});
