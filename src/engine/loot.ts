import type { GameId } from "../contracts/common.js";
import type { Product, Recipe } from "../contracts/game-data.js";
import type { RecipeBonuses } from "./bonuses.js";
import { clamp } from "./numbers.js";
import type { Pace } from "./pace.js";

type PriceOf = (id: GameId) => number;

/** Průměrná prodejní hodnota kořisti za jedno povedené dokončení, bez šance na dvojnásobek. */
export function lootValue(
  recipe: Recipe,
  bonuses: RecipeBonuses,
  pace: Pace,
  priceOf: PriceOf,
): number {
  let value = 0;
  for (const { product, quantity } of averageProducts(recipe, bonuses, pace)) {
    let price = priceOf(product.item);
    if (product.group === "junk") price *= bonuses.sum("JunkToGP") || 1;
    value += price * quantity;
  }
  for (const { currency, minQuantity, maxQuantity, chance } of recipe.currencyRewards) {
    const reward = 1 + bonuses.sum("PercentCurrencyReward", { Currency: currency });
    const lootChance = clamp(chance * (1 + bonuses.sum("PercentCurrencyLootChance")));
    value += priceOf(currency) * ((minQuantity + maxQuantity) / 2) * reward * lootChance;
  }
  return value;
}

/** Průměrný počet kusů za jedno povedené dokončení. */
export function averageProducts(recipe: Recipe, bonuses: RecipeBonuses, pace: Pace) {
  return adjustFishing(recipe, bonuses).map((product) => {
    const { chance, quantity } = adjust(product, recipe, bonuses, pace);
    // Hlavní produkt těžby padá za rozbitý kámen, ne za každý úder.
    const perHit = product.trigger === "hit" && product.group !== "main";
    return { product, quantity: quantity * chance * (perHit ? pace.hitsPerCompletion : 1) };
  });
}

function adjust(product: Product, { kind, hunt }: Recipe, bonuses: RecipeBonuses, pace: Pace) {
  const subject = { Item: product.item };
  let { chance } = product;
  let quantity = (product.minQuantity + product.maxQuantity) / 2;
  if (product.group === "main") {
    quantity += bonuses.sum("FlatProductQuantity", subject);
    quantity *= 1 + bonuses.sum("PercentProductQuantity", subject);
    if (kind === "mining") {
      chance = 1;
      // Roztříštěný kámen dá trojnásobek.
      quantity *= 1 + 2 * clamp(bonuses.sum("ShatterChance"));
    }
    if (kind === "hunting") {
      // Hra množství násobí velikostí kusu a ořízne na celé, tedy v průměru o půl.
      const sized = Math.max(1, Math.floor(quantity)) * (pace.experienceFactor ?? 1);
      const base = Math.max(1, sized - 0.5);
      quantity = base * (1 + rareSpeciesChance(hunt, bonuses));
    }
    if (kind === "firemaking") {
      chance += bonuses.sum("FlatProductChance");
      chance *= 1 + bonuses.sum("IncreasedProductChance", subject);
    }
  } else if (product.group === "survey") {
    // Za jeden lov nejvýš jednou.
    chance = 1 - (1 - chance) ** (pace.surveysPerCompletion ?? 1);
  } else if (product.group === "species") {
    // Šance v datech už obsahuje základní šanci na vzácný druh.
    chance *= rareSpeciesChance(hunt, bonuses) / (hunt?.rareChance || 1);
  } else if (product.group === "common") {
    chance *= 1 + bonuses.sum("PercentCommonLootChance");
  } else if (product.group === "rare") {
    chance *= 1 + bonuses.sum("PercentRareLootChance");
  } else if (product.group === "special") {
    chance *= 1 + bonuses.sum("IncreasedSpecialProductChance");
  } else if (product.trigger === "hit") {
    chance += bonuses.sum("FlatOnHitItemChance", subject);
    chance *= 1 + bonuses.sum("PercentOnHitItemChance", subject);
    quantity += bonuses.sum("FlatOnHitItemQuantity", subject);
  } else if (kind === "woodcutting") {
    chance += bonuses.sum("FlatOnCutItemChance");
    quantity += bonuses.sum("FlatOnCutItemQuantity");
  }
  return { chance: clamp(chance), quantity };
}

function rareSpeciesChance(hunt: Recipe["hunt"], bonuses: RecipeBonuses): number {
  const base = hunt?.rareChance ?? 0;
  const increased = 1 + bonuses.sum("IncreasedRareSpeciesChance");
  return clamp(base * increased + bonuses.sum("FlatRareSpeciesChance"));
}

/** Vyšší šance na rybu ubere odpad a rozdělí se mezi ryby podle jejich vah. */
function adjustFishing({ kind, products }: Recipe, bonuses: RecipeBonuses): Product[] {
  if (kind !== "fishing") return products;
  const total = products
    .filter(({ group }) => group === "main")
    .reduce((sum, { chance }) => sum + chance, 0);
  if (total === 0) return products;
  const raised = clamp(total + bonuses.sum("FlatFishChance"));
  return products.map((product) => {
    if (product.group === "main") return { ...product, chance: (product.chance * raised) / total };
    return product.group === "junk" ? { ...product, chance: 1 - raised } : product;
  });
}
