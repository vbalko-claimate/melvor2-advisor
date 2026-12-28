import type { GameId } from "../contracts/common.js";
import type { GameData, Requirement } from "../contracts/game-data.js";
import type { GameState } from "../contracts/game-state.js";
import { plainName } from "./names.js";
import { checkRequirements } from "./requirements.js";

export const ASTROLOGY: GameId = "MelvorBase:Astrology";

interface NodeInfo {
  /** Označení v souhvězdí, např. A3. */
  node: string;
  requirements: Requirement[];
}

export interface ConstellationNodes {
  name: string;
  /** Kolik bodů hráč ještě neutratil. */
  points: number;
  /** Neodemčené uzly, na které hráč splňuje všechno. */
  open: NodeInfo[];
  locked: NodeInfo[];
  /** Další bod už v souhvězdí nepřibude. */
  isComplete: boolean;
}

/** Body a uzly v souhvězdích, která už hráč zkoumá. */
export function constellationNodes(state: GameState, data: GameData): ConstellationNodes[] {
  return state.constellations.flatMap(({ id, knowledge }) => {
    const constellation = data.constellations.get(id);
    if (!constellation || knowledge <= 0) return [];
    const { name, minorNodes, unlockKnowledge } = constellation;
    const remaining = minorNodes.filter((node) => !state.astrologyNodes.includes(node));
    const earned = unlockKnowledge.filter((needed) => needed <= knowledge).length;
    const open: NodeInfo[] = [];
    const locked: NodeInfo[] = [];
    for (const node of remaining) {
      const requirements = data.astrologyNodes.get(node)?.requirements ?? [];
      const isOpen = checkRequirements(requirements, state, data).every(
        ({ status }) => status === "met",
      );
      (isOpen ? open : locked).push({
        node: plainName(node).replace(name, "").trim(),
        requirements,
      });
    }
    return [
      {
        name,
        points: Math.max(0, earned - (minorNodes.length - remaining.length)),
        open,
        locked,
        isComplete: earned >= unlockKnowledge.length,
      },
    ];
  });
}
