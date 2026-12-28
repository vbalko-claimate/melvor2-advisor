import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { corrections, type Lesson, learn } from "../src/measurement/learning.js";
import { fileLessonStore } from "../src/measurement/lesson-store.js";
import { id } from "./support/game-data-source.js";

const lesson = (recipe: string, ratio: number, completions: number): Lesson => ({
  skill: id("Mining"),
  recipe: id(recipe),
  measuredXp: 10 * completions * ratio,
  expectedXp: 10 * completions,
  completions,
});

describe("learn", () => {
  it("sčítá měření stejné akce a ostatní nechá být", () => {
    const known = [lesson("Gold", 1.2, 100), lesson("Coal", 1, 50)];
    const result = learn(known, lesson("Gold", 1, 100));
    expect(result).toHaveLength(2);
    expect(result.find(({ recipe }) => recipe === id("Gold"))).toMatchObject({
      measuredXp: 2200,
      expectedXp: 2000,
      completions: 200,
    });
  });

  it("starší zkušenosti slábnou", () => {
    let known = [lesson("Gold", 2, 5000)];
    for (let i = 0; i < 10; i++) known = learn(known, lesson("Gold", 1, 2500));
    const [gold] = known;
    expect(gold?.completions).toBeCloseTo(5000);
    expect((gold?.measuredXp ?? 0) / (gold?.expectedXp ?? 1)).toBeLessThan(1.05);
  });

  it("měření bez výpočtu nepoužije", () => {
    expect(learn([], { ...lesson("Gold", 1, 10), expectedXp: 0 })).toEqual([]);
  });
});

describe("corrections", () => {
  it("malý vzorek ani odchylku v mezích náhody neopraví", () => {
    expect(corrections([lesson("Gold", 1.9, 40)])).toEqual([]);
    expect(corrections([lesson("Gold", 1.15, 100)])).toEqual([]);
    expect(corrections([lesson("Gold", 1.015, 5000)])).toEqual([]);
  });

  it("s větším vzorkem se oprava blíží měření", () => {
    const factor = (completions: number) =>
      corrections([lesson("Gold", 1.4, completions)])[0]?.factor;
    expect(factor(200)).toBeCloseTo(1.2);
    expect(factor(1800)).toBeCloseTo(1.36);
  });

  it("opravu drží v rozumných mezích", () => {
    expect(corrections([lesson("Gold", 9, 5000)])[0]?.factor).toBe(2);
    expect(corrections([lesson("Gold", 0.01, 5000)])[0]?.factor).toBe(0.5);
  });

  it("shodnou odchylku víc akcí vztáhne na celý skill", () => {
    const result = corrections([lesson("Gold", 1.2, 500), lesson("Coal", 1.2, 500)]);
    expect(result.map(({ recipe }) => recipe)).toEqual([id("Gold"), id("Coal"), null]);
    expect(result[2]?.factor).toBeCloseTo(1 + 0.2 * (1000 / 1200));
  });

  it("opačné odchylky na celý skill nevztáhne", () => {
    const result = corrections([lesson("Gold", 1.4, 500), lesson("Coal", 0.8, 500)]);
    expect(result.map(({ recipe }) => recipe)).toEqual([id("Gold"), id("Coal")]);
  });
});

describe("fileLessonStore", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "melvor-"));
  });
  afterEach(() => rm(root, { recursive: true }));

  it("uloží a načte zkušenosti, ale jen ke stejným herním datům", async () => {
    const store = fileLessonStore(join(root, "nova", "learning.json"));
    expect(await store.load("a")).toEqual(new Map());
    const known = new Map([["postava", [lesson("Gold", 1.2, 100)]]]);
    await store.save("a", known);
    expect(await store.load("a")).toEqual(known);
    expect(await store.load("b")).toEqual(new Map());
    expect(await readdir(join(root, "nova"))).toEqual(["learning.json"]);
  });

  it("poškozený soubor bere jako prázdný", async () => {
    const path = join(root, "learning.json");
    for (const text of ["{", "null", "[]", '{"model":1,"gameData":"a","characters":{"x":[{}]}}']) {
      await writeFile(path, text);
      expect(await fileLessonStore(path).load("a")).toEqual(new Map());
    }
  });
});
