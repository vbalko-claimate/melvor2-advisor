import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AutomationAddon,
  GameDataResult,
  SaveReadResult,
  ServerEvent,
} from "../src/contracts/index.js";
import { normalizeGameData } from "../src/game-data/normalize.js";
import type { Lesson } from "../src/measurement/learning.js";
import type { RunHistory } from "../src/measurement/run-log.js";
import type { SaveLocation } from "../src/save-reader/index.js";
import { parseSaveFile } from "../src/save-reader/parse-save.js";
import { loadAutomation } from "../src/server/automation.js";
import { CombatService } from "../src/server/combat-service.js";
import { type CombatRequest, CombatTasks } from "../src/server/combat-tasks.js";
import { createAdvisorServer, HOST } from "../src/server/http-server.js";
import { StateService } from "../src/server/state-service.js";
import { id, sourceData } from "./support/game-data-source.js";
import { CHARACTER_ID, writeSave } from "./support/save-writer.js";

const GAME_DATA: GameDataResult = { ok: true, data: normalizeGameData(sourceData(), "test") };
const BROKEN: SaveReadResult = {
  ok: false,
  error: { code: "INVALID_STRUCTURE", message: "Rozepsaný save.", retryable: true },
};

/** Počítá přímo v testu místo ve vlákně. */
function inline() {
  const runner = () => {
    const tasks = new CombatTasks();
    return { run: async (request: CombatRequest) => tasks.run(request) };
  };
  return new CombatService(runner(), runner());
}

/** Zdroje, které test mění za běhu. */
function setup() {
  const location = (time: number): SaveLocation => ({
    characterId: CHARACTER_ID,
    path: "a.sav",
    modifiedAt: new Date(time),
  });
  const world = {
    saves: [location(1)],
    result: parseSaveFile(writeSave()),
    gameData: GAME_DATA,
    lessons: new Map<string, Lesson[]>(),
    runs: new Map<string, RunHistory>(),
    reads: 0,
    touch: (time: number) => {
      world.saves = [location(time)];
    },
  };
  const service = new StateService({
    findSaves: async () => world.saves,
    readSave: async () => {
      world.reads++;
      return world.result;
    },
    loadGameData: async () => world.gameData,
    lessons: {
      load: async () => world.lessons,
      save: async () => {},
    },
    runs: {
      load: async () => world.runs,
      save: async (runs) => {
        world.runs = new Map(runs);
      },
    },
  });
  const events: ServerEvent["type"][] = [];
  service.subscribe((_, event) => events.push(event.type));
  return { world, service, events };
}

describe("StateService", () => {
  it("začátek běhu uloží a po restartu na něj naváže", async () => {
    const { world, service } = setup();
    await service.refresh();
    const stored = world.runs.get(CHARACTER_ID);
    expect(stored?.open).toMatchObject({ name: "Gold Ore", ranMs: 0 });

    const next = setup();
    // Appka byla vypnutá a běh mezitím začal dřív, než je v savu.
    const from = "2026-01-01T00:00:00.000Z";
    if (!stored?.open) throw new Error("Běh chybí.");
    const open = { ...stored.open, from, ranMs: 7_200_000 };
    next.world.runs.set(CHARACTER_ID, { ...stored, open });
    await next.service.refresh();
    expect(next.service.runs(CHARACTER_ID)).toMatchObject([{ name: "Gold Ore", isOpen: true }]);
  });

  it("nezměněný save nečte znovu", async () => {
    const { world, service, events } = setup();
    await service.refresh();
    await service.refresh();
    expect(world.reads).toBe(1);
    world.touch(2);
    await service.refresh();
    expect(world.reads).toBe(2);
    expect(events).toEqual(["state-changed", "state-changed"]);
  });

  it("při chybě drží poslední platný stav a pak se zotaví", async () => {
    const { world, service, events } = setup();
    await service.refresh();
    const valid = world.result;
    world.result = BROKEN;
    world.touch(2);
    await service.refresh();
    await service.refresh();
    expect(service.lookup(null).status).toBe("ready");
    expect(service.currentEvent(CHARACTER_ID)).toMatchObject({ reason: "Rozepsaný save." });
    world.result = valid;
    await service.refresh();
    expect(events).toEqual(["state-changed", "state-stale", "state-changed"]);
  });

  it("předá výpočtu opravy naučené z měření", async () => {
    const { world, service } = setup();
    const lesson = { skill: id("Mining"), recipe: id("Gem"), completions: 800 };
    world.lessons.set(CHARACTER_ID, [{ ...lesson, measuredXp: 1200, expectedXp: 1000 }]);
    await service.refresh();
    const found = service.lookup(null);
    expect(found.status === "ready" && found.state.corrections).toEqual([
      { ...lesson, factor: expect.closeTo(1.16) },
    ]);
  });

  it("krátké zmizení souboru neohlásí, trvalé ano", async () => {
    const { world, service, events } = setup();
    await service.refresh();
    const { saves } = world;
    world.saves = [];
    await service.refresh();
    world.saves = saves;
    await service.refresh();
    expect(events).toEqual(["state-changed"]);
    world.saves = [];
    for (let i = 0; i < 5; i++) await service.refresh();
    world.saves = saves;
    await service.refresh();
    expect(events).toEqual(["state-changed", "state-stale", "state-changed"]);
  });

  it("rozliší nepřipravený stav, žádný save a neznámou postavu", async () => {
    const { world, service } = setup();
    expect(service.lookup(null).status).toBe("no-saves");
    world.result = BROKEN;
    await service.refresh();
    expect(service.lookup(null).status).toBe("not-ready");
    expect(service.lookup("cizi").status).toBe("unknown-character");
  });

  it("u více postav chce výběr", async () => {
    const { world, service } = setup();
    world.saves = [...world.saves, { characterId: "b", path: "b.sav", modifiedAt: new Date(1) }];
    await service.refresh();
    expect(service.lookup(null).status).toBe("ambiguous");
    expect(service.lookup("b").status).toBe("ready");
  });
});

describe("HTTP server", () => {
  let root: string;
  let close: () => void;
  let port: number;
  let world: ReturnType<typeof setup>["world"];
  let service: StateService;
  let calls: unknown[];

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "melvor-"));
    await mkdir(join(root, "web"));
    await writeFile(join(root, "web", "index.html"), "<h1>ok</h1>");
    await writeFile(join(root, "tajne.html"), "tajné");
    ({ world, service } = setup());
    await service.refresh();
    calls = [];
    const addon: AutomationAddon = {
      status: async () => ({ skills: [id("Mining")], run: null, log: [] }),
      watch: async (...args) => {
        calls.push(["watch", ...args]);
        return null;
      },
      launch: async (...args) => {
        calls.push(["launch", ...args]);
        return "Hlídání běží.";
      },
      stop: async () => {
        calls.push(["stop"]);
      },
    };
    const server = createAdvisorServer(service, inline(), join(root, "web"), addon);
    await new Promise<void>((resolve) => server.listen(0, HOST, resolve));
    port = (server.address() as AddressInfo).port;
    close = () => {
      server.close();
      server.closeAllConnections();
    };
  });
  afterEach(async () => {
    close();
    await rm(root, { recursive: true });
  });

  /** `fetch` nedovolí změnit Host ani poslat neupravenou cestu. */
  function get(
    path: string,
    headers: Record<string, string> = {},
    method = "GET",
    content?: string,
  ) {
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const outgoing = request({ host: HOST, port, path, method, headers }, (response) => {
        let body = "";
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
      });
      outgoing.on("error", reject).end(content);
    });
  }
  const json = async (path: string) => {
    const { status, body } = await get(path);
    return { status, ...JSON.parse(body) };
  };

  it("vrátí postavy, stav a předměty", async () => {
    expect((await json("/api/characters")).data).toMatchObject([{ characterId: CHARACTER_ID }]);
    expect((await json(`/api/state?character=${CHARACTER_ID}`)).data).toMatchObject({
      characterName: "Žofie",
      totalLevel: 12,
    });
    expect((await json("/api/items")).data["MelvorBase:Fish"]).toMatchObject({ name: "Fish" });
  });

  it("převede chyby na dohodnuté kódy", async () => {
    expect(await json("/api/state?character=x")).toMatchObject({
      status: 404,
      error: { code: "UNKNOWN_ID" },
    });
    expect(await json("/api/nic")).toMatchObject({ status: 404, error: { code: "NOT_FOUND" } });
    world.gameData = { ok: false, error: { code: "NOT_FOUND", message: "" } };
    await service.refresh();
    expect(await json("/api/items")).toMatchObject({
      status: 503,
      error: { code: "GAME_NOT_FOUND" },
    });
    expect((await json("/api/state")).status).toBe(200);
  });

  it("poradí ke skillu a odmítne neplatný dotaz", async () => {
    expect((await json("/api/advice/skills")).data).toMatchObject({
      supported: [
        "MelvorBase:Mining",
        "MelvorBase:Fishing",
        "MelvorBase:Crafting",
        "MelvorBase:Herblore",
        "MelvorBase:Thieving",
        "MelvorBase:Astrology",
        "MelvorBase:Agility",
      ],
      unsupported: [],
    });
    const advice = await json("/api/advice/skill?skill=MelvorBase:Mining");
    expect(advice.data).toMatchObject({ metric: "xpPerHour", upcoming: [{ name: "Gem Vein" }] });
    expect((await json("/api/measurements")).data).toEqual([]);
    expect((await json("/api/runs")).data).toEqual([]);
    expect((await json("/api/alert")).data).toBeNull();
    const next = async (query: string) => (await json(`/api/advice/next?${query}`)).data;
    expect(await next("exclude=MelvorBase:Mining")).toEqual({
      steps: [],
      fights: "skipped",
      gaps: [],
      chores: [],
    });
    expect(await next("fights=1")).toMatchObject({ fights: "none" });
    expect(await next("fights=1&exclude=MelvorBase:Combat")).toMatchObject({ fights: "skipped" });
    expect((await json("/api/advice/next?exclude=x")).error.code).toBe("INVALID_REQUEST");
    const away = (hours: string) => json(`/api/advice/unattended?hours=${hours}&fights=1`);
    expect((await away("8")).data).toMatchObject({ durationMs: 28_800_000, fights: "none" });
    for (const hours of ["", "0", "-1", "x", "73"]) {
      expect((await away(hours)).error.code).toBe("INVALID_REQUEST");
    }
    const code = async (query: string) => (await json(`/api/advice/skill?${query}`)).error.code;
    expect(await code("")).toBe("INVALID_REQUEST");
    expect(await code("skill=MelvorBase:Mining&metric=x")).toBe("INVALID_REQUEST");
    expect(await code("skill=MelvorBase:Nic")).toBe("UNKNOWN_ID");
  });

  it("vrátí přehled jen u skillů na pozadí", async () => {
    const code = async (query: string) => (await json(`/api/advice/passive?${query}`)).error.code;
    expect(await code("skill=MelvorBase:Mining")).toBe("UNSUPPORTED");
    expect(await code("")).toBe("INVALID_REQUEST");
    for (const hours of ["0", "-1", "x", "1000"]) {
      expect(await code(`skill=MelvorBase:Farming&visitHours=${hours}`)).toBe("INVALID_REQUEST");
    }
    expect((await json("/api/advice/passive?skill=MelvorBase:Farming")).data).toMatchObject({
      running: [],
      runningXpPerHour: 0,
    });
  });

  it("poradí s bojem a odmítne neznámého nepřítele", async () => {
    expect((await json("/api/enemies")).data).toMatchObject([
      { id: "MelvorBase:Rat", name: "Rat" },
    ]);
    expect((await json("/api/advice/upgrades?enemy=MelvorBase:Rat")).data).toMatchObject({
      enemy: "MelvorBase:Rat",
    });
    expect((await json("/api/advice/enemies?goal=drop&item=MelvorBase:Fish")).data).toMatchObject({
      goal: { type: "drop", item: "MelvorBase:Fish" },
    });
    const code = async (path: string) => (await json(`/api/advice/${path}`)).error.code;
    // Testovací Rat nemá postoj, takže souboj spočítat nejde.
    expect(await code("gear?enemy=MelvorBase:Rat")).toBe("UNSUPPORTED");
    expect(await code("gear")).toBe("INVALID_REQUEST");
    expect(await code("upgrades?enemy=MelvorBase:Nic")).toBe("UNKNOWN_ID");
    expect(await code("enemies?goal=nic")).toBe("INVALID_REQUEST");
    expect(await code("enemies?goal=drop")).toBe("INVALID_REQUEST");
    expect(await code("enemies?goal=drop&item=MelvorBase:Nic")).toBe("UNKNOWN_ID");
  });

  it("naplánuje cíl a odmítne neplatný", async () => {
    const plan = async (content: string, headers = {}) => {
      const { status, body } = await get("/api/goals/plan", headers, "POST", content);
      return { status, ...JSON.parse(body) };
    };
    const goal = { type: "level", skill: "MelvorBase:Mining", level: 1 };
    expect(await plan(JSON.stringify(goal))).toMatchObject({
      status: 200,
      data: {
        status: "planned",
        goal,
        steps: [{ done: true, ready: false, training: { skill: goal.skill, level: 1 } }],
      },
    });
    expect((await plan(JSON.stringify({ ...goal, level: 500 }))).data.status).toBe("impossible");
    for (const content of ["", "{", "null", '{"type":"level"}', "x".repeat(10_000)]) {
      expect(await plan(content)).toMatchObject({
        status: 400,
        error: { code: "INVALID_REQUEST" },
      });
    }
    expect((await plan(JSON.stringify(goal), { Origin: "http://utok.test" })).status).toBe(403);
    expect((await json("/api/goals")).data).toEqual({ dungeons: [], quests: [] });
    const next = (value: string) => json(`/api/advice/next?goal=${encodeURIComponent(value)}`);
    expect((await next(JSON.stringify(goal))).status).toBe(200);
    expect((await next("{")).error.code).toBe("INVALID_REQUEST");
  });

  it("odmítne cizí Host, cizí Origin a zápis", async () => {
    expect((await get("/api/state", { Host: `utok.test:${port}` })).status).toBe(403);
    expect((await get("/api/state", { Origin: "http://utok.test" })).status).toBe(403);
    expect((await get("/", { Host: "127.0.0.1" })).status).toBe(403);
    expect((await get("/api/state", { Origin: `http://localhost:${port}` })).status).toBe(200);
    expect((await get("/api/state", {}, "POST")).status).toBe(404);
  });

  it("předá pokyn doplňku a vrátí jeho odmítnutí", async () => {
    const type = { "Content-Type": "application/json" };
    const send = async (path: string, body: unknown, headers: Record<string, string> = type) => {
      const answer = await get(`/api/automation/${path}`, headers, "POST", JSON.stringify(body));
      return { status: answer.status, ...JSON.parse(answer.body) };
    };
    const wanted = {
      hours: 8,
      excludedSkills: [id("Combat")],
      dryRun: true,
      goal: null,
      startNow: false,
    };
    const context = { advisorUrl: `http://${HOST}:${port}`, characterId: CHARACTER_ID };
    expect(await json("/api/automation")).toMatchObject({ data: { skills: [id("Mining")] } });
    expect((await send("watch", wanted)).status).toBe(200);
    const action = { skill: id("Mining"), name: "Gold Ore" };
    expect(await send("launch", action)).toMatchObject({
      status: 400,
      error: { message: "Hlídání běží." },
    });
    expect((await send("stop", null)).status).toBe(200);
    const goal = { type: "level", skill: id("Mining"), level: 40 };
    const chosen = { ...wanted, goal, startNow: true, first: { ...action, level: 40 } };
    expect((await send("watch", chosen)).status).toBe(200);
    const accepted = [
      ["watch", wanted, context],
      ["launch", action, context],
      ["stop"],
      ["watch", chosen, context],
    ];
    expect(calls).toEqual(accepted);

    for (const wrong of [
      { ...wanted, hours: 25 },
      { ...wanted, hours: "8" },
      { ...wanted, excludedSkills: ["--now"] },
      { ...wanted, goal: { type: "nesmysl" } },
      { ...wanted, startNow: true },
      { ...wanted, goal, startNow: false, first: action },
      { ...wanted, goal, startNow: true, first: { name: "Gold Ore" } },
      null,
    ]) {
      expect((await send("watch", wrong)).status).toBe(400);
    }
    expect((await send("launch", { ...action, name: "" })).status).toBe(400);
    expect((await send("launch", { ...action, level: 0 })).status).toBe(400);
    for (const quantity of [0, 1.5, "5"]) {
      const product = { id: "MelvorBase:Rope", quantity };
      expect((await send("launch", { ...action, product })).status).toBe(400);
    }
    expect((await send("jinam", null)).status).toBe(404);
    // Cizí stránka smí bez svolení poslat jen prostý text.
    expect((await send("stop", null, { "Content-Type": "text/plain" })).status).toBe(403);
    expect((await send("stop", null, { ...type, Origin: "http://evil.example" })).status).toBe(403);
    expect(calls).toEqual(accepted);
  });

  it("připojí jen úplný doplněk", async () => {
    const path = join(root, "automation.mjs");
    expect(await loadAutomation(path)).toBeNull();
    const names = ["status", "watch", "launch", "stop"];
    await writeFile(path, names.map((name) => `export const ${name} = () => null;`).join("\n"));
    expect(await loadAutomation(path)).not.toBeNull();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const partial = join(root, "partial.mjs");
    await writeFile(partial, "export const status = () => null;");
    expect(await loadAutomation(partial)).toBeNull();
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("podává jen soubory webu", async () => {
    expect((await get("/")).body).toBe("<h1>ok</h1>");
    for (const path of ["/../tajne.html", "/..%2ftajne.html", "/%2e%2e/tajne.html", "/%E0%A4%A"]) {
      const { status, body } = await get(path);
      expect(status).toBeGreaterThanOrEqual(400);
      expect(body).not.toContain("tajné");
    }
  });

  it("pošle aktuální situaci hned a pak změny", async () => {
    const response = await fetch(`http://${HOST}:${port}/api/events`);
    const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader();
    expect((await reader?.read())?.value).toContain("state-changed");
    world.result = BROKEN;
    world.touch(2);
    await service.refresh();
    expect((await reader?.read())?.value).toContain("Rozepsaný save.");
    await reader?.cancel();
  });
});
