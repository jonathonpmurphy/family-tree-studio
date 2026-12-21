/**
 * demo-shire.js — Built-in Tolkien Shire Demo GEDCOM (Baggins · Took · Brandybuck · Gamgee).
 * Keeps the public GitHub Pages app 100% free of private family data while greeting
 * visitors with a playful Tolkien Shire Easter egg on first launch.
 */

export const SHIRE_DEMO_GEDCOM = `0 HEAD
1 SOUR Red Book of Westmarch
2 NAME Red Book of Westmarch (Shire Archive)
2 _TREE The Shire — Baggins & Took Lineage
1 DATE 25 Dec 2026
1 GEDC
2 VERS 5.5.1
2 FORM LINEAGE-LINKED
1 CHAR UTF-8
0 @S1@ SOUR
1 TITL The Red Book of Westmarch, Thain's Book Copy
1 AUTH Bilbo & Frodo Baggins
0 @S2@ SOUR
1 TITL Great Smials Family Rolls (Tuckborough)
1 AUTH Paladin Took II
0 @S3@ SOUR
1 TITL Mathom-House Census of the Westfarthing
1 AUTH Mayor Will Whitfoot
0 @S4@ SOUR
1 TITL Brandy Hall Chronicles of Buckland
1 AUTH Meriadoc Brandybuck
0 @I1@ INDI
1 NAME Frodo /Baggins/
2 GIVN Frodo
2 SURN Baggins
1 SEX M
1 BIRT
2 DATE 22 Sep 1368
2 PLAC Brandy Hall, Buckland, The Shire
2 SOUR @S1@
1 RESI
2 DATE 1389
2 PLAC Bag End, Hobbiton, The Shire
2 SOUR @S1@
1 OCCU Ring-bearer & Deputy Mayor of Michel Delving
2 DATE 1419
2 PLAC Hobbiton, The Shire
1 EVEN Departed over the Sea from the Grey Havens
2 TYPE Voyage West
2 DATE 29 Sep 1421
2 PLAC Grey Havens, Gondor
2 SOUR @S1@
1 NOTE Adopted heir of Bilbo Baggins after the boating tragedy on the Brandywine River. Carried the One Ring from Bag End to Mount Doom and completed the Red Book of Westmarch before sailing West.
1 FAMC @F1@
0 @I2@ INDI
1 NAME Drogo /Baggins/
2 GIVN Drogo
2 SURN Baggins
1 SEX M
1 BIRT
2 DATE 1308
2 PLAC Hobbiton, The Shire
2 SOUR @S1@
1 DEAT
2 DATE 1380
2 PLAC Brandywine River, Buckland, The Shire
2 SOUR @S4@
1 NOTE Known across the Westfarthing for his warmth and fondness for hearty suppers at Brandy Hall with his father-in-law, the Master of Buckland.
1 FAMC @F2@
1 FAMS @F1@
0 @I3@ INDI
1 NAME Primula /Brandybuck/
2 GIVN Primula
2 SURN Brandybuck
1 SEX F
1 BIRT
2 DATE 1320
2 PLAC Brandy Hall, Buckland, The Shire
2 SOUR @S4@
1 DEAT
2 DATE 1380
2 PLAC Brandywine River, Buckland, The Shire
2 SOUR @S4@
1 NOTE Youngest daughter of Gorbadoc Brandybuck and Mirabella Took; first cousin once removed to Bilbo Baggins.
1 FAMC @F3@
1 FAMS @F1@
0 @I4@ INDI
1 NAME Fosco /Baggins/
2 GIVN Fosco
2 SURN Baggins
1 SEX M
1 BIRT
2 DATE 1264
2 PLAC Hobbiton, The Shire
2 SOUR @S3@
1 DEAT
2 DATE 1360
2 PLAC Hobbiton, The Shire
2 SOUR @S3@
1 FAMC @F4@
1 FAMS @F2@
0 @I5@ INDI
1 NAME Ruby /Bolger/
2 GIVN Ruby
2 SURN Bolger
1 SEX F
1 BIRT
2 DATE 1268
2 PLAC Budgeford, Eastfarthing, The Shire
2 SOUR @S3@
1 DEAT
2 DATE 1362
2 PLAC Hobbiton, The Shire
1 FAMC @F10@
1 FAMS @F2@
0 @I6@ INDI
1 NAME Gorbadoc /Brandybuck/
2 GIVN Gorbadoc
2 SURN Brandybuck
1 SEX M
1 BIRT
2 DATE 1260
2 PLAC Brandy Hall, Buckland, The Shire
2 SOUR @S4@
1 OCCU Master of Buckland
2 DATE 1310
2 PLAC Brandy Hall, Buckland, The Shire
1 DEAT
2 DATE 1363
2 PLAC Brandy Hall, Buckland, The Shire
2 SOUR @S4@
1 NOTE Known as "Broadbelt" for his generous hospitality and legendary tables at Brandy Hall.
1 FAMC @F5@
1 FAMS @F3@
0 @I7@ INDI
1 NAME Mirabella /Took/
2 GIVN Mirabella
2 SURN Took
1 SEX F
1 BIRT
2 DATE 1260
2 PLAC Great Smials, Tuckborough, The Shire
2 SOUR @S2@
1 DEAT
2 DATE 1360
2 PLAC Brandy Hall, Buckland, The Shire
2 SOUR @S2@
1 NOTE Youngest of the three remarkable daughters of the Old Took — sister to Belladonna (Bilbo's mother) and Donnamira.
1 FAMC @F6@
1 FAMS @F3@
0 @I8@ INDI
1 NAME Largo /Baggins/
2 GIVN Largo
2 SURN Baggins
1 SEX M
1 BIRT
2 DATE 1220
2 PLAC Hobbiton, The Shire
2 SOUR @S3@
1 DEAT
2 DATE 1312
2 PLAC Hobbiton, The Shire
1 FAMC @F7@
1 FAMS @F4@
0 @I9@ INDI
1 NAME Tanta /Hornblower/
2 GIVN Tanta
2 SURN Hornblower
1 SEX F
1 BIRT
2 DATE 1225
2 PLAC Longbottom, Southfarthing, The Shire
2 SOUR @S3@
1 DEAT
2 DATE 1318
2 PLAC Hobbiton, The Shire
1 NOTE From the celebrated Hornblower family of Longbottom, pioneers of Shire pipe-weed cultivation.
1 FAMS @F4@
0 @I10@ INDI
1 NAME Marmadoc /Brandybuck/
2 GIVN Marmadoc
2 SURN Brandybuck
1 SEX M
1 BIRT
2 DATE 1217
2 PLAC Brandy Hall, Buckland, The Shire
2 SOUR @S4@
1 OCCU Master of Buckland
1 DEAT
2 DATE 1310
2 PLAC Brandy Hall, Buckland, The Shire
2 SOUR @S4@
1 FAMC @F8@
1 FAMS @F5@
0 @I11@ INDI
1 NAME Adaldrida /Bolger/
2 GIVN Adaldrida
2 SURN Bolger
1 SEX F
1 BIRT
2 DATE 1222
2 PLAC Budgeford, Eastfarthing, The Shire
1 DEAT
2 DATE 1315
2 PLAC Brandy Hall, Buckland, The Shire
1 FAMS @F5@
0 @I12@ INDI
1 NAME Gerontius /Took/
2 GIVN Gerontius
2 SURN Took
1 SEX M
1 BIRT
2 DATE 1190
2 PLAC Great Smials, Tuckborough, The Shire
2 SOUR @S2@
2 SOUR @S1@
1 OCCU 26th Thain of the Shire ("The Old Took")
2 DATE 1248
2 PLAC Tuckborough, The Shire
1 DEAT
2 DATE 1320
2 PLAC Great Smials, Tuckborough, The Shire
2 SOUR @S2@
1 NOTE Lived to the astonishing age of 130 — a Shire record surpassed only by his grandson Bilbo Baggins! Friend of Gandalf the Grey and legendary host of Midsummer fireworks.
1 FAMC @F9@
1 FAMS @F6@
0 @I13@ INDI
1 NAME Adamanta /Chubb/
2 GIVN Adamanta
2 SURN Chubb
1 SEX F
1 BIRT
2 DATE 1195
2 PLAC Michel Delving, Westfarthing, The Shire
2 SOUR @S2@
1 DEAT
2 DATE 1300
2 PLAC Great Smials, Tuckborough, The Shire
1 NOTE Mother of twelve remarkable Took children, connecting almost every great Hobbit house of the Third Age.
1 FAMS @F6@
0 @I14@ INDI
1 NAME Balbo /Baggins/
2 GIVN Balbo
2 SURN Baggins
1 SEX M
1 BIRT
2 DATE 1167
2 PLAC Hobbiton, The Shire
2 SOUR @S3@
1 DEAT
2 DATE 1258
2 PLAC Hobbiton, The Shire
1 NOTE Earliest recorded patriarch of the Bagginses of Hobbiton.
1 FAMS @F7@
0 @I15@ INDI
1 NAME Berylla /Boffin/
2 GIVN Berylla
2 SURN Boffin
1 SEX F
1 BIRT
2 DATE 1172
2 PLAC Yale, Eastfarthing, The Shire
1 DEAT
2 DATE 1261
2 PLAC Hobbiton, The Shire
1 FAMS @F7@
0 @I16@ INDI
1 NAME Gorhendad /Oldbuck/
2 GIVN Gorhendad
2 SURN Brandybuck
1 SEX M
1 BIRT
2 DATE 1140
2 PLAC Marish, Eastfarthing, The Shire
2 SOUR @S4@
1 RESI
2 DATE 1190
2 PLAC Brandy Hall, Buckland, The Shire
1 DEAT
2 DATE 1234
2 PLAC Brandy Hall, Buckland, The Shire
2 SOUR @S4@
1 NOTE Crossed the Brandywine River, founded Buckland, dug Brandy Hall into Buck Hill, and changed the family name from Oldbuck to Brandybuck.
1 FAMS @F8@
0 @I17@ INDI
1 NAME Fortinbras /Took/
2 GIVN Fortinbras
2 SURN Took
1 SEX M
1 BIRT
2 DATE 1145
2 PLAC Great Smials, Tuckborough, The Shire
2 SOUR @S2@
1 OCCU 25th Thain of the Shire
1 DEAT
2 DATE 1248
2 PLAC Tuckborough, The Shire
2 SOUR @S2@
1 FAMS @F9@
0 @I18@ INDI
1 NAME Gundabald /Bolger/
2 GIVN Gundabald
2 SURN Bolger
1 SEX M
1 BIRT
2 DATE 1230
2 PLAC Budgeford, Eastfarthing, The Shire
1 DEAT
2 DATE 1322
2 PLAC Budgeford, Eastfarthing, The Shire
1 FAMS @F10@
0 @I19@ INDI
1 NAME Bungo /Baggins/
2 GIVN Bungo
2 SURN Baggins
1 SEX M
1 BIRT
2 DATE 1246
2 PLAC Hobbiton, The Shire
2 SOUR @S1@
1 RESI
2 DATE 1289
2 PLAC Bag End, Hobbiton, The Shire
1 DEAT
2 DATE 1326
2 PLAC Bag End, Hobbiton, The Shire
2 SOUR @S1@
1 NOTE Built the finest hobbit-hole under the Hill — Bag End — partly with his wife Belladonna's Took fortune.
1 FAMC @F7@
1 FAMS @F11@
0 @I20@ INDI
1 NAME Belladonna /Took/
2 GIVN Belladonna
2 SURN Took
1 SEX F
1 BIRT
2 DATE 1252
2 PLAC Great Smials, Tuckborough, The Shire
2 SOUR @S1@
2 SOUR @S2@
1 DEAT
2 DATE 1334
2 PLAC Bag End, Hobbiton, The Shire
2 SOUR @S1@
1 NOTE Famous daughter of the Old Took; remembered fondly by Gandalf the Grey long after her passing.
1 FAMC @F6@
1 FAMS @F11@
0 @I21@ INDI
1 NAME Bilbo /Baggins/
2 GIVN Bilbo
2 SURN Baggins
1 SEX M
1 BIRT
2 DATE 22 Sep 1290
2 PLAC Bag End, Hobbiton, The Shire
2 SOUR @S1@
2 SOUR @S3@
1 EVEN Journey to Erebor ("There and Back Again")
2 TYPE Adventure
2 DATE 1341
2 PLAC Erebor, Gondor
2 SOUR @S1@
1 RESI
2 DATE 1401
2 PLAC Rivendell, Gondor
2 SOUR @S1@
1 EVEN Celebrated his Eleventy-first (111th) Birthday & Sailed West at 131
2 TYPE Milestone
2 DATE 29 Sep 1421
2 PLAC Grey Havens, Gondor
2 SOUR @S1@
1 NOTE Author of "There and Back Again", translator of Elvish lore in Rivendell, and beloved uncle and guardian to Frodo Baggins.
1 FAMC @F11@
0 @I22@ INDI
1 NAME Rorimac /Brandybuck/
2 GIVN Rorimac
2 SURN Brandybuck
1 SEX M
1 BIRT
2 DATE 1302
2 PLAC Brandy Hall, Buckland, The Shire
2 SOUR @S4@
1 OCCU Master of Buckland ("Old Rory")
1 DEAT
2 DATE 1408
2 PLAC Brandy Hall, Buckland, The Shire
2 SOUR @S4@
1 FAMC @F3@
1 FAMS @F12@
0 @I23@ INDI
1 NAME Menegilda /Goold/
2 GIVN Menegilda
2 SURN Goold
1 SEX F
1 BIRT
2 DATE 1306
2 PLAC Buckland, The Shire
1 DEAT
2 DATE 1402
2 PLAC Brandy Hall, Buckland, The Shire
1 FAMS @F12@
0 @I24@ INDI
1 NAME Saradoc /Brandybuck/
2 GIVN Saradoc
2 SURN Brandybuck
1 SEX M
1 BIRT
2 DATE 1340
2 PLAC Brandy Hall, Buckland, The Shire
2 SOUR @S4@
1 OCCU Master of Buckland ("Scattergold")
1 DEAT
2 DATE 1432
2 PLAC Brandy Hall, Buckland, The Shire
2 SOUR @S4@
1 FAMC @F12@
1 FAMS @F13@
0 @I25@ INDI
1 NAME Esmeralda /Took/
2 GIVN Esmeralda
2 SURN Took
1 SEX F
1 BIRT
2 DATE 1336
2 PLAC Great Smials, Tuckborough, The Shire
2 SOUR @S2@
1 DEAT
2 DATE 1428
2 PLAC Brandy Hall, Buckland, The Shire
1 FAMC @F14@
1 FAMS @F13@
0 @I26@ INDI
1 NAME Meriadoc /Brandybuck/
2 GIVN Meriadoc
2 SURN Brandybuck
1 SEX M
1 BIRT
2 DATE 1382
2 PLAC Brandy Hall, Buckland, The Shire
2 SOUR @S4@
2 SOUR @S1@
1 _MILT Esquire of Rohan — Battle of the Pelennor Fields
2 DATE 15 Mar 1419
2 PLAC Minas Tirith, Gondor
2 SOUR @S1@
1 OCCU Master of Buckland & Scholar of Herblore
2 DATE 1432
2 PLAC Brandy Hall, Buckland, The Shire
1 DEAT
2 DATE 1485
2 PLAC Minas Tirith, Gondor
2 SOUR @S4@
1 NOTE Known as "Merry"; companion of the Fellowship, author of "Herblore of the Shire", and lifelong friend of Pippin and Frodo.
1 FAMC @F13@
1 FAMS @F17@
0 @I27@ INDI
1 NAME Adalgrim /Took/
2 GIVN Adalgrim
2 SURN Took
1 SEX M
1 BIRT
2 DATE 1280
2 PLAC Great Smials, Tuckborough, The Shire
2 SOUR @S2@
1 DEAT
2 DATE 1382
2 PLAC Tuckborough, The Shire
1 FAMC @F15@
1 FAMS @F14@
0 @I28@ INDI
1 NAME Hildigrim /Took/
2 GIVN Hildigrim
2 SURN Took
1 SEX M
1 BIRT
2 DATE 1240
2 PLAC Great Smials, Tuckborough, The Shire
2 SOUR @S2@
1 DEAT
2 DATE 1341
2 PLAC Tuckborough, The Shire
1 FAMC @F6@
1 FAMS @F15@
0 @I29@ INDI
1 NAME Rosa /Baggins/
2 GIVN Rosa
2 SURN Baggins
1 SEX F
1 BIRT
2 DATE 1256
2 PLAC Hobbiton, The Shire
1 DEAT
2 DATE 1348
2 PLAC Tuckborough, The Shire
1 FAMC @F7@
1 FAMS @F15@
0 @I30@ INDI
1 NAME Paladin /Took/
2 GIVN Paladin
2 SURN Took
1 SEX M
1 BIRT
2 DATE 1333
2 PLAC Great Smials, Tuckborough, The Shire
2 SOUR @S2@
1 OCCU 31st Thain of the Shire
1 DEAT
2 DATE 1434
2 PLAC Tuckborough, The Shire
2 SOUR @S2@
1 FAMC @F14@
1 FAMS @F16@
0 @I31@ INDI
1 NAME Eglantine /Banks/
2 GIVN Eglantine
2 SURN Banks
1 SEX F
1 BIRT
2 DATE 1338
2 PLAC Michel Delving, Westfarthing, The Shire
1 DEAT
2 DATE 1436
2 PLAC Tuckborough, The Shire
1 FAMS @F16@
0 @I32@ INDI
1 NAME Peregrin /Took/
2 GIVN Peregrin
2 SURN Took
1 SEX M
1 BIRT
2 DATE 1390
2 PLAC Great Smials, Tuckborough, The Shire
2 SOUR @S2@
2 SOUR @S1@
1 _MILT Guard of the Citadel of Minas Tirith
2 DATE 1419
2 PLAC Minas Tirith, Gondor
2 SOUR @S1@
1 OCCU 32nd Thain of the Shire
2 DATE 1434
2 PLAC Tuckborough, The Shire
1 DEAT
2 DATE 1485
2 PLAC Minas Tirith, Gondor
2 SOUR @S2@
1 NOTE Known as "Pippin"; youngest member of the Fellowship, knight of Gondor, and founder of the Great Smials library.
1 FAMC @F16@
1 FAMS @F18@
0 @I33@ INDI
1 NAME Estella /Bolger/
2 GIVN Estella
2 SURN Bolger
1 SEX F
1 BIRT
2 DATE 1385
2 PLAC Budgeford, Eastfarthing, The Shire
1 DEAT
2 DATE 1478
2 PLAC Brandy Hall, Buckland, The Shire
1 FAMS @F17@
0 @I34@ INDI
1 NAME Diamond /of Long Cleeve/
2 GIVN Diamond
2 SURN of Long Cleeve
1 SEX F
1 BIRT
2 DATE 1395
2 PLAC Long Cleeve, The Shire
1 DEAT
2 DATE 1480
2 PLAC Tuckborough, The Shire
1 FAMS @F18@
0 @I35@ INDI
1 NAME Faramir /Took/
2 GIVN Faramir
2 SURN Took
1 SEX M
1 BIRT
2 DATE 1430
2 PLAC Great Smials, Tuckborough, The Shire
2 SOUR @S2@
1 OCCU 33rd Thain of the Shire
1 DEAT
2 DATE 1525
2 PLAC Tuckborough, The Shire
1 FAMC @F18@
1 FAMS @F19@
0 @I36@ INDI
1 NAME Goldilocks /Gamgee/
2 GIVN Goldilocks
2 SURN Gamgee
1 SEX F
1 BIRT
2 DATE 1431
2 PLAC Bag End, Hobbiton, The Shire
2 SOUR @S1@
1 DEAT
2 DATE 1528
2 PLAC Tuckborough, The Shire
1 NOTE Daughter of Samwise Gamgee and Rosie Cotton; united the Gamgee and Took lines through marriage to Thain Faramir Took.
1 FAMC @F20@
1 FAMS @F19@
0 @I37@ INDI
1 NAME Samwise /Gamgee/
2 GIVN Samwise
2 SURN Gamgee
1 SEX M
1 BIRT
2 DATE 6 Apr 1380
2 PLAC Bagshot Row, Hobbiton, The Shire
2 SOUR @S1@
1 OCCU Gardener of Bag End & 7-Term Mayor of the Shire
2 DATE 1427
2 PLAC Michel Delving, The Shire
2 SOUR @S3@
1 EVEN Sailed West from the Grey Havens
2 TYPE Voyage West
2 DATE 1482
2 PLAC Grey Havens, Gondor
2 SOUR @S1@
1 NOTE Steadfast companion of Frodo Baggins, keeper of Bag End, and elected Mayor of the Shire seven consecutive times.
1 FAMS @F20@
0 @I38@ INDI
1 NAME Rosie /Cotton/
2 GIVN Rosie
2 SURN Cotton
1 SEX F
1 BIRT
2 DATE 1384
2 PLAC Bywater, The Shire
2 SOUR @S1@
1 DEAT
2 DATE 1482
2 PLAC Bag End, Hobbiton, The Shire
2 SOUR @S1@
1 FAMS @F20@
0 @F1@ FAM
1 HUSB @I2@
1 WIFE @I3@
1 CHIL @I1@
1 MARR
2 DATE 1365
2 PLAC Brandy Hall, Buckland, The Shire
0 @F2@ FAM
1 HUSB @I4@
1 WIFE @I5@
1 CHIL @I2@
1 MARR
2 DATE 1300
2 PLAC Hobbiton, The Shire
0 @F3@ FAM
1 HUSB @I6@
1 WIFE @I7@
1 CHIL @I22@
1 CHIL @I3@
1 MARR
2 DATE 1295
2 PLAC Brandy Hall, Buckland, The Shire
0 @F4@ FAM
1 HUSB @I8@
1 WIFE @I9@
1 CHIL @I4@
1 MARR
2 DATE 1255
2 PLAC Hobbiton, The Shire
0 @F5@ FAM
1 HUSB @I10@
1 WIFE @I11@
1 CHIL @I6@
1 MARR
2 DATE 1252
2 PLAC Brandy Hall, Buckland, The Shire
0 @F6@ FAM
1 HUSB @I12@
1 WIFE @I13@
1 CHIL @I28@
1 CHIL @I20@
1 CHIL @I7@
1 MARR
2 DATE 1228
2 PLAC Great Smials, Tuckborough, The Shire
0 @F7@ FAM
1 HUSB @I14@
1 WIFE @I15@
1 CHIL @I19@
1 CHIL @I8@
1 CHIL @I29@
1 MARR
2 DATE 1205
2 PLAC Hobbiton, The Shire
0 @F8@ FAM
1 HUSB @I16@
1 CHIL @I10@
0 @F9@ FAM
1 HUSB @I17@
1 CHIL @I12@
0 @F10@ FAM
1 HUSB @I18@
1 CHIL @I5@
0 @F11@ FAM
1 HUSB @I19@
1 WIFE @I20@
1 CHIL @I21@
1 MARR
2 DATE 1288
2 PLAC Hobbiton, The Shire
0 @F12@ FAM
1 HUSB @I22@
1 WIFE @I23@
1 CHIL @I24@
1 MARR
2 DATE 1335
2 PLAC Brandy Hall, Buckland, The Shire
0 @F13@ FAM
1 HUSB @I24@
1 WIFE @I25@
1 CHIL @I26@
1 MARR
2 DATE 1372
2 PLAC Brandy Hall, Buckland, The Shire
0 @F14@ FAM
1 HUSB @I27@
1 CHIL @I30@
1 CHIL @I25@
0 @F15@ FAM
1 HUSB @I28@
1 WIFE @I29@
1 CHIL @I27@
1 MARR
2 DATE 1275
2 PLAC Tuckborough, The Shire
0 @F16@ FAM
1 HUSB @I30@
1 WIFE @I31@
1 CHIL @I32@
1 MARR
2 DATE 1375
2 PLAC Great Smials, Tuckborough, The Shire
0 @F17@ FAM
1 HUSB @I26@
1 WIFE @I33@
1 MARR
2 DATE 1425
2 PLAC Brandy Hall, Buckland, The Shire
0 @F18@ FAM
1 HUSB @I32@
1 WIFE @I34@
1 CHIL @I35@
1 MARR
2 DATE 1427
2 PLAC Great Smials, Tuckborough, The Shire
0 @F19@ FAM
1 HUSB @I35@
1 WIFE @I36@
1 MARR
2 DATE 1463
2 PLAC Hobbiton, The Shire
0 @F20@ FAM
1 HUSB @I37@
1 WIFE @I38@
1 CHIL @I36@
1 MARR
2 DATE 1 May 1420
2 PLAC Hobbiton, The Shire
0 TRLR
`;
