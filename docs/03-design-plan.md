# Design plán

Navazuje na [plán](02-plan.md). Přesné tvary dat jsou v [kontraktech](04-contracts.md).

## Architektura

```mermaid
flowchart LR
  S[Save hry] -->|jen čtení| R[save-reader]
  P[Melvor2.pck] -->|jen čtení| D[game-data]
  R --> G[GameState]
  D --> E[engine]
  G --> E
  G --> M[measurement]
  M --> E
  E --> A[HTTP API]
  G --> A
  A --> U[Web UI]
```

| Modul | Odpovědnost | Nesmí |
|---|---|---|
| `contracts` | Sdílené typy | Obsahovat logiku |
| `save-reader` | Najít, rozbalit a dekódovat save | Znát herní pravidla |
| `game-data` | Vytáhnout a normalizovat herní data | Znát stav hráče |
| `engine` | Požadavky, bonusy, rychlosti, pořadí | Číst soubory, síť nebo čas |
| `measurement` | Skutečné rychlosti z historie stavů | Měnit výpočet potichu |
| `server` | Sledování savu, API, cache | Naslouchat mimo `127.0.0.1` |
| `web` | Zobrazení | Počítat doporučení |

`engine` jsou čisté funkce `(GameState, GameData, volby) → výsledek`. Díky tomu jde testovat bez hry.

## Čtení savu
1. Načíst celý soubor do paměti. Originál se neotevírá pro zápis.
2. Rozbalit Brotli tolerantně k chybějícímu konci streamu.
3. Přečíst hlavičku a ověřit verzi.
4. Projít entity a komponenty podle délek.
5. Dekódovat známé komponenty, každou samostatně. Chyba jedné se zapíše do `diagnostics`.
6. Pokud nesedí struktura entit, zkusit to po 250 ms znovu, nejvýše třikrát. Potom ponechat poslední platný stav.

Prázdná komponenta (délka 0) je platná: hra její hodnoty dopočítává za běhu.

## Herní data
- Adresář `.pck` určí polohu `Data/Packages/MelvorBase.json`. Pevné offsety se nepoužívají.
- Normalizovaná data se drží v paměti s klíčem podle velikosti a času změny `.pck`. Cache na disku není potřeba, načtení trvá asi 70 ms.
- Neznámé typy požadavků a bonusů se zachovají jako `unsupported`.

## Výpočty

### Požadavky
Výsledek je `met`, `unmet` nebo `unknown`. `unknown` se nikdy nepočítá jako splněno.

### Bonusy
Zdroje: vybavení, sety, toolbelt včetně lektvarů, návnada, připravené jídlo, zapnuté modlitby, peti, mastery guild, obchod, astrologie a rozptýlení v Thievingu. Každý započtený bonus si nese zdroj. Pořadí skládání je hypotéza, dokud ji nepotvrdí měření:

`výsledek = (základ + součet flat) × (1 + součet percent)`

- **Škálování:** jediný bonus nebojových skillů závislý na úrovni (Terra, Strength → Mining) se násobí úrovní. Na historii ověřený není, výsledek je proto `estimate`.
- **Rozptýlení v Thievingu** platí v celé své lokaci, jakmile jsou splněné požadavky (nákup, úroveň, nalezený předmět). Zkrácení intervalu na trhu sedí na čas v historii do 1 % ve třech úsecích. Menší ostražitost a odvrácené omráčení historii neodporují, ale úseky jsou krátké, takže zůstávají `estimate`.
- **Kořist:** bonus na předmět za úder se přičte jen k předmětu, který akce sama dává. `FlatFishChance` ubírá odpad. Tahle pravidla vycházejí z popisů ve hře, na historii ověřená nejsou.

Zdokumentované výjimky, které se nepočítají:

| Zdroj | Proč | Kde je to vidět |
|---|---|---|
| Hořící oheň z Firemakingu | v žádném savu nehořel, jeho zápis neznáme | `unreadSources`, pokud save neříká, že nehoří |
| Dočasné události (polární záře apod.) | v žádném savu neběžely | `unreadSources` |
| Obětování výrobků | viz Sacrificial Anvil níže | `unreadSources` |
| Bonusy a hodnosti podle technik v Agility | křivka levelů technik není ověřená | `unreadSources`, `notApplied` |
| Loupeže | nemají model | `withoutModel` |
| Bonus na předmět, který akce nedává | nevíme, jestli ho hra přidá | `notApplied` |
| Bojové podmínky, styly a efekty | patří do T-23 | `notApplied`, `unsupportedEffects` |

### Rychlosti

| Typ akce | Výchozí model | Stav |
|---|---|---|
| Artisan | XP ÷ (průměrný počet kroků × interval) | ověřeno |
| Cooking | šance na úspěch × XP ÷ interval | ověřeno |
| Mining | XP ÷ (průměrný počet úderů × interval) | ověřeno |
| Woodcutting | XP stromu ÷ (průměrný počet zásahů × interval) | ověřeno |
| Fishing | XP ÷ průměrný interval | ověřeno |
| Thieving | šance na úspěch × XP ÷ (interval + průměrné omráčení) | ověřeno |
| Firemaking, Astrology | XP ÷ interval | ověřeno |
| Agility | XP ÷ součet překážek | odhad |
| Herblore, Hunting | – | bez modelu |
| Farming, Ranching | – | rostou na pozadí, nejsou srovnatelné přes XP za hodinu |

- **Mining:** úder kámen rozbije se šancí `p` a zároveň ho o `p` naruší. Plně narušený se rozbije vždy, průměr je tedy `(1 − (1 − p)^⌈1/p⌉) ÷ p` úderů.
- **Woodcutting:** zásah ubere 1 zdraví, s dvojitým poškozením 2.
- **Artisan:** Smithing, Fletching, Crafting, Runecrafting a Beastcrafting. `SkipStepChance` je šance, že krok zvládne dva.
- **Cooking:** šance je `(69 + level + FlatProficiency) ÷ (69 + obtížnost)`, nejvýš 1. Vzorec pochází z [neoficiálního průvodce](https://grindnstrat.com/?p=10319) a sedí na historii savů. Spálené jídlo nedá XP, suroviny ale spotřebuje.
- **Sacrificial Anvil:** podle herních dat dá zhruba polovina obětovaných výrobků 1,1× XP, v průměru tedy 1,05×. Jediný použitelný úsek historie vychází na 1,07×. Do výpočtu nevstupuje, uvádí se v `unreadSources`.
- **Thieving:** šance je `(100 + stealth) ÷ (100 + Perception)`, nejvýš 1, kde `stealth` je level + `FlatStealth`. Shodně ji uvádějí [neoficiální](https://allthings.how/melvor-idle-2-thieving-guide/) [průvodci](https://tposegaming.com/?p=27182). Nezdar nedá XP a omráčí na 2 s, což v historii sedí přesně. Loupeže mají víc fází a v historii nejsou, proto zůstávají bez modelu a vypíšou se v `withoutModel`.
- **Firemaking a Astrology:** počet akcí × základní interval i XP sedí na historii přesně, u Astrology včetně +10 % XP za hodnost v guildě. Odměny z událostí se nepočítají.
- **Agility:** každá trasa tratě je samostatná akce. Když technika stačí na obtížnost, sedí součet překážek přesně (797 tratí). Pod obtížností se část času ztratí pády a kolik, zatím nevíme. Taková trať a trať s pastí má `risky: true` a hlavní radou není.
- **Levely technik** se počítají stejnou křivkou jako skilly, ale ověřené to není: podle ní by postava už měla mít hodnost s +10 % XP, historie ji ale neukazuje. Úkoly guildy podle technik jsou proto `unsupported`, hodnost v Agility vychází neznámá a výsledky jsou `estimate`.
- **Herblore:** bez modelu. Skutečný čas je v historii mnohem kratší než součet fází.
- **Hunting:** bez modelu. Stopování i pasti mají náhodné kroky a opakované pokusy a historie je na ověření krátká.
- **Fishing:** čas je náhodný mezi dolní a horní mezí. XP přijde i za odpad.

Vzorce jsou porovnané s přírůstky XP a herního času mezi zálohami savu. V úsecích, kde se během nich neměnily bonusy, vychází rozdíl do 5 % (u Smithingu v jednom půlhodinovém úseku 9 %); samotný interval rybaření do 1,1 %. Lokaci a strom save zpětně neuvádí, odvozují se z kořisti; úseky s questovými stromy se proto musí rozpočítat ručně. Ověřené jsou jen staty, které se v historii vyskytly: `PercentXPGained`, `DoubleDamageChance`, `PercentIncreaseRockBreakChance`, `FlatMaxInterval`, `SkipStepChance`, `FlatProficiency` a u krádeží `PercentInterval`. Jakmile výpočet použije jiný, výsledek je `estimate`. GP je vždy `estimate`.

Model přejde na `verified`, až když se od měření liší nejvýše o 10 % ve třech nezávislých úsecích.

### Výběr skillu (UC-04)
Z každého skillu vzejde nejvýš jeden návrh, vždy hlavní rada podle XP. Skóre skládá tři složky v rozsahu 0–1:

| Složka | Váha | Hodnota |
|---|---|---|
| Blízké odemknutí | 0,5 | Klesá k nule, když je level 4 hodiny daleko |
| Zásoby surovin | 0,3 | Plná při zásobách na hodinu a víc |
| Zaostávání | 0,2 | O kolik je level pod průměrem všech skillů |

- Odemknutí se počítá, jen když akci chybí pouze level, dá aspoň o 10 % víc XP, jsou na ni suroviny a zásoby na současnou akci do toho levelu vystačí.
- Důvodem je složka, která ke skóre přispěla nejvíc. Skill bez důvodu se nenavrhne.
- Shodu rozhodne ID skillu. Skill na nejvyšším levelu se vynechá.
- Váhy jsou výchozí odhad a leží na začátku `src/engine/next-steps.ts`.
- Potřebu pro cíl přidá T-27.

### Vybavení (UC-07)
1. Vyřadit kusy s nesplněnými požadavky.
2. V každém slotu vyřadit kusy, které jiný překonává ve všech relevantních statech. Kusy ze setů a s podmíněným bonusem zůstávají.
3. Prohledat kombinace po stylech boje s limitem 2 sekundy.
4. Pokud limit vyprší, vrátit nejlepší nalezenou sestavu a označit ji `exhaustive: false`.

## Obrazovky
Podrobný návrh a klikací prototyp jsou v [UI návrhu](06-ui-design.md).

```text
┌──────────────────────────────────────────────────────┐
│ Postava ▾     GP · Slayer Coins      data stará 3 s  │
├──────────┬───────────────────────────────────────────┤
│ Teď      │  CO DĚLAT TEĎ                             │
│ Skilly   │  1  Akce · důvod · odhad času          >  │
│ Vybavení │  2  Akce · důvod · odhad času          >  │
│ Cíle     │  3  Akce · důvod · odhad času          >  │
│          ├───────────────────────────────────────────┤
│          │  PRÁVĚ BĚŽÍ   akce · naměřeno / spočteno  │
└──────────┴───────────────────────────────────────────┘
```

- **Teď** (UC-02, 04, 05): úvodní stránka, nejvýše tři návrhy a běžící akce.
- **Skilly** (UC-03): seznam skillů, po otevření tabulka akcí s přepínačem XP/h a GP/h.
- **Vybavení** (UC-07 až 09): výběr nepřítele, porovnání sestav po slotech, další vylepšení.
- **Cíle** (UC-10): cíl a kroky k němu.
- **Detail výpočtu** (UC-06): boční panel dostupný z každého čísla.

### Pravidla UI
- Nejistota je napsaná slovem (`ověřeno`, `odhad`, `nepodporováno`), ne jen barvou.
- Čísla v tabulkách jsou zarovnaná doprava a používají české formátování.
- Celé UI jde ovládat klávesnicí a funguje ve světlém i tmavém režimu.
- Použitelné od šířky 480 px, aby se vešlo vedle okna hry.
- Názvy předmětů zůstávají anglicky jako ve hře, ovládání je česky.

### Stavy obrazovky

| Stav | Co hráč vidí |
|---|---|
| Hra nenalezena | Kde appka hledala a pole pro vlastní cestu |
| První načítání | Obrys stránky, ne prázdno |
| Zastaralá data | Poslední stav a jeho stáří |
| Neznámá verze savu | Varování a seznam nepřečtených částí |
| Žádné doporučení | Důvod a nejbližší odemknutí |

## Bezpečnost a soukromí
- Server naslouchá jen na `127.0.0.1` a kontroluje hlavičky `Host` a `Origin`.
- `data/jwt.dat` se nikdy neotevírá.
- Logy neobsahují jméno postavy, Steam ID ani celé cesty.
- Appka sama neposílá žádná data ven.

## Testování
- **Dekodér:** syntetické savy sestavené testovacím zapisovačem, včetně uříznutých a poškozených.
- **Engine:** malá ručně psaná herní data a kontrolní výpočty.
- **Kontrakt API:** odpovědi proti typům z `contracts`.
- **Lokální kontrola:** volitelný test proti skutečnému savu, spouštěný jen ručně a bez uložení výstupu.
