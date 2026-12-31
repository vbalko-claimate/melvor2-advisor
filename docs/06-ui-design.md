# UI návrh

Klikací prototyp: [`design/prototype.html`](../design/prototype.html). Otevře se přímo v prohlížeči, bez instalace.

Názvy a základní hodnoty akcí odpovídají hře. Postava, její stav, bojová čísla a bonusy jsou vymyšlené. Lišta „Stav ukázky“ přepíná stavy z [design plánu](03-design-plan.md) a do appky nepatří.

## Obrazovky

| Obrazovka | Na co odpovídá | Use cases | Task |
|---|---|---|---|
| Teď | Co mám dělat a jak dlouho to potrvá? | UC-01, UC-02, UC-04, UC-05 | T-12, T-19 |
| Skilly | Která akce je v tomto skillu nejlepší? | UC-03 | T-18 |
| Vybavení | Co si vzít, co si pořídit a s kým bojovat? | UC-07, UC-08, UC-09 | T-26 |
| Cíle | Jaké kroky mi zbývají? | UC-10 | T-28 |
| Rozpis výpočtu | Jak to číslo vzniklo? | UC-06 | T-18 |

## Hlavní rozhodnutí

- **Nadpis je rada.** „Těž Gold Ore“ místo „Doporučení“. Důvod a čas jsou hned pod ním.
- **Jeden hlavní návrh, dva vedlejší.** Hráč nemusí porovnávat dlouhý seznam.
- **Obrázek podle skillu.** Scéna dolu, kovárny nebo lesa ukáže typ činnosti na první pohled. Kresby jsou vlastní, ne z hry.
- **Číslo vede k výpočtu.** XP/h ve skillech i tlačítko „Jak to vyšlo“ otevřou stejný boční panel.
- **Jistota slovem.** `ověřeno`, `odhad`, `bezpečné`, `riskantní`. Barva význam jen podporuje.

## Vzhled

| Prvek | Světlý režim | Tmavý režim | Použití |
|---|---|---|---|
| Podklad | `#ffffff` | `#0e2024` | Stránka |
| Text | `#10272b` | `#eaf3f1` | Hlavní text |
| Zóna | `#e2efec` | `#17323a` | Vybraný řádek, souhrn |
| Petrolejová | `#143c42` | `#09171a` | Menu a hlavní návrh |
| Rumělková | `#c8380f` | `#ff8a62` | Hlavní akce, výběr, varování |
| Zelená | `#0f6b57` | `#7fd6bd` | Ověřeno, bezpečné, hotovo |

- **Nadpisy:** Grenze 700. **Text:** Alegreya Sans, číslice stejné šířky.
- Prototyp načítá písma z Google Fonts. Appka je musí mít přibalená, protože nemá nic posílat ven.
- Ovládací prvky mají výšku 44 px, odkazy v tabulkách 32 px.

## Chování podle šířky

| Šířka | Změna |
|---|---|
| nad 860 px | Menu vlevo, scéna vedle textu |
| do 860 px | Menu nahoře, scéna nad textem, skilly jako vodorovný seznam |
| do 600 px | Návrhy pod sebou, sloupec „Výpočet“ jen v rozpisu |

## Co prototyp neukazuje
- Výběr z více postav, přehled celé banky a loadoutů (UC-01).
- Akce s nevyhodnotitelným požadavkem (UC-03).

Výběr cíle boje (UC-09) prototyp také neukazuje. V appce je pod sestavou: přepínač XP, GP, slayer úkol a předmět, pod ním zvlášť nepřátelé bezpeční bez dozoru a jen s dozorem.

Obrazovka Teď má nahoře přepínač Teď a Bez dozoru (UC-11). Bez dozoru se zadá počet hodin. Hlavní návrh vypadá stejně jako jinde, pod ním jsou tabulky toho, co vydrží, co skončí dřív a co se bez dozoru nehodí. Když akce skončí nebo jí brzy dojdou zásoby, je to v pruhu nahoře na každé obrazovce. Část „Jak to dopadlo“ srovnává dlouhé běhy s odhadem, na obrazovce Teď jen poslední z posledních 12 hodin. Pod návrhy je „Co můžeš udělat hned“, když je co. Obě části končí přehledem „Co ti kde chybí“: co chybí a proč to hráč potřebuje.

Zadání cíle (UC-10) je v appce pod plánem: přepínač level, předmět, dungeon, quest a nepřítel, výběr a u levelu nebo předmětu číslo. Bez cíle je výběr na obrazovce sám. Nad ním jsou zbývající kroky, hotové jsou sbalené pod nimi. Kroky, které na nic nečekají, mají štítek „na řadě“.

Plán je nejdřív graf: vpravo cíl, před ním kroky, které k němu vedou, čáry ukazují, co na čem závisí. Čím jde začít, má zelený okraj a štítek „na řadě“. Vybraný krok má pod grafem podrobnosti. Přepínač ukáže tytéž kroky jako seznam. Naplánovat jde i z Vybavení u příliš silného nepřítele a ze Skillů u zamčené akce.

Farming a Ranching mají v části Skilly vlastní přehled: nahoře návrhy, co udělat hned a co až to půjde, potom co běží, a pod tím volby po druzích záhonů nebo zvířata. Číslo opravené podle měření má poznámku v tabulce a vysvětlení v rozpisu.

Ostatní části se navrhnou v rámci tasků uvedených u obrazovek.
