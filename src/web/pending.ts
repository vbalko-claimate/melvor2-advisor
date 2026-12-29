import { useSyncExternalStore } from "react";

let running = 0;
const listeners = new Set<() => void>();

function change(by: number): void {
  running += by;
  for (const listener of listeners) listener();
}

/** Dokud práce neskončí, ukazuje stránka, že počítá. */
export async function track<T>(work: Promise<T>): Promise<T> {
  change(1);
  try {
    return await work;
  } finally {
    change(-1);
  }
}

export const isWorking = (): boolean => running > 0;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useIsWorking = (): boolean => useSyncExternalStore(subscribe, isWorking);
