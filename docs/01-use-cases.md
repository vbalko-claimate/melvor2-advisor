# Use cases

**Aktér:** hráč s Melvor Idle 2 ze Steamu na stejném počítači.
**Priorita:** P1 = první použitelná verze, P2 = vybavení a boj, P3 = plánování.

| ID | Use case | Priorita |
|---|---|---|
| UC-01 | Načíst stav postavy | P1 |
| UC-02 | Sledovat změny za běhu hry | P1 |
| UC-03 | Zjistit, co trénovat v jednom skillu | P1 |
| UC-04 | Zjistit, který skill trénovat teď | P1 |
| UC-05 | Změřit skutečnou rychlost | P1 |
| UC-06 | Rozepsat doporučení | P1 |
| UC-07 | Najít nejlepší vybavení na nepřítele | P2 |
| UC-08 | Najít další vylepšení vybavení | P2 |
| UC-09 | Vybrat, s kým bojovat | P2 |
| UC-10 | Naplánovat cestu k cíli | P3 |
| UC-11 | Vybrat, co nechat běžet bez dozoru | P2 |

## UC-01 Načíst stav postavy
Hráč spustí appku a vidí svou postavu, aniž by cokoli exportoval.

1. Appka najde instalaci hry a složku se savy.
2. Při více postavách nabídne výběr, jinak otevře jedinou.
3. Zobrazí XP a levely skillů, měny, banku, vybavení, loadouty a právě běžící akci.

**Výjimky:** hra nebo save nenalezeny (hráč zadá cestu ručně); neznámá verze savu (varování a jen části, které se podařilo přečíst).

**Hotovo, když:**
- XP, měny a vybavení odpovídají hodnotám ve hře.
- Save má po načtení stejný obsah jako před ním, pokud ho mezitím nepřepsala hra.
- Neznámá komponenta nezastaví načtení ostatních.

## UC-02 Sledovat změny za běhu hry
Hráč nechá appku otevřenou vedle hry a údaje se samy obnovují.

**Výjimky:** save je zrovna rozepsaný (appka ponechá poslední platný stav a zkusí to znovu).

**Hotovo, když:**
- Změna savu se projeví do 5 sekund.
- Rozepsaný soubor nikdy nezpůsobí prázdnou obrazovku ani nesmyslný stav.
- U dat je vidět jejich stáří.

## UC-03 Zjistit, co trénovat v jednom skillu
Hráč vybere skill a cíl (XP/h nebo GP/h) a dostane seřazené akce.

1. Appka vyřadí akce, na které hráč nemá požadavky.
2. U zbytku spočítá rychlost se známými bonusy.
3. U akcí se surovinami ukáže, na jak dlouho vystačí zásoby v bance.
4. Zvlášť ukáže nejbližší akce, které se odemknou, a co k tomu chybí.

**Hotovo, když:**
- Žádná doporučená akce nemá nesplněný požadavek.
- Akce s nevyhodnotitelným požadavkem je označená, ne tiše vyřazená.
- Akce bez surovin není na prvním místě bez upozornění.

## UC-04 Zjistit, který skill trénovat teď
Hráč neví, co dál, a chce nejvýše tři návrhy napříč skilly s důvodem.

Důvodem může být level nebo předmět, který chybí jinde (např. Smithing 50 pro uzel v Astrology), blízké odemknutí, nevyužité suroviny, zaostávající skill nebo požadavek cíle z UC-10.

**Hotovo, když:**
- Každý návrh má jednu konkrétní akci, důvod a odhad času.
- Pořadí je pro stejný stav vždy stejné.
- Hráč může skill z návrhů vyřadit.

## UC-05 Změřit skutečnou rychlost
Appka z po sobě jdoucích savů spočítá skutečné XP/h a porovná je s výpočtem.

**Výjimky:** změna akce, pauza nebo offline postup během měření (úsek se rozdělí nebo zahodí).

**Hotovo, když:**
- Měření uvádí délku úseku a počet vzorků.
- Odchylka nad 10 % označí výpočet dané akce za neověřený.

## UC-06 Rozepsat doporučení
Hráč rozklikne doporučení a vidí, z čeho vzniklo.

**Hotovo, když:**
- Je vidět základ, každý započtený bonus s jeho zdrojem a výsledek.
- Jsou vypsané nezapočtené bonusy a neověřené vzorce.

## UC-07 Najít nejlepší vybavení na nepřítele
Hráč vybere nepřítele a dostane nejlepší sestavu z toho, co vlastní.

1. Appka porovná styly boje a sestavy, na které má hráč požadavky.
2. Ukáže šanci na zásah, max hit, odhad doby zabití a přijaté poškození.
3. Ukáže rozdíl proti aktuální sestavě po slotech.

**Výjimky:** žádná sestava není bezpečná (appka to řekne a uvede, co chybí).

**Hotovo, když:**
- Sestava respektuje sloty, obouruční zbraně, munici a požadavky.
- Je započtený bonus setu.
- Spočítaný max hit a šance na zásah souhlasí s hrou v kontrolní sadě soubojů.

## UC-08 Najít další vylepšení vybavení
Hráč chce vědět, který kus si má pořídit jako další.

**Hotovo, když:**
- Každý návrh uvádí způsob získání (výroba, obchod, upgrade, drop) a co chybí.
- Návrhy jsou seřazené podle přínosu vůči odhadu času.

## UC-09 Vybrat, s kým bojovat
Hráč vybere cíl (XP, GP, slayer úkol nebo konkrétní drop) a dostane vhodné nepřátele.

**Hotovo, když:**
- Nebezpečný nepřítel není doporučený pro nečinné hraní.
- U dropu je vidět očekávaný čas do získání.

## UC-10 Naplánovat cestu k cíli
Hráč zadá cíl (level, předmět, dungeon, quest, nepřítel nebo zamčená akce) a dostane graf kroků, které k němu vedou. U nepřítele, na kterého nemá, je v něm i potřebné vybavení a levely.

**Hotovo, když:**
- Kroky na sebe navazují: každý požadavek splňuje stav nebo dřívější krok.
- Plán se po změně stavu přepočítá a splněné kroky odškrtne.
- Cyklický nebo nesplnitelný cíl skončí vysvětlením.

## UC-11 Vybrat, co nechat běžet bez dozoru
Hráč zadá, kolik hodin u hry nebude, třeba přes noc. Dostane akce a souboj, které celou dobu vydrží, a co za ni přinesou.

**Výjimky:** nic nevydrží (appka to řekne a ukáže, co skončí dřív).

**Hotovo, když:**
- U každé možnosti je vidět, na jak dlouho vystačí zásoby a na jaký level se hráč dostane.
- Mezi hlavní možnosti nepatří nic, čemu zásoby dojdou dřív, ani nic, kde postava může bez dozoru umřít.

## Mimo rozsah
- Úprava savu, automatické klikání nebo jiné ovládání hry. Appka jen umí předat pokyn místnímu doplňku, pokud si ho hráč sám přidá.
- Cloudová verze, účty a sdílení postav.
- Mobilní verze hry.
