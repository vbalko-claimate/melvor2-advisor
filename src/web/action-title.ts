import type { ActionAdvice } from "../contracts/advice.js";
import type { GameId } from "../contracts/common.js";
import { nameFromId } from "./format.js";

const VERBS: Record<GameId, string> = {
  "MelvorBase:Beastcrafting": "Vyráběj",
  "MelvorBase:Cooking": "Vař",
  "MelvorBase:Crafting": "Vyráběj",
  "MelvorBase:Fishing": "Rybař na místě",
  "MelvorBase:Fletching": "Vyráběj",
  "MelvorBase:Mining": "Těž",
  "MelvorBase:Runecrafting": "Vyráběj",
  "MelvorBase:Smithing": "Kovej",
  "MelvorBase:Woodcutting": "Kácej",
};

/** Akce jako rada, např. „Těž Gold Ore“. */
export const actionTitle = ({ skill, name }: ActionAdvice): string =>
  `${VERBS[skill] ?? nameFromId(skill)} ${name}`;
