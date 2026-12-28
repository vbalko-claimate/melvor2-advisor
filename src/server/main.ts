import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { GameDataLoader } from "../game-data/index.js";
import { defaultPaths, findSaves, readSave } from "../save-reader/index.js";
import { createAdvisorServer, HOST } from "./http-server.js";
import { StateService } from "./state-service.js";

const paths = defaultPaths();
const { values } = parseArgs({
  options: {
    port: { type: "string", default: "4280" },
    game: { type: "string", default: paths.gameData },
    "user-data": { type: "string", default: paths.userData },
  },
});

const loader = new GameDataLoader(values.game);
const service = new StateService({
  findSaves: () => findSaves(values["user-data"]),
  readSave: (path) => readSave(path),
  loadGameData: () => loader.load(),
});
await service.start();

const server = createAdvisorServer(service, fileURLToPath(new URL("../web", import.meta.url)));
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
  server.close();
  server.closeAllConnections();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
