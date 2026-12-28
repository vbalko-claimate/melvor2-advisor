import type { GameId } from "../contracts/common.js";
import camp from "./scenes/camp.svg";
import fishing from "./scenes/fishing.svg";
import mining from "./scenes/mining.svg";
import smithing from "./scenes/smithing.svg";
import woodcutting from "./scenes/woodcutting.svg";

const SCENES: Record<GameId, string> = {
  "MelvorBase:Fishing": fishing,
  "MelvorBase:Cooking": camp,
  "MelvorBase:Mining": mining,
  "MelvorBase:Smithing": smithing,
  "MelvorBase:Woodcutting": woodcutting,
};

export const sceneFor = (skill: GameId | undefined): string => (skill && SCENES[skill]) ?? camp;
