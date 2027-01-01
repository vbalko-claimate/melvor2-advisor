import { BinaryReadError, BinaryReader } from "../binary/binary-reader.js";
import type { Diagnostic, GameId, Quantity } from "../contracts/common.js";
import type {
  BankItem,
  EquippedItem,
  FarmPlot,
  GameState,
  HuntedAnimal,
  Loadout,
  QuestProgress,
  RanchLand,
  SkillState,
  SkillStatistics,
  SlayerTask,
  Toolbelt,
  ToolbeltSlot,
} from "../contracts/game-state.js";
import type { RawSave } from "../contracts/save.js";
import {
  journalLevelForExperience,
  levelForExperience,
  techniqueLevelForExperience,
} from "./experience.js";

const BANK = "MelvorBase:Bank";
const COMBAT = "MelvorBase:Combat";
const SHOP = "MelvorBase:Shop";
const FISHING = "MelvorBase:Fishing";
const ASTROLOGY = "MelvorBase:Astrology";
const FIREMAKING = "MelvorBase:Firemaking";
const AGILITY = "MelvorBase:Agility";
const SLAYER = "MelvorBase:Slayer";
const QUESTS = "MelvorBase:Quests";
const HUNTING = "MelvorBase:Hunting";
const FARMING = "MelvorBase:Farming";
const RANCHING = "MelvorBase:Ranching";
/** Hra na pozadí počítá čas v tikách. */
const TICKS_PER_SECOND = 60;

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

  const journal = decodeOptional(HUNTING, "Journal", readJournal, []);
  const hunts = decodeOptional(HUNTING, "Action", readHunts, []);
  const constellations = decodeOptional(ASTROLOGY, "Action", readConstellations, []);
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
    astrologyNodes: constellations.flatMap(({ nodes }) => nodes),
    constellations: constellations.map(({ id, knowledge }) => ({ id, knowledge })),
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
    hunting: journal.map(({ animal, journalLevel }) => {
      const hunt = hunts.find((entry) => entry.animal === animal);
      return {
        animal,
        journalLevel,
        trap: hunt?.trap ?? null,
        usesBait: hunt?.usesBait ?? false,
      };
    }),
    farmPlots: decodeOptional(FARMING, "Passive", (r) => readPlots(r, save.header.savedAt), []),
    ranchLands: decodeOptional(RANCHING, "Passive", readRanch, []),
    corrections: [],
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
    const quantity = Math.max(0, data.int32()); // Prázdný slot má -1.
    return { slot, item: data.uint8() !== 0 ? gameId(data.string()) : null, quantity };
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

function readConstellations(reader: BinaryReader) {
  reader.bytes(16); // Stav akce.
  const constellations = repeat(reader.count(), () => {
    const id = gameId(reader.string());
    reader.bytes(4); // Oblast na obloze.
    const knowledge = reader.float64();
    const minor = repeat(reader.count(), () => gameId(reader.string()));
    const major = repeat(reader.count(), () => gameId(reader.string()));
    return { id, knowledge, nodes: [...minor, ...major] };
  });
  reader.rest(); // Vybrané souhvězdí.
  return constellations;
}

function readGuildTasks(reader: BinaryReader): GameId[] {
  if (reader.uint8() !== 0) reader.string(); // Vybraný filtr kategorie.
  return repeat(reader.count(), () => {
    const id = gameId(reader.string());
    const data = new BinaryReader(reader.bytes(reader.count()));
    if (data.uint8() !== 0) {
      data.string(); // ID počítadla.
      data.bytes(data.count() - 2); // Postup.
      return data.uint8() !== 0 ? [id] : [];
    }
    // Jednorázový úkol. U úkolu s podmínkou je tu vždy 1 a splnění se počítá ze stavu.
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

/** Postoje jsou až za rozběhnutým tahem, jehož délka záleží na jeho druhu. */
function readStances(reader: BinaryReader): GameState["stances"] {
  for (let block = 0; block < 3; block++) reader.bytes(reader.count()); // Zdraví, ward a časovač.
  skipTurn(reader);
  reader.bytes(12); // Poslední poškození a herní čas.
  repeat(reader.count(), () => reader.string()); // Postoje, kterými byl hráč zasažen.
  reader.uint8(); // Rozbitá zbroj.
  const stances = repeat(reader.count(), () => {
    const weaponType = gameId(reader.string());
    return { weaponType, stance: gameId(reader.string()) };
  });
  repeat(reader.count(), () => {
    reader.string(); // Uložená sestava.
    reader.string(); // Její postoj.
  });
  return stances;
}

function skipTurn(reader: BinaryReader): void {
  const kind = reader.int32();
  reader.uint8(); // Právě probíhá.
  switch (kind) {
    case 0: // Čeká.
      return;
    case 1: // Útočí.
      reader.string();
      reader.bytes(29); // Časovač a počítadla zásahů.
      return;
    case 2: // Je omráčený.
      reader.string();
      reader.int32();
      return;
    default:
      throw new BinaryReadError("Tah má neznámý druh.");
  }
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

/** Oheň hoří, jen když je zapnutý a zbývá mu čas. */
function readBonfire(reader: BinaryReader): boolean {
  reader.int32(); // Celková doba.
  const timeLeft = reader.int32();
  reader.uint8(); // Pozastavený časovač.
  const hasBonfire = reader.uint8() !== 0;
  if (hasBonfire) reader.string();
  const isActive = reader.uint8() !== 0;
  return hasBonfire && isActive && timeLeft > 0;
}

function readJournal(reader: BinaryReader): Pick<HuntedAnimal, "animal" | "journalLevel">[] {
  const journal = repeat(reader.count(), () => {
    const animal = gameId(reader.string());
    const data = new BinaryReader(reader.bytes(reader.count()));
    data.uint8(); // Objevené zvíře.
    return { animal, journalLevel: journalLevelForExperience(data.float64()) };
  });
  reader.rest(); // Nalezené vzácné druhy.
  return journal;
}

function readHunts(reader: BinaryReader): Omit<HuntedAnimal, "journalLevel">[] {
  reader.bytes(14); // Stav akce a časovač.
  const hunts = repeat(reader.count(), () => {
    const animal = gameId(reader.string());
    const data = new BinaryReader(reader.bytes(reader.count()));
    data.bytes(12); // Fáze, hotové kroky a potřebné kroky.
    const trap = data.uint8() !== 0 ? gameId(data.string()) : null;
    data.uint8(); // Už se losovalo o vzácný druh.
    if (data.uint8() !== 0) data.string(); // Vylosovaný vzácný druh.
    data.int32(); // Stav lovu.
    return { animal, trap, usesBait: data.uint8() !== 0 };
  });
  reader.rest(); // Vybrané zvíře a lokace.
  return hunts;
}

const PLOT_STATUS: Record<number, FarmPlot["status"]> = { 1: "empty", 2: "growing", 3: "ready" };

function readPlots(reader: BinaryReader, savedAt: string): FarmPlot[] {
  if (reader.uint8() !== 0) reader.string(); // Vybraná kategorie.
  const now = reader.int64AsNumber();
  return repeat(reader.count(), () => {
    const plot = gameId(reader.string());
    const data = new BinaryReader(reader.bytes(reader.count()));
    data.bytes(5); // Zálivka a nevyužité číslo.
    const optionalId = () => (data.uint8() !== 0 ? gameId(data.string()) : null);
    const selected = optionalId();
    optionalId(); // Hnojivo a hnojivo pro další setbu.
    optionalId();
    const state = data.int32();
    if (state === 0) return []; // Nekoupený záhon.
    const status = PLOT_STATUS[state];
    if (!status) throw new BinaryReadError("Záhon má neznámý stav.");
    const crop = status === "empty" ? selected : gameId(data.string());
    if (status !== "growing") return [{ plot, crop, status, readyAt: null }];
    data.bytes(9); // Časovač a jeho celková délka.
    const left = Math.max(0, data.int64AsNumber() - now) / TICKS_PER_SECOND;
    return [{ plot, crop, status, readyAt: later(savedAt, left * 1000) }];
  }).flat();
}

const later = (time: string, ms: number): string =>
  new Date(Date.parse(time) + Math.round(ms)).toISOString();

function readRanch(reader: BinaryReader): RanchLand[] {
  reader.bytes(61); // Časovače krmení a údržby a nastavení.
  reader.int64AsNumber(); // Herní čas.
  const lands = repeat(reader.count(), (): RanchLand[] => {
    const id = gameId(reader.string());
    const land = new BinaryReader(reader.bytes(reader.count()));
    const isOwned = land.uint8() !== 0;
    if (land.uint8() === 0) return isOwned ? [{ land: id, enclosure: null, animals: [] }] : [];
    const pen = gameId(land.string());
    const enclosure = new BinaryReader(land.bytes(land.count()));
    enclosure.bytes(29); // Časovač údržby a její stav.
    const animals = repeat(enclosure.count(), () => {
      const animal = gameId(enclosure.string());
      const data = new BinaryReader(enclosure.bytes(enclosure.count()));
      data.bytes(30); // Spokojenost a její násobky.
      return { animal, variant: gameId(data.string()) };
    });
    return [{ land: id, enclosure: pen, animals }];
  });
  reader.rest(); // Odemčené druhy a poslední ohrady.
  return lands.flat();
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
