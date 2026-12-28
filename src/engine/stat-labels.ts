const LABELS: Record<string, string> = {
  AdditionalProductQuantityChance: "šance na produkt navíc",
  DoubleDamageChance: "šance na dvojité poškození",
  DoublingChance: "šance na dvojnásobek kořisti",
  FlatInterval: "délka akce",
  FlatMaxHealth: "zdraví stromu",
  FlatMaxInterval: "nejdelší čekání",
  FlatOnCutItemChance: "předmět navíc za pokácení",
  FlatOnHitItemChance: "předmět navíc za úder",
  FlatOnHitItemQuantity: "množství předmětu za úder",
  FlatProductQuantity: "množství produktu",
  IncreasedSpecialProductChance: "šance na zvláštní úlovek",
  InstantCutChance: "šance na okamžité pokácení",
  JunkToGP: "zpeněžení odpadu",
  PercentIncreaseRockBreakChance: "šance na rozbití kamene",
  PercentInterval: "délka akce",
  PercentMaxHealth: "zdraví stromu",
  PercentMaxInterval: "nejdelší čekání",
  PercentMinInterval: "nejkratší čekání",
  PercentOnHitItemChance: "předmět navíc za úder",
  PercentXPGained: "XP",
  PreservationChance: "šance na zachování návnady",
  ShatterChance: "šance na roztříštění kamene",
  WeakSpotChance: "šance na slabé místo",
};

/** Český popis statu. Neznámý stat ukáže pod jeho názvem ze hry. */
export const statLabel = (stat: string): string => LABELS[stat] ?? stat;
