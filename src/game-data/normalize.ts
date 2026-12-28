import type { Diagnostic, GameId, Quantity } from "../contracts/common.js";
import type {
  Bonuses,
  CurrencyReward,
  Enemy,
  EquipmentInfo,
  GameData,
  Item,
  Modifier,
  Product,
  Recipe,
  RecipeKind,
  Requirement,
  SetBonus,
} from "../contracts/game-data.js";
import { Source, SourceShapeError } from "./source.js";

/** Podporované skilly a typ objektu, ve kterém mají recepty. */
const SKILLS: readonly { skill: string; type: string; kind: RecipeKind }[] = [
  { skill: "Woodcutting", type: "WoodcuttingRecipe", kind: "woodcutting" },
  { skill: "Mining", type: "MiningRecipe", kind: "mining" },
  { skill: "Fishing", type: "FishingRecipe", kind: "fishing" },
  { skill: "Smithing", type: "ArtisanRecipe", kind: "artisan" },
  { skill: "Fletching", type: "ArtisanRecipe", kind: "artisan" },
  { skill: "Crafting", type: "ArtisanRecipe", kind: "artisan" },
  { skill: "Runecrafting", type: "ArtisanRecipe", kind: "artisan" },
  { skill: "Beastcrafting", type: "ArtisanRecipe", kind: "artisan" },
  { skill: "Cooking", type: "CookingRecipe", kind: "cooking" },
  { skill: "Herblore", type: "HerbloreRecipe", kind: "herblore" },
  { skill: "Firemaking", type: "FiremakingRecipe", kind: "firemaking" },
  { skill: "Thieving", type: "ThievingRecipe", kind: "thieving" },
];

const HERBLORE_PHASES = [
  "BasePreparingInterval",
  "BaseHeatingInterval",
  "BaseStirringInterval",
  "BaseBottlingInterval",
];

/** Převede zdrojový JSON na `GameData`. Vadný objekt vynechá a ohlásí. */
export function normalizeGameData(json: unknown, sourceFingerprint: string): GameData {
  const root = new Source(json);
  const namespace = root.string("Namespace");
  const objects = root.object("Objects");
  const config = root.object("EntityConfig");
  const diagnostics: Diagnostic[] = [];

  function convert<T>(type: string, source: Source, read: (id: GameId) => T): T | null {
    let id = "?";
    try {
      id = source.string("Id");
      return read(gameId(`${namespace}:${id}`));
    } catch (error) {
      if (!(error instanceof SourceShapeError)) throw error;
      const { message } = error;
      const path = `${type}/${id}`;
      diagnostics.push({ severity: "warning", code: "INVALID_GAME_OBJECT", path, message });
      return null;
    }
  }

  function collect<T>(type: string, read: (source: Source, id: GameId) => T): Map<GameId, T> {
    const result = new Map<GameId, T>();
    for (const source of objects.objects(type)) {
      const value = convert(type, source, (id) => ({ id, content: read(source, id) }));
      if (value) result.set(value.id, value.content);
    }
    return result;
  }

  const recipes = new Map<GameId, ReadonlyMap<GameId, Recipe>>();
  for (const { skill: name, type, kind } of SKILLS) {
    const skill = gameId(`${namespace}:${name}`);
    const entity = config.optional(skill);
    if (!entity) continue;
    const allowed = new Set(entity.objects("Recipes").map((entry) => entry.string("Id")));
    const own = new Map<GameId, Recipe>();
    for (const source of objects.objects(type)) {
      if (!allowed.has(`${namespace}:${source.string("Id")}`)) continue;
      const recipe = convert(type, source, (id) => readRecipe(source, id, skill, kind));
      if (!recipe) continue;
      own.set(recipe.id, recipe);
      if (source.objects("Products").some((product) => product.number("Chance") > 1)) {
        diagnostics.push({
          severity: "info",
          code: "INVALID_GAME_OBJECT",
          path: `${type}/${source.string("Id")}`,
          message: "Šance na produkt je větší než 1, počítám s 1.",
        });
      }
    }
    recipes.set(skill, own);
  }

  return {
    sourceFingerprint,
    items: collect("Item", readItem),
    recipes,
    enemies: collect("Enemy", readEnemy),
    setBonuses: [...collect("EquipmentSetBonus", readSetBonus).values()],
    diagnostics,
  };
}

function readItem(source: Source, id: GameId): Item {
  const capabilities = source.optional("Capabilities");
  const equipment = capabilities?.optional("MelvorBase:Equipment");
  const weapon = capabilities?.optional("MelvorBase:Weapon") ?? null;
  const tool = capabilities?.optional("MelvorBase:Toolbelt");
  const price = source.optional("SellsFor");
  return {
    id,
    name: source.object("DisplayName").string("Singular"),
    sellsFor: price && quantity(price, "Currency"),
    equipment: equipment ? readEquipment(equipment, weapon) : null,
    tool: tool
      ? {
          type: ref(tool, "FitsInSlot"),
          requirements: readRequirements(tool),
          bonuses: readBonuses(tool.optional("Bonuses")),
        }
      : null,
  };
}

function readEquipment(source: Source, weapon: Source | null): EquipmentInfo {
  return {
    type: ref(source, "Type"),
    occupiesSlots: source.strings("OccupiesSlots").map(gameId),
    requirements: readRequirements(source),
    stats: readStats(source),
    bonuses: readBonuses(source.optional("Bonuses")),
    weaponType: weapon && optionalRef(weapon, "Type"),
    ammoType: optionalRef(source, "AmmoType"),
    requiredAmmoType: weapon && optionalRef(weapon, "RequiredAmmoType"),
  };
}

function readRecipe(source: Source, id: GameId, skill: GameId, kind: RecipeKind): Recipe {
  const steps = source.has("Steps") ? source.number("Steps") : 0;
  return {
    id,
    name: source.string("DisplayName"),
    skill,
    kind,
    baseExperience: source.number("BaseExperience"),
    intervalMs: readInterval(source, kind),
    steps: steps > 0 ? steps : null,
    ingredients: readIngredients(source),
    products: readProducts(source, kind),
    currencyRewards: readRecipeCurrency(source, kind),
    requirements: [...readRequirements(source), ...readRequirements(source, "AccessRequirements")],
    nodeHealth: kind === "woodcutting" ? source.number("BaseMaxHealth") : null,
  };
}

function readInterval(source: Source, kind: RecipeKind): Recipe["intervalMs"] {
  if (kind === "fishing") {
    return { min: source.number("BaseMinInterval"), max: source.number("BaseMaxInterval") };
  }
  const interval =
    kind === "herblore"
      ? HERBLORE_PHASES.reduce((sum, phase) => sum + source.number(phase), 0)
      : source.number("BaseInterval");
  return { min: interval, max: interval };
}

function readIngredients(source: Source): Quantity[] {
  const ingredients = source.optional("Ingredients");
  if (!ingredients) return [];
  return [
    ...ingredients.objects("Items").map((entry) => quantity(entry, "Item")),
    ...ingredients.objects("Currencies").map((entry) => quantity(entry, "Currency")),
  ];
}

function readProducts(source: Source, kind: RecipeKind): Product[] {
  switch (kind) {
    case "woodcutting":
      return [
        fixedProduct(source.object("Product"), 1, "completion"),
        ...source.objects("RandomProductsPerCut").map((p) => chanceProduct(p, "completion")),
        ...source.objects("RandomProductsPerHit").map((p) => chanceProduct(p, "hit")),
      ];
    case "mining":
      return [
        fixedProduct(source.object("Product"), source.number("BaseProductChance"), "hit"),
        ...source.objects("RandomProductsPerHit").map((p) => chanceProduct(p, "hit")),
      ];
    case "fishing": {
      const fishChance = source.number("FishChance");
      const junk: Product = {
        item: ref(source, "JunkItem"),
        minQuantity: 1,
        maxQuantity: 1,
        chance: 1 - fishChance,
        trigger: "completion",
      };
      return [
        ...dropTable(source.objects("RandomProducts"), fishChance),
        ...(fishChance < 1 ? [junk] : []),
        ...source.objects("SpecialProducts").map((p) => chanceProduct(p, "completion")),
      ];
    }
    case "thieving":
      return [
        ...dropTable(source.objects("CommonDropTable"), source.number("BaseCommonLootChance")),
        ...dropTable(source.objects("RareDropTable"), source.number("BaseRareLootChance")),
        ...dropTable(source.objects("CompletionDropTable"), 1),
      ];
    default:
      return source.objects("Products").map((p) => chanceProduct(p, "completion"));
  }
}

function readRecipeCurrency(source: Source, kind: RecipeKind): CurrencyReward[] {
  const reward = source.optional("CurrencyReward");
  if (!reward) return [];
  if (kind === "thieving") return [currencyRange(reward, source.number("BaseCurrencyLootChance"))];
  const { id, quantity: amount } = quantity(reward, "Currency");
  return [{ currency: id, minQuantity: amount, maxQuantity: amount, chance: 1 }];
}

function readEnemy(source: Source, id: GameId): Enemy {
  const drops = source.object("Drops");
  return {
    id,
    name: source.string("DisplayName"),
    levels: source
      .objects("Levels")
      .map((e) => ({ id: ref(e, "Key"), quantity: e.number("Value") })),
    stats: readStats(source),
    damageType: ref(source, "DamageType"),
    element: ref(source, "Element"),
    requirements: readRequirements(source),
    drops: [
      ...drops.objects("FixedItems").map((entry) => rangeProduct(entry, 1)),
      ...drops
        .objects("ItemTables")
        .flatMap((table) => dropTable(table.objects("Table"), table.number("Chance"))),
    ],
    currencyRewards: drops.objects("FixedCurrencies").map((entry) => currencyRange(entry, 1)),
  };
}

function readSetBonus(source: Source, id: GameId): SetBonus {
  return {
    id,
    items: source.strings("Items").map(gameId),
    tiers: source.objects("Bonuses").map((tier) => ({
      itemCount: tier.number("ItemCount"),
      bonuses: readBonuses(tier.optional("Modifiers")),
    })),
  };
}

function readStats(source: Source): Quantity[] {
  const stats = source.optional("Stats");
  if (!stats) return [];
  return stats.objects("Stats").map((e) => ({ id: ref(e, "Stat"), quantity: e.number("Value") }));
}

function readRequirements(source: Source, key = "Requirements"): Requirement[] {
  return source.objects(key).map((entry) => {
    const sourceType = entry.string("Type");
    const data = entry.object("Data");
    const entity = () => ref(data.object("Component"), "Entity");
    if (data.isTrue("IsOr")) return { type: "unsupported", sourceType };
    switch (sourceType) {
      case "MelvorBase:Level":
        return { type: "level", skill: entity(), level: data.number("Level") };
      case "MelvorBase:ShopPurchase":
        return {
          type: "shopPurchase",
          purchase: ref(data, "ShopPurchase"),
          amount: data.number("Amount"),
        };
      case "MelvorBase:MasteryGuildRank":
        return { type: "masteryGuildRank", skill: entity(), rank: ref(data, "Rank") };
      case "MelvorBase:ToolbeltItemEquipped":
        return { type: "toolEquipped", skill: entity(), item: ref(data, "Item") };
      default:
        return { type: "unsupported", sourceType };
    }
  });
}

function readBonuses(source: Source | null): Bonuses {
  if (!source) return { modifiers: [], unsupportedEffects: 0 };
  return {
    modifiers: [
      ...source.objects("Global").map(
        (entry): Modifier => ({
          stat: { type: null, name: entry.string("StatGroup") },
          value: entry.number("Value"),
          target: null,
          scope: [],
          unsupportedCondition: hasCondition(entry),
        }),
      ),
      ...source.objects("Component").map(readComponentModifier),
    ],
    unsupportedEffects: source.length("CombatEffect"),
  };
}

function readComponentModifier(source: Source): Modifier {
  const stat = source.object("Stat");
  const context = source.optional("LocalContext");
  const component = context?.optional("Component");
  const scope: Modifier["scope"] = [];
  let unsupportedCondition = hasCondition(source);
  for (const dimension of context?.keys() ?? []) {
    if (dimension === "Component" || !context?.has(dimension)) continue;
    const id = context.idOrNull(dimension);
    if (id) scope.push({ dimension, id: gameId(id) });
    else unsupportedCondition = true; // Složitější kontext se nesmí tiše ztratit.
  }
  return {
    stat: { type: ref(stat, "StatsType"), name: stat.string("Name") },
    value: source.number("Value"),
    target: component
      ? { entity: ref(component, "Entity"), component: component.string("Component") }
      : null,
    scope,
    unsupportedCondition,
  };
}

function hasCondition(source: Source): boolean {
  return source.has("Condition") || source.has("Scaling") || source.has("FromContext");
}

function dropTable(entries: Source[], chance: number): Product[] {
  const total = entries.reduce((sum, entry) => sum + entry.number("Weight"), 0);
  if (total <= 0) return [];
  return entries.map((entry) => rangeProduct(entry, (chance * entry.number("Weight")) / total));
}

function rangeProduct(source: Source, chance: number): Product {
  return {
    item: ref(source, "Item"),
    minQuantity: source.number("MinQuantity"),
    maxQuantity: source.number("MaxQuantity"),
    chance,
    trigger: "completion",
  };
}

function chanceProduct(source: Source, trigger: Product["trigger"]): Product {
  return fixedProduct(source, Math.min(1, source.number("Chance")), trigger);
}

function fixedProduct(source: Source, chance: number, trigger: Product["trigger"]): Product {
  const { id, quantity: amount } = quantity(source, "Item");
  return { item: id, minQuantity: amount, maxQuantity: amount, chance, trigger };
}

function currencyRange(source: Source, chance: number): CurrencyReward {
  return {
    currency: ref(source, "Currency"),
    minQuantity: source.number("MinQuantity"),
    maxQuantity: source.number("MaxQuantity"),
    chance,
  };
}

function quantity(source: Source, idKey: string): Quantity {
  return { id: ref(source, idKey), quantity: source.number("Quantity") };
}

function ref(source: Source, key: string): GameId {
  return gameId(source.string(key));
}

function optionalRef(source: Source, key: string): GameId | null {
  return source.has(key) ? ref(source, key) : null;
}

function gameId(value: string): GameId {
  if (!isGameId(value)) throw new SourceShapeError("Neplatné ID herního objektu.");
  return value;
}

function isGameId(value: string): value is GameId {
  return /^\w+:\w+$/.test(value);
}
