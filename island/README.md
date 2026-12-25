# Lombok · Sei aree urbane fuori Kuta

Per il terremoto Mw 9,3, la vista in strada e il riflusso di due ore vedi la [guida allo scenario sismico](urban/MEGA.md).

Dal menu **Luoghi di Lombok** scegli una città. Usa la rotella o il cursore per avvicinarti fino a 250 m di distanza dal bersaglio. Trascina per cambiare l’orientamento, usa WASD per spostarti e **Vai a Lombok** per risalire. I collegamenti seguenti usano il server locale avviato dalla [guida del progetto](../README.md).

| Destinazione | Impronte OSM | Tratti stradali nella finestra | Riquadri |
| --- | ---: | ---: | ---: |
| [Ampenan e parte di Mataram](http://127.0.0.1:5173/?city=ampenan&zoom=1250) | 49.780 | 3.382 | 48 |
| [Labuhan Lombok](http://127.0.0.1:5173/?city=labuhan&zoom=1250) | 6.758 | 230 | 32 |
| [Tanjung](http://127.0.0.1:5173/?city=tanjung&zoom=1250) | 8.600 | 434 | 34 |
| [Lembar](http://127.0.0.1:5173/?city=lembar&zoom=1250) | 5.054 | 532 | 36 |
| [Praya](http://127.0.0.1:5173/?city=praya&zoom=1250) | 14.566 | 816 | 35 |
| [Selong](http://127.0.0.1:5173/?city=selong&zoom=1250) | 20.117 | 964 | 36 |
| **Totale** | **104.875** | **6.358** | **221** |

Le finestre coprono circa 4 × 4 km ciascuna, circa 6 × 4 km ad Ampenan, inclusa la parte in mare. Fuori dalle finestre rimane la cartografia regionale. I dati moderni descrivono porzioni della città attuale e non documentano l’abitato del 1977.

## Interpretazione

Solo 7 edifici riportano il tag OSM `height`. Per altri 23 si stimano 3,15 m per piano dal tag `building:levels`. Per i restanti 104.845 la stima grafica dipende da superficie e identificativo dell’impronta, con una base fra 2,6 e 6,4 m e una variazione fino a 1,2 m. Questi valori non sono misure certificate. Sono inclusi edifici con contorni OSM chiusi e validi, senza ricostruire le relazioni multipoligono. La completezza varia. Le forme dei tetti, le facciate, le larghezze stradali, la segnaletica, le ombre e le posizioni dei modelli Blender sono illustrative. Le strade seguono il suolo anche sugli attraversamenti.

La quota di appoggio usa il modello di superficie Copernicus GLO-30, riferimento verticale EGM2008, con passo nominale di circa 30 m. Include possibili contributi di vegetazione e strutture. La costa regionale può discostarsi da moli, spiagge e impronte OSM, soprattutto presso foci e porti. Il colore dei corsi d’acqua interni proviene dalla copertura del suolo. Il campo marino H77 e la sua maschera di validità restano separati. La vista H77 conserva gli edifici integri. In [Onda sull’isola](urban/README.md) puoi seguire una prova indipendente su tutta Lombok e cinque esperimenti locali con allagamento e cedimenti ipotetici. Le sonde omonime di Ampenan e Labuhan Lombok si trovano al largo.

## Dati e caricamento

Il [manifesto](../public/island/manifest.json) riporta le finestre WGS84, gli hash SHA-256, le licenze e i conteggi. `src/island/sites.json` contiene i bersagli di volo e i limiti dei riquadri. Tutte le coordinate sono in ordine longitudine e latitudine. Le distanze dell’oggetto Earth sono in chilometri, le geometrie locali in metri. La superficie viene infittita nelle sole finestre. La camera, le strade e gli edifici condividono il campionamento delle due facce triangolari di ogni cella, con la medesima diagonale SO–NE dello shader.

- Sotto gli 11 km, in prossimità di una finestra, si carica un atlante WebP locale che modifica il colore della terra. La transizione avviene tra 10 e 4 km. L’atlante contiene le impronte lontane e le ombre di contatto.
- Sotto i 5,5 km, i riquadri da 0,006° entrano in ordine di distanza. Il client mantiene fino a 16 riquadri, 9 su finestre strette, con al massimo due caricamenti di geometria in corso. Rimuove i riquadri usciti dalla selezione e annulla le richieste obsolete. Ogni edificio appartiene a un solo riquadro, assegnato dalla media dei vertici, anche se l’impronta ne attraversa altri. Le strade vengono tagliate ai confini.
- Sotto i 2 km si prepara il GLB comune alle sei città. Nel primo piano compaiono alberi, palme e lampioni istanziati. Si usano i dati WorldCover e si escludono gli ingombri cartografati e la fascia di mare della maschera regionale. Il file GLB contiene tre modelli originali, circa 40 kB in tutto.
- Il browser verifica i dati dei riquadri decompressi, l’atlante e il GLB con SHA-256. Un errore resta confinato al livello interessato, con avviso in console. Usare Chrome su localhost, 127.0.0.1 o HTTPS per Web Crypto. I dati richiesti risiedono tutti nel progetto.

Ogni `<id>/<col>-<row>.json.gz` contiene `version`, `site`, `col`, `row` e tre elenchi. Righe e colonne partono da zero a sud-ovest e crescono a nord e a est. Le coordinate intere u, v sono milionesimi di grado rispetto all’angolo sud-ovest **dell’intera finestra**.

| Elenco | Campi in ordine |
| --- | --- |
| `houses` | ID della way OSM, altezza in decimetri, origine (0 stima, 1 piani, 2 altezza OSM), tetto a falde (0 o 1), coppie u e v del contorno |
| `roads` | larghezza illustrativa in metri, coppie u e v della linea |
| `details` | u, v, modello (0 palma, 1 albero, 2 lampione), scala in percentuale |

## Rigenerazione e controlli

Dalla radice, con l’[ambiente Python di bay](../bay/README.md) e Blender 4.4.3. Gli input già presenti sono `bay/osm.pbf`, `bay/landcover.tif`, il manifesto di bay e i raster di `public/terrain/lombok/`. La preparazione riusa i file originali. Gli intermedi in `.cache/d-work/` sono solo i ritagli necessari.

```sh
bay/.venv/bin/python island/extract.py
/Applications/Blender.app/Contents/MacOS/Blender -b --python island/blender_details.py
bay/.venv/bin/python island/build.py
node --import tsx --test tests/island-*.test.ts
python3 island/check_browser.py http://127.0.0.1:5173/
```

L’ultimo comando richiede il server avviato, Playwright e Chrome. Verifica la navigazione, l’attribuzione, i livelli caricati e l’isolamento di un riquadro volutamente corrotto solo nella risposta intercettata dal test. Le catture sono in `.cache/d-work/`. La [vista tecnica](http://127.0.0.1:5173/island/preview.html?city=labuhan&zoom=1250) è disponibile con Vite in sviluppo.

Il controllo di registrazione confronta nove punti di ogni riquadro a quota di prova 200 m con la proiezione sferica di Earth. Lo scarto massimo sui 1.989 confronti è circa 1,6 cm. Il valore misura la coerenza fra sistemi di coordinate del renderer. Nulla implica una simile accuratezza del rilievo, della linea di costa o dei dati di partenza.

## Fonti

- Edifici e viabilità © OpenStreetMap contributors, [ODbL 1.0](https://www.openstreetmap.org/copyright), [Geofabrik Nusa Tenggara](https://download.geofabrik.de/asia/indonesia/nusa-tenggara.html), estratto del 24 dicembre 2026. Le geometrie OSM derivate nei riquadri sono disponibili sotto ODbL 1.0.
- [ESA WorldCover 2021 v200](https://doi.org/10.5281/zenodo.7254221), © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Classi ricampionate e ricolorate, usate anche per la distribuzione indicativa della vegetazione.
- [Copernicus DEM](https://registry.opendata.aws/copernicus-dem/). Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA, all rights reserved. Per immagini satellitari, maschera e dati regionali si applicano i [crediti del terreno](../public/terrain/credits.md), incluso EOxCloudless con licenza CC BY-NC-SA 4.0.
