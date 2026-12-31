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
| Neznámé podmínky a několik vzácných efektů | appka je neumí vyhodnotit | `notApplied`, `unsupportedEffects` |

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
| Agility | XP ÷ (součet překážek + pády) | podle trati |
| Herblore | XP ÷ čas na lahvičku | odhad |
| Hunting | XP ÷ (hledání stop + stopování + pokusy s pastí) | sedí na historii, odhad u neznámé hodnosti v guildě |
| Farming | XP × počet sklizní ÷ (růst + čekání na sklizeň) | XP ověřené, zvlášť na pozadí |
| Ranching | XP ÷ interval produktů, průměr za celý život | XP ověřené, zvlášť na pozadí |

- **Mining:** úder kámen rozbije se šancí `p` a zároveň ho o `p` naruší. Plně narušený se rozbije vždy, průměr je tedy `(1 − (1 − p)^⌈1/p⌉) ÷ p` úderů.
- **Woodcutting:** zásah ubere 1 zdraví, slabé místo 3 + desetinu zdraví stromu. Dvojité poškození platí na obojí.
- **Artisan:** Smithing, Fletching, Crafting, Runecrafting a Beastcrafting. `SkipStepChance` je šance, že krok zvládne dva.
- **Cooking:** šance je `(69 + level + FlatProficiency) ÷ (69 + obtížnost)`, nejvýš 1. Vzorec pochází z [neoficiálního průvodce](https://grindnstrat.com/?p=10319) a sedí na historii savů. Spálené jídlo nedá XP, suroviny ale spotřebuje.
- **Sacrificial Anvil:** podle herních dat dá zhruba polovina obětovaných výrobků 1,1× XP, v průměru tedy 1,05×. Jediný použitelný úsek historie vychází na 1,07×. Do výpočtu nevstupuje, uvádí se v `unreadSources`.
- **Thieving:** šance je `(100 + stealth) ÷ (100 + Perception)`, nejvýš 1, kde `stealth` je level + `FlatStealth`. Shodně ji uvádějí [neoficiální](https://allthings.how/melvor-idle-2-thieving-guide/) [průvodci](https://tposegaming.com/?p=27182). Nezdar nedá XP a omráčí na 2 s, což v historii sedí přesně. Loupeže mají víc fází a v historii nejsou, proto zůstávají bez modelu a vypíšou se v `withoutModel`.
- **Firemaking a Astrology:** počet akcí × základní interval i XP sedí na historii přesně, u Astrology včetně +10 % XP za hodnost v guildě. Odměny z událostí se nepočítají.
- **Agility:** každá trasa tratě je samostatná akce. Šance na překážku je `0,95^(max(0, obtížnost − level techniky + 1) ÷ 2)`, u pasti 0,8 a bez techniky 0,6. Pád vrací na začátek, pokud nevyjde šance zkusit překážku znovu. Výpočet sedí ve třech úsecích: 2 158 s proti 2 175 s, 3 246–3 317 s (podle pořadí tratí) proti 3 232 s a 4 782 s proti 4 782 s. Tratě s pastí nebo překážkou bez techniky v historii nejsou.
- **Riziko v Agility:** trať s nízkou technikou, pastí nebo překážkou bez techniky má `risky: true` a hlavní radou není, protože výpočet nezná zranění.
- **Levely technik** mají vlastní křivku `⌊(L² − L + 600 × (2^(L ÷ 3,25) − 2^(4 ÷ 13)) ÷ (2^(4 ÷ 13) − 1)) ÷ 6⌋` a strop 40. Křivka skillů dávala postavě hodnost s +10 % XP, kterou historie vyvrací. S touto křivkou hodnost nevychází, což s historií souhlasí.
- **Herblore:** kotlík se připraví, zahřeje a zamíchá jednou a pak naplní 10 lahviček. XP, suroviny i produkt jsou za lahvičku. XP sedí přesně ve všech třech úsecích, po započtení zdvojených lektvarů. Čas sedí do 3 % v úseku dlouhém 1,5 hodiny; v krátkých úsecích je skutečnost o 15 a 51 % delší, nejspíš kvůli nedokončeným kotlíkům. Proto `estimate`.
- **Zaokrouhlení:** intervaly, nenápadnost i ostražitost se zaokrouhlují dolů. Pevná změna intervalu se přičítá před procenty, u výroby a vaření až po nich.
- **Neověřené doplňky:** slabé místo stromu, roztříštění kamene a jeho počáteční narušení se v historii nevyskytly. Výpočet s nimi je `estimate`.
- **Návnada a jídlo** dávají bonus, jen dokud jsou v bance. **Modlitba** jen když běží, samotný výběr nestačí. **Sety** se počítají zvlášť z vybavení a zvlášť z nářadí.
- **Hunting:** průměr se počítá přesně, bez simulace. Stopy se najdou nejpozději na třetí pokus. Po nezdaru s pastí se stopuje znovu, nejmenším počtem kroků, a každý nezdar podle druhu pasti zvedá šanci. Past a návnadu výpočet bere podle volby ve hře, pokud jsou v bance. Level deníku zvedá XP i bonusy.
  - Za 3,5 hodiny historie vyšel skutečný čas o 2 % kratší než spočtený ze skutečných úlovků a úniků. Čtyři úseky delší než 10 minut (bez prvního, který začíná před prvním savem) se liší do 6 %. Úniků bylo 188 proti čekaným 177.
  - Nepočítá se růst deníku během lovu ani delší stopování neobjeveného zvířete.
- **Farming:** se zálivkou, bez hnojiva. Hráč zadá, jak často sklízí, a růst se zaokrouhlí nahoru na jeho návštěvy, takže se mění i pořadí plodin. XP sedí na historii přesně, úroda do několika procent. Choroby a škůdci ubírají průměrné procento úrody.
- **Ranching:** zvíře dává XP každou hodinu, mládě polovinu. Za týden vyšlo 34 646 XP proti skutečným 34 546. Zvířata se řadí podle XP celé ohrady, protože místa na pozemku je málo. Spokojenost, pamlsky a vzácné druhy se nepočítají.
- **Farming a Ranching** se nesrovnávají s ostatními akcemi a nejsou mezi tréninkem na obrazovce Teď, protože běží souběžně s nimi. Návrhy k nim (co osít, koupit, postavit a vylepšit) jsou ve Skillech a co jde hned, je i na obrazovce Teď.
  - Záhon ani pozemek se nenavrhne, dokud nějaký leží ladem, a plodina jen tehdy, když na ni jsou suroviny nebo je jde bez souboje sehnat. Zvíře jen s krmením na den.
  - Stupně ohrad na sebe v datech navazují, proto se jejich ceny sčítají. Ověřené ve hře to není.
- **Fishing:** čas je náhodný mezi dolní a horní mezí. XP přijde i za odpad.

Vzorce jsou porovnané s přírůstky XP a herního času mezi zálohami savu. V úsecích, kde se během nich neměnily bonusy, vychází rozdíl do 5 % (u Smithingu v jednom půlhodinovém úseku 9 %); samotný interval rybaření do 1,1 %. Lokaci a strom save zpětně neuvádí, odvozují se z kořisti; úseky s questovými stromy se proto musí rozpočítat ručně. Ověřené jsou jen staty, které se v historii vyskytly: `PercentXPGained`, `DoubleDamageChance`, `PercentIncreaseRockBreakChance`, `FlatMaxInterval`, `SkipStepChance`, `FlatProficiency` a u krádeží `PercentInterval`. Jakmile výpočet použije jiný, výsledek je `estimate`. GP je vždy `estimate`.

Model přejde na `verified`, až když se od měření liší nejvýše o 10 % ve třech nezávislých úsecích.

### Učení z měření
Konstanty hry se nemění. Pocházejí z herních dat nebo z pravidel hry, a kdyby se ladily podle jedné postavy, chyba by se jen přesunula jinam. Appka se místo toho učí opravný násobek XP nad hotovým výpočtem.

1. Z každého úseku mezi dvěma savy, který projde kontrolou měření, se sečte skutečné XP a XP, které by za stejný čas dal výpočet bez oprav. Poměr proto přežije změnu vybavení.
2. Oprava vznikne od 50 dokončených akcí, a jen když je odchylka větší než 2 % a větší než náhoda, zhruba `2 ÷ √počet`.
3. Násobek je vážený průměr měření a jedničky, kde jednička váží jako 200 akcí. Drží se mezi 0,5 a 2.
4. Když se stejným směrem liší aspoň dvě akce skillu, oprava platí pro celý skill. Bývá to známka chybějícího bonusu nebo špatného pravidla.
5. Váha je nejvýš 5 000 akcí, takže starší zkušenosti slábnou.

- Oprava mění jen XP za hodinu, ne čas, suroviny ani GP. Promítne se do skillů, návrhů i plánu k cíli.
- Opravený výsledek je `estimate` a rozpis ukáže i původní číslo.
- Zkušenosti jsou jen v počítači hráče. Po aktualizaci hry nebo změně vzorců (`MODEL_VERSION`) se začíná znovu.
- Boj, Farming a Ranching se neučí, protože je měření rychlosti nesleduje.

### Výběr skillu (UC-04)
Z každého skillu vzejde nejvýš jeden návrh, vždy hlavní rada podle XP, a k nim nejvýš jeden souboj. Skóre skládá čtyři složky v rozsahu 0–1:

| Složka | Váha | Hodnota |
|---|---|---|
| Zvolený cíl | 0,52 | Plná, když plán chce v tomhle skillu vyšší level a krok je na řadě |
| Chybí jinde | 0,2 | Podle síly mezery, klesá s časem na čtvrtinu. Delší než den už důvodem není |
| Blízké odemknutí | 0,14 | Klesá k nule, když je level 4 hodiny daleko. Jen u skillů |
| Slayer úkol | 0,14 | Klesá stejně podle času do konce úkolu, nejníž na čtvrtinu. Jen u soubojů |
| Zásoby surovin | 0,084 | Plná při zásobách na hodinu a víc |
| Zaostávání | 0,056 | O kolik je level pod průměrem všech skillů |

- Odemknutí se počítá, jen když akci chybí pouze level, dá aspoň o 10 % víc XP, jsou na ni suroviny a zásoby na současnou akci do toho levelu vystačí.
- Důvodem je složka, která ke skóre přispěla nejvíc. Skill bez důvodu se nenavrhne.
- Shodu rozhodne ID skillu. Skill na nejvyšším levelu se vynechá.
- Váhy jsou výchozí odhad a leží na začátku `src/engine/next-steps.ts`.
- Cíl převáží všechny ostatní složky dohromady. Bez cíle platí mezi ostatními poměr 5 : 3 : 2.
- Jiné kroky plánu než trénink a souboj, třeba nákup, se do návrhů nepromítají. Jsou jen na obrazovce Cíle.

**Souboj v návrzích** vybírá `src/engine/fight-options.ts` a boduje `next-steps.ts`:
- Do výběru jdou jen nepřátelé vhodní i bez dozoru, každý v nejlepší vlastněné sestavě. Kvůli cíli se přidá i postoj nebo styl, který krok potřebuje.
- Cíl má u souboje plnou složku, když krok chce zabití právě tohoto nepřítele. U levelu se násobí tím, jak rychle souboj skill trénuje proti nejlepšímu z nabízených, stejně jako zaostávání.
- Zásoby jsou jídlo a střelivo nebo runy, rozhoduje to, co dojde dřív.
- Při shodě vyhraje souboj s vyšším součtem XP.
- Nová výbava nebo oblast na vyšším levelu důvodem není, na rozdíl od odemknutí u skillů.
- Souboje se hledají znovu po pěti minutách, po převléknutí, novém levelu nebo změně cíle. Postup slayer úkolu se bere vždy z posledního savu.

### Vybavení (UC-07)
1. Vzít vlastněné kusy z banky, vybavení i uložených sestav a vyřadit ty s nesplněnými požadavky.
2. Pro každou zbraň, její postoj, kouzlo a střelivo skládat zbytek vybavení slot po slotu. Kouzlo musí mít živel zbraně. Střelivo a runy musí vystačit aspoň na 10 minut.
3. Po každém slotu vyřadit sestavy, které jiná překonává nebo vyrovnává ve všem, co má na souboj s tímhle nepřítelem vliv. Počet kusů každého setu je jedna z porovnávaných vlastností a sestavy s různými zvláštními útoky se neporovnávají.
4. Zbylé sestavy seřadit rychlým odhadem bez náhody. Do 48 z nich projde krátkou simulací a nejlepší čtyři plnou.
5. Přežití (aspoň 99,9 % soubojů) má přednost, pak rozhoduje počet zabití za hodinu a nakonec přijaté poškození.

- Skládání má 0,9 s, rozdělených mezi zbraně. Když zbrani čas dojde nebo je sestav přes tisíc, pokračuje jen s nejslibnějšími a výsledek má `exhaustive: false`. Nejslibnější se berou střídavě z pořadí, kde rozhoduje útok, a z pořadí, kde obrana váží stejně.
- `exhaustive: true` znamená, že se žádná sestava nevynechala při skládání. Pořadí finalistů pořád závisí na rychlém odhadu a na náhodě v simulaci. Proti úplnému prohledání náhodných výběrů skutečného vybavení vyšlo v posledním měření 52 z 54 případů stejně nebo lépe a dva o 1 procentní bod přežití hůř, oba u soubojů s přežitím pod 30 %.
- `safety` je `unknown`, když souboj vypadá bezpečně, ale nepřítel nebo oblast má efekty, které výpočet neumí. Většinu efektů simulace počítá, výjimky a předpoklady popisuje [kontrolní sada](07-combat-control.md#bojové-efekty).
- Kusy s bojovými efekty se porovnávají podle šance efektu. Rychlý odhad zná jen poškození v čase, ostatní efekty se projeví až v simulaci, takže kus s nimi může z výběru vypadnout.
- Obrana a útok losují každý zvlášť, aby lepší brnění náhodně nezměnilo dobu zabití.

### Výběr nepřítele (UC-09)
- Pro každého dostupného nepřítele se rychle najde sestava (méně kombinací a kratší simulace než v UC-07). Na 21 nepřátelích s bezpečnou sestavou byla v průměru o 0,6 % a nejvýš o 4 % pomalejší než po plném hledání, pořadí blízkých nepřátel proto není jisté.
- Když je nasazené vybavení stejně bezpečné a pomalejší nejvýš o 3 %, zůstane doporučené ono.
- Kusy, které souboj nijak nemění, se vybírají podle úspory run a potom podle toho, co už je na sobě. Fire a Air sada mají třeba stejné hodnoty, ale runy šetří každá jen u kouzel svého živlu.
- Souboj k cíli, na který stačí nasazené vybavení, se dělá v něm, pokud převlečení neušetří aspoň minutu a 3 % času.
- K hraní bez dozoru se nepřítel hodí, jen když platí vše: souboj je bezpečný, nemá efekty mimo výpočet, nejtvrdší zásah je pod 25 % zdraví a jídlo, střelivo i runy vystačí aspoň na hodinu.
- Nepřítele, kterého potřebuje cíl, appka připustí i tehdy, když ho postava přežije jen s jídlem. Nejtvrdší zásah pak musí být pod čtvrtinou zdraví i s 15% rezervou, ostatní podmínky platí beze změny. Přednost má styl, který jídlo k přežití nepotřebuje. Mezi běžnými návrhy ani u tréninku skillu se takové souboje neobjeví.
- 25 % je práh, při kterém postava sama jí. Pochází z [neoficiální wiki](https://wikily.gg/melvor-idle-2/combat), v herních datech jsou jen bonusy k němu.
- Jídlo v historii vyléčilo prakticky přesně přijaté poškození (100 778 z 101 112) a kus léčí svou základní hodnotu. Zdraví se tedy samo nedoplňuje a zásoba jídla určuje, jak dlouho jde bojovat.
- Postava jí jen jídlo nasazené do boje. Výdrž se počítá s ním, a když nevystačí na hodinu, návrh řekne, které z banky nasadit.
- Kořist je průměr tabulky dropů s bonusem na dvojnásobek. GP z nepřátel sedí na historii do 8 %, v nejdelším úseku do 1 %.

### Další vylepšení (UC-08)
1. Každý nevlastněný kus, na který má hráč úroveň, se zkusí k nejlepším sestavám z UC-07. Sety, které chtějí víc nových kusů najednou, se tak nenajdou.
2. Zůstane, když přidá aspoň 1 % zabití za hodinu. Proti nebezpečnému nepříteli rozhoduje přežití, aspoň o 3 procentní body.
3. Zdrojem je výroba, obchod, upgrade nebo drop, vždy jen s prokazatelně splněnými požadavky. Čas zahrnuje i chybějící suroviny. Dropy se berou jen od nepřátel, u kterých smrt nehrozí.
4. Řadí se podle přínosu na čas, kratší získání než 10 minut se počítá jako 10 minut. U střeliva se počítá 1 500 kusů.

### Plán k cíli (UC-10)
1. Z cíle se rozvine graf všeho, co může být potřeba: levely, techniky, nákupy, zabití, slayer úkoly, questy, dungeony a předměty. Počítají se i recepty, obchod a oblasti, které hráč teprve odemkne.
2. Uzly se řeší od nejlevnějšího a jen tehdy, když už je vyřešené všechno, na čem závisí. Žádný krok proto nemůže čekat sám na sebe a kruh zůstane nevyřešený.
3. Od cíle dolů se sečte potřebné množství, odečtou se zásoby a pro každou věc se vybere nejrychlejší cesta.
4. Když cíl vyřešit nejde, plán ukáže řetěz až k místu, kde to vázne.

- Kořist z boje se zkouší jen u věcí bez jiného zdroje, nebo když bez ní plán nevyjde. Souboj se počítá u čtyř nejslibnějších dostupných nepřátel, a když mezi nimi není bezpečný, i u čtyř zamčených.
- Cesta s neznámým časem nebo s nebezpečným soubojem má při výběru přirážku 20 hodin. V čase kroku přirážka není.
- Suroviny, které na trénink chybí, jsou v plánu vlastní kroky před ním, s rezervou 5 %. Když zásoby stačí, nic se nepřidá. Vyšší level stejného skillu už spotřebu do nižšího obsahuje, takže se nepočítá dvakrát. Automatika trénuje tou činností, na kterou se suroviny chystaly. Když by kvůli surovinám plán nevyšel, sestaví se bez nich.
- Trénink vybírá po každém odemknutí nejrychlejší akci i se sháněním surovin. Co spotřebuje jeden úsek, s tím už další nepočítá. U bojových skillů nejrychlejší bezpečný souboj ve vhodném postoji.
- Všechny časy vycházejí z dnešních levelů, bonusů a vybavení, u vzdálených cílů jsou proto spíš horní odhad. XP získané cestou plán od tréninku neodečítá.
- Farming a Ranching do času nepatří, protože běží na pozadí. U levelu plán napíše, za jak dlouho ho přinese to, co tam běží teď, u plodiny, jak dlouho roste.
- Čas nemají slayer úkoly, techniky ani hodnosti v guildách. Podmínky astrologických událostí a tratí z questů appka nezná a říká to.
- Limit nákupů v obchodě plán nehlídá.
- Věci vyrobené v questu se použijí i v jeho dalších úkolech, takže se nevyrábějí podruhé.
- Na skutečném savu mají plány všech předmětů, 14 dungeonů a hlavních questů platné pořadí, nebo důvod, proč nejdou. Plán trvá většinou do 5 s, výjimečně kolem 10 s.

**Příprava na nepřítele**, na kterého hráč nemá (`src/engine/preparation.ts`):
1. Souboj jde vyhrát s jídlem, když nejtvrdší zásah i s 15% rezervou nepřesáhne čtvrtinu zdraví, trvá nejvýš 10 minut, jídlo vystačí na 1,5násobek poškození a nejsilnější rána přesáhne brnění nepřítele aspoň o čtvrtinu. Bez poslední podmínky by souboj stál jen na efektech, u kterých není ověřené, že brnění obcházejí.
2. Když to splní dnešní sestava, plán ji napíše a nic nepřidává.
3. Jinak se zkouší příprava za 0 až 128 hodin: levely, které jde za tu dobu vytrénovat, a kusy, které jde za tu dobu získat. Každá doba se zkusí i jen s kusy do desetiny ceny a bez nových kusů, protože nejrychlejší sestava bývá zbytečně drahá. Z nalezené sestavy se vyhodí kusy a levely, bez kterých vyjde příprava i souboj dohromady rychleji. Hledání omezuje počet kroků, ne čas, takže stejný save dá pokaždé stejný plán.
4. Výsledek pro každý styl je jedna cesta v grafu cíle, takže nejlevnější vybere stejný výpočet jako u ostatních kroků.

- Cíl „Slayer úkol“ hledá přípravu na všechna zbývající zabití najednou. Jídlo, runy i střelivo musí vystačit na celý zbytek, co chybí, to si plán nechá vyrobit. Nejtvrdší zásah i tady nesmí ani s 15% rezervou přesáhnout čtvrtinu zdraví, při které postava sama jí. Přežití bez jídla se nečeká: na Royal Bee by k němu nestačilo ani 128 hodin přípravy.
- Zásoby na souboje (`src/engine/fight-supplies.ts`) patří do plánu jako běžné suroviny: jídlo s poloviční rezervou, runy a střelivo s 20% rezervou. K tomu má v bance zůstat zásoba aspoň na hodinu, jinak souboj bez dozoru začít nejde. Když tolik nezbývá, doplní se na dvě hodiny, aby se výroba a souboj nestřídaly po pár minutách.
- Doplňuje se nasazené jídlo. Když ho vyrobit nejde, vybere se jiné, které vyléčí nejvíc za čas výroby. Co jde získat jen z boje, se nepočítá. Střelivo, na které je potřeba vyšší level, plán doplňuje taky, když ho kvůli souboji stejně získává.
- Kvůli souboji, který by postava nepřežila ani s jídlem, se nic nevyrábí. Zásoby na průchod dungeonem a na trénink bojových skillů plán zatím nepočítá.
- Když by zásoby na dnešní sestavu trvaly přes hodinu, hledá se i příprava na lepší a vybere se rychlejší cesta.
- Plán jde upravit (`src/engine/plan-choices.ts`) a úpravy jsou součástí cíle, takže podle nich jede i automatika. Vypnutá činnost zmizí ze zdrojů předmětů, z tréninku i z návrhů pro tenhle cíl. Co přímo chce quest nebo cíl, vypnout nejde. Když bez vypnuté činnosti cesta není, plán to řekne.
- Vlastní příprava je krok navíc před zvoleným krokem, např. 200 síťek před Huntingem. Splnění se pozná podle počtu kusů, které postava za celou hru získala. Podle zásoby v bance by se příprava po každé spotřebě vrátila.
- Připravují se nejvýš dva souboje z plánu, další mají jen upozornění. První hledání trvá asi 45 s, u nejtěžších nepřátel přes minutu a půl, výsledek platí 15 minut.
- Výsledek nemusí být nejlepší možný. Hledání zkouší jen několik dob přípravy a trénink počítá v dnešním vybavení.

### Jak to dopadlo (UC-11)
Appka sama pozná dlouhý běh jedné akce a porovná ho s odhadem, který si poznamenala na začátku. Je to v `src/measurement/run-log.ts` a `run-check.ts`.

- **Čas** se bere z počítadel hry, takže zahrnuje i postup při vypnuté hře. Appka musí být zapnutá, když akce začíná. Potom může být vypnutá, protože začátek má uložený.
- **Mezera mezi savy** patří akci, když v ní akce zabrala aspoň 95 % odehraného času. Když se po mezeře změnila akce ve stejném skillu, běh skončí před ní, protože okamžik změny nejde poznat.
- **Změna výbavy** začne nový běh. Po mezeře delší než 5 minut navíc odhad zahodí. Slot, který se jen vyprázdnil, běh nepřeruší.
- **Ukáže se** běh, který trval aspoň 2 hodiny a akce v něm běžela aspoň 10 minut. Pamatuje se posledních 20.
- **Verdikt:** rozdíl do 10 % znamená, že odhad sedí. Když se aspoň 10 minut nic nedělo, porovná se doba běhu s odhadem zásob. Důvod zastavení ze savu nejde poznat.
- **Souboje** se počítají v tom, co má hráč na sobě. Zásoby jsou známé, jen když nosí některou z doporučených sestav.

Běhy se zatím nepoužívají k učení a neporovnávají se s tím, co appka ten večer navrhla.

Na historii savů jde zpětně ověřit jen noci, ve kterých skill dělal téměř celou dobu jedinou akci. Všechny tři sedí do 1 %: Rune Essence 15,3 h průměrně 9 409 XP/h proti odhadu 9 383, Sapphire Vein 14,9 h 15 639 proti 15 522 a Windswept Shores 8,5 h 11 816 proti 11 729.

### Upozornění na konec akce (UC-11)
Rozhoduje `src/measurement/run-alert.ts`, zobrazuje `src/web/Alert.tsx`.

- **Skončilo:** hra dál ukládá, ale počítadla času všech skillů i boje aspoň minutu stojí. Nespoléhá se na to, co save uvádí jako běžící akci.
- **Brzy skončí:** zásoby vystačí na méně než 10 minut. U skillu se počítají znovu s každým savem, u souboje se od odhadu ze začátku odečte uplynulý čas. Odhad počítá s nasazeným jídlem.
- **Co dál:** první návrh jako na obrazovce Teď, tedy i s cílem a vyřazenými skilly. Končící akce se znovu nenavrhne.
- **Systémové upozornění** posílá prohlížeč, jen když ho hráč zapne a má appku otevřenou. Každé přijde jednou. Vypnutá hra neukládá, takže se během ní nic neohlásí.

### Co jde udělat hned (UC-04, UC-11)
Hledá to `src/engine/chores.ts`. Nejsou to návrhy tréninku, běžící akci nepřeruší a pořadí návrhů nemění.

- **Volné body v Astrology:** počet bodů a uzly, na které hráč splňuje level. Hra podle historie nevyžaduje předchozí uzel v řadě, na 13 savech ho dva uzly neměly.
- **Zralá úroda:** podle savu, u rostoucích plodin i podle času, kdy mají dozrát.
- **Prázdné záhony:** navrhne plodinu s nejvíc XP za hodinu, na kterou má hráč level i suroviny aspoň na jeden záhon.

Skilly, které hráč vyřadil z návrhů, se vynechají.

### Co chybí jinde (UC-04, UC-11)
Hledá to `src/engine/gaps.ts` a obě obrazovky to ukazují v přehledu „Co ti kde chybí“. Síla mezery je v závorce.

- **Uzly v Astrology:** hráč má na uzel bod, ale chybí mu level jiného skillu (1), nebo to potká hned další bod (0,7). Bod přibude s každým prahem `MinorNodeUnlockKnowledge`. Na 13 savech a 156 záznamech nebylo nikdy odemčeno víc uzlů, než tenhle výpočet dovoluje. Dokud jde bod dát jinam, mezera to není.
- **Questy** (0,8), kterým chybí jen level.
- **Vybavení** (0,7), které hráč má, ale nemá na ně level, a chce vyšší level než to nasazené. Jestli je opravdu lepší, výpočet neověřuje.
- **Akce zamčené levelem jiného skillu**, které by daly aspoň o 10 % víc XP (podle zlepšení).
- **Suroviny** na odemčenou akci, která by dala aspoň o 10 % víc XP než ta, na kterou zásoby jsou. Počítá se množství na hodinu výroby. Shánění delší než 2 hodiny se nenavrhuje a síla klesá s jeho délkou.

Farming, Ranching, Prayer a Slayer se v přehledu ukážou, ale návrh z nich nevznikne, protože nejde o aktivní akce s výpočtem.

### Bez dozoru (UC-11)
Výpočet je v `src/engine/unattended.ts`.

- Z každého skillu se vybere jedna odemčená akce, které zásoby vystačí na zadanou dobu s 10% rezervou, a k tomu jeden souboj vhodný bez dozoru. Rezerva je kvůli tomu, že s vyššími levely se akce zrychlují.
- Pořadí určuje `0,5 × cíl + 0,2 × chybí jinde + 0,15 × slayer úkol + 0,15 × postup`. Level, který chybí jinde, se počítá celý, i když přijde brzy, předmět jen podle času, který shánění zabere. Cíl a úkol se počítají jako část doby, kterou opravdu zaberou, takže krátký krok k cíli celou noc nepřeváží. Postup je počet získaných levelů proti nejlepší možnosti.
- Co skončí dřív, je ve zvláštním seznamu, když ze skillu nic nevydrží nebo by to i tak přineslo víc.
- Thieving a Agility se bez dozoru nedoporučují. Postavu zraňují a appka neumí spočítat, jestli to přežije.
- XP se počítá dnešní rychlostí po celou dobu, je to tedy spíš spodní odhad.
- Vypnutá hra postup dopočítá. Na historii savů je ověřeno 15 hodin v kuse bez zkrácení, delší běh ne, a obrazovka to nad 15 hodin říká. Limit herní data neuvádějí, znají jen bonus `FlatOfflineTime`.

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

- **Teď** (UC-02, 04, 05): úvodní stránka, nejvýše tři návrhy a běžící akce. Nejdřív ukáže skilly a souboj doplní, až ho najde.
- **Skilly** (UC-03): seznam skillů, po otevření tabulka akcí s přepínačem XP/h a GP/h.
- **Vybavení** (UC-07 až 09): výběr nepřítele, porovnání sestav po slotech, další vylepšení.
  Výpočet se opakuje po pěti minutách, po převléknutí nebo tlačítkem, ne s každým savem.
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
