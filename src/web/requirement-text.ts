import type { Requirement } from "../contracts/game-data.js";
import { formatNumber, nameFromId } from "./format.js";
import type { Items } from "./use-character.js";

/** Co ještě chybí, např. „level 20 v Hunting“. */
export function requirementText(requirement: Requirement, items: Items | null): string {
  switch (requirement.type) {
    case "level":
      return `level ${requirement.level} v ${nameFromId(requirement.skill)}`;
    case "toolEquipped":
      return `nasazený nástroj ${items?.[requirement.item]?.name ?? nameFromId(requirement.item)}`;
    case "shopPurchase":
      return `nákup ${nameFromId(requirement.purchase)} v obchodě`;
    case "masteryGuildRank":
      return `hodnost ${nameFromId(requirement.rank)}`;
    case "statistic":
      return requirement.object
        ? `${formatNumber(requirement.value)}× ${items?.[requirement.object]?.name ?? nameFromId(requirement.object)}`
        : nameFromId(requirement.statistic);
    case "anyOf":
      return requirement.options.map((option) => requirementText(option, items)).join(" nebo ");
    case "questComplete":
      return `dokončený quest ${nameFromId(requirement.quest)}`;
    case "questStepActive":
      return `jde jen během questu ${nameFromId(requirement.quest)}, krok ${requirement.step + 1}`;
    case "techniqueLevel":
      return `technika ${nameFromId(requirement.technique)} na ${requirement.level}`;
    case "itemEquipped":
      return `nasazený předmět ${items?.[requirement.item]?.name ?? nameFromId(requirement.item)}`;
    case "unsupported":
      return "podmínka, kterou rádce neumí ověřit";
  }
}
