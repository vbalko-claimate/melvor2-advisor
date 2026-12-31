import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import type {
  EnemyGoal,
  Goal,
  GoalPlan,
  NextStep,
  SkillMetric,
  UnattendedOption,
} from "../contracts/advice.js";
import type {
  ApiErrorCode,
  ApiResponse,
  ApiRoutes,
  EnemySummary,
  GoalOptions,
  ItemSummary,
} from "../contracts/api.js";
import type { AutomationAddon } from "../contracts/automation.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { backgroundTips } from "../engine/background-tips.js";
import { findChores } from "../engine/chores.js";
import { findArea } from "../engine/fight.js";
import { wantedFights } from "../engine/fight-options.js";
import { COMBAT } from "../engine/fighters.js";
import { findGaps } from "../engine/gaps.js";
import { parseGoal } from "../engine/goal-input.js";
import { nextSteps } from "../engine/next-steps.js";
import { passiveAdvice } from "../engine/passive.js";
import { withoutAvoided } from "../engine/plan-choices.js";
import { skillAdvice, skillCoverage, unsupportedReason } from "../engine/skill-advice.js";
import { unattended } from "../engine/unattended.js";
import { applyMeasurements, checkAction } from "../measurement/apply-measurements.js";
import { PlanHistory } from "../measurement/plan-history.js";
import { parseLaunch, parseWatch } from "./automation.js";
import { AbandonedError, type CombatService } from "./combat-service.js";
import type { CombatTask } from "./combat-tasks.js";
import { FightCache } from "./fight-cache.js";
import { PlanCache } from "./plan-cache.js";
import type { StateLookup, StateService } from "./state-service.js";

export const HOST = "127.0.0.1";
const HEARTBEAT_MS = 15_000;
/** Cíl s vlastními úpravami má nejvýš několik tisíc znaků. */
const BODY_LIMIT = 16_384;

const MAX_VISIT_HOURS = 168;
const MAX_UNATTENDED_HOURS = 72;

const STATUS: Record<ApiErrorCode, number> = {
  INVALID_REQUEST: 400,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  UNKNOWN_ID: 404,
  SAVE_NOT_FOUND: 404,
  UNSUPPORTED: 422,
  INTERNAL: 500,
  GAME_NOT_FOUND: 503,
  STATE_NOT_READY: 503,
};

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'none'",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

class ApiError extends Error {
  readonly code: ApiErrorCode;
  constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

/** Vytvoří server. Naslouchat musí jen na `HOST`. */
export function createAdvisorServer(
  service: StateService,
  combat: CombatService,
  webRoot: string,
  automation: AutomationAddon | null = null,
  history = new PlanHistory(),
): Server {
  const fights = new FightCache(combat);
  const plans = new PlanCache();
  service.subscribe((characterId, { type }) => {
    const found = service.lookup(characterId);
    if (type === "state-changed" && found.status === "ready") history.record(found.state);
  });
  return createServer((request, response) => {
    handle(service, combat, fights, plans, history, webRoot, automation, request, response).catch(
      (error: unknown) => {
        // Prohlížeč už odešel, není komu odpovídat.
        if (error instanceof AbandonedError) return response.end();
        if (error instanceof ApiError) return sendError(response, error.code, error.message);
        console.error(
          "Neočekávaná chyba serveru:",
          error instanceof Error ? error.name : "neznámá",
        );
        sendError(response, "INTERNAL", "Neočekávaná chyba.");
      },
    );
  });
}

async function handle(
  service: StateService,
  combat: CombatService,
  fights: FightCache,
  plans: PlanCache,
  history: PlanHistory,
  webRoot: string,
  automation: AutomationAddon | null,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value);
  assertLocal(request);

  const url = new URL(request.url ?? "/", `http://${HOST}`);
  const character = url.searchParams.get("character");
  const compute = <T extends CombatTask>(state: GameState, data: GameData, task: T) => {
    const closed = new AbortController();
    response.on("close", () => closed.abort());
    return combat.compute(state, data, task, closed.signal);
  };
  const planFor = async (state: GameState, data: GameData, goal: Goal): Promise<GoalPlan> => {
    const plan = await plans.plan(state, data, goal, () =>
      compute(state, data, { type: "plan", goal }),
    );
    history.follow(state, goal, plan);
    // Během dlouhého hledání se mohl krok splnit.
    const newest = service.lookup(state.characterId);
    if (newest.status === "ready") history.record(newest.state);
    if (plan.status !== "planned") return plan;
    return { ...plan, past: history.done(state.characterId, goal) };
  };
  if (request.method === "POST" && url.pathname === "/api/goals/plan") {
    const goal = goalFrom(parseJson(await readBody(request)));
    const state = readyState(service.lookup(character));
    const plan: ApiRoutes["POST /api/goals/plan"] = await planFor(
      state,
      readyGameData(service),
      goal,
    );
    return sendData(response, plan, state.savedAt);
  }
  if (request.method === "POST" && url.pathname.startsWith("/api/automation/")) {
    const { characterId } = readyState(service.lookup(character));
    const status = await automate(automation, characterId, url.pathname, request);
    return sendData(response, status, null);
  }
  if (request.method !== "GET") throw new ApiError("NOT_FOUND", "Tuto adresu neznám.");
  switch (url.pathname) {
    case "/api/characters": {
      const characters: ApiRoutes["GET /api/characters"] = service.characters();
      if (characters.length === 0) readyState(service.lookup(null));
      return sendData(response, characters, null);
    }
    case "/api/state": {
      const state: ApiRoutes["GET /api/state"] = readyState(service.lookup(character));
      return sendData(response, state, state.savedAt);
    }
    case "/api/progress": {
      const progress: ApiRoutes["GET /api/progress"] = [...combat.progress()];
      return sendData(response, progress, null);
    }
    case "/api/items":
      return sendData(response, itemSummaries(service), null);
    case "/api/enemies": {
      const enemies: ApiRoutes["GET /api/enemies"] = enemySummaries(readyGameData(service));
      return sendData(response, enemies, null);
    }
    case "/api/advice/gear":
    case "/api/advice/upgrades":
    case "/api/advice/enemies": {
      const state = readyState(service.lookup(character));
      const data = readyGameData(service);
      const task = combatTask(url, data);
      const result = await compute(state, data, task);
      if (!result) throw new ApiError("UNSUPPORTED", "Souboj s tímhle nepřítelem neumím spočítat.");
      return sendData(response, result, state.savedAt);
    }
    case "/api/advice/next":
    case "/api/advice/unattended": {
      const state = readyState(service.lookup(character));
      const excludedSkills = url.searchParams.getAll("exclude");
      if (!excludedSkills.every(isGameId)) {
        throw new ApiError("INVALID_REQUEST", "Vyřazený skill nemá platné ID.");
      }
      const hours = Number(url.searchParams.get("hours"));
      const isUnattended = url.pathname === "/api/advice/unattended";
      if (isUnattended && !(hours > 0 && hours <= MAX_UNATTENDED_HOURS)) {
        throw new ApiError("INVALID_REQUEST", "Počet hodin chybí nebo není platný.");
      }
      const data = readyGameData(service);
      const stored = url.searchParams.get("goal");
      const goal = stored === null ? null : goalFrom(parseJson(stored));
      const goalPlan = goal && (await planFor(state, data, goal));
      const measurements = service.measurements(state.characterId);
      const withFights = url.searchParams.get("fights") === "1" && !excludedSkills.includes(COMBAT);
      const found = withFights ? await fights.options(state, data, wantedFights(goalPlan)) : [];
      const open = withoutAvoided(data, goal?.avoid);
      const gaps = findGaps(state, open, excludedSkills);
      const chores = findChores(state, data, { excludedSkills, now: Date.now() });
      const options = { excludedSkills, goalPlan, fights: found, gaps };
      const checked = <T extends NextStep | UnattendedOption>(step: T): T =>
        step.kind === "skill" ? { ...step, action: checkAction(step.action, measurements) } : step;
      const included = !withFights ? "skipped" : found.length > 0 ? "included" : "none";
      if (isUnattended) {
        const result = unattended(state, open, { ...options, durationMs: hours * 3_600_000 });
        const advice: ApiRoutes["GET /api/advice/unattended"] = {
          ...result,
          options: result.options.map(checked),
          tooShort: result.tooShort.map(checked),
          fights: included,
          gaps,
          chores,
        };
        return sendData(response, advice, state.savedAt);
      }
      const advice: ApiRoutes["GET /api/advice/next"] = {
        steps: nextSteps(state, open, options).map(checked),
        fights: included,
        gaps,
        chores,
      };
      return sendData(response, advice, state.savedAt);
    }
    case "/api/goals": {
      const state = readyState(service.lookup(character));
      const options: ApiRoutes["GET /api/goals"] = goalOptions(state, readyGameData(service));
      return sendData(response, options, state.savedAt);
    }
    case "/api/advice/skills": {
      const coverage: ApiRoutes["GET /api/advice/skills"] = skillCoverage(readyGameData(service));
      return sendData(response, coverage, null);
    }
    case "/api/advice/skill": {
      const state = readyState(service.lookup(character));
      const skill = url.searchParams.get("skill");
      const metric = url.searchParams.get("metric") ?? "xpPerHour";
      if (!isGameId(skill) || !isMetric(metric)) {
        throw new ApiError("INVALID_REQUEST", "Chybí skill nebo je neplatná metrika.");
      }
      if (!state.skills.some(({ id }) => id === skill)) {
        throw new ApiError("UNKNOWN_ID", "Tento skill neznám.");
      }
      const advice = skillAdvice(state, readyGameData(service), skill, metric);
      if (!advice) throw new ApiError("UNSUPPORTED", unsupportedReason(skill));
      const measured: ApiRoutes["GET /api/advice/skill"] = applyMeasurements(
        advice,
        service.measurements(state.characterId),
      );
      return sendData(response, measured, state.savedAt);
    }
    case "/api/advice/passive": {
      const state = readyState(service.lookup(character));
      const skill = url.searchParams.get("skill");
      const visit = url.searchParams.get("visitHours");
      const hours = visit === null ? null : Number(visit);
      if (!isGameId(skill) || (hours !== null && !(hours > 0 && hours <= MAX_VISIT_HOURS))) {
        throw new ApiError("INVALID_REQUEST", "Chybí skill nebo je neplatný interval sklizně.");
      }
      const visitMs = hours && hours * 3_600_000;
      const advice = passiveAdvice(state, readyGameData(service), skill, visitMs);
      if (!advice) throw new ApiError("UNSUPPORTED", "Tenhle skill na pozadí neroste.");
      const passive: ApiRoutes["GET /api/advice/passive"] = {
        ...advice,
        tips: backgroundTips(state, readyGameData(service), skill, { now: Date.now(), visitMs }),
      };
      return sendData(response, passive, state.savedAt);
    }
    case "/api/measurements": {
      const { characterId, savedAt } = readyState(service.lookup(character));
      const skill = url.searchParams.get("skill");
      const measurements: ApiRoutes["GET /api/measurements"] = service
        .measurements(characterId)
        .filter((entry) => !skill || entry.skill === skill);
      return sendData(response, measurements, savedAt);
    }
    case "/api/runs": {
      const { characterId, savedAt } = readyState(service.lookup(character));
      const runs: ApiRoutes["GET /api/runs"] = service.runs(characterId);
      return sendData(response, runs, savedAt);
    }
    case "/api/alert": {
      const { characterId, savedAt } = readyState(service.lookup(character));
      const alert: ApiRoutes["GET /api/alert"] = service.alert(characterId);
      return sendData(response, alert, savedAt);
    }
    case "/api/automation": {
      const status: ApiRoutes["GET /api/automation"] = automation && (await automation.status());
      return sendData(response, status, null);
    }
    case "/api/events":
      return streamEvents(service, readyState(service.lookup(character)).characterId, response);
  }
  if (url.pathname.startsWith("/api/")) throw new ApiError("NOT_FOUND", "Tuto adresu neznám.");
  return sendFile(webRoot, url.pathname, response);
}

/** Předá pokyn místnímu doplňku. Rádce sám hru neovládá. */
async function automate(
  automation: AutomationAddon | null,
  characterId: string,
  path: string,
  request: IncomingMessage,
): Promise<ApiRoutes["POST /api/automation/watch"]> {
  // Cizí stránka by JSON bez svolení serveru neposlala.
  if (request.headers["content-type"] !== "application/json") {
    throw new ApiError("FORBIDDEN", "Pokyn musí přijít ze stránky rádce.");
  }
  if (!automation) throw new ApiError("UNSUPPORTED", "Doplněk pro automatiku není připojený.");
  const body = parseJson(await readBody(request));
  const context = { advisorUrl: `http://${HOST}:${request.socket.localPort}`, characterId };
  let refusal: string | null = null;
  if (path === "/api/automation/watch") {
    const wanted = parseWatch(body);
    if (!wanted) throw new ApiError("INVALID_REQUEST", "Nastavení hlídání není platné.");
    refusal = await automation.watch(wanted, context);
  } else if (path === "/api/automation/launch") {
    const wanted = parseLaunch(body);
    if (!wanted) throw new ApiError("INVALID_REQUEST", "Chybí skill nebo akce.");
    refusal = await automation.launch(wanted, context);
  } else if (path === "/api/automation/stop") {
    await automation.stop();
  } else {
    throw new ApiError("NOT_FOUND", "Tuto adresu neznám.");
  }
  if (refusal) throw new ApiError("INVALID_REQUEST", refusal);
  return automation.status();
}

/** Chrání před cizí stránkou, která by se přes prohlížeč ptala na lokální server. */
function assertLocal(request: IncomingMessage): void {
  const port = request.socket.localPort;
  const hosts = [`${HOST}:${port}`, `localhost:${port}`];
  const { host, origin } = request.headers;
  const allowedOrigin = origin === undefined || hosts.some((name) => origin === `http://${name}`);
  if (!host || !hosts.includes(host) || !allowedOrigin) {
    throw new ApiError("FORBIDDEN", "Server odpovídá jen místní stránce.");
  }
}

function readyState(lookup: StateLookup) {
  switch (lookup.status) {
    case "ready":
      return lookup.state;
    case "no-saves":
      throw new ApiError("SAVE_NOT_FOUND", "Nenašel jsem žádný save.");
    case "unknown-character":
      throw new ApiError("UNKNOWN_ID", "Tuto postavu neznám.");
    case "ambiguous":
      throw new ApiError("INVALID_REQUEST", "Je potřeba vybrat postavu.");
    case "not-ready":
      throw new ApiError("STATE_NOT_READY", lookup.reason);
  }
}

function readyGameData(service: StateService): GameData {
  const data = service.gameData;
  if (!data) throw new ApiError("GAME_NOT_FOUND", "Herní data nejsou k dispozici.");
  return data;
}

const isGameId = (value: string | null): value is GameId => value?.includes(":") ?? false;
const isMetric = (value: string): value is SkillMetric =>
  value === "xpPerHour" || value === "gpPerHour";

/** Přeloží dotaz na úlohu a odmítne neznámého nepřítele nebo předmět. */
function combatTask({ pathname, searchParams }: URL, data: GameData): CombatTask {
  if (pathname === "/api/advice/enemies") {
    return { type: "enemies", goal: enemyGoal(searchParams, data) };
  }
  const enemy = searchParams.get("enemy");
  if (!isGameId(enemy)) throw new ApiError("INVALID_REQUEST", "Chybí nepřítel.");
  if (!data.enemies.has(enemy)) throw new ApiError("UNKNOWN_ID", "Tohoto nepřítele neznám.");
  return { type: pathname === "/api/advice/gear" ? "gear" : "upgrades", enemy };
}

function enemyGoal(parameters: URLSearchParams, data: GameData): EnemyGoal {
  const type = parameters.get("goal");
  if (type === "xp" || type === "gp" || type === "slayerTask") return { type };
  const item = parameters.get("item");
  if (type !== "drop" || !isGameId(item)) {
    throw new ApiError("INVALID_REQUEST", "Chybí cíl boje nebo předmět.");
  }
  if (!data.items.has(item)) throw new ApiError("UNKNOWN_ID", "Tento předmět neznám.");
  return { type, item };
}

/** Text je celý zahozený, když přeteče limit. Dočíst se musí, jinak by se neodeslala odpověď. */
async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= BODY_LIMIT) chunks.push(chunk);
  }
  if (size > BODY_LIMIT) throw new ApiError("INVALID_REQUEST", "Dotaz je moc dlouhý.");
  return Buffer.concat(chunks).toString("utf8");
}

/** Neplatný JSON dopadne stejně jako chybějící hodnota. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function goalFrom(value: unknown): Goal {
  const goal = parseGoal(value);
  if (!goal) throw new ApiError("INVALID_REQUEST", "Cíl chybí nebo není platný.");
  return goal;
}

/** Questy bere jen ty, které hra nabízí a hráč je ještě nemá hotové. */
function goalOptions({ quests }: GameState, data: GameData): GoalOptions {
  return {
    dungeons: [...data.dungeons.values()].map(({ id, name }) => ({ id, name })),
    quests: [...data.quests.values()]
      .filter(({ id }) => quests.some((entry) => entry.quest === id && entry.status !== "complete"))
      .map(({ id, name }) => ({ id, name })),
  };
}

function enemySummaries(data: GameData): EnemySummary[] {
  return [...data.enemies.values()]
    .map(({ id, name, drops }) => ({
      id,
      name,
      area: findArea(data, id)?.name ?? null,
      drops: [...new Set(drops.map(({ item }) => item))],
    }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

function itemSummaries(service: StateService): ApiRoutes["GET /api/items"] {
  const items: Record<GameId, ItemSummary> = {};
  for (const { id, name, sellsFor, equipment, healing } of readyGameData(service).items.values())
    items[id] = { name, sellPrice: sellsFor, slot: equipment?.type ?? null, healing };
  return items;
}

function streamEvents(service: StateService, characterId: string, response: ServerResponse): void {
  response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
  const send = (event: unknown) => response.write(`data: ${JSON.stringify(event)}\n\n`);
  const current = service.currentEvent(characterId);
  if (current) send(current);
  const unsubscribe = service.subscribe((id, event) => {
    if (id === characterId) send(event);
  });
  const heartbeat = setInterval(() => response.write(":\n\n"), HEARTBEAT_MS);
  response.on("close", () => {
    clearInterval(heartbeat);
    unsubscribe();
  });
}

async function sendFile(root: string, pathname: string, response: ServerResponse): Promise<void> {
  let relative: string;
  try {
    relative = normalize(decodeURIComponent(pathname === "/" ? "/index.html" : pathname));
  } catch {
    throw new ApiError("INVALID_REQUEST", "Neplatná adresa.");
  }
  const path = join(root, relative);
  const type = CONTENT_TYPES[extname(path)];
  if (!type || !path.startsWith(root + sep) || path.includes("\0")) {
    throw new ApiError("NOT_FOUND", "Tuto adresu neznám.");
  }
  let content: Buffer;
  try {
    content = await readFile(path);
  } catch {
    throw new ApiError("NOT_FOUND", "Tuto adresu neznám.");
  }
  response.writeHead(200, { "Content-Type": type, "Cache-Control": "no-cache" }).end(content);
}

function sendData<T>(response: ServerResponse, data: T, stateSavedAt: string | null): void {
  sendJson(response, 200, { ok: true, data, stateSavedAt });
}

function sendError(response: ServerResponse, code: ApiErrorCode, message: string): void {
  if (response.headersSent) {
    response.end();
    return;
  }
  sendJson(response, STATUS[code], { ok: false, error: { code, message } });
}

function sendJson<T>(response: ServerResponse, status: number, body: ApiResponse<T>): void {
  response
    .writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    })
    .end(JSON.stringify(body));
}
