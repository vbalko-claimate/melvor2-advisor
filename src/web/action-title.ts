import type { ActionAdvice } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import { nameFromId } from "./format.js";

const VERBS: Record<GameId, string> = {
  "MelvorBase:Agility": "Běhej",
  "MelvorBase:Astrology": "Studuj",
  "MelvorBase:Beastcrafting": "Vyráběj",
  "MelvorBase:Cooking": "Vař",
  "MelvorBase:Crafting": "Vyráběj",
  "MelvorBase:Firemaking": "Pal",
  "MelvorBase:Fishing": "Rybař na místě",
  "MelvorBase:Fletching": "Vyráběj",
  "MelvorBase:Hunting": "Chytej",
  "MelvorBase:Mining": "Těž",
  "MelvorBase:Runecrafting": "Vyráběj",
  "MelvorBase:Smithing": "Kovej",
  "MelvorBase:Thieving": "Okrádej",
  "MelvorBase:Woodcutting": "Kácej",
};

/** Akce jako rada, např. „Těž Gold Ore“. */
export const actionTitle = ({ skill, name }: ActionAdvice): string =>
  `${VERBS[skill] ?? nameFromId(skill)} ${name}`;
