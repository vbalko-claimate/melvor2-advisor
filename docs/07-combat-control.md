# Kontrolní sada soubojů

Podklad pro bojové vzorce (T-22, T-23). Čísla pocházejí z rozdílů statistik mezi zálohami savu. Do sady patří jen úseky, kde se bojovalo jedním stylem a známe použité vybavení.

## Šance na zásah
Síla útoku i obrany je `(efektivní úroveň + 9) × (bonus + 64)`. Efektivní úroveň zahrnuje bonusy z astrologie a postoje. Proti magii se obranná úroveň skládá z 30 % Defence a 70 % Magic, jak uvádějí herní data.

- Útok aspoň stejně silný jako obrana: `1 − obrana ÷ (2 × útok)`
- Jinak: `útok ÷ (2 × obrana)`

Dřívější vzorec z RuneScape se liší jen přičtenými jedničkami. Na snímcích ze hry dělá rozdíl nejvýš 0,02 procentního bodu, měřením je tedy rozlišit nejde.

| Kdo na koho | Styl útoku | Pokusů | Naměřeno | Vzorec |
|---|---|---|---|---|
| postava → Red Slime | Melee | 292 | 81,2 % | 84,0–86,1 % |
| postava → Blue Slime | Melee | 437 | 69,1 % | 66,9–67,4 % |
| postava → Rainbow Slime | Melee | 1 868 | 37,4 % | 34,9–35,5 % |
| Red Slime → postava | Ranged | 302 | 26,8 % | 21,0–27,3 % |
| Blue Slime → postava | Magic | 473 | 79,7 % | 80,0–81,6 % |
| Rainbow Slime → postava | Magic | 2 224 | 90,5 % | 90,1–90,9 % |
| Mangrove Strider → postava | Melee | 3 066 | 31,4 % | 26,1–33,9 % |
| Rainbow Slime → postava (16. 12.) | Magic | 401 | 63,6 % | 67,1 % |

Rozsah vzniká tím, že se v úseku měnila úroveň nebo postoj. Všech osm měření leží v mezích náhody (tři směrodatné odchylky). Sedm z nich je ale z jednoho úseku a postava v nich útočí jen v Melee. Ranged a Magic doplňují snímky ze hry níže.

Vynechané jsou útoky postavy na Mangrove Stridera (střídaly se dva postoje s jinou obranou) a střelba na Rainbow Slime 16. 12. (použitá kuše v savu není nasazená).

## Poškození
- **Základ pro Melee a Ranged:** `⌊10 × (2,2 + úroveň ÷ 10 + (úroveň + 17) × bonus síly ÷ 640)⌋`
- **Odolnost:** `ochrana ÷ (ochrana + síla útočníka)`, kde ochrana je součet `ProtectionRatings` a síla `PowerRatings`. Je nejvýš 70 %, na tenhle strop ale žádné měření nedosáhlo. U postavy se pak násobí úpravou z trojúhelníku stylů (±15 %), u nepřítele ne.
- **Max hit:** základ se upraví trojúhelníkem stylů (±10 %), vynásobí procentem útoku a sníží o odolnost cíle. Každý krok se zaokrouhluje dolů.
- **Min hit** se odolností snižuje stejně, nejméně na 1.
- **Základ pro Magic:** `⌊max hit kouzla × (1 + bonus poškození) × (1 + (úroveň + 1) ÷ 200)⌋`. Výhoda živlu (±15 %) se násobí s trojúhelníkem stylů, nesčítá.

### Obrazovka hry: Ranged
Willow Boomerang, postoj Accurate, bez modliteb, ochrana 436, verze 0.11.9-alpha.7. Vzorec dává stejné číslo ve všech řádcích.

| Hodnota | Hobgolbin | Mangrove Caterpillar |
|---|---|---|
| Přesnost postavy | 3 300 | 3 300 |
| Šance postavy na zásah | 75 % | 14 % |
| Max hit postavy | 127 | 111 |
| Odolnost nepřítele | 4 % | 16 % |
| Šance nepřítele na zásah | 12 % | 46 % |
| Max hit nepřítele | 14 | 116 |
| Odolnost postavy | 46 % | 23 % |

### Obrazovka hry: Melee
Mithril Sword, postoj Slash, Bone Casing, bez modliteb, ochrana 617. Předpověď vznikla před pořízením snímku.

| Hodnota | Předpověď | Hra: Mangrove Caterpillar |
|---|---|---|
| Přesnost postavy | 9 128 | 9 128 |
| Šance postavy na zásah | 52 % | 52 % |
| Max hit postavy | 93 | 93 |
| Odolnost nepřítele | 9 % | 9 % |
| Šance nepřítele na zásah | 33 % | 33 % |
| Max hit nepřítele | 99 | **98** |
| Odolnost postavy | 34 % | 34 % |

Rozdíl o 1 způsobilo zaokrouhlení posledního kroku na nejbližší číslo. Se zaokrouhlením dolů sedí všechny hodnoty Melee i Ranged. Snímek s Hobgolbinem zachytil chvíli mezi souboji a ukazuje jen hodnoty bez odolnosti: max hit 102 a min hit 6, obojí podle vzorce.

### Obrazovka hry: Magic
Mystic Fire Wand, kouzlo Fire Wave, postoj Defensive (ve hře „Focused“), bez modliteb, ochrana 647. Předpověď vznikla před pořízením snímků a sedí celá. Max hit postavy v ní nebyl, vzorec pro kouzla je odvozený až z těchto snímků.

| Hodnota | Hobgolbin | Mangrove Caterpillar |
|---|---|---|
| Přesnost postavy | 7 168 | 7 168 |
| Šance postavy na zásah | 91 % | 70 % |
| Šance nepřítele na zásah | 14 % | 51 % |
| Max hit nepřítele | 6 | 89 |
| Odolnost postavy | 73 % | 41 % |
| Max hit postavy (odvozený) | 102 | 110 |

### Průměrný zásah v historii
Průměr je `(1 + max hit) ÷ 2`. Nezávislá kontrola na čistých úsecích, kde se ochrana neměnila:

| Nepřítel | Styl | Zásahů | Naměřeno | Vzorec |
|---|---|---|---|---|
| Mind Golbin | Magic | 229 | 6,5 | 6,5 |
| Rainbow Slime (16. 12.) | Magic | 255 | 36,2 | 36,0 |
| Rainbow Slime (21. 12.) | Magic | 2 012 | 36,2 | 36,5 |
| Blue Slime | Magic | 377 | 10,9 | 11,5 |
| Red Slime | Ranged | 81 | 6,3 | 7,0 |
| Mangrove Strider | Melee | 962 | 23,6 | 25,0 |

U Mangrove Stridera je rozdíl 6 % větší, než odpovídá náhodě. Příčinu neznáme.

## Celý souboj
Výpočet v `src/engine/fight.ts` přehraje souboj mnohokrát s pevným semínkem, takže stejný vstup dá stejný výsledek. Zahrnuje kritické zásahy, ward, brnění, vícenásobné a zvláštní útoky, trojúhelník stylů, živly a tmu.

**Snímky ze hry:** staty postavy a nepřítele spočítané přímo ze savu dávají stejná čísla jako všech šest snímků výše.

**Čas a XP podle počítadel hry:**

| Co | Úsek | Naměřeno | Výpočet |
|---|---|---|---|
| Prodleva před dalším nepřítelem | 21. 12. (986 zabití) | 3,02 s | 3,00 s |
| Čas boje, jen Melee | 21. 12. | 13 891 s | 13 664 s |
| XP do Hitpoints, jen poškození | sedm úseků | 274,0 až 13 284,4 | stejná čísla |
| XP do Hitpoints s nepřítelem s brněním (5× Grumpy Golem) | 17. 12. | 8 052,2 | 8 052,2 |

Grumpy Golem potvrzuje bonus XP za brnění poraženého nepřítele. V posledním úseku je XP o 8 % víc než z poškození, protože v něm přibyla hodnost Hitpoints guild s bonusem 10 %. V úsecích s lukem a magií trval boj o 2 až 35 % déle, než odpovídá počtu útoků. U dvou z nich (12. a 15. 12.) v bance došly šípy nebo runy, takže postava nejspíš stála, zatímco nepřítel útočil dál. U ostatních příčinu neznáme a čas boje je tam neověřený.

**Doba zabití a poškození na jedno zabití.** Vybavení uvnitř úseku ze savu neznáme, rozsah proto dávají sestavy z jeho začátku a konce:

| Nepřítel | Zabití | Útoků naměřeno | Výpočet | Poškození naměřeno | Výpočet |
|---|---|---|---|---|---|
| Red Slime (21. 12.) | 121 | 2,41 | 2,07–2,29 | 4,2 | 2,8–4,1 |
| Blue Slime (21. 12.) | 120 | 3,64 | 3,48–4,05 | 34,1 | 32,9–37,9 |
| Mangrove Strider (21. 12.) | 597 | 4,13 | 4,08–6,29 | 38,1 | 34,0–68,0 |
| Rainbow Slime (21. 12.) | 116 | 16,10 | 11,88–13,64 | 628 | 459–514 |

U slimů appka zatím nepočítá léčení (vlastnost Slime). Rainbow Slime se vyléčil asi o třetinu svého zdraví, proto vyjde o 18 až 36 % útoků navíc. Kvůli těmto efektům a nejistému vybavení zůstává každý souboj `estimate`.

### Co ověřené není
- Kritické zásahy, ward, vliv brnění na poškození, tma a imunita. Pravidla jsou z dekompilace, historie k nim nemá dost dat.
- Bojové efekty (léčení, jed, krvácení, omráčení), vysávání životů, odražené poškození a bonusy s podmínkou se nepočítají. Rozpis je uvádí v `notApplied`.
- Přežití se počítá pro jeden souboj s plným zdravím a bez jídla.
- Vzorec kouzla s `úroveň` místo `úroveň + 1` dává na snímcích stejná čísla.
- Procentní bonusy k max hitu, přesnosti a úhybu a zvláštní útoky v sadě nejsou.
- Max hit postavy z kontrolních snímků stojí na jedné zbrani a jedné úrovni pro každý styl.
