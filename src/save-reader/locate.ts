import { access, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const SAVE_NAME = /^save_([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.sav$/i;

export interface SaveLocation {
  characterId: string;
  path: string;
  modifiedAt: Date;
}

/** Výchozí složky na macOS. Jinde je potřeba zadat cestu ručně. */
export function defaultPaths(home = homedir()) {
  const support = join(home, "Library", "Application Support");
  return {
    /** Co si appka pamatuje sama. Do složky hry nezapisuje nikdy. */
    /** Místní doplněk, který umí hru ovládat. Není součástí rádce. */
    automation: join(support, "melvor2-advisor", "automation.mjs"),
    lessons: join(support, "melvor2-advisor", "learning.json"),
    planHistory: join(support, "melvor2-advisor", "plan-history.json"),
    runs: join(support, "melvor2-advisor", "runs.json"),
    userData: join(support, "Games By Malcs", "Melvor Idle 2"),
    gameData: join(
      support,
      "Steam/steamapps/common/Melvor Idle 2/Melvor2.app/Contents/Resources/Melvor2.pck",
    ),
  };
}

/** Najde savy všech Steam účtů, nejnovější první. Jiné soubory neotevírá. */
export async function findSaves(userData = defaultPaths().userData): Promise<SaveLocation[]> {
  const steam = join(userData, "steam");
  const saves: SaveLocation[] = [];
  for (const account of await list(steam)) {
    const folder = join(steam, account, "saves");
    for (const file of await list(folder)) {
      const characterId = SAVE_NAME.exec(file)?.[1]?.toLowerCase();
      if (!characterId) continue;
      const path = join(folder, file);
      const modifiedAt = await modificationTime(path);
      if (modifiedAt) saves.push({ characterId, path, modifiedAt });
    }
  }
  return saves.sort((a, b) => b.modifiedAt.getTime() - a.modifiedAt.getTime());
}

/** Vrátí cestu k datovému balíku hry, nebo `null`, pokud hra není nainstalovaná. */
export async function findGameData(path = defaultPaths().gameData): Promise<string | null> {
  try {
    await access(path);
    return path;
  } catch {
    return null;
  }
}

/** Hra může soubor vyměnit mezi výpisem složky a dotazem na čas. */
async function modificationTime(path: string): Promise<Date | null> {
  try {
    return (await stat(path)).mtime;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function list(folder: string): Promise<string[]> {
  try {
    return await readdir(folder);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return [];
    throw error;
  }
}
