import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { GameDataLoader } from "../game-data/index.js";
import { fileLessonStore } from "../measurement/lesson-store.js";
import { filePlanHistoryStore, PlanHistory } from "../measurement/plan-history.js";
import { fileRunStore } from "../measurement/run-store.js";
import { defaultPaths, findSaves, readSave } from "../save-reader/index.js";
import { loadAutomation } from "./automation.js";
import { CombatService } from "./combat-service.js";
import { CombatThread } from "./combat-thread.js";
import { currentFight } from "./current-fight.js";
import { createAdvisorServer, HOST } from "./http-server.js";
import { StateService } from "./state-service.js";

const paths = defaultPaths();
const { values } = parseArgs({
  options: {
    automation: { type: "string", default: paths.automation },
    "plan-history": { type: "string", default: paths.planHistory },
    port: { type: "string", default: "4280" },
    game: { type: "string", default: paths.gameData },
    runs: { type: "string", default: paths.runs },
    learning: { type: "string", default: paths.lessons },
    "user-data": { type: "string", default: paths.userData },
  },
});

const threads = [new CombatThread(), new CombatThread()] as const;
const combat = new CombatService(...threads);
const loader = new GameDataLoader(values.game);
const service = new StateService({
  findSaves: () => findSaves(values["user-data"]),
  readSave: (path) => readSave(path),
  loadGameData: () => loader.load(),
  lessons: fileLessonStore(values.learning),
  runs: fileRunStore(values.runs),
  estimateFight: (state, data, name) => currentFight(combat, state, data, name),
});
await service.start();

const historyStore = filePlanHistoryStore(values["plan-history"]);
const history = new PlanHistory(await historyStore.load().catch(() => []), historyStore);
const server = createAdvisorServer(
  service,
  combat,
  fileURLToPath(new URL("../web", import.meta.url)),
  await loadAutomation(values.automation),
  history,
);
server.on("error", (error: NodeJS.ErrnoException) => {
  const busy = error.code === "EADDRINUSE";
  console.error(busy ? `Port ${values.port} je obsazený, zkus --port.` : "Server se nespustil.");
  process.exit(1);
});
server.listen(Number(values.port), HOST, () => {
  console.log(`Rádce pro Melvor běží na http://${HOST}:${values.port}`);
});

function shutdown(): void {
  service.stop();
  for (const thread of threads) thread.stop();
  server.close();
  server.closeAllConnections();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
