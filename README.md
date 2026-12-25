# Strata · Tsunami di Lombok

Esplorazione 3D in italiano, dal globo alle città di Lombok e al lungomare di Kuta. Il caso sismico estremo, la ricostruzione regionale del 1977, le onde di prova sull’isola e sulle cinque aree urbane, il lungomare sintetico e l’esperimento di Monai hanno dati, griglie e tempi distinti. Il progetto è didattico. Allerta, pianificazione dell’evacuazione, valutazione del rischio e stima dei danni sono fuori dallo scopo.

[![Segui onda a Kuta, con gli ombrelloni trascinati dalla corrente](docs/kuta/volo.jpg)](docs/kuta/volo.jpg)

[Guarda il filmato di 25 secondi](artifacts/strata-d/Dopo-onda-Kuta.mp4) · [Confronta la spiaggia prima e dopo](#segui-onda) · [Fonti e crediti del terreno](public/terrain/credits.md)

## Avvio locale

Puoi scaricare il progetto con **Code → Download ZIP** oppure clonarlo con Git. La copia comprende modelli, texture, replay e griglie di riferimento.

```sh
git clone https://github.com/Chameleon01/Disaster_simulator.git
cd Disaster_simulator
```

Su macOS apri [Avvia Strata.command](Avvia%20Strata.command). Con Node.js 22 e npm puoi anche eseguire dalla cartella del progetto i comandi seguenti.

```sh
npm ci
npm run dev -- --port 5173 --strictPort
```

Apri [Strata](http://127.0.0.1:5173/) in Google Chrome con WebGL2 e accelerazione grafica attivi. La visualizzazione usa i dati e gli asset locali. Blender serve per rigenerare i modelli. La prima discesa in strada carica dati e materiali di grandi dimensioni. Per **Crea onda** servono anche l’ambiente Python locale in `science/.venv`, NumPy e il compilatore C++17 per la strada, oppure l’eseguibile GeoClaw e la batimetria predisposti per l’oceano. [Preparazione di GeoClaw e dati](science/README.md)

## La prima visita

La schermata iniziale mostra la ricostruzione del 1977. Premi **Segui onda** per passare direttamente alla simulazione ipotetica di magnitudo 9,3 a Kuta. Il volo segue la risalita dal mare alle case. Per controllare la camera puoi trascinare sulla scena o scegliere **Volo libero**. In pausa puoi riprendere il volo. Alla fine della sequenza appare **Rivedi onda**.

- **Esplora**, in alto a destra, contiene luoghi, scenari, strumenti e guida. Sul telefono si riconosce dai quattro quadratini. Le voci cambiano in base alla scena.
- La **bussola** apre zoom, orientamento e ripristino della vista. Il pulsante con la freccia circolare nel lettore azzera invece il tempo.
- Nelle simulazioni sull’isola premi **Dati** sul lettore, o l’icona del grafico, per tenere visibili allagamento e carichi. Puoi trascinare la barra del tempo senza chiudere le misure.
- Per liberare l’intera scena premi **H** o usa l’occhio in **Esplora**. Un altro tocco sull’occhio, **H** oppure Esc ripristinano i comandi.

Il [confronto interattivo dell’interfaccia](artifacts/strata/Interfaccia.html) mostra la disposizione dei comandi prima e dopo la semplificazione. Per provarlo, apri il file HTML scaricato nel browser.

## Terremoto a sud di Kuta · Mw 9,3

Per partire dalla sorgente apri **Esplora** e scegli **Terremoto in mare Mw 9,3**. È un caso ipotetico precalcolato, alla magnitudo massima consentita dall’editor. Il centro del piano di faglia è a 116,28° E e 9,55° S, circa 72 km a sud di Kuta. Il piano misura 420 × 140 km, ha il bordo superiore a 5 km, direzione 270°, inclinazione 15°, angolo di scorrimento 90° e scorrimento medio di 29,82 m. Lo spostamento verticale di Okada inizializza il modello bidimensionale non lineare in acque basse. A tempo zero la superficie risente già della deformazione. Quando l’acqua si ritira, da vicino si vede emergere il fondale ricostruito. La sua forma è indicativa e dipende dal raccordo fra batimetria e terreno. La scelta estrema ha scopo esplorativo. Non stabilisce la plausibilità geologica di questa rottura.

- [Guarda la faglia](http://127.0.0.1:5173/?view=mega&source=1&play=1), poi apri **Esplora** e premi **Isola**. I nomi sulla mappa e **Luoghi** spostano la camera sulla stessa simulazione. Puoi trascinare il tempo per esplorare due ore di propagazione, allagamento e deflusso. La risoluzione del calcolo su Lombok rimane di circa 100 m, anche quando si vedono i singoli edifici.
- **Ritiro**, **Arrivo** e **Riflusso** fermano il tempo sulla fase misurata nel raggio di 5 km dalla località indicata. L’arrivo richiede almeno 5 cm su terra in due fotogrammi consecutivi. Il ritiro è il minimo in mare prima dell’arrivo, almeno 5 cm sotto il riferimento. Il riflusso scatta dopo un massimo di almeno dieci celle bagnate, con area allagata scesa al 70% del picco o meno e corrente media diretta al largo superiore a 0,5 mm/s. I controlli senza un evento riconosciuto restano nascosti. I tempi descrivono la zona, non l’istante in cui l’acqua raggiunge la strada inquadrata.
- **Vedi impatto** porta davanti alle [botteghe di Kuta](http://127.0.0.1:5173/?view=mega&impact=1&play=1) poco prima che l’acqua raggiunga la strada. **Altro impatto** inquadra la [costa sud](http://127.0.0.1:5173/?view=mega&impact=2&play=1) e poi [Ampenan](http://127.0.0.1:5173/?view=mega&impact=3&play=1). La velocità passa a 2× a Kuta e a 1× nelle altre due viste. La soglia di carico della cella è indicativa e non misura la resistenza dei negozi.
- [Ampenan, vista a piedi](http://127.0.0.1:5173/?view=mega&city=ampenan&streetview=1&zoom=1.7&t=1350) · [Kuta dalla spiaggia](http://127.0.0.1:5173/?view=mega&beach=1) · [Segui detriti](http://127.0.0.1:5173/?view=mega&phase=debris&play=1). Il contatore **Tornati in mare** è cumulativo sui 12.000 frammenti simulati. Le traiettorie illustrano il trasporto nella corrente. Non stimano la quantità di macerie prodotta.

| Località | Minimo prima dell’arrivo | Arrivo a terra | Riflusso |
| --- | ---: | ---: | ---: |
| Kuta | 00:00 | 09:40 | 36:00 |
| Ampenan | 04:00 | 23:40 | 56:20 |
| Labuhan Lombok | 08:40 | 34:20 | 59:40 |
| Tanjung | 00:00 | 39:20 | Picco di sole due celle |
| Lembar | 00:00 | 28:40 | 83:20 |

I tempi sono espressi in minuti e secondi, con fotogrammi ogni 20 s. L’area simultaneamente allagata raggiunge 79,06 km² a 39:20. Alla fine delle due ore rimangono 42,13 km² bagnati. Il replay termina mentre il deflusso è ancora in corso. [Parametri e serie](public/coast/mega/manifest.json) · [Fasi locali](src/coast/megaPhases.json) · [Detriti](public/island/backwash/manifest.json)

### Segui onda

| Prima del fronte · 11 min 30 s | Impatto · 11 min 35 s | Fine della simulazione · 2 ore |
| --- | --- | --- |
| [![Persone e arredi sulla spiaggia](docs/kuta/prima.jpg)](docs/kuta/prima.jpg) | [![Le persone perdono l’equilibrio, ombrelloni e sdraio si spostano](docs/kuta/fronte.jpg)](docs/kuta/fronte.jpg) | [![Spiaggia dopo il passaggio, con palme abbattute](docs/kuta/riflusso.jpg)](docs/kuta/riflusso.jpg) |

Apri [la stessa inquadratura in locale](http://127.0.0.1:5173/?view=mega&lon=116.32603&lat=-8.90815&zoom=24&yaw=116&tilt=74&t=690). La traiettoria di persone e arredi dipende dallo storico di profondità e velocità, anche quando salti alla fine o torni indietro. La scena ricostruisce visivamente l’impatto a partire dalle celle regionali di circa 100 m. Il modello non risolve il flusso attorno al singolo oggetto. Le due ore mostrate includono parte del riflusso, ancora in corso all’ultimo fotogramma.

[Dal mare alle botteghe del lido](http://127.0.0.1:5173/?view=mega&wave=1&play=1) apre il caso Mw 9,3 a **11:14**. Dalla home basta premere **Segui onda**. La camera sorvola la costa a est di Kuta senza tagli. La distanza dal bersaglio passa da 148 a 88 metri su schermo orizzontale. Dopo 23 secondi a velocità 2× la camera resta sulle case e il tempo continua. Premi **Rivedi onda** per ripetere la sequenza, trascina la barra per riavvolgere o usa il mouse, la rotella e WASD per passare al volo libero.

Le letture sotto il nome della località riguardano due celle fisse del calcolo. **Mare** riporta la quota della superficie rispetto allo zero della simulazione nella cella marina a ridosso della spiaggia. **Cella a terra** riporta la profondità nella cella dei negozi. Il terreno ha una quota propria, quindi le due letture possono differire. L’area allagata e i conteggi degli edifici restano riferiti all’isola.

| Istante | Cosa confrontare |
| --- | --- |
| [11:14](http://127.0.0.1:5173/?view=mega&wave=1&t=674) | Il fronte è al largo. La cella delle case è asciutta. |
| [11:30](http://127.0.0.1:5173/?view=mega&wave=1&t=690) | Il fronte raggiunge la spiaggia e avanza verso le case. |
| [11:44](http://127.0.0.1:5173/?view=mega&wave=1&t=704) | La cella del primo gruppo di edifici supera la soglia di carico. |
| [12:00](http://127.0.0.1:5173/?view=mega&wave=1&t=720) | Il fronte ha superato le prime file di edifici. |

Il modello fornisce valori medi su celle di circa 101 m, con fotogrammi ogni 20 s. Il renderer ricostruisce la superficie usando la quota dell’acqua rispetto al riferimento comune. I tempi di arrivo, la variazione del livello e il moto della corrente guidano la forma della cresta e la schiuma. Sono dettagli grafici a scala inferiore alla cella. La posizione visibile del fronte può quindi differire dall’istante in cui la media di una cella supera la soglia. La camera e la schiuma non intervengono nel calcolo dei carichi. [Percorso](src/waveCamera.ts) · [Superficie 3D](src/island/urban/hydro/ocean.vert)

## In strada

In **Esplora**, **In strada** porta a un sorvolo obliquo da 48 m. **A piedi** scende fino a 1,7 m sopra l’asfalto e **Dall’alto** risale. W A S D spostano la camera, Maiusc accelera, F attiva la visuale con il mouse. Su uno schermo tattile usa il joystick a sinistra o a destra secondo la scena. All’arrivo dell’onda la camera segue la superficie. Puoi accedere a **Altra via** dal menu delle località. Le persone, i negozi e gli oggetti sono ricostruzioni artistiche. Il movimento libero non simula collisioni pedonali.

Le cinque località hanno tre punti ciascuna su tratti stradali reali. Per selezionarli usa `streetview=1`, `2` o `3` e specifica il nome in `city`. [Kuta locale, verso il mare](http://127.0.0.1:5173/?view=urban&city=kuta&streetview=1&play=1) · [Ampenan locale](http://127.0.0.1:5173/?view=urban&city=ampenan&streetview=1). Altri parametri facoltativi sono `zoom` in metri, `yaw` in gradi orari dal nord e `tilt` dalla verticale. Le coordinate `lon` e `lat` centrano il campo sull’intera isola. [Selezione delle strade](scripts/street_spots.py)

## Onda sull’isola

Dalla home apri **Esplora** e scegli **Onda sull’isola**. Rotella, gesto a due dita e cursore regolano la distanza. W A S D spostano la camera, Q ed E cambiano la distanza. Spazio mette in pausa. La barra del tempo supporta il riavvolgimento, anche dopo i cedimenti. **Esci dalla simulazione** riporta alla vista precedente.

- [Lombok intera a 20 minuti](http://127.0.0.1:5173/?view=urban&city=lombok&t=1200) mostra una prova severa con ingressi ideali dai quattro bordi oceanici, lunga 40 minuti. Tocca la mappa per centrare il sorvolo, poi usa lo zoom per scendere fino a 150 m. Puoi anche riaprire [Ampenan alla scala dell’isola](http://127.0.0.1:5173/?view=urban&city=lombok&lon=116.0743&lat=-8.57085&zoom=620&t=1037). Lo zoom aggiunge dettaglio grafico. Il passo idraulico resta circa 100 m. Il turchese indica acqua a terra e il bianco il fronte. In mare l’ambra indica innalzamento e l’azzurro abbassamento.
- Premi un nome sulla mappa oppure **Onde locali** per esplorare [Kuta](http://127.0.0.1:5173/?view=urban&city=kuta&t=260), [Ampenan](http://127.0.0.1:5173/?view=urban&city=ampenan&t=110), [Labuhan Lombok](http://127.0.0.1:5173/?view=urban&city=labuhan&t=143), [Tanjung](http://127.0.0.1:5173/?view=urban&city=tanjung&t=142) e [Lembar](http://127.0.0.1:5173/?view=urban&city=lembar&t=74). Ogni area usa un impulso ipotetico di 12 m al bordo e un proprio orologio di 8 minuti. Puoi avvicinarti fino a 1,7 m. Oltre 7 km la riproduzione locale si sospende e riprende al rientro. **Cambia area** conserva il tempo di ogni prova.
- [Vedi impatto a Kuta](http://127.0.0.1:5173/?view=urban&city=kuta&impact=1&play=1) inquadra a velocità naturale un gruppo di edifici appena prima del cedimento simulato. **Altro impatto** alterna tre punti per città. Il comando usa le impronte e gli istanti degli eventi. Per rigenerare le 15 inquadrature esegui `python3 scripts/urban_spots.py --output src/urbanSpots.json` con Shapely e pyproj dopo aver prodotto i dati urbani.

Le prove urbane da 8 minuti, l’impulso da quattro lati e il modello dei negozi hanno condizioni iniziali e risoluzioni differenti. Un cambio di prova non trasferisce l’onda da un dominio all’altro. La faglia di **Crea onda** determina soltanto il caso oceanico.

## Esplorazione

- Usa rotella, gesto a due dita o cursore verticale per avvicinarti senza cambiare scheda. Trascina per ruotare. Sulla mappa, trascina con Maiusc o tasto destro per spostare il centro. La discesa guidata porta a Kuta.
- Nel menu **Esplora**, **Luoghi di Lombok** apre Ampenan · Mataram, Labuhan Lombok, Tanjung, Lembar, Praya e Selong. [Apri Ampenan](http://127.0.0.1:5173/?city=ampenan&zoom=1250)
- Apri **Sonde costiere** per leggere il livello marino, l’arrivo e la cresta al largo. Tocca la cresta per raggiungerla sulla linea del tempo. Dalla scheda di Kuta puoi scendere al lungomare.
- [A piedi](http://127.0.0.1:5173/?view=street) puoi camminare con WASD o frecce, correre con Maiusc e girarti trascinando. F attiva la visuale con il mouse ed Esc la disattiva. In volo, W A S D spostano il centro e Q ed E regolano la distanza. Su schermo tattile usa il joystick. Avvia con Spazio oppure trascina la linea del tempo.
- [Durante l’impatto](http://127.0.0.1:5173/?view=street&impact=1) leggi profondità sopra l’asfalto e velocità al centro della strada. Premi sui valori per vedere dall’alto la linea arancione della massima penetrazione fino all’istante scelto. La scheda **Acqua nel punto** distingue la profondità locale dalla corrente, disponibile dalla fascia dietro i negozi verso il mare (da z = −18 m nel replay accoppiato). Usa **Cedimenti** per esplorare la risposta dei negozi al carico dell’onda.
- In **Esplora** apri **Tutti gli scenari** e scegli Monai per confrontare il calcolo con misure di laboratorio.

## Crea onda

L’editor nel globo avvia un calcolo regionale con GeoClaw. Scegli il centro del piano di faglia sulla mappa, le dimensioni, la profondità del bordo superiore, la direzione, l’inclinazione e l’angolo di scorrimento. Imposta la magnitudo oppure lo scorrimento. L’altro valore deriva dalla geometria e da una rigidità di 64 GPa. Le coordinate ammesse sono 114–121° E e 7–13° S. L’editor propone la geometria di Sumba 1977 e sorgenti ipotetiche. Il riferimento alla scala di Sumatra 2004 riguarda la magnitudo. Il piano di faglia di quel preset è ipotetico e si trova nel dominio di Lombok.

L’editor in strada regola altezza dell’impulso da 0,5 a 7 m, scala temporale da 3 a 8 s, abbassamento iniziale da 0 a 2 m e direzione relativa da −25° a +25°. La durata della scena resta di 60 s. Le misure in strada appartengono a questo calcolo locale. Il loro collegamento quantitativo a un caso oceanico richiederebbe un modello annidato, quote coerenti e una condizione al contorno che isoli l’onda incidente.

Sia il server di sviluppo sia l’anteprima Vite possono eseguire i calcoli sul computer locale. Il servizio accetta richieste dal browser sulla stessa origine loopback, esegue un lavoro alla volta per istanza e riusa i risultati pubblicati in `.cache/jobs/`, dove restano disponibili. Un nuovo calcolo richiede almeno 2 GiB liberi e usa i dati già predisposti. Dopo 330 s il servizio chiede al gruppo di processi di terminare e lo arresta dopo altri 4 s se ancora attivo. Il sito statico in `dist/` consente di esplorare i casi distribuiti. I nuovi calcoli richiedono il server Vite locale. [Contratto del servizio](server/jobs.ts) · [Motore oceanico](science/coast/regional.py) · [Motore della strada](street/validation/generate.py)

### Confronto dei tre preset di Kuta

In **Crea onda** scegli **Onda sul lungomare**. I tre preset mantengono la stessa scala temporale di 5,3 s, lo stesso ritiro di 1 m e lo stesso angolo relativo di 0°. Questi risultati usano la resistenza di base. L’altezza dell’impulso è un dato al bordo della griglia. La colonna dell’acqua sulla strada è la profondità al centro della carreggiata.

| Impulso | Picco sulla strada | Avanzamento massimo a 5 cm | Cedimenti | Primo cedimento |
| --- | ---: | ---: | ---: | ---: |
| Debole · 1 m | 0,35 m | 66 m | 0 su 25 | — |
| Base · 2,4 m | 2,64 m | 125,5 m | 14 su 25 | 26,29 s |
| Forte · 3,5 m | 3,58 m | almeno 145,5 m | 25 su 25 | 23,67 s |

Nel caso forte il fronte raggiunge il bordo terrestre a 41,25 s. Da allora la distanza è troncata e le riflessioni al bordo possono alterare i livelli. La risposta degli edifici si riferisce esclusivamente ai negozi sintetici. Dal pannello **Cedimenti** puoi variare la resistenza dei negozi e ricalcolare anche il passaggio dell’acqua. Con l’impulso di 2,4 m e la resistenza ridotta del 25% cedono 15 negozi e il picco al centro strada è 2,536 m. Aumentando la resistenza del 25% ne cedono 11 e il picco è 2,715 m.

Per riprodurre la tabella con i file già generati, passa a `node --import tsx scripts/compare_damage.ts` i percorsi delle cartelle in `.cache/jobs/` che contengono un `summary.json` locale. Il confronto include sempre il replay base accoppiato e il riferimento storico con pareti rigide. [Prove idrauliche](street/validation/README.md) · [Sensibilità alle aperture](street/validation/PARTIAL_RESULTS.md)

## Interpretazione

| Esperimento | Campo e limiti |
| --- | --- |
| [H77 e casi oceanici](science/README.md) | GeoClaw, 75 min, batimetria ETOPO a 60″, campi salvati ogni 45 s e sonde di riferimento ogni 5 s. I livelli e le correnti si riferiscono all’acqua al largo. La risalita a terra è fuori dal dominio di questi risultati. |
| [Sonde costiere H77](src/coast/index.ts) | Il confronto aggiuntivo riguarda 24 sonde virtuali al largo. Con le serie di confronto disponibili, la vista confronta le griglie da 60″ e 30″. La sensibilità dipende dal punto e dalla batimetria. |
| [Città di Lombok](public/island/manifest.json) | Viabilità e impronte OpenStreetMap su rilievo Copernicus GLO-30, con copertura del suolo ESA WorldCover. Copertura cartografica parziale, altezze perlopiù stimate, tetti e arredi illustrativi. |
| [Intera isola](public/coast/island/manifest.json) | L’area e il tirante massimo si riferiscono alla terra inizialmente emersa di Lombok con almeno 5 cm d’acqua nell’ultimo fotogramma di 20 s. Su 1.265.583 impronte, il conteggio è cumulativo al primo superamento di 25 kN/m di trascinamento nella cella. È un indicatore di esposizione. |
| [Cinque città](island/urban/) | Griglie di circa 10 m e fotogrammi ogni 4 s. Il picco su terra riguarda tutti gli 8 minuti. La grafica satura a 25,5 m. Superati 25 kN/m di carico filtrato sulla scala di 0,75 s, la prova simula il cedimento e una riduzione al 22% del contributo delle facciate alla resistenza al flusso in 2,5 s. La scabrezza di Manning resta invariata. Soglia illustrativa comune alle strutture. Quando l’acqua raggiunge il bordo terrestre, estensione e livelli successivi possono risentire del limite del dominio. |
| [Lungomare](street/README.md) | Suolo sintetico, vicoli e negozi con varchi dinamici su griglia da 50 cm, 60 s. Il rapporto storico ha guidato la scelta dell’impulso. Il confronto ha valore illustrativo. Persone, schiuma, detriti e cedimenti sono riproduzioni didattiche. |
| [Monai](public/lab/monai.json) | Esperimento in vasca CRIEPI, Giappone, con tre serie osservate. [Dati NOAA](https://nctr.pmel.noaa.gov/benchmark/Laboratory/Laboratory_MonaiValley/index.html). |

Nella prova sull’isola il massimo simultaneo campionato è 158,29 km² al minuto 26 e 40 secondi. L’area raggiunta almeno una volta nei 40 minuti è 214,89 km². Raddoppiando il passo della griglia, l’area cumulativa diminuisce del 10,5% e quella sopra la soglia di carico del 18,9%. [Verifiche e sensibilità](public/coast/island/validation.json)

Nel [replay del lungomare](public/street/coupled/summary.json) da 2,4 m, con soglia di 5 cm, l’avanzamento massimo dalla battigia iniziale è 125,5 m, la mediana su 513 profili è 110,5 m. La profondità di picco al centro della strada è 2,641 m a 31,5 s. Il [rapporto ITIC del 1977, p. 7](https://tsunami.ioc.unesco.org/sites/default/files/medias/fichiers/2025/09/ITICreport77-12.pdf#page=7) riferisce a Kuta circa 100 m nell’entroterra e una quota dell’acqua di 4,3 m sul livello medio del mare. Le quote sul mare e le profondità sulla strada hanno riferimenti diversi.

Il pannello **Cedimenti** usa un modello laterale a un grado di libertà sui 25 negozi immaginari. Le forze derivano dal battente e dal trascinamento del replay. Resistenze, masse e soglie di spostamento sono assunzioni illustrative. I cedimenti animati e le macerie in Blender seguono il calcolo strutturale. Il primo cedimento avviene a 26,29 s. Al primo campione utile, a 26,5 s, si aprono due varchi di 4,5 m nel negozio, uno a mare e uno sul retro. I fianchi restano solidi. Le macerie aumentano l’attrito. Il flusso così modificato contribuisce ai carichi successivi. Il solutore non riproduce la geometria di ciascun frammento, il galleggiamento degli edifici, lo scalzamento o gli urti dei detriti sulle strutture. [Metodo strutturale](street/collapse/README.md) · [Accoppiamento](street/validation/COUPLED.md) · [Bilancio volumetrico](street/validation/COUPLED_BALANCE.md) · [Attrito](street/validation/RUBBLE.md)

Le prove precedenti con pareti fisse (picco 2,953 m e avanzamento massimo 108 m) e con [aperture parziali prescritte](street/validation/PARTIAL_RESULTS.md) restano disponibili come riferimenti.

## Struttura e riproduzione

Il client Three.js usa un solo canvas WebGL2. [Il controllo di volo](src/flight.ts) coordina le proiezioni del globo, del quartiere e della scena locale. L’impronta del lungomare viene composta sul quartiere in coordinate metriche. Gli esperimenti sono descritti in [src/data.ts](src/data.ts). Per aggiungere un fenomeno occorre introdurne i dati verificati, un adattatore per valori e unità, un modulo grafico e i suoi controlli in [src/main.ts](src/main.ts). Le equazioni sono calcolate separatamente dalla visualizzazione.

Le guide [terreno](geo/README.md), [quartiere](bay/README.md), [lungomare e sorgenti Blender](street/README.md), [personaggi](street/people/README.md) e [propagazione oceanica](science/README.md) descrivono asset e calcoli. Il [confronto interattivo di Kuta](artifacts/strata/Confronto-Kuta.html) mostra la stessa inquadratura in tre istanti. Per consultarlo direttamente dal disco conserva accanto al file HTML le tre immagini della baia. Per l’uso locale esegui le verifiche seguenti, con Python, NumPy, Playwright e Chrome installati. I controlli in Chrome richiedono il server attivo.

```sh
npm run verify
python3 science/verify_assets.py
science/.venv/bin/python science/test_relief.py
python3 street/sensitivity.py
python3 scripts/check_browser.py
python3 scripts/check_experiments.py
python3 scripts/check_urban.py
python3 scripts/check_proximity.py http://127.0.0.1:5173
python3 scripts/check_mega.py http://127.0.0.1:5173
python3 scripts/check_wave.py http://127.0.0.1:5173
```

Per ricalcolare i tre casi storici a pareti fisse in cartelle temporanee usa `python3 street/sensitivity.py --regenerate`. Per produrre il sito statico usa `npm run build`. Il risultato è in `dist/`. Conserva i dati privati e le cache fuori dal server di pubblicazione.

## Attribuzioni

Consulta i [crediti del terreno](public/terrain/credits.md), i manifesti di [Kuta](public/bay/manifest.json) e delle [città di Lombok](public/island/manifest.json), i [materiali Poly Haven](public/street/mats/assets.json) e il [manifesto del lungomare](public/street/manifest.json). Il globo usa [NASA Blue Marble](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-topography-bathymetry/). Le immagini EOxCloudless sono distribuite con licenza [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Prima di un uso commerciale occorre sostituirle oppure ottenere i diritti necessari.
