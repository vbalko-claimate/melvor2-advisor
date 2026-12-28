import type { Diagnostic, GameId, Quantity } from "../contracts/common.js";
import type {
  Bonuses,
  BonusSource,
  CurrencyReward,
  Distraction,
  Enemy,
  EquipmentInfo,
  GameData,
  Guild,
  GuildCondition,
  GuildTask,
  Item,
  Modifier,
  Obstacle,
  Product,
  ProductGroup,
  Recipe,
  RecipeKind,
  Requirement,
  SetBonus,
  StatisticCondition,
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
  { skill: "Astrology", type: "AstrologyConstellation", kind: "astrology" },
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
    const listed = entity.objects(kind === "astrology" ? "Constellations" : "Recipes");
    const allowed = new Set(listed.map((entry) => entry.string("Id")));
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

  const agility = gameId(`${namespace}:Agility`);
  if (config.has(agility)) {
    const obstacles = collect("AgilityObstacle", (source) => ({
      technique: optionalRef(source, "Technique"),
      difficulty: source.number("Difficulty"),
      isTrap: source.isTrue("IsTrap"),
      intervalMs: source.number("BaseInterval"),
    }));
    const paths = collect("AgilityCoursePath", (source) => source);
    const own = new Map<GameId, Recipe>();
    for (const source of objects.objects("AgilityCourse")) {
      const ids = convert("AgilityCourse", source, () => source.strings("Paths").map(gameId));
      for (const id of ids ?? []) {
        const recipe = convert("AgilityCourse", source, () => {
          const path = paths.get(id);
          if (!path) throw new SourceShapeError(`Paths: chybí ${id}`);
          return readCourse(source, path, id, agility, (ids?.length ?? 0) > 1, obstacles);
        });
        if (recipe) own.set(id, recipe);
      }
    }
    recipes.set(agility, own);
  }

  function readDistractions(): Distraction[] {
    const known = collect("ThievingDistraction", (source) => source);
    const byLocation = collect("ThievingLocation", (source, location) =>
      source.strings("AvailableDistractions").flatMap((name) => {
        const id = gameId(name);
        const found = known.get(id);
        return found ? (convertDistraction(found, id, location) ?? []) : [];
      }),
    );
    return [...byLocation.values()].flat();
  }

  function convertDistraction(source: Source, id: GameId, location: GameId): Distraction | null {
    return convert("ThievingDistraction", source, () => ({
      id,
      name: source.string("DisplayName"),
      location,
      requirements: readRequirements(source),
      bonuses: {
        // Zdroj má místo lokace zástupný text.
        modifiers: source.objects("Bonuses").map((entry) => ({
          ...readComponentModifier(entry),
          scope: [{ dimension: "Category", id: location }],
        })),
        unsupportedEffects: 0,
      },
    }));
  }

  function readGuilds(): Map<GameId, Guild> {
    const constellations = collect("AstrologyConstellation", (source) => ({
      major: source.strings("MajorNodes").map(gameId),
      minor: source.strings("MinorNodes").map(gameId),
    }));
    const points = collect("MasteryGuildCategory", (source) => source.number("BasePoints"));
    const tasks = collect("MasteryGuildTask", (source, id) =>
      readGuildTask(source, id, points, constellations),
    );
    const ranks = collect("MasteryGuildRank", (source, id) => ({
      id,
      name: source.string("DisplayName"),
      pointShare: source.number("PointPercentRequired"),
    }));
    const bonuses = collect("MasteryGuildBonus", readGuildBonus);
    const guilds = new Map<GameId, Guild>();
    for (const entity of config.keys()) {
      const source = config.object(entity);
      if (!source.has("MasteryGuildTasks")) continue;
      const pick = <T>(key: string, from: Map<GameId, T>): T[] =>
        source.objects(key).flatMap((entry) => from.get(ref(entry, "Id")) ?? []);
      guilds.set(gameId(entity), {
        tasks: pick("MasteryGuildTasks", tasks),
        ranks: pick("MasteryGuildRanks", ranks).sort((a, b) => a.pointShare - b.pointShare),
        bonuses: pick("MasteryGuildBonuses", bonuses),
      });
    }
    return guilds;
  }

  return {
    sourceFingerprint,
    items: collect("Item", readItem),
    recipes,
    enemies: collect("Enemy", readEnemy),
    setBonuses: [...collect("EquipmentSetBonus", readSetBonus).values()],
    shopPurchases: collect("ShopPurchase", (source, id) =>
      readBonusSource(source, id, source.optional("Provides")?.optional("Bonuses") ?? null),
    ),
    pets: collect("Pet", (source, id) => readBonusSource(source, id, source.optional("Bonuses"))),
    astrologyNodes: collect("AstrologyNode", (source, id) => ({
      ...readBonusSource(source, id, source.optional("Bonuses")),
      name: id.slice(id.indexOf(":") + 1),
    })),
    prayers: collect("Prayer", (source, id) =>
      readBonusSource(source, id, source.optional("Bonuses")),
    ),
    distractions: readDistractions(),
    guilds: readGuilds(),
    diagnostics,
  };
}

function readItem(source: Source, id: GameId): Item {
  const capabilities = source.optional("Capabilities");
  const equipment = capabilities?.optional("MelvorBase:Equipment");
  const weapon = capabilities?.optional("MelvorBase:Weapon") ?? null;
  const tool = capabilities?.optional("MelvorBase:Toolbelt");
  const bait = capabilities?.optional("MelvorBase:FishingBait");
  const food = capabilities?.optional("MelvorBase:Food")?.optional("Bonuses");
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
          consumable: tool.objects("ConsumesOn").length > 0,
        }
      : null,
    bait: bait ? readBonuses(bait.optional("Bonuses")) : null,
    food: food ? readBonuses(food.optional("Modifiers")) : null,
  };
}

function readBonusSource(source: Source, id: GameId, bonuses: Source | null): BonusSource {
  return { id, name: source.string("DisplayName"), bonuses: readBonuses(bonuses) };
}

type ConstellationNodes = Record<"major" | "minor", GameId[]>;

function readGuildTask(
  source: Source,
  id: GameId,
  points: Map<GameId, number>,
  constellations: Map<GameId, ConstellationNodes>,
): GuildTask {
  const condition = source.optional("ConditionGoal");
  return {
    id,
    points: points.get(ref(source, "Category")) ?? 0,
    condition: condition && readGuildCondition(condition, constellations),
  };
}

/** Čeho se statistika týká, podle typu podmínky. */
const STATISTIC_OBJECTS: Record<string, string> = {
  "MelvorBase:AgilityCourseStatistic": "Course",
  "MelvorBase:AstrologyEventStatistic": "Event",
  "MelvorBase:HuntingAnimalSpecies": "Species",
  "MelvorBase:HuntingAnimalStatistic": "Animal",
  "MelvorBase:ItemStatistic": "Item",
  "MelvorBase:RanchingAnimalStatistic": "Animal",
  "MelvorBase:SlayerMasterStatistic": "Master",
};

function readStatistic(sourceType: string, data: Source): StatisticCondition | null {
  const object = STATISTIC_OBJECTS[sourceType];
  if (!object && sourceType !== "MelvorBase:ValueStatistic") return null;
  return {
    type: "statistic",
    statistic: ref(data, "Statistic"),
    object: object ? ref(data, object) : null,
    value: data.number("Value"),
  };
}

function readGuildCondition(
  source: Source,
  constellations: Map<GameId, ConstellationNodes>,
): GuildCondition {
  const sourceType = source.string("Type");
  const data = source.object("Data");
  if (data.isTrue("IsOr")) return { type: "unsupported", sourceType };
  const statistic = readStatistic(sourceType, data);
  if (statistic) return statistic;
  const nodes = (size: keyof ConstellationNodes): GuildCondition => {
    const own = constellations.get(ref(data, "Constellation"));
    if (!own) return { type: "unsupported", sourceType };
    return { type: "astrologyNodes", nodes: own[size], count: data.number("Count") };
  };
  switch (sourceType) {
    case "MelvorBase:AstrologyMajorNodeUnlockCount":
      return nodes("major");
    case "MelvorBase:AstrologyMinorNodeUnlockCount":
      return nodes("minor");
    // Úkoly podle technik zůstávají neznámé: levely technik nejsou ověřené.
    case "MelvorBase:Level":
      return {
        type: "level",
        skill: ref(data.object("Component"), "Entity"),
        level: data.number("Level"),
      };
    case "MelvorBase:PetUnlocked":
      return { type: "pet", skill: ref(data.object("Component"), "Entity") };
    default:
      return { type: "unsupported", sourceType };
  }
}

function readGuildBonus(source: Source): Guild["bonuses"][number] {
  const requirement = readRequirements(source).find(({ type }) => type === "masteryGuildRank");
  if (requirement?.type !== "masteryGuildRank") {
    throw new SourceShapeError("Requirements: očekávám hodnost");
  }
  return {
    rank: requirement.rank,
    name: source.string("DisplayName"),
    bonuses: readBonuses(source.object("Rewards").optional("Bonuses")),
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
  const stepsKey = kind === "thieving" ? "Stages" : "Steps";
  const steps = source.has(stepsKey) ? source.number(stepsKey) : 0;
  return {
    id,
    name: source.string("DisplayName"),
    skill,
    kind,
    category: optionalRef(source, "Category"),
    subcategory: optionalRef(source, "Subcategory"),
    location: optionalRef(source, "Location"),
    baseExperience: source.number("BaseExperience"),
    intervalMs: readInterval(source, kind),
    steps: steps > 0 ? steps : null,
    ingredients: readIngredients(source),
    products: readProducts(source, kind),
    currencyRewards: readRecipeCurrency(source, kind),
    requirements: [
      ...readRequirements(source),
      ...readRequirements(source, "AccessRequirements"),
      ...readAlternatives(source, "SecondaryRequirements"),
      // Kdy hra akci vůbec ukáže, např. jen během questu.
      ...readRequirements(source, "DisplayRequirements"),
    ],
    nodeHealth: kind === "woodcutting" ? source.number("BaseMaxHealth") : null,
    difficulty: readDifficulty(source, kind),
    obstacles: [],
  };
}

function readDifficulty(source: Source, kind: RecipeKind): number | null {
  if (kind === "cooking") return source.number("Difficulty");
  return kind === "thieving" ? source.number("Perception") : null;
}

/** Trať může mít víc tras a hráč si vybírá, každá je proto samostatná akce. */
function readCourse(
  course: Source,
  path: Source,
  id: GameId,
  skill: GameId,
  named: boolean,
  known: ReadonlyMap<GameId, Obstacle & { intervalMs: number }>,
): Recipe {
  const own = path.strings("Obstacles").map((obstacle) => {
    const found = known.get(gameId(obstacle));
    if (!found) throw new SourceShapeError(`Obstacles: chybí ${obstacle}`);
    return found;
  });
  const interval = own.reduce((sum, { intervalMs }) => sum + intervalMs, 0);
  const name = course.string("DisplayName");
  const cost = course.optional("EntryCost");
  return {
    id,
    name: named ? `${name} – ${path.string("DisplayName")}` : name,
    skill,
    kind: "agility",
    category: null,
    subcategory: optionalRef(course, "Subcategory"),
    location: optionalRef(course, "Location"),
    baseExperience: path.number("BaseExperience"),
    intervalMs: { min: interval, max: interval },
    steps: own.length,
    ingredients: cost ? readQuantities(cost) : [],
    // Odměna může padnout za každou překážku.
    products: path.objects("RandomObstacleProducts").map((entry) => {
      const product = chanceProduct(entry, "completion");
      return {
        ...product,
        minQuantity: product.minQuantity * own.length,
        maxQuantity: product.maxQuantity * own.length,
      };
    }),
    currencyRewards: [],
    requirements: [...readRequirements(course), ...readRequirements(course, "DisplayRequirements")],
    nodeHealth: null,
    difficulty: null,
    obstacles: own.map(({ technique, difficulty, isTrap }) => ({ technique, difficulty, isTrap })),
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
  return ingredients ? readQuantities(ingredients) : [];
}

function readQuantities(source: Source): Quantity[] {
  return [
    ...source.objects("Items").map((entry) => quantity(entry, "Item")),
    ...source.objects("Currencies").map((entry) => quantity(entry, "Currency")),
  ];
}

function readProducts(source: Source, kind: RecipeKind): Product[] {
  switch (kind) {
    case "woodcutting":
      return [
        fixedProduct(source.object("Product"), 1, "completion", "main"),
        ...source.objects("RandomProductsPerCut").map((p) => chanceProduct(p, "completion")),
        ...source.objects("RandomProductsPerHit").map((p) => chanceProduct(p, "hit")),
      ];
    case "mining":
      return [
        fixedProduct(source.object("Product"), source.number("BaseProductChance"), "hit", "main"),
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
        group: "junk",
      };
      return [
        ...dropTable(source.objects("RandomProducts"), fishChance, "main"),
        ...(fishChance < 1 ? [junk] : []),
        ...source.objects("SpecialProducts").map((p) => chanceProduct(p, "completion", "special")),
      ];
    }
    case "thieving":
      return [
        ...dropTable(
          source.objects("CommonDropTable"),
          source.number("BaseCommonLootChance"),
          "common",
        ),
        ...dropTable(source.objects("RareDropTable"), source.number("BaseRareLootChance"), "rare"),
        ...dropTable(source.objects("CompletionDropTable"), 1),
      ];
    default:
      return source.objects("Products").map((p) => chanceProduct(p, "completion", "main"));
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
    name: source.string("DisplayName"),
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

/** Celý seznam platí, jen když se možnosti shodnou, význam `IsOr` ověřený není. */
function readAlternatives(source: Source, key: string): Requirement[] {
  const options = source.objects(key).map((entry) => readRequirement(entry, true));
  return options.length > 0 ? [{ type: "anyOf", options }] : [];
}

function readRequirements(source: Source, key = "Requirements"): Requirement[] {
  return source.objects(key).map((entry) => readRequirement(entry));
}

function readRequirement(entry: Source, ignoreOr = false): Requirement {
  const sourceType = entry.string("Type");
  const data = entry.object("Data");
  const entity = () => ref(data.object("Component"), "Entity");
  if (data.isTrue("IsOr") && !ignoreOr) return { type: "unsupported", sourceType };
  const statistic = readStatistic(sourceType, data);
  if (statistic) return statistic;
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
          perLevelOf: readLevelScaling(entry),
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
    perLevelOf: readLevelScaling(source),
    unsupportedCondition,
  };
}

function hasCondition(source: Source): boolean {
  const unknownScaling = source.has("Scaling") && !readLevelScaling(source);
  return source.has("Condition") || unknownScaling || source.has("FromContext");
}

function readLevelScaling(source: Source): GameId | null {
  const scaling = source.optional("Scaling");
  if (scaling?.string("Type") !== "MelvorBase:Level") return null;
  return ref(scaling.object("Data").object("Experience"), "Entity");
}

function dropTable(entries: Source[], chance: number, group?: ProductGroup): Product[] {
  const total = entries.reduce((sum, entry) => sum + entry.number("Weight"), 0);
  if (total <= 0) return [];
  return entries.map((entry) =>
    rangeProduct(entry, (chance * entry.number("Weight")) / total, group),
  );
}

function rangeProduct(source: Source, chance: number, group: ProductGroup = "random"): Product {
  return {
    item: ref(source, "Item"),
    minQuantity: source.number("MinQuantity"),
    maxQuantity: source.number("MaxQuantity"),
    chance,
    trigger: "completion",
    group,
  };
}

function chanceProduct(
  source: Source,
  trigger: Product["trigger"],
  group: ProductGroup = "random",
): Product {
  return fixedProduct(source, Math.min(1, source.number("Chance")), trigger, group);
}

function fixedProduct(
  source: Source,
  chance: number,
  trigger: Product["trigger"],
  group: ProductGroup,
): Product {
  const { id, quantity: amount } = quantity(source, "Item");
  return { item: id, minQuantity: amount, maxQuantity: amount, chance, trigger, group };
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
