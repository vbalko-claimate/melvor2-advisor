import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { extname, join, normalize, sep } from "node:path";
import type { SkillMetric } from "../contracts/advice.js";
import type { ApiErrorCode, ApiResponse, ApiRoutes, ItemSummary } from "../contracts/api.js";
import type { GameId } from "../contracts/common.js";
import type { GameData } from "../contracts/game-data.js";
import { nextSteps } from "../engine/next-steps.js";
import { skillAdvice, skillCoverage, unsupportedReason } from "../engine/skill-advice.js";
import { applyMeasurements, checkAction } from "../measurement/apply-measurements.js";
import type { StateLookup, StateService } from "./state-service.js";

export const HOST = "127.0.0.1";
const HEARTBEAT_MS = 15_000;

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
export function createAdvisorServer(service: StateService, webRoot: string): Server {
  return createServer((request, response) => {
    handle(service, webRoot, request, response).catch((error: unknown) => {
      if (error instanceof ApiError) return sendError(response, error.code, error.message);
      console.error("Neočekávaná chyba serveru:", error instanceof Error ? error.name : "neznámá");
      sendError(response, "INTERNAL", "Neočekávaná chyba.");
    });
  });
}

async function handle(
  service: StateService,
  webRoot: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) response.setHeader(name, value);
  assertLocal(request);
  if (request.method !== "GET") throw new ApiError("NOT_FOUND", "Tuto adresu neznám.");

  const url = new URL(request.url ?? "/", `http://${HOST}`);
  const character = url.searchParams.get("character");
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
    case "/api/items":
      return sendData(response, itemSummaries(service), null);
    case "/api/advice/next": {
      const state = readyState(service.lookup(character));
      const excludedSkills = url.searchParams.getAll("exclude");
      if (!excludedSkills.every(isGameId)) {
        throw new ApiError("INVALID_REQUEST", "Vyřazený skill nemá platné ID.");
      }
      const measurements = service.measurements(state.characterId);
      const steps: ApiRoutes["GET /api/advice/next"] = nextSteps(state, readyGameData(service), {
        excludedSkills,
      }).map((step) => ({ ...step, action: checkAction(step.action, measurements) }));
      return sendData(response, steps, state.savedAt);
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
    case "/api/measurements": {
      const { characterId, savedAt } = readyState(service.lookup(character));
      const skill = url.searchParams.get("skill");
      const measurements: ApiRoutes["GET /api/measurements"] = service
        .measurements(characterId)
        .filter((entry) => !skill || entry.skill === skill);
      return sendData(response, measurements, savedAt);
    }
    case "/api/events":
      return streamEvents(service, readyState(service.lookup(character)).characterId, response);
  }
  if (url.pathname.startsWith("/api/")) throw new ApiError("NOT_FOUND", "Tuto adresu neznám.");
  return sendFile(webRoot, url.pathname, response);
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

function itemSummaries(service: StateService): ApiRoutes["GET /api/items"] {
  const items: Record<GameId, ItemSummary> = {};
  for (const { id, name, sellsFor } of readyGameData(service).items.values())
    items[id] = { name, sellPrice: sellsFor };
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
