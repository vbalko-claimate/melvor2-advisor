import type { GameId } from "../contracts/common.js";
import type {
  CombatArea,
  CombatEffect,
  EffectUse,
  Enemy,
  GameData,
  Modifier,
  TriggeredEffect,
} from "../contracts/game-data.js";

/** Efekt i s definicí a doplněnými výchozími hodnotami. */
export interface ReadyEffect {
  key: string;
  effect: CombatEffect;
  to: EffectUse["to"];
  chance: number;
  turns: number | null;
  stacks: { min: number; max: number };
  /** Null u efektu samotného útoku nebo u následku jiného efektu. */
  trigger: TriggeredEffect["trigger"] | null;
  /** Efekt, který nastoupí po vypršení. */
  next: ReadyEffect | null;
}

/** Bonusy efektů, které výpočet umí během souboje měnit. */
const CHANGING_STATS = new Set([
  "AvoidanceChance",
  "DisableLifesteal",
  "EffectLifesteal",
  "FlatCombatStatValue",
  "FlatEvasionRating",
  "FlatPowerRating",
  "FlatProtectionRating",
  "FlatResistance",
  "MinHitBasedOnMaxHit",
  "PercentAccuracyRating",
  "PercentAttackInterval",
  "PercentAttackReflect",
  "PercentCombatStatValue",
  "PercentDamageTaken",
  "PercentDamageTakenFromAttacks",
  "PercentEvasionRating",
  "PercentMaxHit",
  "PercentPowerRating",
  "PercentProtectionRating",
  "PercentResistance",
]);
/** Staty, které platí pro jeden druh efektu, ne pro bojovníka. */
export const EFFECT_STATS = "MelvorBase:CombatEffect";
const WARD = "MelvorBase:MaximumWard";

function isKnown({ stat, scope, unsupportedCondition }: Modifier): boolean {
  if (unsupportedCondition || !CHANGING_STATS.has(stat.name)) return false;
  return scope.every(({ dimension, id }) => {
    if (dimension === "Effect") return stat.type === EFFECT_STATS;
    // Ward doplněný uprostřed souboje simulace neumí.
    return !(dimension === "CombatStat" && id === WARD);
  });
}

/** Null u efektu, který výpočet neumí celý. */
export function prepareEffect(
  use: EffectUse,
  { combat }: Pick<GameData, "combat">,
  trigger: ReadyEffect["trigger"] = null,
  depth = 0,
): ReadyEffect | null {
  const effect = combat.effects.get(use.effect);
  // Následky na sebe v datech navazují nejvýš jednou, strop brání zacyklení.
  if (!effect || effect.type === "unsupported" || depth > 3) return null;
  if (!effect.modifiers.every(isKnown)) return null;
  let next: ReadyEffect | null = null;
  if (effect.next) {
    const following = { ...effect.next, to: "self", chance: 1, stacks: null } as const;
    next = prepareEffect(following, { combat }, null, depth + 1);
    if (!next) return null;
  }
  return {
    key: use.effect,
    effect,
    to: use.to,
    chance: use.chance,
    turns: use.turns ?? effect.turns,
    stacks: use.stacks ?? effect.stacks,
    trigger,
    next,
  };
}

/** Šance stejného efektu z různých zdrojů hra sečte a losuje jen jednou. */
export function addEffect(ready: ReadyEffect[], added: ReadyEffect): void {
  const index = ready.findIndex(
    ({ key, to, trigger, turns, stacks }) =>
      key === added.key &&
      to === added.to &&
      trigger === added.trigger &&
      turns === added.turns &&
      stacks.min === added.stacks.min &&
      stacks.max === added.stacks.max,
  );
  const known = ready[index];
  if (known) ready[index] = { ...known, chance: known.chance + added.chance };
  else ready.push(added);
}

/** Efekty, které v souboji můžou přijít na postavu. Podle nich se vybírá obrana proti efektům. */
export function threatsToPlayer(
  { passives, attacks }: Enemy,
  area: CombatArea | null,
  { combat }: Pick<GameData, "combat">,
): Set<GameId> {
  const bonuses = [...passives, ...(area?.passives ?? [])].map(
    (id) => combat.passives.get(id)?.bonuses,
  );
  const triggered = [...bonuses, area?.effect].flatMap((own) => own?.effects ?? []);
  const uses: EffectUse[] = [
    ...triggered.filter(({ owner, to }) => (owner === "Enemy") === (to === "target")),
    ...attacks
      .flatMap(({ attack }) => {
        const { preHit = [], onHit = [] } = combat.attacks.get(attack) ?? {};
        return [...preHit, ...onHit];
      })
      .filter(({ to }) => to === "target"),
  ];
  return new Set(uses.flatMap(({ effect }) => combat.effects.get(effect)?.id ?? []));
}

/** Jméno efektu pro hráče, u neznámého aspoň jeho ID. */
export const effectName = ({ effect }: EffectUse, { combat }: Pick<GameData, "combat">): string =>
  combat.effects.get(effect)?.name ?? effect.slice(effect.indexOf(":") + 1);
