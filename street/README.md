# Kuta a piedi

La scena rappresenta un lungomare immaginario ispirato a Kuta, a Lombok. Il [manifesto della scena](../public/street/manifest.json) raccoglie i parametri del calcolo, i crediti e i percorsi dei sorgenti.

## Onda e terreno

Il calcolo didattico usa le equazioni non lineari delle acque basse su un profilo di spiaggia sintetico. Il caso mostrato prescrive il ritiro e un impulso principale di 2,4 m al bordo marino, a z = 120 m. I bordi laterali e quello a terra, a z = −108 m, sono riflettenti. Inizialmente i negozi deviano il flusso verso i vicoli. Il carico dell’acqua può poi aprire un passaggio attraverso i negozi ceduti. La simulazione dura 60 secondi su una griglia di 513 × 457 celle con passo di 0,5 m. Il passo di integrazione è 0,01 s e l’app interpola i fotogrammi salvati ogni 0,25 s.

In `public/street/coupled/bore.i16.gz`, al piano delle quote del suolo seguono 241 piani di profondità d’acqua. I campioni sono interi con segno a 16 bit little-endian in millimetri. Il primo campione si trova a x = −128 m e z = −108 m. X cresce lungo la costa e varia più rapidamente nell’archivio, seguito da Z e dal tempo. Z cresce verso il mare e Y è la quota locale nel visualizzatore.

In `public/street/coupled/flow.i16.gz`, ciascun fotogramma contiene una griglia di 257 × 139 punti a 1 m, sulla fascia tra z = −18 m e z = 120 m. Ogni punto contiene le componenti vx e vz interlacciate, in centimetri al secondo, come interi con segno a 16 bit little-endian.

Schiuma, spruzzi e movimento degli arredi sono effetti illustrativi guidati dalla simulazione. Profondità e velocità attivano segni di bagnatura, cedimenti di elementi di facciata come vetrine e insegne, e movimenti di merce e detriti. I frammenti animati non spostano acqua. Il loro effetto nel calcolo è approssimato con una resistenza distribuita. La ricostruzione dell’inondazione del 1977, l’allerta, la valutazione del rischio e la stima dei danni sono fuori dallo scopo della scena.

## Cedimento e passaggio dell’acqua

A ogni campione il [generatore](validation/generate.py) salva il campo idraulico e [calcola la risposta](validation/response.hpp) dei 25 negozi. Il carico deriva da profondità e corrente su nove fasce per edificio. I 30 sottopassi strutturali coprono i 0,25 s appena trascorsi. Tutti i negozi ancora integri ricevono il carico completo prima di cambiare la geometria.

Alla prima registrazione che contiene un cedimento, il solutore libera le celle centrali della facciata, dell’interno e del retro. I due [varchi](validation/openings.hpp) misurano ciascuno 4,5 m. Le spalle e i fianchi rimangono solidi. Il terreno mantiene la sua quota e le celle appena liberate iniziano asciutte. Le macerie aumentano il coefficiente di Manning da 0,024 a 0,10 in tutto il vano aperto. La corrente cambia dal passo successivo e modifica il carico degli altri negozi.

Gli istanti nel [riepilogo](../public/street/coupled/summary.json) distinguono il cedimento strutturale (`onsets`) dall’apertura idraulica (`openings`). L’attesa è inferiore a 0,25 s. Per cambiare la resistenza si ricalcola tutta la piena. Ampiezza delle aperture, resistenza del materiale e attrito sono ipotesi di scenario. I muri laterali superstiti e l’apertura istantanea semplificano il cedimento.

### Riproduzione

Dalla radice del progetto, con Python 3.11+, NumPy, un compilatore C++17 e gzip, generare i campi in una directory vuota e confrontarli con il caso rigido.

```sh
echo '{}' | science/.venv/bin/python street/validation/generate.py .cache/kuta-base
science/.venv/bin/python street/validation/compare_coupled.py --input .cache/kuta-base
```

La scena usa i tre file di `public/street/coupled`. I due archivi originari in `public/street` restano disponibili per confrontare il caso a impronte rigide. Si rigenerano con `sh street/bore.sh`. La [guida alle verifiche](validation/README.md) riporta i parametri, i limiti numerici e i comandi per ripetere le prove.

## Confronto di scala e sensibilità

Per ogni sezione perpendicolare alla costa, il riferimento è la prima cella con profondità iniziale maggiore di zero. L’estensione verso terra misura la distanza fino alla cella più interna che raggiunge almeno 50 mm di profondità durante i 60 secondi. La tabella riporta la mediana e il massimo tra le sezioni, più il picco di profondità al centro della carreggiata, a x = 0 m e z = 0 m.

| Impulso al bordo | Estensione mediana | Estensione massima | Picco al centro strada | Cedimenti |
| --- | ---: | ---: | ---: | ---: |
| 1 m | 50 m | 66 m | 0,352 m | 0 |
| 2,4 m, caso mostrato | 110,5 m | 125,5 m | 2,641 m | 14 |
| 2,7 m | 125,5 m | 137,5 m | 3,026 m | 15 |
| 3,2 m | ≥ 141 m | ≥ 145,5 m | 3,167 m | 25 |
| 3,5 m | ≥ 141 m | ≥ 145,5 m | 3,579 m | 25 |

**Il limite della griglia viene raggiunto a 44,25 s con 3,2 m e a 41,25 s con 3,5 m.** Le distanze successive sono troncate. Le riflessioni al bordo possono alterare il campo.

A parità di impulso di 2,4 m, il [confronto con le facciate rigide](validation/COUPLED.md) misura un aumento di 15 m nell’estensione mediana e una diminuzione di 0,312 m al picco in strada. Il [bilancio dei flussi](validation/COUPLED_BALANCE.md) misura anche il passaggio sul retro di ciascuno dei 14 negozi ceduti.

Il sopralluogo ITIC dopo lo tsunami del 1977 riporta circa 100 m di inondazione verso terra a Kuta e un segno d’acqua sull’edificio presso la battigia a 4,3 m sopra il livello medio del mare. Quest’ultimo dato è una quota assoluta, mentre i valori in tabella misurano lo spessore d’acqua sopra la carreggiata del modello. Il caso da 2,4 m usa la distanza riportata dall’ITIC come riferimento approssimativo di scala. La stessa osservazione ha guidato la scelta del caso, quindi il confronto ha valore illustrativo e non costituisce una validazione indipendente. [Rapporto ITIC 77-12, pagina 7 del PDF](https://tsunami.ioc.unesco.org/sites/default/files/medias/fichiers/2025/09/ITICreport77-12.pdf#page=7)

## Ricostruzione in Blender

Usa Blender 4.4 o successivo ed esegui i comandi dalla radice del repository. I GLB vengono scritti in `public/street/`.

```sh
blender --background --factory-startup --python street/buildings/generate.py
blender --background --factory-startup --python street/palms.py
blender --background --factory-startup --python street/props/build.py
blender --background --factory-startup --python street/debris/build.py
```

I progetti modificabili sono [negozi](buildings/storefronts.blend), [palme](Coconut.blend) e [arredi](../public/street/props/kuta-waterfront-props.blend). La [guida dei negozi](buildings/README.md) indica i caratteri tipografici usati e il comando facoltativo di compressione Meshopt.

La [guida dei personaggi](people/README.md) elenca i pacchetti MakeHuman richiesti. Estrai i pacchetti in una cartella insieme al sorgente `mpfb2-master`. Sostituisci il percorso di esempio con quello della cartella effettiva. L’ottimizzazione delle texture richiede Python 3 e Pillow.

```sh
blender --background --factory-startup --python street/people/build_characters.py -- /percorso/asset
python3 street/people/optimize_glb.py public/street/people/*.glb
```

## Fonti e licenze

- Le texture PBR e il cielo HDRI provengono da Poly Haven, con licenza CC0 1.0. Il manifesto dei materiali registra URL, fonte e SHA-256 di ogni file. [Licenza Poly Haven](https://polyhaven.com/license) · [Manifesto dei materiali](../public/street/mats/assets.json)
- Le risorse grafiche di base dei personaggi provengono dai pacchetti CC0 di MakeHuman e MPFB. Accessori e animazioni sono stati creati per la scena. [Licenza MakeHuman](https://static.makehumancommunity.org/about/license.html) · [Pacchetti ufficiali](https://static.makehumancommunity.org/assets/assetpacks/index.html)
- Le colline sullo sfondo usano il rilievo e i colori della vista Kuta in 3D. Le quote derivano da Copernicus DEM GLO-30, i colori e la copertura del suolo da ESA WorldCover. [Fonti e licenze della vista Kuta in 3D](../public/bay/manifest.json)
