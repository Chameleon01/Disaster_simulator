# Lombok · Onda sull’isola

[Apri il replay regionale a 16 min 40 s](http://127.0.0.1:5173/?view=urban&city=lombok&t=1000) con il server attivo. La prova dura 40 minuti. Nel controllo dell’area il tempo iniziale è 8 min, quando appare il primo allagamento campionato.

**Scenario didattico ipotetico.** Quattro treni d’onda ideali sollecitano più coste. Il caso è indipendente dalla ricostruzione H77, dal generatore di faglie e dai cinque esperimenti urbani. La scelta dei bordi è intenzionalmente severa e non ha una probabilità di accadimento assegnata. I risultati non vanno usati per valutare il rischio, prevedere danni o pianificare evacuazioni.

Per il caso sismico con deformazione di Okada, vedi la [simulazione Mw 9,3 di due ore](MEGA.md).

## Risultati

L’area simultaneamente bagnata raggiunge **158,29 km² a 26 min 40 s** fra i 121 campioni, poi scende a 124,04 km² al termine. Nei passi interni il fronte raggiunge almeno una volta **214,89 km²** della terra inizialmente asciutta dell’isola principale. Ogni cella conta per intero quando il tirante, cioè lo spessore d’acqua sul terreno, raggiunge 5 cm. La prima riga temporale è asciutta su tutte le terre emerse. Si osservano sia l’avanzamento sia il ritiro del fronte nei quattro settori.

| Settore | Primo campione bagnato | Massimo simultaneo tra campioni | Area raggiunta in 40 min | Area oltre la soglia di carico |
| --- | ---: | ---: | ---: | ---: |
| Nord | 08:00 | 24,98 km² | 30,41 km² | 18,91 km² |
| Est | 09:00 | 25,55 km² | 34,35 km² | 18,45 km² |
| Sud | 09:40 | 54,93 km² | 74,61 km² | 45,79 km² |
| Ovest | 08:40 | 62,78 km² | 75,52 km² | 42,53 km² |

I settori sono determinati dalla direzione cardinale più vicina rispetto a 116,30° E e 8,55° S nel piano locale. Le aree massime dei singoli settori si verificano a tempi diversi. Il primo superamento del carico può precedere il primo **campione** bagnato del settore, perché il calcolo del carico avviene a ogni passo interno.

Il tirante maggiore nei fotogrammi è 36,29 m a 13 min 40 s. Nei passi interni raggiunge 36,41 m. La quota più alta di una cella emersa raggiunta da almeno 5 cm d’acqua è 54,30 m rispetto allo zero del modello. Quest’ultimo dato descrive la quota del DSM nella cella, è particolarmente sensibile alle pareti ripide e non equivale a una misura di risalita sulla spiaggia. I valori estremi sono specifici della forzante artificiale e della topografia discretizzata.

### Sensibilità

| Calcolo a parità di forzante | Massimo simultaneo campionato | Area raggiunta | Tirante massimo interno | Area oltre soglia |
| --- | ---: | ---: | ---: | ---: |
| Celle da 101 × 102 m | 158,29 km² | 214,89 km² | 36,41 m | 125,68 km² |
| Celle da 202 × 204 m | 151,96 km² | 192,38 km² | 31,92 m | 101,91 km² |
| Celle da 101 × 102 m, raccordo del fondale a 2 km | 155,51 km² | 210,79 km² | 35,84 m | 122,42 km² |

Raddoppiare il passo di griglia riduce l’area raggiunta del 10,47% e l’area oltre soglia del 18,91%. Cambiano insieme risoluzione numerica, campionamento della costa e quote. A parità di griglia, raddoppiare la lunghezza del raccordo batimetrico riduce le stesse aree dell’1,91% e del 2,60%. Queste prove misurano la sensibilità a due scelte specifiche. Restano incertezze da sorgente, attrito, batimetria, edifici e definizione della costa. Non si è dimostrata convergenza né effettuata una validazione contro misure di un evento reale.

I [risultati completi](../../../public/coast/island/validation.json) riportano anche le aree e i massimi per settore delle due varianti.

## Calcolo

- Il [solutore](solver.cpp) integra le equazioni non lineari in acque basse 2D in unità SI, con volumi finiti del primo ordine, flusso locale di Lax–Friedrichs, [ricostruzione idrostatica di Audusse et al.](https://www.math.ntnu.no/conservation/2003/044.html) e interfacce bagnate e asciutte. La massa si sposta tramite flussi fra celle. La quota da sola non attiva una cella.
- Piano locale equirettangolare alla latitudine media, raggio terrestre 6.371 km, assi verso est e sud. Livello iniziale nullo e acqua ferma. Tolleranza del solutore 1 mm, sotto la quale si azzera la velocità conservando la massa. Attrito semi-implicito di Manning per tirante inferiore a 100 m, con valori ipotetici 0,025 sul mare iniziale e 0,045 sulla terra. Nessun accoppiamento bidirezionale con gli edifici. Si trascurano marea, dispersione, frangimento esplicito, Coriolis, erosione, ostruzioni stradali e detriti.
- Il passo è adattivo. Sul dominio principale sono necessari 8.160 passi, con numero CFL bidimensionale massimo misurato 0,835. Ai tempi di uscita il massimo residuo di volume, corretti i flussi di bordo e normalizzato sul volume iniziale, è circa 1,2 × 10⁻¹³. È un controllo di conservazione numerica.
- Sui bordi marini il solutore prescrive l’invariante caratteristica entrante di un’onda semplice, mantenendo l’uscente dello stato interno. Il segnale di riferimento ha ampiezza 8 m a sud, 7,2 m a est, 6,56 m a ovest e 6 m a nord, con ritardi rispettivi di 0, 40, 80, 140 s. Si attenua linearmente dove la profondità iniziale è minore di 20 m. Le porzioni di bordo terrestre sono riflettenti.

Con tempo locale `t` in secondi, dopo il ritardo del lato, si usa `P(t,a,b) = exp(-((t-a)/b)²)`. Il segnale è nullo per `t ≤ 0`. Per il resto vale

```text
A × min(1,t/35) × [−0,18 P(t,110,55) + P(t,330,112)
                   −0,34 P(t,625,133) + 0,42 P(t,930,160)]
```

La soglia illustrativa sul carico usa `0,5 × 1025 × 1,8 × h × (u² + v²) ≥ 25.000 N/m` su celle della terra principale con almeno 5 cm d’acqua. Le velocità sono medie sulla colonna d’acqua. Il primo superamento avviene a 495 s. Le celle oltre soglia sono 12.214. Il modulo di D associa le impronte OSM alla griglia. Un edificio può condividere la cella con molti altri e la formula non stima la resistenza della singola struttura. Il valore di soglia è un’ipotesi di progetto.

## Rilievo e attribuzioni

Il [preprocessore](bed.py) usa direttamente i raster in `geo/.cache`. I nomi delle tessere e la diagnostica sono nel [manifesto](../../../public/coast/island/manifest.json) sotto `grid.bedSource`. Lo zero è riferito al geoide EGM2008 e assunto come livello marino iniziale.

- [NOAA NCEI ETOPO 2022](https://www.ncei.noaa.gov/products/etopo-global-relief-model) a 15″, circa 460 m, interpolazione bilineare. Il passo di 101 m del solutore non migliora il dettaglio nativo degli scandagli.
- [Copernicus DEM GLO-30](https://registry.opendata.aws/copernicus-dem/) per la superficie terrestre, campionato a partire dal DSM di circa 30 m. Include effetti di vegetazione e costruzioni. La copertura DSM sull’isola principale è completa. Le quote terrestri sono limitate inferiormente a zero. Crediti completi nel [manifesto del terreno](../../../public/terrain/lombok/metadata.json).
- [ESA WorldCover 2021 v200](https://zenodo.org/records/7254221) a 10 m, campionamento della classe più vicina. © ESA WorldCover project 2021, contiene dati Copernicus Sentinel modificati (2021), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Classe 80 connessa al bordo per il mare. I bacini interni sono inizializzati asciutti. Dove manca la classe, 195 celle su tutto il dominio, si usa la regola DSM sopra 1 m o ETOPO positivo per la terra.

In 44.411 celle marine ETOPO è a quota ≥ −2 m, comprese quote di segno discordante con la costa. Si usa il campione marino più vicino sotto −2 m, moltiplicato per la distanza dalla terra divisa per 1.000 m, con fattore compreso fra 0,02 e 1. La variante usa 2.000 m. Questo raccordo numerico è una delle maggiori limitazioni della prova vicino alla costa. Il raster grafico con quote arrotondate e gradino di ±1 m non entra nel calcolo.

## Riproduzione

Il replay web è già calcolato. Per ripetere il calcolo a quattro lati su un nuovo clone bastano Python con NumPy, GCC con OpenMP e circa 2,8 GiB temporanei per le tre prove. Dalla radice del progetto esegui i comandi seguenti con `g++-14` o imposta `CXX` sul compilatore compatibile. Il programma confronta l’impronta SHA-256 di ogni matrice decompressa prima di avviare il calcolo.

```sh
python3 -m venv science/.venv
science/.venv/bin/python -m pip install numpy
science/.venv/bin/python science/coast/island/run.py --reference --threads 6
science/.venv/bin/python science/coast/island/run.py --reference --low --threads 4
science/.venv/bin/python science/coast/island/run.py --reference --bathy --threads 4
```

I tre [fondali di riferimento](grids) contengono i float32 e le maschere originali. I rispettivi `bed.json` descrivono coordinate, ricampionamento e sorgenti ETOPO, Copernicus DEM ed ESA WorldCover. Vedi anche i [crediti](../../../public/terrain/credits.md). Per ricostruirli da zero si possono usare i raster descritti nella [guida del terreno](../../../geo/README.md), l’interprete `geo/.venv/bin/python` e gli stessi comandi senza `--reference`. Dopo le tre esecuzioni `reference_grid.py` rigenera gli archivi. Sul Mac di sviluppo il tempo del solo solutore è stato di 45,7 s per il caso principale a sei thread, 7 s per quello grossolano e 45,7 s per la variante batimetrica a quattro thread.

Con un diverso numero di thread, l’ordine di somma può cambiare gli ultimi decimali del residuo di volume. Nella prova da un clone pulito, gli undici raster gzip del replay rigenerato sono risultati identici a quelli distribuiti.

I comandi successivi rigenerano anche gli asset serviti in `public/coast/island` e ne controllano la coerenza.

```sh
science/.venv/bin/python science/coast/island/pack.py
science/.venv/bin/python science/coast/island/verify.py
science/.venv/bin/python -m unittest discover -s science/coast/island -v
node --import tsx --test tests/coast-island-*.test.ts
python3 science/coast/island/check_browser.py
```

L’ultimo comando usa il server 5173, Chrome e Playwright. Le prove sintetiche includono lago fermo su rilievo variabile, mare aperto fermo, simmetria, propagazione di un impulso di 10 cm su fondale di 25 m entro il 2% della posizione attesa da `√(gH) t`, avanzamento su pendenza e confronto a uno e tre thread. La verifica degli asset controlla anche le dimensioni, gli hash, il segno, la quantizzazione e le statistiche visualizzate. I file temporanei in `.cache/c-swe*` sono rigenerabili.

## Contratto del replay

Il [lettore](../../../src/coast/islandField.ts) carica dal manifesto i file gzip little-endian. Estensione WGS84 dei bordi esterni 115,72°–116,82° E, 9,095°–8,14° S. Celle centrate, 1.200 colonne da ovest e 1.040 righe da nord. La serie va da 0 a 2.400 s con intervallo 20 s. L’indice lineare è `riga × 1200 + colonna`.

| File | Contenuto |
| --- | --- |
| `mask.u8.gz` | 0 mare, 1 componente principale di Lombok, 2 altre terre |
| `sea.i16.gz` | 300 × 260 per campione, media di `h + z` in cm sulle celle marine bagnate di ciascun blocco 4 × 4, −32768 se assenti |
| `indices.u32.gz` | 20.877 celle terrestri con almeno 5 cm in almeno un campione. Altre sei raggiungono la soglia solo tra fotogrammi |
| `depth.u16.gz` | Tirante in cm, fotogrammi consecutivi nell’ordine di `indices`, zero sotto 5 cm |
| `load-threshold.u16.gz` | Intera griglia, secondo del primo superamento arrotondato verso l’alto, 65535 se mai raggiunto |

Il [renderer](../../../src/coast/island.ts) usa la geometria regionale di Earth. Interpola fra i tempi, conservando la risoluzione spaziale a terra. Fronte chiaro sul lato bagnato che confina con terra asciutta, turchese per il tirante, ambra e azzurro per variazioni positive e negative in mare con isolinee ogni 2 m. L’opacità marina sfuma vicino al bordo del dominio. Le statistiche istantanee mostrano l’ultimo campione disponibile. La visualizzazione ravvicinata di D legge gli stessi dati e può attenuare il campo regionale tramite `islandNear`. Uno zoom più spinto non aggiunge risoluzione idraulica.

## Superficie libera e tempi del fronte

Questa estensione vale per entrambe le prove regionali. [surface.py](surface.py) legge i tiranti originali Float32, il fondo del solutore e la relativa maschera. I due esportatori la eseguono automaticamente. I nuovi campi mantengono la stessa posizione dei centri e lo stesso orientamento della griglia.

| File | Interpretazione |
| --- | --- |
| `elevation.f16.gz` | Quota del fondo o terreno z, metri con segno, float16 su tutta la griglia |
| `arrival.u16.gz` | Primo passaggio in risalita, in ottavi di secondo, 65535 se assente |
| `fine.u32.gz` | Indice delle celle marine a distanza di al massimo 20 passi orizzontali o verticali da Lombok. Il caso sismico omette qui quelle già presenti in `beach.u32.gz` |
| `fine-eta.i16.gz` | Quota libera marina η in centimetri con segno, in ordine temporale e poi per indice di fascia. −32768 se il tirante è sotto 5 cm |

Il tracciamento usa il primo attraversamento di **η ≥ +0,60 m** in mare e **h ≥ 0,05 m** a terra. In mare si tratta della fase positiva della perturbazione, che può seguire un ritiro. Sul terreno è il primo superamento locale. Il tempo è interpolato linearmente fra i due campioni Float32 che racchiudono la soglia, prima di arrotondare o azzerare i tiranti minori di 5 cm. La codifica in ottavi di secondo serve a conservare l’interpolazione. La distanza fra le uscite del calcolo resta 20 s. Un evento più breve può eccezionalmente sfuggire alla serie. La durata del replay, i tempi delle fasi urbane per dischi di 5 km e i superamenti del carico ai passi interni rimangono distinti.

La fascia aggiunge 74.386 celle marine al caso a quattro lati e 27.531 al caso sismico, che conserva anche le 86.949 celle della battigia. Fuori fascia resta la quota media marina in blocchi 4 × 4. L’area delle celle native è invariata.

### API del campo

Nel [modulo della superficie](../../../src/coast/islandSurface.ts), la quota in acqua è **η = z + h** sul fondo del solutore. La scena deve posizionarla rispetto allo zero del modello. Aggiungere h al rilievo grafico introduce la differenza fra i due terreni nella forma dell’acqua. I campioni asciutti sono esclusi dalle medie spaziali della superficie libera. L’algoritmo di visualizzazione non modifica le soluzioni idrauliche.

- `islandElevation` R16F è z in metri. `islandArrival` R32F è il tempo in secondi o −1.
- `islandSurface` RGBA16F contiene η e h in metri per il primo istante e gli stessi valori per il secondo. Su una cella asciutta h = 0 e η = z per la sola transizione temporale. Un tirante −1 indica dato escluso o rimando alla quota marina aggregata. `islandMask` distingue i due casi. Tutte le texture usano campionamento puntuale, origine della memoria a nord e flipY attivo.
- `createIslandWave(...).surfaceAt(lon,lat)` restituisce la cella del punto al tempo visualizzato, oppure null se la griglia è assente, spenta o fuori dominio. Il risultato contiene `row`, `column`, `marine`, `native`, `elevationM`, `etaM`, `depthM` e `arrivalS`. Su una cella esterna alla fascia nativa la quota usa il blocco marino contenente il punto. Il campo `arrivalS` conserva sempre il tempo locale calcolato sulla griglia fine, oppure null se non raggiunto.

Eseguire `node --import tsx science/coast/island/check_surface.mjs` dalla radice per controllare le quote su mare, terra asciutta e terra bagnata, le estremità del dominio, i salti temporali e il confronto con i campioni originali. [test_surface.py](test_surface.py) verifica le impronte, la separazione delle fasce, la coerenza dei tempi con i fotogrammi e tredici tempi di riferimento indipendenti.

### Correnti e oggetti trasportati

[Lo storico delle correnti](../../../src/coast/history.ts) si attiva prima della prima riproduzione regionale. `waterHistory().sample(lon,lat,t,out)` valuta un istante in secondi senza spostare il cursore del replay. A terra h è il tirante della cella, in mare comprende l’intera colonna dal fondale. Per un oggetto sulla battigia si confronta η con la quota dell'oggetto. La soglia locale è di 5 cm. Il tempo della cresta visibile restituito da `crestAt` è una stima grafica ritardata rispetto al primo arrivo e interpolata tra centri delle celle. Vale −1 quando mancano punti di appoggio.

Entrambi gli scenari conservano ogni 20 s le velocità medie sulla verticale. Ogni coppia di byte con segno contiene le componenti verso est e verso sud in unità di 0,125 m/s. La griglia terrestre segue `indices.u32.gz`, in mare la media è su blocchi 4 × 4 di celle bagnate. Nel caso sismico la terra usa lo stesso archivio dei detriti in `public/island/backwash`. Per l’esperimento a quattro lati [wide_currents.py](wide_currents.py) legge il file temporaneo `uv.i16` del solver e genera entrambe le componenti. Un valore marino su 18.876.000 componenti ha raggiunto il limite di codifica, nessun valore a terra. La maschera di bagnatura precede l'interpolazione spaziale delle velocità. La traiettoria e la posa degli oggetti sono ricostruzioni visive, senza interazione di ritorno sul calcolo regionale.
