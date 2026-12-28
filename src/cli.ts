import { parseArgs } from "node:util";
import type { GameData, GameId, GameState } from "./contracts/index.js";
import { linkState } from "./engine/link-state.js";
import { GameDataLoader } from "./game-data/index.js";
import { decodeState, defaultPaths, findSaves, readSave } from "./save-reader/index.js";

const number = new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 });
const shortId = (id: string) => id.slice(id.indexOf(":") + 1);

function print(state: GameState, data: GameData | null): void {
  const itemName = (id: GameId) => data?.items.get(id)?.name ?? shortId(id);
  const saved = new Date(state.savedAt).toLocaleString("cs-CZ");
  console.log(`${state.characterName} · celkový level ${state.totalLevel} · uloženo ${saved}`);
  if (state.activeAction) {
    console.log(`Právě běží: ${shortId(state.activeAction.entity)}, ${state.activeAction.name}`);
  }
  console.log("\nMěny");
  for (const { id, quantity } of state.currencies) {
    console.log(`  ${shortId(id).padEnd(16)}${number.format(quantity).padStart(14)}`);
  }
  console.log("\nSkilly");
  for (const skill of state.skills.toSorted((a, b) => b.experience - a.experience)) {
    const level = String(skill.level ?? "?").padStart(4);
    const experience = number.format(skill.experience).padStart(14);
    console.log(`  ${shortId(skill.id).padEnd(16)}${level}${experience} XP`);
  }
  console.log("\nVybavení");
  for (const { slot, item, occupiedByOtherSlot } of state.equipment) {
    const name = item ? itemName(item) : "–";
    console.log(
      `  ${shortId(slot).padEnd(16)}${name}${occupiedByOtherSlot ? " (z jiného slotu)" : ""}`,
    );
  }
  console.log(`\nBanka: ${state.bank.length} druhů předmětů, nejvíc:`);
  for (const { id, quantity } of state.bank
    .toSorted((a, b) => b.quantity - a.quantity)
    .slice(0, 10)) {
    console.log(`  ${itemName(id).padEnd(24)}${number.format(quantity).padStart(10)}`);
  }
  for (const { severity, path, message } of state.diagnostics) {
    console.error(`[${severity}] ${path}: ${message}`);
  }
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      save: { type: "string" },
      game: { type: "string" },
      json: { type: "boolean", default: false },
    },
  });
  const path = values.save ?? (await findSaves())[0]?.path;
  if (!path) {
    console.error("Nenašel jsem žádný save. Zadej cestu: pnpm state --save <soubor>");
    return 1;
  }
  const result = await readSave(path);
  if (!result.ok) {
    console.error(result.error.message);
    return 1;
  }
  const gameData = await new GameDataLoader(values.game ?? defaultPaths().gameData).load();
  if (!gameData.ok) console.error(`${gameData.error.message} Ukazuji jen ID předmětů.`);
  const data = gameData.ok ? gameData.data : null;
  const decoded = decodeState(result.save, result.diagnostics);
  const state = data ? linkState(decoded, data) : decoded;
  if (values.json) console.log(JSON.stringify(state, null, 2));
  else print(state, data);
  return 0;
}

process.exitCode = await main();
