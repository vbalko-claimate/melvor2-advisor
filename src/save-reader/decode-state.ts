import { BinaryReadError, BinaryReader } from "../binary/binary-reader.js";
import type { Diagnostic, GameId, Quantity } from "../contracts/common.js";
import type {
  BankItem,
  EquippedItem,
  GameState,
  Loadout,
  QuestProgress,
  SkillState,
  SkillStatistics,
  SlayerTask,
  Toolbelt,
  ToolbeltSlot,
} from "../contracts/game-state.js";
import type { RawSave } from "../contracts/save.js";
import { levelForExperience, techniqueLevelForExperience } from "./experience.js";

const BANK = "MelvorBase:Bank";
const COMBAT = "MelvorBase:Combat";
const SHOP = "MelvorBase:Shop";
const FISHING = "MelvorBase:Fishing";
const ASTROLOGY = "MelvorBase:Astrology";
const FIREMAKING = "MelvorBase:Firemaking";
const AGILITY = "MelvorBase:Agility";
const SLAYER = "MelvorBase:Slayer";
const QUESTS = "MelvorBase:Quests";

/** Převede surový save na stav postavy. Chyba jedné komponenty nezastaví ostatní. */
export function decodeState(save: RawSave, readDiagnostics: readonly Diagnostic[] = []): GameState {
  const diagnostics = [...readDiagnostics];

  function decode<T>(
    entity: string,
    component: string,
    read: (reader: BinaryReader) => T,
    fallback: T,
  ): T {
    const path = `${entity}/${component}`;
    const bytes = save.entities.get(entity)?.components.get(component);
    if (!bytes) {
      const message = "Očekávaná část savu chybí.";
      diagnostics.push({ severity: "warning", code: "COMPONENT_MISSING", path, message });
      return fallback;
    }
    try {
      const reader = new BinaryReader(bytes);
      const value = read(reader);
      if (reader.remaining > 0) {
        const message = "Část dat zůstala nepřečtená, údaje nemusí být úplné.";
        diagnostics.push({ severity: "warning", code: "COMPONENT_NOT_FULLY_READ", path, message });
      }
      return value;
    } catch (error) {
      if (!(error instanceof BinaryReadError)) throw error;
      const { message } = error;
      diagnostics.push({ severity: "error", code: "COMPONENT_DECODE_FAILED", path, message });
      return fallback;
    }
  }

  /** Prázdná nebo chybějící komponenta je v pořádku, postava k ní ještě nedošla. */
  function decodeOptional<T>(
    entity: string,
    component: string,
    read: (reader: BinaryReader) => T,
    fallback: T,
  ): T {
    const bytes = save.entities.get(entity)?.components.get(component);
    return bytes?.length ? decode(entity, component, read, fallback) : fallback;
  }

  const skills: SkillState[] = [];
  const toolbelts: Toolbelt[] = [];
  const pets: GameId[] = [];
  const completedGuildTasks: GameId[] = [];
  const statistics: SkillStatistics[] = [];
  const food: GameState["food"] = [];
  for (const [name, entity] of save.entities) {
    if (entity.components.has("Experience")) {
      const skill = decode(name, "Experience", (reader) => readSkill(gameId(name), reader), null);
      if (skill) skills.push(skill);
    }
    const own = decodeOptional(name, "Statistics", (r) => readStatistics(gameId(name), r), null);
    if (own) statistics.push(own);
    const item = decodeOptional(name, "Food", readFood, null);
    if (item) food.push({ entity: gameId(name), item });
    if (entity.components.has("Toolbelt")) {
      const toolbelt = decode(name, "Toolbelt", (r) => readToolbelt(gameId(name), r), null);
      if (toolbelt) toolbelts.push(toolbelt);
    }
    pets.push(...decodeOptional(name, "Pets", readPets, []));
    completedGuildTasks.push(...decodeOptional(name, "MasteryGuild", readGuildTasks, []));
  }

  const gear = decode(COMBAT, "Equipment", readEquipment, { equipment: [], loadouts: [] });

  return {
    characterId: save.header.characterId,
    characterName: save.header.characterName,
    saveVersion: save.version,
    savedAt: save.header.savedAt,
    totalLevel: save.header.totalLevel,
    skills,
    currencies: decode(BANK, "Wallet", readWallet, []),
    ...decode(BANK, "Inventory", readInventory, { bank: [], bankTabs: [] }),
    ...gear,
    toolbelts,
    shopPurchases: decodeOptional(SHOP, "Shop", readShop, []),
    pets,
    techniques: decodeOptional(AGILITY, "Techniques", readTechniques, []),
    astrologyNodes: decodeOptional(ASTROLOGY, "Action", readAstrologyNodes, []),
    completedGuildTasks,
    bait: decodeOptional(FISHING, "BaitComponent", readBait, null),
    food,
    prayers: decodeOptional(COMBAT, "Prayer", readPrayers, []),
    stances: decodeOptional(COMBAT, "Player", readStances, []),
    spell: decodeOptional(COMBAT, "MagicSpells", readSpell, null),
    slayerTasks: decodeOptional(SLAYER, "Tasks", readSlayerTasks, []),
    quests: decodeOptional(QUESTS, "Quests", readQuests, []),
    bonfireLit: decodeOptional(FIREMAKING, "Bonfire", readBonfire, null),
    statistics,
    activeAction: save.active
      ? { entity: gameId(save.active.entity), name: save.header.actionName, recipe: null }
      : null,
    diagnostics,
  };
}

function readSkill(id: GameId, reader: BinaryReader): SkillState {
  const experience = reader.float64();
  if (!Number.isFinite(experience) || experience < 0) {
    throw new BinaryReadError("XP nemá platnou hodnotu.");
  }
  return { id, experience, level: levelForExperience(experience) };
}

function readWallet(reader: BinaryReader): Quantity[] {
  return repeat(reader.count(), () => {
    const quantity = reader.int64AsNumber();
    return { id: gameId(reader.string()), quantity };
  });
}

/** Banka má vlastní seznam předmětů pro každou záložku. */
function readInventory(reader: BinaryReader): Pick<GameState, "bank" | "bankTabs"> {
  reader.int32(); // Ve všech vzorcích nula.
  const bank: BankItem[] = [];
  const bankTabs = repeat(reader.count(), (tab) => {
    reader.bytes(14); // Neznámé nastavení, ve všech vzorcích stejné.
    repeat(reader.count(), () => {
      const quantity = reader.count();
      reader.bytes(2); // Ve všech vzorcích nula.
      bank.push({ id: gameId(reader.string()), quantity, tab });
    });
    const name = reader.string();
    repeat(reader.count(), () => {
      reader.bytes(2); // Druh pravidla, podle kterého hra předměty třídí.
      reader.string();
    });
    if (reader.uint8() !== 0) reader.string(); // Ikona záložky.
    return name;
  });
  reader.rest(); // Zamčené předměty a zapamatované záložky, bez množství.
  return { bank, bankTabs };
}

function readEquipment(reader: BinaryReader): { equipment: EquippedItem[]; loadouts: Loadout[] } {
  const equipment = readSlots(reader);
  const loadouts = repeat(reader.count(), () => {
    const id = gameId(reader.string());
    return { id, equipment: readSlots(new BinaryReader(reader.bytes(reader.count()))) };
  });
  return { equipment, loadouts };
}

function readSlots(reader: BinaryReader): EquippedItem[] {
  return repeat(reader.count(), () => {
    const slot = gameId(reader.string());
    const data = new BinaryReader(reader.bytes(reader.count()));
    const quantity = Math.max(0, data.int32()); // Prázdný a cizím předmětem obsazený slot má -1.
    const occupiedByOtherSlot = data.uint8() !== 0;
    const item = data.uint8() !== 0 ? gameId(data.string()) : null;
    return { slot, item, quantity, occupiedByOtherSlot };
  });
}

function readToolbelt(skill: GameId, reader: BinaryReader): Toolbelt {
  const slots = readToolbeltSlots(reader);
  const loadouts = repeat(reader.count(), () => {
    const id = gameId(reader.string());
    return { id, slots: readToolbeltSlots(new BinaryReader(reader.bytes(reader.count()))) };
  });
  return { skill, slots, loadouts };
}

function readToolbeltSlots(reader: BinaryReader): ToolbeltSlot[] {
  return repeat(reader.count(), () => {
    const slot = gameId(reader.string());
    const data = new BinaryReader(reader.bytes(reader.count()));
    data.int32(); // Množství, prázdný slot má -1.
    return { slot, item: data.uint8() !== 0 ? gameId(data.string()) : null };
  });
}

function readShop(reader: BinaryReader): Quantity[] {
  reader.bytes(11); // Nastavení obrazovky obchodu.
  return repeat(reader.count(), () => {
    const quantity = reader.count();
    return { id: gameId(reader.string()), quantity };
  });
}

function readPets(reader: BinaryReader): GameId[] {
  return repeat(reader.count(), () => {
    const id = gameId(reader.string());
    const unlocked = new BinaryReader(reader.bytes(reader.count())).uint8() !== 0;
    return unlocked ? [id] : [];
  }).flat();
}

function readTechniques(reader: BinaryReader): SkillState[] {
  return repeat(reader.count(), () => {
    const id = gameId(reader.string());
    const { experience } = readSkill(id, new BinaryReader(reader.bytes(reader.count())));
    return { id, experience, level: techniqueLevelForExperience(experience) };
  });
}

function readAstrologyNodes(reader: BinaryReader): GameId[] {
  reader.bytes(16); // Stav akce.
  const nodes = repeat(reader.count(), () => {
    reader.string(); // Souhvězdí.
    reader.bytes(12); // Počítadla poznatků.
    const minor = repeat(reader.count(), () => gameId(reader.string()));
    const major = repeat(reader.count(), () => gameId(reader.string()));
    return [...minor, ...major];
  });
  reader.rest(); // Vybrané souhvězdí.
  return nodes.flat();
}

function readGuildTasks(reader: BinaryReader): GameId[] {
  if (reader.uint8() !== 0) reader.string(); // Vybraný filtr kategorie.
  return repeat(reader.count(), () => {
    const id = gameId(reader.string());
    const data = new BinaryReader(reader.bytes(reader.count()));
    if (data.uint8() === 0) return []; // Úkol bez počítadla, splnění se počítá ze stavu.
    data.string(); // ID počítadla.
    data.bytes(data.count() - 2); // Postup.
    return data.uint8() !== 0 ? [id] : [];
  }).flat();
}

function readFood(reader: BinaryReader): GameId | null {
  const item = reader.uint8() !== 0 ? gameId(reader.string()) : null;
  reader.rest(); // Nastavení a jídlo v uložených sestavách.
  return item;
}

function readPrayers(reader: BinaryReader): GameId[] {
  const prayers = repeat(reader.count(), () => {
    reader.string(); // Slot.
    const data = new BinaryReader(reader.bytes(reader.count()));
    if (data.remaining === 0) return [];
    if (data.uint8() !== 0) data.string(); // Vybraná modlitba, nemusí běžet.
    if (data.uint8() === 0) return [];
    const running = data.int32() !== 0;
    const prayer = gameId(data.string());
    return running ? [prayer] : [];
  });
  reader.rest(); // Modlitby v uložených sestavách.
  return prayers.flat();
}

/**
 * Před postoji je stav boje s proměnlivou délkou, kterou neznáme. Začátek se proto hledá:
 * platí první místo, od kterého jdou postoje přečíst přesně do konce dat.
 */
function readStances(reader: BinaryReader): GameState["stances"] {
  const bytes = reader.rest();
  for (let start = 0; start < bytes.length; start++) {
    try {
      const candidate = new BinaryReader(bytes.subarray(start));
      const used = repeat(candidate.count(), () => gameId(candidate.string()));
      candidate.uint8(); // Ve všech vzorcích nula.
      const stances = repeat(candidate.count(), () => {
        const weaponType = gameId(candidate.string());
        return { weaponType, stance: gameId(candidate.string()) };
      });
      repeat(candidate.count(), () => {
        candidate.string(); // Uložená sestava.
        candidate.string(); // Její postoj.
      });
      if (used.length > 0 && candidate.remaining === 0) return stances;
    } catch (error) {
      if (!(error instanceof BinaryReadError)) throw error;
    }
  }
  throw new BinaryReadError("Postoje se nepodařilo najít.");
}

function readSpell(reader: BinaryReader): GameId | null {
  const spell = reader.uint8() !== 0 ? gameId(reader.string()) : null;
  reader.rest(); // Kniha kouzel, poslední kouzlo každého živlu a uložené sestavy.
  return spell;
}

function readSlayerTasks(reader: BinaryReader): SlayerTask[] {
  const tasks = repeat(reader.count(), () => {
    const master = gameId(reader.string());
    reader.int32(); // Délka, ze které master losuje další úkol.
    const enemy = reader.uint8() !== 0 ? gameId(reader.string()) : null;
    const total = reader.int32();
    const killed = reader.int32();
    reader.bytes(2); // Neznámé příznaky.
    repeat(reader.count(), () => {
      reader.string(); // Místo pro blokovaného nepřítele.
      reader.int32();
      reader.uint8();
      if (reader.uint8() !== 0) reader.string();
    });
    return enemy ? [{ master, enemy, killed, total }] : [];
  }).flat();
  const selected = reader.uint8() !== 0 ? reader.string() : null;
  return tasks.map((task) => ({ ...task, active: task.master === selected }));
}

const QUEST_STATUS: Record<number, QuestProgress["status"]> = {
  0: "waiting",
  1: "active",
  3: "complete",
};
/** Stav hotového kroku i úkolu. 1 znamená právě běžící, 0 zamčený. */
const QUEST_PART_DONE = 2;

/** Každá úroveň má vlastní délku, takže neznámý konec bloku nevadí. */
function readQuests(reader: BinaryReader): QuestProgress[] {
  const nested = <T>(from: BinaryReader, read: (own: BinaryReader, id: string) => T): T[] =>
    repeat(from.count(), () => {
      const id = from.string();
      return read(new BinaryReader(from.bytes(from.count())), id);
    });
  const quests = nested(reader, (quest, id) => {
    const status = QUEST_STATUS[quest.int32()];
    if (!status) throw new BinaryReadError("Quest má neznámý stav.");
    const steps = nested(quest, (step, stepId) => {
      const tasks = nested(step, (task, taskId) => {
        const goals = nested(task, (goal, goalId) => ({
          id: goalId,
          progress: goal.float64(),
          done: goal.uint8() !== 0,
        }));
        task.bytes(3); // Neznámé příznaky.
        return { id: taskId, done: task.int32() === QUEST_PART_DONE, goals };
      });
      step.uint8();
      return { id: stepId, done: step.int32() === QUEST_PART_DONE, tasks };
    });
    return { quest: gameId(id), status, steps };
  });
  reader.rest(); // Vybraný quest a jména postav v rozhovorech.
  return quests;
}

/** Známe jen zápis vyhaslého ohně. Cokoli jiného zůstane neurčené. */
function readBonfire(reader: BinaryReader): boolean | null {
  const before = reader.uint8();
  reader.int32(); // Počítadlo času.
  const flags = [before, ...reader.bytes(3)];
  reader.uint8(); // Ve všech vzorcích 1.
  if (reader.uint8() !== 0) reader.string(); // Vybraný oheň.
  const unlit = [...flags, ...reader.rest()].every((byte) => byte === 0);
  return unlit ? false : null;
}

function readBait(reader: BinaryReader): GameId | null {
  return reader.uint8() !== 0 ? gameId(reader.string()) : null;
}

function readStatistics(skill: GameId, reader: BinaryReader): SkillStatistics {
  let timeSpentMs = 0;
  const totals = repeat(reader.count(), () => {
    const statistic = gameId(reader.string());
    const data = new BinaryReader(reader.bytes(reader.count()));
    const value = data.float64();
    if (statistic === `${skill}TotalTimeSpent`) timeSpentMs = value;
    return { statistic, object: null, value };
  });
  const values: SkillStatistics["values"][] = [totals];
  // Zbytek jsou stejně zapsané skupiny: předměty, měny, tratě, události…
  while (reader.remaining > 0) values.push(...readStatisticGroup(reader));
  return { skill, timeSpentMs, values: values.flat() };
}

function readStatisticGroup(reader: BinaryReader): SkillStatistics["values"][] {
  return repeat(reader.count(), () => {
    const statistic = gameId(reader.string());
    const data = new BinaryReader(reader.bytes(reader.count()));
    return repeat(data.count(), () => {
      const value = data.float64();
      return { statistic, object: gameId(data.string()), value };
    });
  });
}

function repeat<T>(count: number, read: (index: number) => T): T[] {
  const values: T[] = [];
  for (let index = 0; index < count; index++) values.push(read(index));
  return values;
}

function gameId(value: string): GameId {
  if (!/^\w+:\w+$/.test(value)) throw new BinaryReadError("Neplatné ID herního objektu.");
  return value as GameId;
}
