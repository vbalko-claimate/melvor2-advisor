import { useState } from "react";

/**
 * Save, pro který se má počítat. Hra ukládá častěji, než dlouhý výpočet doběhne,
 * takže novější save počká, dokud stránka neohlásí konec toho předchozího.
 */
export function useTurn(savedAt: string): [string, (turn: string) => void] {
  const [turn, setTurn] = useState(savedAt);
  const [finished, setFinished] = useState<string | null>(null);
  if (turn !== savedAt && finished === turn) setTurn(savedAt);
  return [turn, setFinished];
}
