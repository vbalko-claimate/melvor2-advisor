import { BinaryReadError, BinaryReader } from "../binary/binary-reader.js";
import type { Diagnostic, GameId, Quantity } from "../contracts/common.js";
import type {
  BankItem,
  EquippedItem,
  GameState,
  Loadout,
  SkillState,
  Toolbelt,
  ToolbeltSlot,
} from "../contracts/game-state.js";
import type { RawSave } from "../contracts/save.js";
import { levelForExperience } from "./experience.js";

const BANK = "MelvorBase:Bank";
const COMBAT = "MelvorBase:Combat";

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

  const skills: SkillState[] = [];
  const toolbelts: Toolbelt[] = [];
  for (const [name, entity] of save.entities) {
    if (entity.components.has("Experience")) {
      const skill = decode(name, "Experience", (reader) => readSkill(gameId(name), reader), null);
      if (skill) skills.push(skill);
    }
    if (entity.components.has("Toolbelt")) {
      const toolbelt = decode(name, "Toolbelt", (r) => readToolbelt(gameId(name), r), null);
      if (toolbelt) toolbelts.push(toolbelt);
    }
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

function repeat<T>(count: number, read: (index: number) => T): T[] {
  const values: T[] = [];
  for (let index = 0; index < count; index++) values.push(read(index));
  return values;
}

function gameId(value: string): GameId {
  if (!/^\w+:\w+$/.test(value)) throw new BinaryReadError("Neplatné ID herního objektu.");
  return value as GameId;
}
