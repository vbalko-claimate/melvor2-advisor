import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findGameData, findSaves } from "../src/save-reader/locate.js";
import { readSave } from "../src/save-reader/read-save.js";
import { writeSave } from "./support/save-writer.js";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "melvor-"));
});
afterEach(() => rm(root, { recursive: true }));

const ID_A = "aaaaaaaa-0000-0000-0000-000000000001";
const ID_B = "bbbbbbbb-0000-0000-0000-000000000002";

async function addSave(account: string, file: string, date: string): Promise<void> {
  const folder = join(root, "steam", account, "saves");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, file), "x");
  await utimes(join(folder, file), new Date(date), new Date(date));
}

describe("findSaves", () => {
  it("projde více účtů a vrátí nejnovější save první", async () => {
    await addSave("1", `save_${ID_A}.sav`, "2026-01-01");
    await addSave("1", `save_${ID_A}.bak`, "2026-01-03");
    await addSave("2", `save_${ID_B}.sav`, "2026-01-02");
    expect((await findSaves(root)).map(({ characterId }) => characterId)).toEqual([ID_B, ID_A]);
  });

  it("bez hry vrátí prázdný seznam", async () => {
    expect(await findSaves(join(root, "nic"))).toEqual([]);
    expect(await findGameData(join(root, "nic.pck"))).toBeNull();
  });
});

describe("readSave", () => {
  it("přečte save a soubor nezmění", async () => {
    const path = join(root, "a.sav");
    const file = writeSave();
    await writeFile(path, file);
    expect((await readSave(path)).ok).toBe(true);
    expect(await readFile(path)).toEqual(file);
  });

  it("počká na dokončení rozepsaného souboru", async () => {
    const path = join(root, "a.sav");
    const file = writeSave();
    await writeFile(path, file.subarray(0, 40));
    const reading = readSave(path, { attempts: 50, retryDelayMs: 10 });
    setTimeout(() => writeFile(path, file), 40);
    expect((await reading).ok).toBe(true);
  });

  it("chybějící soubor ohlásí po vyčerpání pokusů", async () => {
    const result = await readSave(join(root, "nic.sav"), { attempts: 2, retryDelayMs: 1 });
    expect(result).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });
});
