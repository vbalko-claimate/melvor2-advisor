import { type MessagePort, workerData } from "node:worker_threads";
import { Scout } from "../engine/enemies.js";
import type { CrewReply, CrewWork } from "./scout-crew.js";

const { state, data, enemies, counters, port } = workerData as CrewWork & { port: MessagePort };
const scout = new Scout(state, data);

// Každý si bere dalšího na řadě, protože někteří nepřátelé trvají mnohem déle než jiní.
for (;;) {
  const enemy = enemies[Atomics.add(counters, 0, 1)];
  if (!enemy) break;
  const reply: CrewReply = { enemy, report: scout.report(enemy) };
  port.postMessage(reply);
  Atomics.add(counters, 1, 1);
  Atomics.notify(counters, 1);
}
