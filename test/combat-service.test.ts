import { describe, expect, it } from "vitest";
import type { GameId } from "../src/contracts/common.js";
import type { GameData } from "../src/contracts/game-data.js";
import type { GameState } from "../src/contracts/game-state.js";
import { AbandonedError, CombatService } from "../src/server/combat-service.js";
import type { CombatRequest, CombatResult, CombatTask } from "../src/server/combat-tasks.js";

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
