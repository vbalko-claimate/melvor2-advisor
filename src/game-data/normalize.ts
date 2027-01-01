import type { Diagnostic, GameId, Quantity } from "../contracts/common.js";
import type {
  Attack,
  AttackChance,
  AttackDamage,
  AttackStance,
  Bonuses,
  BonusSource,
  CombatArea,
  CombatEffect,
  CombatRules,
  CombatStyleRules,
  Crop,
  CurrencyReward,
  DamageRatings,
  Distraction,
  Dungeon,
  EffectAmount,
  EffectUse,
  Enemy,
  EquipmentInfo,
  FarmingRules,
  FightCondition,
  FightUse,
  GameData,
  Guild,
  GuildCondition,
  GuildTask,
  Hunt,
  Item,
  ItemOffer,
  ItemOrigin,
  LevelRatio,
  Matchup,
  Modifier,
  Obstacle,
  Place,
  Prayer,
  Product,
  ProductGroup,
  Quest,
  QuestGoal,
  RanchAnimal,
  RanchingRules,
  Recipe,
  RecipeKind,
  Requirement,
  SetBonus,
  Spell,
  StatisticCondition,
  TriggeredEffect,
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
  { skill: "Hunting", type: "HuntingAnimal", kind: "hunting" },
];

/** Zástup ve zdrojových datech za konkrétní zvíře nebo záhon. */
const PLACEHOLDER = "Placeholder:Placeholder";

/** Kde má skill seznam svých akcí, když ne v `Recipes`. */
const RECIPE_LISTS: Partial<Record<RecipeKind, string>> = {
  astrology: "Constellations",
  hunting: "Animals",
};

/** Kolik lahviček dá jeden uvařený kotlík. */
const BOTTLES_PER_BREW = 10;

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

  let huntingLocations: Map<GameId, { surveyMs: number; requirements: Requirement[] }> | undefined;
  let species: Map<GameId, Source> | undefined;
  const recipes = new Map<GameId, ReadonlyMap<GameId, Recipe>>();
  for (const { skill: name, type, kind } of SKILLS) {
    const skill = gameId(`${namespace}:${name}`);
    const entity = config.optional(skill);
    if (!entity) continue;
    const listed = entity.objects(RECIPE_LISTS[kind] ?? "Recipes");
    const allowed = new Set(listed.map((entry) => entry.string("Id")));
    const own = new Map<GameId, Recipe>();
    const readOwn = kind === "hunting" ? readAnimal : readRecipe;
    for (const source of objects.objects(type)) {
      if (!allowed.has(`${namespace}:${source.string("Id")}`)) continue;
      const recipe = convert(type, source, (id) => readOwn(source, id, skill, kind));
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

  function readAnimal(source: Source, id: GameId, skill: GameId): Recipe {
    huntingLocations ??= collect("HuntingLocation", (location) => ({
      surveyMs: location.number("BaseSurveyInterval"),
      requirements: [
        ...readRequirements(location),
        ...readRequirements(location, "DisplayRequirements"),
      ],
    }));
    const place = huntingLocations.get(ref(source, "Location"));
    if (!place) throw new SourceShapeError("Location: neznámá lokace");
    species ??= collect("HuntingAnimalSpecies", (entry) => entry);
    const recipe = readRecipe(source, id, skill, "hunting");
    return {
      ...recipe,
      hunt: readHunt(source, place.surveyMs),
      products: [...recipe.products, ...readSpeciesProducts(source, species)],
      requirements: [...recipe.requirements, ...place.requirements],
    };
  }

  function readFarming(): FarmingRules {
    const skill = gameId(`${namespace}:Farming`);
    const categories = collect("FarmingCategory", (source, id) => ({
      id,
      name: source.string("DisplayName"),
      watering: source.isTrue("CanWater") ? readTemplate(source, "WateringModifierTemplate") : [],
    }));
    const categorySources = collect("FarmingCategory", (source) => source);
    return {
      categories,
      plots: collect("FarmingPlot", (source, id) => ({
        ...readPlace(source, id),
        category: ref(source, "Category"),
      })),
      crops: collect("FarmingRecipe", (source, id): Crop => {
        const category = categorySources.get(ref(source, "Category"));
        if (!category) throw new SourceShapeError("Category: neznámá kategorie");
        const loss = (name: string, attracts: string) => {
          const applies = source.has(attracts) ? source : category;
          if (!applies.isTrue(attracts)) return 0;
          return source.number(name) + category.number(name);
        };
        return {
          recipe: readRecipe(source, id, skill, "farming"),
          regrows: source.number("Regrows"),
          regrowMs: source.number("RegrowInterval"),
          disease: loss("DiseaseValueAdjuster", "AttractsDisease"),
          pests: loss("PestValueAdjuster", "AttractsPests"),
        };
      }),
    };
  }

  function readPlace(source: Source, id: GameId): Place {
    const price = source.optional("Costs");
    return {
      id,
      name: source.string("DisplayName"),
      price: price ? readQuantities(price) : [],
      requirements: [
        ...readRequirements(source),
        ...readRequirements(source, "DisplayRequirements"),
      ],
    };
  }

  function readRanching(): RanchingRules {
    const skill = gameId(`${namespace}:Ranching`);
    return {
      animals: collect("RanchingAnimal", (source, id): RanchAnimal => {
        const price = source.optional("PurchaseCosts");
        return {
          recipe: readRecipe(source, id, skill, "ranching"),
          child: ref(source, "BaseVariant"),
          matureMs: source.number("BaseVariantInterval"),
          lifespanMs: source.number("LifespanInterval"),
          price: price ? readQuantities(price) : [],
        };
      }),
      variants: collect("RanchingAnimalVariant", (source, id) => ({
        id,
        name: source.string("DisplayName"),
        modifiers: readTemplate(source, "SelfBonuses"),
      })),
      lands: collect("RanchingLand", readPlace),
      enclosures: [
        ...collect("RanchingEnclosure", (source, id) => ({
          ...readPlace(source, id),
          animals: source.strings("Animals").map(gameId),
          limit: source.number("AnimalLimit"),
          next: source.has("UpgradesTo") ? ref(source, "UpgradesTo") : null,
        })).values(),
      ],
    };
  }

  /** Vzácný druh se občas chytí místo běžného zvířete a dá něco navíc. */
  function readRareSpecies(): ItemOrigin[] {
    const species = collect("HuntingAnimalSpecies", (source) => source);
    const byAnimal = collect("HuntingAnimal", (source): ItemOrigin[] => {
      const chance = source.number("BaseRareSpeciesChance");
      const options = source.objects("RareSpecies");
      const total = options.reduce((sum, entry) => sum + entry.number("Weight"), 0);
      return options.flatMap((entry) => {
        const id = ref(entry, "Species");
        const own = species.get(id);
        // Druhy bez vlastních podmínek už jsou mezi produkty zvířete.
        if (!own || readRequirements(own).length === 0) return [];
        const share = (chance * entry.number("Weight")) / total;
        return {
          type: "gather",
          id,
          name: `${source.string("DisplayName")}, vzácný druh ${own.string("DisplayName")}`,
          skill: gameId(`${namespace}:Hunting`),
          products: own.objects("ExtraProducts").map((product) => ({
            id: ref(product, "Item"),
            quantity: product.number("Quantity") * product.number("Chance") * share,
          })),
          costs: [],
          requirements: [...readRequirements(source), ...readRequirements(own)],
        };
      });
    });
    return [...byAnimal.values()].flat();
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
        effects: [],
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

  function readCombat(): CombatRules {
    const matchups = (type: string, dimension: Matchup["dimension"], key: string) =>
      collect(type, (source, id) => readMatchup(source, id, dimension, key)).values();
    const slotTypes = collect("EquipmentSlot", (source) => ref(source, "FitsType"));
    const own = config.optional(`${namespace}:Combat`);
    const used = own?.objects("EquipmentSlots") ?? [];
    const aidSlots = (type: string, key: string) => {
      const known = collect(type, (source, id) => ({
        id,
        type: ref(source, "FitsType"),
        requirements: readRequirements(source, "UnlockRequirements"),
      }));
      return (own?.objects(key) ?? []).flatMap((entry) => known.get(ref(entry, "Id")) ?? []);
    };
    const books = collect("SpellBook", (source) => readRequirements(source));
    return {
      slots: used.flatMap((entry) => {
        const id = ref(entry, "Id");
        const type = slotTypes.get(id);
        return type ? [{ id, type }] : [];
      }),
      prayerSlots: aidSlots("PrayerSlot", "PrayerSlots"),
      beltSlots: aidSlots("ToolbeltSlot", "ToolbeltSlots"),
      styles: collect("CombatStyle", readCombatStyle),
      stances: collect("AttackStance", readStance),
      weaponStances: collect("WeaponType", (source) => source.strings("Stances").map(gameId)),
      stats: collect("CombatStat", (source) => ({
        isPercent: source.isTrue("IsPercent"),
        allowNegative: source.isTrue("AllowNegative"),
      })),
      spells: collect("MagicSpell", (source, id) => {
        const book = books.get(ref(source, "Book"));
        if (!book) throw new SourceShapeError("Book: neznámá kniha kouzel");
        return readSpell(source, id, book);
      }),
      attacks: collect("Attack", readAttack),
      effects: new Map(
        EFFECT_TYPES.flatMap((type) => [
          ...[...collect(`${type}Effect`, (source, id) => readEffect(source, id, type))].map(
            ([id, effect]) => [effectKey(type, id), effect] as const,
          ),
        ]),
      ),
      passives: collect("CombatPassive", (source, id) => ({
        id,
        name: source.string("DisplayName"),
        bonuses: readBonuses(source.optional("Modifiers")),
      })),
      areas: collect("CombatArea", readArea),
      matchups: [
        ...matchups("CombatTriangleBonus", "style", "Style"),
        ...matchups("ElementalBonus", "element", "Element"),
      ],
    };
  }

  return {
    sourceFingerprint,
    items: collect("Item", readItem),
    recipes,
    enemies: collect("Enemy", readEnemy),
    combat: readCombat(),
    setBonuses: [...collect("EquipmentSetBonus", readSetBonus).values()],
    shopPurchases: collect("ShopPurchase", (source, id) =>
      readBonusSource(source, id, source.optional("Provides")?.optional("Bonuses") ?? null),
    ),
    offers: [
      ...collect("ShopPurchase", readShopOffer).values(),
      ...collect("ItemUpgrade", readUpgrade).values(),
    ],
    origins: [
      ...ORIGINS.flatMap(({ type, skill }) => [
        ...collect(type, (source, id) =>
          readOrigin(source, id, gameId(`${namespace}:${skill}`)),
        ).values(),
      ]),
      ...readRareSpecies(),
      ...[...collect("Item", readChest).values()].flatMap((chest) => chest ?? []),
    ],
    dungeons: collect("Dungeon", readDungeon),
    quests: collect("Quest", readQuest),
    pets: collect("Pet", (source, id) => readBonusSource(source, id, source.optional("Bonuses"))),
    astrologyNodes: collect("AstrologyNode", (source, id) => ({
      ...readBonusSource(source, id, source.optional("Bonuses")),
      name: id.slice(id.indexOf(":") + 1),
      requirements: readRequirements(source, "UnlockRequirements"),
    })),
    constellations: collect("AstrologyConstellation", (source, id) => ({
      id,
      name: source.string("DisplayName"),
      unlockKnowledge: source.numbers("MinorNodeUnlockKnowledge"),
      minorNodes: source.strings("MinorNodes").map(gameId),
    })),
    prayers: collect("Prayer", (source, id) => readPrayer(source, id)),
    techniques: collect("AgilityTechnique", (source, id) => ({
      id,
      name: source.string("DisplayName"),
      bonuses: {
        modifiers: source.objects("DifficultyMetBonuses").map(readComponentModifier),
        effects: [],
        unsupportedEffects: 0,
      },
      requirements: readRequirements(source, "UnlockRequirements"),
      levelCap: source.number("LevelCap"),
    })),
    slayerMasters: collect("SlayerMaster", (source, id) => ({
      id,
      name: source.string("DisplayName"),
      requirements: readRequirements(source, "UnlockRequirements"),
    })),
    distractions: readDistractions(),
    guilds: readGuilds(),
    journalBonuses: [
      ...collect("HuntingJournalBonus", (source) => ({
        level: source.number("UnlockLevel"),
        modifiers: readTemplate(source, "JournalModifierTemplate"),
      })).values(),
    ],
    farming: readFarming(),
    ranching: readRanching(),
    diagnostics,
  };
}

function readItem(source: Source, id: GameId): Item {
  const capabilities = source.optional("Capabilities");
  const equipment = capabilities?.optional("MelvorBase:Equipment");
  const weapon = capabilities?.optional("MelvorBase:Weapon") ?? null;
  const tool = capabilities?.optional("MelvorBase:Toolbelt");
  const bait = capabilities?.optional("MelvorBase:FishingBait");
  const edible = capabilities?.optional("MelvorBase:Food");
  const food = edible?.optional("Bonuses");
  const trap = capabilities?.optional("MelvorBase:HuntingTrap");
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
          uses: readFightUses(tool.objects("ConsumesOn")),
        }
      : null,
    bait: bait ? readBonuses(bait.optional("Bonuses")) : null,
    food: food ? readBonuses(food.optional("Modifiers")) : null,
    healing: edible?.number("BaseHealing") ?? null,
    trap: trap
      ? {
          type: ref(trap, "TrapType"),
          bonuses: readTemplate(trap, "TrapBonuses"),
          failBonuses: readTemplate(trap, "FailBonuses"),
        }
      : null,
  };
}

function readBonusSource(source: Source, id: GameId, bonuses: Source | null): BonusSource {
  return { id, name: source.string("DisplayName"), bonuses: readBonuses(bonuses) };
}

function readPrayer(source: Source, id: GameId): Prayer {
  const cost = source.optional("Cost");
  const spending = source.optional("ConsumesOn");
  return {
    ...readBonusSource(source, id, source.optional("Bonuses")),
    type: ref(source, "FitsInSlot"),
    requirements: readRequirements(source, "UnlockRequirements"),
    cost: cost && quantity(cost, "Currency"),
    uses: readFightUses(spending ? [spending] : []),
  };
}

const USES: Record<string, FightUse["per"]> = {
  "AttackTurn Player": "ownAttack",
  "AttackTurn Enemy": "enemyAttack",
  "CharacterTurnEnded Player": "ownAttack",
  "CharacterAttacked Player": "ownAttack",
  "CharacterDefended Player": "enemyAttack",
  "CharacterFightStarted Player": "fight",
  "EnemyKilled Enemy": "fight",
};

/** Kdy v souboji ubývá. Null, když je mezi spouštěči neznámý. */
function readFightUses(triggers: Source[]): FightUse[] | null {
  const uses = triggers.map((trigger): FightUse | null => {
    const data = trigger.object("Data");
    const owner = data.optional("Character") ?? data.optional("Component");
    const type = trigger.string("Type").replace(/^.*:/, "");
    const per = USES[`${type} ${owner?.string("Component")}`];
    return per ? { per, chance: data.has("Chance") ? data.number("Chance") : 1 } : null;
  });
  return uses.every((use) => use !== null) ? uses : null;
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
  "MelvorBase:DungeonStatistic": "Dungeon",
  "MelvorBase:EnemyStatistic": "Enemy",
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
    case "MelvorBase:AgilityTechniqueLevel":
      return {
        type: "techniqueLevel",
        technique: ref(data, "Technique"),
        level: data.number("Level"),
      };
    case "MelvorBase:AgilityNumTechniquesLevel":
      return {
        type: "techniqueCount",
        count: data.number("NumTechniques"),
        level: data.number("Level"),
      };
    case "MelvorBase:Level":
      return {
        type: "level",
        skill: ref(data.object("Component"), "Entity"),
        level: data.number("Level"),
      };
    case "MelvorBase:HuntingMaxLevelAnimals":
      return {
        type: "journalCount",
        count: data.number("Count"),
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
    ratings: readRatings(source),
    bonuses: readBonuses(source.optional("Bonuses")),
    weaponType: weapon && optionalRef(weapon, "Type"),
    damageType: weapon && optionalRef(weapon, "DamageType"),
    element: weapon ? readElement(weapon) : null,
    attacks: readAttackChances(source),
    ammoType: optionalRef(source, "AmmoType"),
    requiredAmmoType: weapon && optionalRef(weapon, "RequiredAmmoType"),
  };
}

function readRecipe(source: Source, id: GameId, skill: GameId, kind: RecipeKind): Recipe {
  const stepsKey = kind === "thieving" ? "Stages" : "Steps";
  const steps = source.has(stepsKey) ? source.number(stepsKey) : 0;
  return {
    id,
    // Jen zvířata v Ranchingu mají jednotné a množné číslo.
    name:
      kind === "ranching"
        ? source.object("DisplayName").string("Singular")
        : source.string("DisplayName"),
    skill,
    kind,
    category: optionalRef(source, "Category"),
    subcategory: optionalRef(source, "Subcategory"),
    location: optionalRef(source, "Location"),
    baseExperience: source.number("BaseExperience"),
    intervalMs: readInterval(source, kind),
    brewing: readBrewing(source, kind),
    steps: steps > 0 ? steps : null,
    ingredients: readIngredients(source),
    products: readProducts(source, kind),
    currencyRewards: readRecipeCurrency(source, kind),
    requirements: [
      ...readRequirements(source),
      ...readRequirements(source, "AccessRequirements"),
      ...readRequirements(source, "SecondaryRequirements"),
      // Kdy hra akci vůbec ukáže, např. jen během questu.
      ...readRequirements(source, "DisplayRequirements"),
    ],
    nodeHealth: kind === "woodcutting" ? source.number("BaseMaxHealth") : null,
    difficulty: readDifficulty(source, kind),
    obstacles: [],
    hunt: null,
  };
}

/** Bonusy zapsané přímo jako seznam. Zástupný cíl v nich znamená „tohle zvíře nebo záhon“. */
function readTemplate(source: Source, key: string): Modifier[] {
  return source.objects(key).map((entry) => {
    const modifier = readComponentModifier(entry);
    const origin = entry.optional("FromContext")?.optional("Data");
    const narrowed = origin?.keys().some((key) => key !== "Component" && origin.has(key));
    // Původ „z téhle akce“ bez dalšího omezení platí u vlastních bonusů vždy.
    const plain = origin && !narrowed && !entry.has("Condition") && !entry.has("Scaling");
    return {
      ...modifier,
      ...(plain && { unsupportedCondition: false }),
      scope: modifier.scope.filter(({ id }) => id !== PLACEHOLDER),
    };
  });
}

function readHunt(source: Source, surveyMs: number): Hunt {
  const range = (name: string) => ({
    min: source.number(`BaseMin${name}`),
    max: source.number(`BaseMax${name}`),
  });
  const bait = optionalRef(source, "PreferredBait");
  return {
    surveyMs,
    trackChance: source.number("BaseTrackSuccessChance"),
    steps: range("TrackingSteps"),
    trackMs: range("TrackInterval"),
    trapMs: range("TrapInterval"),
    trapChance: source.number("BaseTrapSuccessChance"),
    rareChance: source.number("BaseRareSpeciesChance"),
    tool: optionalRef(source, "Tool"),
    trapType: ref(source, "TrapType"),
    bait: bait && { item: bait, modifiers: readTemplate(source, "BaitModifierTemplate") },
    trapless: source.isTrue("EnableTrapless")
      ? {
          requirements: readRequirements(source, "TraplessRequirements"),
          modifiers: readTemplate(source, "TraplessBonuses"),
        }
      : null,
    hasJournal: source.isTrue("LogToJournal"),
  };
}

/** Šance je už za celý lov, tedy včetně toho, že se vzácný druh objeví. */
function readSpeciesProducts(source: Source, species: ReadonlyMap<GameId, Source>): Product[] {
  const options = source.objects("RareSpecies");
  const total = options.reduce((sum, entry) => sum + entry.number("Weight"), 0);
  return options.flatMap((entry) => {
    const own = species.get(ref(entry, "Species"));
    if (!own || readRequirements(own).length > 0) return [];
    const share = (source.number("BaseRareSpeciesChance") * entry.number("Weight")) / total;
    return own.objects("ExtraProducts").map((product) => {
      const { chance, ...rest } = chanceProduct(product, "completion", "species");
      return { ...rest, chance: chance * share };
    });
  });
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
  known: ReadonlyMap<GameId, Obstacle>,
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
    brewing: null,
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
    obstacles: own,
    hunt: null,
  };
}

function readInterval(source: Source, kind: RecipeKind): Recipe["intervalMs"] {
  if (kind === "fishing") {
    return { min: source.number("BaseMinInterval"), max: source.number("BaseMaxInterval") };
  }
  if (kind === "hunting") return { min: 0, max: 0 }; // Délku fází drží `hunt`.
  if (kind === "ranching") {
    const interval = source.number("ProductInterval");
    return { min: interval, max: interval };
  }
  const phases = readBrewing(source, kind);
  const interval = phases
    ? (phases.preparing + phases.heating + phases.stirring) / phases.bottles + phases.bottling
    : source.number("BaseInterval");
  return { min: interval, max: interval };
}

function readBrewing(source: Source, kind: RecipeKind): Recipe["brewing"] {
  if (kind !== "herblore") return null;
  return {
    preparing: source.number("BasePreparingInterval"),
    heating: source.number("BaseHeatingInterval"),
    stirring: source.number("BaseStirringInterval"),
    bottling: source.number("BaseBottlingInterval"),
    bottles: BOTTLES_PER_BREW,
  };
}

function readIngredients(source: Source): Quantity[] {
  // Zvíře v Ranchingu místo surovin žere.
  if (source.has("ProductInterval")) return source.objects("Eats").map((e) => quantity(e, "Item"));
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
    case "farming": {
      const product = source.optional("Product");
      return product ? [fixedProduct(product, 1, "completion", "main")] : [];
    }
    case "ranching":
      return source.objects("Products").map((p) => fixedProduct(p, 1, "completion", "main"));
    case "hunting":
      return [
        ...source.objects("Products").map((p) => chanceProduct(p, "completion", "main")),
        ...source.objects("SurveyingProducts").map((p) => chanceProduct(p, "completion", "survey")),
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

/** Skilly bez modelu, ze kterých jde aspoň přečíst, co dávají. */
const ORIGINS = [
  { type: "FarmingRecipe", skill: "Farming" },
  { type: "GrainMillRecipe", skill: "Farming" },
  { type: "RanchingAnimal", skill: "Ranching" },
] as const;

function readOrigin(source: Source, id: GameId, skill: GameId): ItemOrigin {
  const single = source.optional("Product");
  const ingredients = source.optional("Ingredients")?.objects("Items") ?? [];
  return {
    type: "gather",
    id,
    // Jen zvířata v Ranchingu mají jednotné a množné číslo.
    name: source.has("ProductInterval")
      ? source.object("DisplayName").string("Singular")
      : source.string("DisplayName"),
    skill,
    products: [...(single ? [single] : []), ...source.objects("Products")].map((entry) => ({
      id: ref(entry, "Item"),
      quantity: entry.number("Quantity") * (entry.has("Chance") ? entry.number("Chance") : 1),
    })),
    costs: ingredients.map((entry) => quantity(entry, "Item")),
    requirements: [...readRequirements(source), ...readRequirements(source, "DisplayRequirements")],
  };
}

function readChest(source: Source, id: GameId): ItemOrigin | null {
  const chest = source.optional("Capabilities")?.optional("MelvorBase:Openable");
  if (!chest) return null;
  const table = chest.objects("DropTable");
  const total = table.reduce((sum, entry) => sum + entry.number("Weight"), 0);
  return {
    type: "chest",
    id,
    name: source.object("DisplayName").string("Singular"),
    skill: null,
    products: [
      ...chest.objects("AlwaysDrops").map((entry) => quantity(entry, "Item")),
      ...table.map((entry) => averageOf(entry, entry.number("Weight") / total)),
    ],
    costs: [{ id, quantity: 1 }],
    requirements: readRequirements(chest),
  };
}

const averageOf = (entry: Source, chance: number): Quantity => ({
  id: ref(entry, "Item"),
  quantity: ((entry.number("MinQuantity") + entry.number("MaxQuantity")) / 2) * chance,
});

function readDungeon(source: Source, id: GameId): Dungeon {
  const rewards = source.object("Rewards");
  return {
    id,
    name: source.string("DisplayName"),
    darkness: source.number("Darkness"),
    requirements: readRequirements(source, "UnlockRequirements"),
    waves: source.objects("Enemies").map((wave) => ({
      enemies: wave
        .objects("Enemies")
        .map((entry) => ({ enemy: ref(entry, "Enemy"), weight: entry.number("Weight") })),
      count: wave.number("Count"),
    })),
    rewards: [
      ...rewards.objects("FixedItems").map((entry) => averageOf(entry, 1)),
      ...rewards.objects("ItemTables").flatMap((table) => {
        const entries = table.objects("Table");
        const total = entries.reduce((sum, entry) => sum + entry.number("Weight"), 0);
        const chance = table.number("Chance") / total;
        return entries.map((entry) => averageOf(entry, entry.number("Weight") * chance));
      }),
    ],
  };
}

function readQuest(source: Source, id: GameId): Quest {
  return {
    id,
    name: source.string("DisplayName"),
    requirements: readRequirements(source),
    steps: source.objects("Steps").map((step) => ({
      id: step.string("Id"),
      tasks: step.objects("TasksInOrder").map((task) => ({
        id: task.string("Id"),
        goals: task.objects("Goals").map(readQuestGoal),
        conditions: readRequirements(task, "ConditionGoals"),
        costs: readCosts(task),
      })),
    })),
  };
}

function readQuestGoal(source: Source): QuestGoal {
  const data = source.object("Data");
  const goal = { id: data.string("Id"), count: data.number("MaxProgress") };
  const skill = ref(data.object("Component"), "Entity");
  const recipe = (key = "Recipe") =>
    ({ ...goal, type: "recipe", skill, recipe: ref(data, key), perOutput: false }) as const;
  switch (source.string("Type")) {
    case "MelvorBase:ActionGainItem":
      return { ...goal, type: "item", skill, item: ref(data, "Item") };
    case "MelvorBase:CombatKillEnemy":
      return {
        ...goal,
        type: "kill",
        enemy: ref(data, "Enemy"),
        style: optionalRef(data, "PlayerCombatStyle"),
      };
    case "MelvorBase:ArtisanCreateRecipe":
      if (!data.has("Recipe")) return { ...goal, type: "other", skill, object: null };
      return { ...recipe(), perOutput: data.isTrue("UseOutputQuantity") };
    case "MelvorBase:FiremakingBurnRecipe":
    case "MelvorBase:WoodcuttingCutTree":
      return recipe();
    case "MelvorBase:MiningMineRock":
      return data.has("Recipe") ? recipe() : { ...goal, type: "other", skill, object: null };
    case "MelvorBase:ThievingPickpocketTarget":
      return recipe("Target");
    case "MelvorBase:CompleteDungeon":
      return { ...goal, type: "dungeon", dungeon: ref(data, "Dungeon") };
    default: {
      const key = ["Recipe", "Animal", "Course", "Event"].find((name) => data.has(name));
      return { ...goal, type: "other", skill, object: key ? ref(data, key) : null };
    }
  }
}

function readShopOffer(source: Source, id: GameId): ItemOffer {
  const items = source.optional("Provides")?.objects("Items") ?? [];
  return {
    id,
    type: "shop",
    items: items.map((entry) => quantity(entry, "Item")),
    costs: readCosts(source),
    requirements: readRequirements(source),
  };
}

function readUpgrade(source: Source, id: GameId): ItemOffer {
  return {
    id,
    type: "upgrade",
    items: [{ id: ref(source, "UpgradedItem"), quantity: source.number("QuantityPerUpgrade") }],
    costs: readCosts(source),
    requirements: readRequirements(source),
  };
}

function readCosts(source: Source): Quantity[] {
  const costs = source.optional("Costs");
  return [
    ...(costs?.objects("Items") ?? []).map((entry) => quantity(entry, "Item")),
    ...(costs?.objects("Currencies") ?? []).map((entry) => quantity(entry, "Currency")),
  ];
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
    ratings: readRatings(source),
    damageType: ref(source, "DamageType"),
    element: ref(source, "Element"),
    stances: source
      .objects("Stances")
      .map((entry) => ({ stance: ref(entry, "Stance"), weight: entry.number("Weight") })),
    attacks: readAttackChances(source),
    passives: source.strings("Passives").map(gameId),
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

function readRatings(source: Source): DamageRatings {
  const stats = source.optional("Stats");
  const read = (key: string) =>
    (stats?.objects(key) ?? []).map((entry) => ({
      id: ref(entry, "DamageType"),
      quantity: entry.number("Value"),
    }));
  return { power: read("PowerRatings"), protection: read("ProtectionRatings") };
}

function readAttackChances(source: Source): AttackChance[] {
  return source
    .objects("Attacks")
    .map((entry) => ({ attack: ref(entry, "Attack"), chance: entry.number("Chance") }));
}

/** Víc živlů najednou appka neumí, v datech zatím nejsou. */
function readElement(weapon: Source): GameId | null {
  const [element, ...others] = weapon.strings("Elements");
  if (others.length > 0) throw new SourceShapeError("Elements: zbraň má víc živlů");
  return element ? gameId(element) : null;
}

function readCombatStyle(source: Source): CombatStyleRules {
  const formula = source.object("MaxHitFormula");
  const data = formula.object("Data");
  const levels = readLevelRatios(data, "Levels");
  const type = formula.string("Type");
  if (type !== "MelvorBase:StrengthBonus" && type !== "MelvorBase:DamageBonus") {
    throw new SourceShapeError(`MaxHitFormula: neznámý typ ${type}`);
  }
  return {
    accuracyLevels: readLevelRatios(source, "AccuracyRatingLevels"),
    evasionLevels: readLevelRatios(source, "EvasionLevels"),
    maxHit:
      type === "MelvorBase:StrengthBonus"
        ? { type: "strength", stat: ref(data, "StrengthBonusStat"), levels }
        : {
            type: "spell",
            stat: ref(data, "MaxHitStat"),
            bonusStat: ref(data, "DamageBonusStat"),
            levels,
          },
    intervalStat: ref(source, "AttackIntervalStat"),
    armourStat: ref(source, "ArmourStat"),
    wardStat: ref(source, "MaxWardStat"),
    hitpointsLevel: ref(source, "MaxHitpointsLevel"),
    usesSpells: source.isTrue("UsesSpells"),
  };
}

function readLevelRatios(source: Source, key: string): LevelRatio[] {
  return source
    .objects(key)
    .map((entry) => ({ level: ref(entry, "Level"), ratio: entry.number("Ratio") }));
}

function readStance(source: Source, id: GameId): AttackStance {
  return {
    id,
    name: source.string("DisplayName"),
    style: ref(source, "CombatStyle"),
    accuracyStat: ref(source, "AccuracyStat"),
    evasionStat: ref(source, "EvasionStat"),
    experience: source.objects("ExperienceGain").map((entry) => ({
      skill: ref(entry.object("Component"), "Entity"),
      perDamage: entry.number("ExperiencePerDamage"),
    })),
    bonuses: readBonuses(source.optional("Bonuses")),
  };
}

function readSpell(source: Source, id: GameId, book: Requirement[]): Spell {
  return {
    id,
    name: source.string("DisplayName"),
    element: ref(source, "Element"),
    stats: readStats(source),
    ratings: readRatings(source),
    runes: source
      .objects("RuneCosts")
      .map((entry) => ({ id: ref(entry, "Item"), quantity: entry.number("Quantity") })),
    requirements: [...book, ...readRequirements(source, "UnlockRequirements")],
    attack: optionalRef(source, "AttackOverride"),
  };
}

function readAttack(source: Source, id: GameId): Attack {
  const preHit = readUses(source.objects("PreHitEffects"), readEffectUse);
  const onHit = readUses(source.objects("OnHitEffects"), readEffectUse);
  return {
    id,
    name: source.string("DisplayName"),
    unavoidable: !source.isTrue("IsAvoidable"),
    hits: source.objects("Hits").flatMap((hit) => {
      const damage = hit.objects("Damage").map((entry): AttackDamage => {
        const formula = entry.object("Formula");
        const type = formula.string("Type");
        const own = entry.string("Character") === "Attacker";
        if (own && type === "MelvorBase:NormalDamage") {
          return { type: "normal", percent: formula.object("Data").number("Percent") };
        }
        if (own && type === "MelvorBase:MaxHit") {
          return { type: "maxHit", percent: formula.object("Data").number("Percent") };
        }
        if (!own && type === "MelvorBase:CurrentHitpoints") {
          return { type: "targetHitpoints", percent: formula.object("Data").number("Percent") };
        }
        return { type: "unsupported", percent: 0 };
      });
      return Array.from({ length: hit.number("Count") }, () => ({
        damage,
        delayMs: hit.number("Interval"),
      }));
    }),
    preHit: preHit.read,
    onHit: onHit.read,
    unsupportedEffects: preHit.unread + onHit.unread,
  };
}

/** Druhy efektů, jak je hra značí. Definice jsou v kolekci s příponou `Effect`. */
const EFFECT_TYPES = [
  "TurnCounting",
  "Stun",
  "DamageOverTime",
  "Stacking",
  "RandomMagnitude",
  "EndOfTurnDamage",
  "EndOfTurnHealing",
  "AttackCharging",
  "AttackCounting",
] as const;
type EffectType = (typeof EFFECT_TYPES)[number];

const effectKey = (type: string, id: GameId) => `${type} ${id}`;

function readEffect(source: Source, id: GameId, sourceType: EffectType): CombatEffect {
  const number = (key: string, missing: number) => (source.has(key) ? source.number(key) : missing);
  const turns = source.has("DefaultTurns") ? source.number("DefaultTurns") : null;
  const added = number("DefaultStacksToAdd", 1);
  const effect: CombatEffect = {
    id,
    name: source.string("DisplayName"),
    type: "unsupported",
    turns,
    stacks: { min: added, max: added },
    maxStacks: number("MaxStacks", 1),
    modifiers: source
      .objects("Modifiers")
      .map((entry) => ({ ...readComponentModifier(entry), target: null })),
    ticks: null,
    amount: null,
    heals: sourceType === "EndOfTurnHealing",
    next: readNextEffect(source.optional("RemovalEffect")),
  };
  const amount = readAmount(
    source.optional("DamagePerProc") ??
      source.optional("DamagePerTurn") ??
      source.optional("HealingPerTurn"),
  );
  switch (sourceType) {
    case "TurnCounting":
      return { ...effect, type: "turns" };
    case "Stun":
      return { ...effect, type: "stun" };
    case "RandomMagnitude": {
      const stacks = { min: number("DefaultMinStacks", 1), max: number("DefaultMaxStacks", 1) };
      return { ...effect, type: "turns", stacks, maxStacks: stacks.max };
    }
    case "Stacking":
      return { ...effect, type: "stacking" };
    case "DamageOverTime": {
      // Efekt, který navíc přerušuje tahy, zatím appka neumí.
      if (!amount || source.isTrue("ShouldInterruptTurn")) return effect;
      const ticks = {
        intervalMs: source.number("ProcInterval"),
        count: source.number("ProcCount"),
      };
      return { ...effect, type: "overTime", ticks, amount };
    }
    case "EndOfTurnDamage":
    case "EndOfTurnHealing":
      return amount ? { ...effect, type: "endOfTurn", amount } : effect;
    default:
      return effect;
  }
}

function readNextEffect(source: Source | null): CombatEffect["next"] {
  if (!source) return null;
  const { effect, turns } = readEffectReference(source);
  return { effect, turns };
}

const AMOUNTS: Record<string, EffectAmount["type"]> = {
  "MelvorBase:NormalDamage": "normal",
  "MelvorBase:MaxHit": "maxHit",
  "MelvorBase:CurrentHitpoints": "hitpoints",
  "MelvorBase:DamageDealt": "damageDealt",
  "MelvorBase:Fixed": "fixed",
};

function readAmount(source: Source | null): EffectAmount | null {
  const formula = source?.object("Formula");
  const type = formula && AMOUNTS[formula.string("Type")];
  if (!source || !type) return null;
  return {
    of: source.string("Character") === "Source" ? "source" : "bearer",
    type,
    value: formula.object("Data").number(type === "fixed" ? "Damage" : "Percent"),
  };
}

function readEffectReference(source: Source): Pick<EffectUse, "effect" | "turns" | "stacks"> {
  const type = source.string("Type").replace(/^\w+:/, "");
  const data = source.object("Data");
  const settings = data.optional("Configuration");
  const setting = (key: string) => (settings?.has(key) ? settings.number(key) : null);
  const min = setting("StacksToAdd") ?? setting("MinStacks");
  const max = setting("StacksToAdd") ?? setting("MaxStacks");
  return {
    effect: effectKey(type, ref(data, "Effect")),
    turns: setting("Turns"),
    stacks: min !== null && max !== null ? { min, max } : null,
  };
}

/** Null, pokud zápis neobsahuje, co je k efektu potřeba. */
function readEffectUse(source: Source): EffectUse | null {
  const effect = source.optional("Effect");
  if (!effect) return null;
  const to = source.string("AppliesTo") === "Self" ? "self" : "target";
  return { ...readEffectReference(effect), to, chance: source.number("Chance") };
}

const TRIGGERS: Record<string, TriggeredEffect["trigger"]> = {
  AtStartOfFight: "start",
  OnDeath: "death",
  OnAttack: "attack",
  OnFirstAttack: "firstAttack",
  OnHit: "hit",
  OnFirstHit: "firstHit",
  OnFirstAttackHit: "firstAttackHit",
  WhenHit: "attackedHit",
  WhenFirstHit: "attackedFirstHit",
  WhenAttackEvaded: "attackedEvaded",
};

function readTriggeredEffect(source: Source): TriggeredEffect | null {
  const modifier = source.optional("Modifier");
  const trigger = modifier?.object("Trigger");
  if (!modifier || !trigger || source.has("Scaling")) return null;
  const detail = trigger.object("Data");
  const kind = detail.has("Type")
    ? detail.string("Type")
    : trigger.string("Type").replace(/^\w+:/, "");
  const condition = readCondition(source);
  const known = TRIGGERS[kind];
  const owner = source.object("Character").string("Component");
  if (
    !known ||
    (source.has("Condition") && !condition) ||
    (owner !== "Player" && owner !== "Enemy")
  )
    return null;
  return {
    ...readEffectReference(modifier.object("Effect")),
    owner,
    to: modifier.string("AppliesTo") === "Self" ? "self" : "target",
    chance: source.number("Chance"),
    trigger: known,
    condition,
  };
}

/** Null u podmínky, kterou appka neumí. */
/** Null bez podmínky i u podmínky, kterou appka neumí. */
function readCondition(source: Source): FightCondition | null {
  const condition = source.optional("Condition");
  const data = condition?.optional("Data");
  if (!condition || !data || data.isTrue("IsOr")) return null;
  const component = data.optional("Component")?.string("Component");
  const known = (type: string, owner: string) =>
    condition.string("Type") === `MelvorBase:${type}` && component === owner;
  if (known("FightingSlayerTask", "Tasks")) {
    return { type: "slayerTask", style: optionalId(data, "PlayerStyle") };
  }
  if (known("CombatInArea", "Areas")) {
    return {
      type: "area",
      area: optionalId(data, "Area"),
      category: optionalId(data, "Category"),
    };
  }
  if (known("PrayerActive", "Prayer"))
    return { type: "prayer", prayer: optionalId(data, "Prayer") };
  if (known("CharacterUsingStance", "Player"))
    return { type: "stance", stance: ref(data, "Stance") };
  if (known("CharacterUsingCombatStyle", "Player")) {
    return { type: "style", style: ref(data, "Style") };
  }
  if (known("UsingSpell", "MagicSpells")) return { type: "spell", spell: ref(data, "Spell") };
  if (known("EquipmentSlotEquipped", "Equipment")) {
    return { type: "slotEquipped", slot: ref(data, "Slot") };
  }
  return null;
}

const optionalId = (source: Source, key: string): GameId | null =>
  source.has(key) ? ref(source, key) : null;

function readUses<T>(sources: Source[], read: (source: Source) => T | null) {
  const known = sources.flatMap((source) => read(source) ?? []);
  return { read: known, unread: sources.length - known.length };
}

function readArea(source: Source, id: GameId): CombatArea {
  return {
    id,
    name: source.string("DisplayName"),
    category: optionalId(source, "Category"),
    enemies: source.strings("Enemies").map(gameId),
    darkness: source.number("Darkness"),
    passives: source.strings("Passives").map(gameId),
    effect: source.has("Effect")
      ? readBonuses(source.object("Effect").optional("Modifiers"))
      : null,
    requirements: readRequirements(source, "UnlockRequirements"),
  };
}

function readMatchup(
  source: Source,
  id: GameId,
  dimension: Matchup["dimension"],
  key: string,
): Matchup {
  return {
    id,
    name: source.string("DisplayName"),
    dimension,
    player: ref(source, `Player${key}`),
    enemy: ref(source, `Enemy${key}`),
    bonuses: readBonuses(source.optional("Bonuses")),
  };
}

/** Podmínka s `IsOr` tvoří s předchozí skupinu „nebo“. Na začátku seznamu se pojí s další. */
function readRequirements(source: Source, key = "Requirements"): Requirement[] {
  const groups: Requirement[][] = [];
  let joinNext = false;
  for (const [index, entry] of source.objects(key).entries()) {
    const isOr = entry.object("Data").isTrue("IsOr");
    const requirement = readRequirement(entry);
    const last = groups.at(-1);
    if (last && (isOr || joinNext)) last.push(requirement);
    else groups.push([requirement]);
    joinNext = index === 0 && isOr;
  }
  return groups.flatMap((options) =>
    options.length > 1 ? [{ type: "anyOf", options } as const] : options,
  );
}

function readRequirement(entry: Source): Requirement {
  const sourceType = entry.string("Type");
  const data = entry.object("Data");
  const entity = () => ref(data.object("Component"), "Entity");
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
    case "MelvorBase:QuestComplete":
      return { type: "questComplete", quest: ref(data, "Quest") };
    case "MelvorBase:QuestStepActive":
      // Nesplněný cíl uvnitř úkolu appka nevyhodnocuje.
      if (data.has("GoalIdIncomplete")) return { type: "unsupported", sourceType };
      return {
        type: "questStepActive",
        quest: ref(data, "Quest"),
        step: data.number("Step"),
        task: data.has("Task") ? data.number("Task") : null,
      };
    case "MelvorBase:AgilityTechniqueLevel":
      return {
        type: "techniqueLevel",
        technique: ref(data, "Technique"),
        level: data.number("Level"),
      };
    case "MelvorBase:EquipmentItemEquipped":
      return { type: "itemEquipped", item: ref(data, "Item") };
    default:
      return { type: "unsupported", sourceType };
  }
}

function readBonuses(source: Source | null): Bonuses {
  if (!source) return { modifiers: [], effects: [], unsupportedEffects: 0 };
  const effects = readUses(source.objects("CombatEffect"), readTriggeredEffect);
  return {
    modifiers: [
      ...source.objects("Global").map(
        (entry): Modifier => ({
          stat: { type: null, name: entry.string("StatGroup") },
          value: entry.number("Value"),
          target: null,
          scope: [],
          perLevelOf: readLevelScaling(entry),
          condition: readCondition(entry),
          unsupportedCondition: hasUnknownCondition(entry),
        }),
      ),
      ...source.objects("Component").map(readComponentModifier),
    ],
    effects: effects.read,
    unsupportedEffects: effects.unread,
  };
}

function readComponentModifier(source: Source): Modifier {
  const stat = source.object("Stat");
  const context = source.optional("LocalContext");
  const component = context?.optional("Component");
  const scope: Modifier["scope"] = [];
  let unsupportedCondition = hasUnknownCondition(source);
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
    condition: readCondition(source),
    unsupportedCondition,
  };
}

function hasUnknownCondition(source: Source): boolean {
  const unknownScaling = source.has("Scaling") && !readLevelScaling(source);
  const unknownCondition = source.has("Condition") && !readCondition(source);
  return unknownCondition || unknownScaling || source.has("FromContext");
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
