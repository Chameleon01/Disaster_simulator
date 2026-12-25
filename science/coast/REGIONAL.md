# Scenario regionale personalizzato

Dalla cartella del progetto, con [GeoClaw e i dati H77 preparati](../README.md), esegui il calcolo locale seguente. Il percorso URL indica dove il server di A renderà disponibili i file. Il comando non avvia un server.

```sh
science/.venv/bin/python science/coast/regional.py \
  --out .cache/c-custom --url-prefix /api/regional/c-custom --threads 4 \
  < science/coast/example.json
```

[example.json](example.json) è un caso sintetico. Per il server di sviluppo il tipo del lavoro è `ocean`. Il server passa all’ingresso standard soltanto l’oggetto dei parametri e decide autonomamente directory e percorso URL.

| Parametro | Unità e intervallo | Significato |
| --- | --- | --- |
| longitude, latitude | gradi, 114…121 e −13…−7 | Proiezione del centro del piano, epicentro convenzionale. Un evento di catalogo può avere ipocentro altrove. |
| lengthKm, widthKm | km, 10…500 e 5…200 | Lunghezza lungo lo strike e larghezza sul piano inclinato. |
| topDepthKm | km, 0,5…80 | Profondità del bordo superiore. La profondità del centro si calcola aggiungendo metà della componente verticale della larghezza. |
| strikeDeg, dipDeg, rakeDeg | gradi, 0…360, 5…90, −180…180 | Convenzioni [GeoClaw e Okada](https://www.clawpack.org/okada.html). L’inclinazione effettiva è limitata a 89,999° per evitare divisioni per il coseno di 90°. Il manifesto riporta i due angoli. |
| mode | `magnitude` o `slip` | Seleziona la grandezza indipendente. Omettere l’altra, se fornita viene controllata e ricalcolata. |
| magnitude | Mw, 6…9,3 | Richiesta in modalità magnitude. La richiesta viene respinta se richiede oltre 50 m di scorrimento. |
| slipM | m, 0,01…50 | Richiesto in modalità slip. La magnitudo risultante può cadere fuori dall’intervallo selezionabile. |

Con rigidità μ = 64 GPa e dimensioni in metri, M₀ = μ L W slip. La convenzione H77 usa Mw = (log₁₀ M₀ − 9,1) / 1,5 con M₀ in N·m. L’impostazione non vincola il piano alle faglie reali. Gli intervalli sono limiti di ingresso e non garantiscono la plausibilità geologica.

## Integrazione

- L’eseguibile locale, la griglia e i dati NOAA vengono riutilizzati senza download. Il modello usa [GeoClaw](https://www.clawpack.org/geoclaw.html) 5.14.0 sul dominio H77 a 60″ per 4500 s. La deformazione verticale istantanea della faglia uniforme inizializza η con velocità nulla, h = max(η − fondo, 0). Il fondo resta fisso. Le coordinate sono geografiche, i metri sono riferiti allo zero del modello su EGM2008.
- Il JSON è limitato a 4096 byte. Campi sconosciuti, duplicati, valori non finiti e stringhe al posto dei numeri interrompono la richiesta. Il comando usa percorsi locali decisi dal chiamante, senza costruire comandi di shell dai parametri. Usare una cartella nuova o un risultato identico già completo. Il prefisso deve essere un percorso assoluto locale con segmenti alfanumerici, trattino o trattino basso.
- Codice d’uscita 0 e una riga JSON su stdout con `ok`, `cached`, `manifest`, `elapsedS`, `simulationSha256`, `magnitude` e `slipM`. Errori su stderr con codice diverso da zero. Il chiamante serve i file solo a calcolo riuscito. La chiave comprende la sorgente, il codice, il binario e l’hash dell’input. Un nuovo avvio sulla stessa destinazione verifica i tre hash e riusa il risultato. In caso di interruzione con SIGTERM viene arrestato anche il solver. SIGKILL può lasciare file temporanei in `.cache/c-regional-*`.
- `manifest.json` è scritto per ultimo. Il raster `eta.i16.gz` ha 101 fotogrammi di 420 × 360 celle ogni 45 s, 0,005 m per unità e −32768 per celle escluse. `elevation.i16.gz` descrive il fondo al metro. Entrambi usano Int16 little-endian, da nord a sud e da ovest a est. La maschera esclude profondità indisturbate ≤5 m e celle asciutte.
- `probes.json` contiene le sonde Kuta, Seger e Awang con 901 campioni ogni 5 s. I vettori sono η in m (`etaM`), tirante in m (`hM`) e velocità medie sulla colonna in m/s, positive verso est e nord (`uMps`, `vMps`). Si interpolano h, hu, hv e η dalle sonde native e si divide la portata per h. L’ultimo campione proviene dalla cella del fotogramma finale. Le grandezze rappresentano il segnale totale in mare, incluse riflessioni. Il calcolo locale della strada rimane separato. Mancano condizioni per un trasferimento idraulico diretto, incluse griglie annidate, batimetria della baia e separazione dell’onda incidente dalla riflessa.

## Verifica sul Mac condiviso

Il caso d’esempio Mw 8,1 ha dato scorrimento di 2,05819 m. Con quattro thread e altre simulazioni attive sono serviti 158,1 s e 348 MB di picco RSS. Rilettura con cache valida in 0,008 s escluse le importazioni Python. CFL massimo 0,75. A Kuta il primo superamento persistente è positivo a 915 s, massimo +0,500434 m, minimo −0,569233 m. Differenza massima fra sonde e campo quantizzato 2,4912 mm. Questi valori descrivono solo l’esempio sintetico. Un test indipendente sull’output H77 originale ricostruisce esattamente i due raster decompressi e le tre serie di η. Per gli altri controlli vedi [prove del confronto](README.md).
