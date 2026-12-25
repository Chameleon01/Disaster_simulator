# Onda sull’isola

Per il terremoto Mw 9,3, la vista in strada e il riflusso di due ore vedi la [guida allo scenario sismico](MEGA.md).

[Intera Lombok durante il passaggio dell’onda](http://127.0.0.1:5173/?view=urban&t=850&play=1) · [Lo stesso esperimento sopra Ampenan](http://127.0.0.1:5173/?view=urban&city=lombok&lon=116.0743&lat=-8.57085&zoom=620&t=1020&play=1) · [Impatto locale a Kuta](http://127.0.0.1:5173/?view=urban&city=kuta&impact=1&play=1)

Queste prove ipotetiche servono a esplorare come cambiano allagamento e carico al variare della scala e della resistenza degli ostacoli. Sono inadatte a prevedere danni, valutare il rischio o pianificare evacuazioni. Il replay storico H77, il caso regionale, le cinque prove locali e il lungomare sintetico hanno forzanti e orologi indipendenti. Lo zoom conserva il calcolo corrente. Il menu delle onde locali cambia esperimento.

## Un unico campo per l’intera isola

Il [modello regionale](../../science/coast/island/README.md) risolve le equazioni in acque basse per 40 minuti, su 1.200 × 1.040 celle di circa 101 m. Il primo superamento del carico orizzontale di 25 kN/m nella cella del centroide attiva un’animazione illustrativa sulle impronte che vi ricadono. Gli edifici della stessa cella condividono lo stesso valore. Le variazioni dell’attrito dovute ai cedimenti sono studiate nelle prove locali. Il campo regionale usa un attrito terrestre uniforme.

Il [catalogo](../../public/island/blocks/index.json) contiene 1.265.583 impronte univoche in 2.894 tasselli, incluse le Gili e altre isole limitrofe. Il calcolo di esposizione riguarda la terra principale di Lombok. Su tutte le impronte del catalogo, 58.900 ricadono in celle oltre soglia entro 40 minuti. Le prime si attivano a 515 s, le ultime a 1.755 s. Il numero è cumulativo e riproducibile a ritroso. Non rappresenta una stima del numero di edifici che crollerebbero in un evento reale.

Il browser carica una volta i centroidi e il raster delle soglie e li incrocia in ordine di tassello. La panoramica campiona i tetti per settore e densità. In avvicinamento arrivano i poligoni 3D dei quartieri visibili, con un massimo di 11.000 edifici su desktop e 6.500 su schermo piccolo. La rete delle strade usa 76.054 tratti in 2.773 tasselli con strade mappate. Gli altri 121 tasselli contengono solo edifici. La copertura OSM è variabile. Le altezze sono stimate per 1.265.439 edifici, desunte dai piani per 120 e riportate per 24. I tetti, i materiali e le aperture sono illustrativi. Trentanove anelli interni sono omessi. Dati © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0, estratto Geofabrik identificato nel catalogo.

Da 5 a 2,7 km di distanza la mappa dei valori cede il posto a una superficie 3D che segue la camera. Il dettaglio legge le stesse texture di terra e mare, con interpolazione tra fotogrammi a 20 s. La maschera impedisce alla superficie di invadere celle asciutte. Il mare rappresenta soltanto la parte positiva della variazione del livello sopra la superficie statica, a partire da 5 cm. L’abbassamento è visibile nella carta a distanza maggiore. La superficie di dettaglio aggiunge il tirante al terreno grafico, che può differire dal fondo del calcolo. Ondulazioni, schiuma e colore sono effetti grafici. La vista regionale non ricostruisce correnti e urti contro pareti dentro una cella.

## Cinque esperimenti di quartiere

Ogni dominio riceve da un lato, sui soli punti marini, una variazione di livello di 12 m × sin²(πt / 180 s) per 180 s. La velocità normale entrante deriva dall’invariante di un’onda semplice. Gli altri bordi marini usano la caratteristica entrante del mare a riposo. In terra è ammessa l’uscita di acqua. Il primo bordo bagnato a 5 cm è segnalato nella vista e nella tabella. Da quel momento il dominio limita l’estensione e può condizionare livelli e velocità. L’area indica l’unione delle celle di terra che hanno raggiunto 5 cm nei 480 secondi, il picco la massima profondità istantanea su terra, i superamenti il conteggio finale per centroide.

| Prova | Celle | Ingresso | Edifici | Superamenti | Area km² | Picco m | Primo bordo bagnato |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |
| [Kuta](http://127.0.0.1:5173/?view=urban&city=kuta&t=265) | 610 × 595 | Sud | 8.959 | 1.701 | 3,730 | 31,74 | 179 s |
| [Ampenan](http://127.0.0.1:5173/?view=urban&city=ampenan&t=126&zoom=280) | 594 × 400 | Ovest | 49.780 | 10.709 | 5,980 | 20,59 | 107 s |
| [Labuhan Lombok](http://127.0.0.1:5173/?view=urban&city=labuhan&t=115) | 396 × 400 | Est | 6.758 | 2.159 | 4,229 | 25,49 | 72 s |
| [Tanjung](http://127.0.0.1:5173/?view=urban&city=tanjung&t=145) | 396 × 400 | Nord | 8.600 | 3.298 | 6,802 | 22,15 | 68 s |
| [Lembar](http://127.0.0.1:5173/?view=urban&city=lembar&t=136) | 396 × 400 | Ovest | 5.054 | 1.299 | 4,080 | 21,89 | 15 s |

### Metodo e dati

[inputs.py](inputs.py) ricampiona il modello di superficie Copernicus GLO-30 e la batimetria ETOPO 2022 a 15″, circa 460 m. Adotta zero come livello iniziale. Il passo numerico di 10 m è più fine dei rilievi. Una correzione locale fino a 3 m attenua i massimi del DSM dove le impronte suggeriscono tetti. Restano vegetazione e strutture nel rilievo. La maschera di costa deriva da OSM a Kuta e da WorldCover nelle altre aree. Solo l’acqua connessa al bordo è inizialmente mare. Si estrapolano le profondità dove ETOPO indica terra e la maschera indica mare, con raccordo di 40 m e profondità limitata da una rampa artificiale al 2% da 0,15 m fino al massimo di 45 m. L’estrapolazione interessa circa il 90% delle celle marine di Tanjung, il 71% di Lembar e il 65% di Labuhan. Le quote presso porti e spiagge sono particolarmente incerte. Le impronte di [Kuta](../../public/bay/manifest.json) provengono da Overture, quelle delle [altre città](../../public/island/manifest.json) da OSM.

[swe.cpp](swe.cpp) usa volumi finiti del primo ordine con ricostruzione idrostatica, flusso locale di Lax–Friedrichs, bagnato e asciutto, CFL 0,70 e attrito semi-implicito. La soglia di 1 mm azzera la velocità conservando il volume. Il calcolo aggiorna per ogni riga soltanto l’intervallo attivo e i primi vicini. Nelle cinque prove si evita così il 47–71% degli aggiornamenti di una scansione rettangolare a ogni passo. Si calcola una sola volta ogni flusso fra vicini.

Alla scabrezza di Manning (0,024 in mare, 0,035 a terra) si aggiunge una resistenza quadratica proporzionale alla frazione coperta dalle impronte, campionata su 4 × 4 punti per cella, con lunghezza caratteristica di 9 m. L’indicatore di forza per metro è 0,5 × 1.025 kg/m³ × 1,8 × h × |v|². Il carico filtrato su 0,75 s avvia il cedimento ipotetico a 25 kN/m. Dal passo successivo il contributo delle facciate scende linearmente in 2,5 s al 22% iniziale. La scabrezza di base resta attiva. Le strutture condividono la soglia e il carico della cella del loro centroide. Le celle parzialmente coperte contribuiscono alla resistenza in base alla propria esposizione. Soglia, lunghezza e residuo sono ipotesi prive di calibrazione locale.

### Controlli

Il [confronto](comparison.json) mantiene fissi onda, fondo e copertura. Le aree cumulative di Ampenan sono 4,961 km² con resistenza invariata, 5,980 con cedimento e 8,914 senza la componente delle facciate. A Kuta sono rispettivamente 3,583, 3,730 e 3,953 km². Le soluzioni con e senza cedimento coincidono prima della soglia. I residui del bilancio di volume sono inferiori a 0,065 parti per milione nei sei casi confrontati. Questi controlli verificano il comportamento numerico. La risposta reale di fondazioni, aperture, strutture e macerie richiede dati ulteriori.

Nella [prova di sensibilità](sensitivity.json) a 20 m le aree di Kuta e Ampenan differiscono di meno dello 0,4% dalla griglia a 10 m, ma cambiano gli edifici associati alle celle oltre soglia. Le perturbazioni di ±1 m del suolo, con quota minima 0,15 m e fondali invariati, cambiano i conteggi fino al 7,11%. Tutti i domini toccano almeno un bordo terrestre.

### Riproduzione

Il pacchetto locale contiene 121 fotogrammi ogni 4 s. Il browser verifica gli hash SHA-256, mantiene due pacchetti consecutivi al massimo e riusa due texture. La vista codifica in decimetri il tirante a terra o l’anomalia positiva in mare, limitati a 25,5 m, e le velocità a passi di 0,15 m/s. A Kuta la profondità supera la scala grafica. I valori estremi del solver e le soglie sono calcolati prima della quantizzazione. Le deformazioni di tetti e pareti sono animate a partire dagli istanti di superamento. Le ombre precalcolate a Kuta restano statiche. Fino a 6.000 frammenti passivi per prova seguono le correnti campionate con integrazione ogni 0,5 s e fotogrammi ogni 2 s. Il modello omette urti, accumuli e ostruzione da detriti trasportati.

Dalla radice del progetto, con i dati locali in bay e geo, Python in bay/.venv, Clang C++17 e gli asset originali delle città già disponibili, eseguire nell’ordine seguente. Il secondo comando aggiunge le strade ai tasselli appena estratti. La verifica in Chrome richiede il server locale e Playwright.

```sh
py=bay/.venv/bin/python
"$py" island/urban/inventory.py
"$py" -m island.urban.roads --merge
"$py" island/urban/inputs.py
"$py" island/urban/simulate.py --jobs 4
for site in kuta ampenan labuhan tanjung lembar; do
  "$py" island/urban/pack.py ".cache/d-urban/$site" "public/island/urban/$site"
  "$py" island/urban/debris.py ".cache/d-urban/$site" "public/island/urban/$site"
done
"$py" island/urban/compare.py
"$py" island/urban/sensitivity.py
"$py" -m unittest island.urban.test_inputs island.urban.test_solver
npm run verify
"$py" island/urban/verify.py --assets dist
python3 island/urban/check_browser.py
```
