import { describe, expect, it } from "vitest";
import { isWorking, track } from "../src/web/pending.js";
import { matches, search } from "../src/web/search.js";

describe("hledání", () => {
  it("nerozlišuje diakritiku ani velikost písmen", () => {
    expect(matches("zele", "Železný meč")).toBe(true);
    expect(matches("ŽELEZNÝ", "zelezny mec")).toBe(true);
  });

  it("každé slovo hledá zvlášť, i v různých textech", () => {
    expect(matches("bee hive", "Royal Bee", "Hive")).toBe(true);
    expect(matches("bee mine", "Royal Bee", "Hive")).toBe(false);
  });

  it("prázdné hledání najde všechno", () => {
    expect(matches("  ", "Royal Bee", null)).toBe(true);
  });

  it("dá dopředu názvy, které tak začínají, a jinak drží pořadí", () => {
    const options = [
      { name: "Wild Bee" },
      { name: "Wasp", group: "Beehive" },
      { name: "Bee Queen" },
      { name: "Golem" },
    ];
    expect(search(options, "bee").map(({ name }) => name)).toEqual([
      "Bee Queen",
      "Wild Bee",
      "Wasp",
    ]);
  });
});

describe("indikátor práce", () => {
  it("svítí, dokud neskončí poslední práce, i když některá selže", async () => {
    let finish = () => {};
    const slow = track(new Promise<void>((resolve) => (finish = resolve)));
    const broken = track(Promise.reject(new Error("chyba")));
    await expect(broken).rejects.toThrow("chyba");
    expect(isWorking()).toBe(true);
    finish();
    await slow;
    expect(isWorking()).toBe(false);
  });
});
