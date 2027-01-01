import { describe, expect, it } from "vitest";
import type { GameId } from "../src/contracts/common.js";
import type { GameData } from "../src/contracts/game-data.js";
import type { GameState } from "../src/contracts/game-state.js";
import { AbandonedError, CombatService } from "../src/server/combat-service.js";
import type { CombatRequest, CombatResult, CombatTask } from "../src/server/combat-tasks.js";
import { FightCache } from "../src/server/fight-cache.js";

const DATA = { sourceFingerprint: "a" } as GameData;
const at = (savedAt: string) => ({ characterId: "x", savedAt }) as GameState;
const NOW = at("1");
const gear = (name: string): CombatTask => ({ type: "gear", enemy: `Test:${name}` as GameId });
const XP: CombatTask = { type: "enemies", goal: { type: "xp" } };

/** Úlohy čekají, dokud je test nedokončí. */
function setup() {
  const requests: CombatRequest[] = [];
  const waiting: ((error?: Error) => void)[] = [];
  const runner = {
    run: (request: CombatRequest) => {
      requests.push(request);
      return new Promise<CombatResult<CombatTask>>((resolve, reject) => {
        waiting.push((error) => (error ? reject(error) : resolve(null)));
      });
    },
  };
  const finish = async (error?: Error) => {
    waiting.shift()?.(error);
    await new Promise((resolve) => setImmediate(resolve));
  };
  const tasks = () => requests.map(({ task }) => task);
  return { service: new CombatService(runner, runner), requests, tasks, finish };
}

describe("CombatService", () => {
  it("hlásí průběh dlouhého výpočtu, dokud běží", async () => {
    let done = () => {};
    let report: (text: string) => void = () => {};
    const slow = {
      run: (_: CombatRequest, onProgress: (text: string) => void = () => {}) => {
        report = onProgress;
        return new Promise<null>((resolve) => {
          done = () => resolve(null);
        });
      },
    };
    const service = new CombatService(slow, slow);
    expect(service.progress()).toEqual([]);
    const goal = { type: "enemy", enemy: "Test:Rat" as GameId } as const;
    const plan = service.compute(NOW, DATA, { type: "plan", goal });
    for (const text of ["a", "b", "a", "c", "d", "e", "f"]) report(text);
    expect(service.progress()).toEqual(["a", "c", "d", "e", "f"]);
    done();
    await plan;
    await new Promise((resolve) => setImmediate(resolve));
    expect(service.progress()).toEqual([]);
  });

  it("stejný dotaz počítá jednou a po novém savu znovu", async () => {
    const { service, requests, finish } = setup();
    const both = [service.compute(NOW, DATA, XP), service.compute(NOW, DATA, XP)];
    await finish();
    await Promise.all(both);
    await service.compute(NOW, DATA, XP);
    expect(requests).toHaveLength(1);
    service.compute(at("2"), DATA, XP);
    expect(requests).toHaveLength(2);
    // Herní data vlákno už má.
    expect(requests.map(({ data }) => data)).toEqual([DATA, null]);
  });

  it("počítá po jedné úloze a sestavu vezme první", async () => {
    const { service, tasks, finish } = setup();
    service.compute(NOW, DATA, gear("A"));
    service.compute(NOW, DATA, XP);
    service.compute(NOW, DATA, gear("B"));
    expect(tasks()).toEqual([gear("A")]);
    await finish();
    expect(tasks()).toEqual([gear("A"), gear("B")]);
    await finish();
    expect(tasks()).toEqual([gear("A"), gear("B"), XP]);
  });

  it("nákupy nezdrží sestavu", () => {
    const { service, tasks } = setup();
    const upgrades: CombatTask = { type: "upgrades", enemy: "Test:A" as GameId };
    service.compute(NOW, DATA, upgrades);
    service.compute(NOW, DATA, gear("A"));
    expect(tasks()).toEqual([upgrades, gear("A")]);
  });

  it("plán předběhne čekající nákupy", async () => {
    const { service, tasks, finish } = setup();
    const upgrades = (name: string): CombatTask => ({
      type: "upgrades",
      enemy: `Test:${name}` as GameId,
    });
    const plan: CombatTask = {
      type: "plan",
      goal: { type: "dungeon", dungeon: "Test:D" as GameId },
    };
    service.compute(NOW, DATA, upgrades("A"));
    service.compute(NOW, DATA, upgrades("B"));
    service.compute(NOW, DATA, plan);
    await finish();
    expect(tasks()).toEqual([upgrades("A"), plan]);
  });

  it("opuštěnou úlohu nepočítá, dokud na ni nečeká někdo další", async () => {
    const { service, tasks, finish } = setup();
    service.compute(NOW, DATA, gear("A"));
    const left = new AbortController();
    const alone = service.compute(NOW, DATA, gear("B"), left.signal);
    service.compute(NOW, DATA, gear("C"), left.signal);
    service.compute(NOW, DATA, gear("C"));
    left.abort();
    await expect(alone).rejects.toBeInstanceOf(AbandonedError);
    await finish();
    expect(tasks()).toEqual([gear("A"), gear("C")]);
  });

  it("po chybě pokračuje a data pošle znovu", async () => {
    const { service, requests, finish } = setup();
    const failed = expect(service.compute(NOW, DATA, XP)).rejects.toThrow("pád");
    await finish(new Error("pád"));
    await failed;
    service.compute(NOW, DATA, XP);
    expect(requests.map(({ data }) => data)).toEqual([DATA, DATA]);
  });
});

describe("FightCache", () => {
  const state = (minutes: number, changes: Partial<GameState> = {}) =>
    ({
      characterId: "x",
      savedAt: new Date(minutes * 60_000).toISOString(),
      equipment: [{ slot: "Test:Weapon", item: "Test:Sword", quantity: 1 }],
      toolbelts: [],
      skills: [],
      ...changes,
    }) as unknown as GameState;
  const wanted = { skills: [], enemies: [] };

  it("souboje hledá znovu až po pěti minutách nebo po změně", async () => {
    const { service, requests, finish } = setup();
    const cache = new FightCache(service);
    const ask = async (next: GameState, need = wanted) => {
      cache.options(next, DATA, need);
      await finish();
      return requests.length;
    };
    expect(await ask(state(0))).toBe(1);
    expect(await ask(state(4))).toBe(1);
    expect(await ask(state(5))).toBe(2);
    const worn = { equipment: [{ slot: "Test:Weapon", item: "Test:Axe" }] } as never;
    expect(await ask(state(6, worn))).toBe(3);
    const attack = "Test:Attack" as GameId;
    expect(await ask(state(6, worn), { ...wanted, skills: [attack] as never })).toBe(4);
  });

  it("chybu si nepamatuje", async () => {
    const { service, requests, finish } = setup();
    const cache = new FightCache(service);
    const failed = expect(cache.options(state(0), DATA, wanted)).rejects.toThrow("pád");
    await finish(new Error("pád"));
    await failed;
    cache.options(state(0), DATA, wanted);
    expect(requests).toHaveLength(2);
  });
});
