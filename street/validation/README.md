# Kuta · Onde e risposta dei negozi

La scena ricostruisce un lungomare immaginario. Il livello al bordo di mare è imposto su una spiaggia sintetica. Le sonde GeoClaw al largo di Lombok misurano un campo totale che comprende onde incidenti e riflesse. Trasferirlo a questa griglia richiederebbe un dominio costiero raccordato, fondali, quote e tempi coerenti e condizioni al contorno dedotte dalle componenti incidenti.

## Prova nel browser

Avvia Strata sul server locale. Seleziona **Crea onda → Onda sul lungomare**. Imposta l'impulso, lascia gli altri parametri invariati e avvia la simulazione. Apri **Cedimenti** per scegliere un lotto, ripetere l'impatto e cambiare la resistenza ipotizzata. La linea arancione in quota segue il massimo avanzamento raggiunto fino al tempo selezionato. La soglia è una profondità di 5 cm.

Gli arredi rispondono alle velocità locali nella fascia campionata. Schiuma, detriti, pose dei pedoni e caduta dei frammenti sono animazioni. L'evacuazione è sincronizzata con l'arrivo dell'acqua sulla spiaggia soltanto per la regia della scena. I tempi di allerta e l'agibilità dei percorsi non sono oggetto del modello.

## Replay con cedimenti e flusso attraverso i negozi

Il [caso distribuito](../../public/street/coupled/summary.json) usa la stessa integrazione dei nuovi scenari. I passaggi diventano attivi quando si completa l’intervallo da 0,25 s in cui il modello strutturale supera la deriva limite. Si conserva il carico misurato fino a quel campione incluso. L’apertura interessa nove facce da 0,5 m su entrambi i lati opposti del negozio e l’interno. La scabrezza delle macerie vale 0,10 a qualsiasi profondità. Spalle e fianchi rimangono impermeabili.

| Impulso | Resistenza | Cedimenti su 25 | Primo e ultimo | Picco al centro strada | Estensione mediana e massima | Bordo di terra |
| --- | ---: | ---: | --- | ---: | --- | --- |
| 1 m | 100% | 0 | — | 0,352 m | 50 / 66 m | — |
| 2,4 m | 75% | 15 | 26,18–28,24 s | 2,536 m | 112,5 / 125,5 m | — |
| 2,4 m | 100% | 14 | 26,29–28,74 s | 2,641 m | 110,5 / 125,5 m | — |
| 2,4 m | 125% | 11 | 26,45–29,19 s | 2,715 m | 108 / 125 m | — |
| 2,7 m | 100% | 15 | 25,38–27,15 s | 3,026 m | 125,5 / 137,5 m | — |
| 3,2 m | 100% | 25 | 24,23–27,23 s | 3,167 m | ≥ 141 / ≥ 145,5 m | 44,25 s |
| 3,5 m | 100% | 25 | 23,67–25,88 s | 3,579 m | ≥ 141 / ≥ 145,5 m | 41,25 s |

La [verifica dello scostamento](COUPLED.md) confronta i campi nei 513 transetti. Il [bilancio dei flussi numerici](COUPLED_BALANCE.md) misura separatamente i volumi entranti e uscenti dal fronte e dal retro a ogni passo. Le prime 107 registrazioni coincidono con il riferimento rigido. Il caso da 1 m senza aperture riproduce le stesse profondità e velocità sulla fascia comune per tutta la durata.

Con impulso di 7 m, scala temporale 8 s, ritiro di 2 m e direzione +25°, il generatore riparte con passo di 0,005 s. Il CFL massimo è 0,4735. Cedono 25 negozi. Il centro strada raggiunge 8,485 m a 24 s e il fronte tocca il bordo a 24,5 s. Dal primo arrivo al bordo di terra le distanze sono troncate e le riflessioni possono alterare la piena. Il test serve a controllare la stabilità del calcolo.

La [prova sull’attrito delle macerie](RUBBLE.md) varia il coefficiente di Manning da 0,05 a 0,15. L’estensione mediana passa da 112 a 109,5 m. Cedono gli stessi 14 negozi. Queste differenze descrivono due ipotesi di attrito, senza stimare la precisione rispetto a una piena reale.

## Archivio di confronto a facciate rigide

Le prove seguenti usano le impronte sempre chiuse di `street/bore.cpp`. I conteggi in questa tabella sono calcolati a posteriori sullo stesso campo rigido per le tre resistenze. Il generatore corrente ricalcola l’acqua per ciascuna resistenza.

Nelle cinque prove cambia solo l'ampiezza del primo impulso. Il picco riguarda la profondità dell'acqua al centro della strada, a x = z = 0. La distanza parte dalla prima cella bagnata a riposo in ciascuno dei 513 transetti. Le tre colonne finali riportano quanti dei 25 negozi superano la soglia di deriva permanente in 60 s nel [modello strutturale](../../src/structures/response.ts). Gli istanti si riferiscono alla capacità nominale.

| Impulso | Picco in strada | Estensione massima | Primo e ultimo cedimento | −25% | Base | +25% |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2,4 m | 2,953 m | 108 m | 26,29–28,70 s | 17 | 14 | 13 |
| 2,7 m | 3,533 m | 117,5 m | 25,38–30,23 s | 25 | 20 | 15 |
| 3,2 m | 4,523 m | 133 m | 24,23–27,23 s | 25 | 25 | 23 |
| 5 m | 8,303 m | ≥ 145,5 m | 21,70–23,69 s | 25 | 25 | 25 |
| 7 m | 12,717 m | ≥ 145,5 m | 20,05–22,03 s | 25 | 25 | 25 |

**Il bordo terrestre è riflettente.** Con impulsi da 5 e 7 m il fronte lo raggiunge rispettivamente a 36,50 e 31,25 s. Le distanze sono troncate e le riflessioni possono condizionare la fase successiva. Le profondità vengono campionate ogni 0,25 s. Il modello interpola i carichi e integra la risposta in 30 sottopassi per intervallo. I centesimi di secondo servono per ripetere l'animazione. La precisione fisica degli istanti di collasso resta ignota. Mancano proprietà misurate dei singoli edifici.

Nel caso da 5 m, passando da 0,01 a 0,005 s di passo idraulico, il picco stradale passa da 8,303 a 8,289 m, sempre a 26 s. I 25 tempi nominali si spostano al massimo di 0,017 s. Il numero di cedimenti resta uguale nelle tre prove di resistenza.

### Forzante e prove agli estremi del riferimento rigido

La scala temporale regola la larghezza gaussiana del massimo centrato a 16 s. Il ritiro è centrato a 6 s. Il secondo impulso a 33 s resta fisso a 0,72 m, quindi può superare un primo impulso piccolo. La direzione modifica il ritardo lungo la costa mediante il coefficiente 0,011 + sin(θ)/8,65 s/m. La velocità tangenziale imposta nello stato esterno resta nulla. All'inizio la forzante marina può discostarsi dal livello uniforme di riposo. Il riepilogo misura il massimo valore assoluto di tale scarto sulle 513 ascisse. L'attrito di Manning del solutore originale si applica sotto 4 m di profondità.

- Con 0,5 m, 3 s, ritiro nullo e −25°, il centro strada rimane asciutto e il modello dà zero cedimenti.
- Con 7 m, 8 s, ritiro di 2 m e +25°, il passo si dimezza a 0,005 s per il controllo CFL. Il CFL massimo è 0,4954 e lo scarto iniziale al bordo è 0,957 m. Il centro strada raggiunge 10,188 m a 22,5 s. Il picco locale di 26,207 m a 24,5 s si concentra all'ultimo negozio, a x = 126,5 m e z = −8 m, vicino alla parete laterale. Il contributo della parete e quello degli edifici non sono stati separati. Il bordo terrestre è raggiunto a 27,25 s. Questa combinazione serve a provare i limiti numerici.
- La misura globale `peakDepthMeters` include il mare già presente. Per confrontare gli effetti in strada usare `roadPeakDepthMeters`.

## Riproduzione locale

Dalla radice, con Python 3.11 o successivo, NumPy, C++17, gzip e le dipendenze Node del progetto, scegliere una cartella assente o vuota. Per esempio si possono generare e confrontare i casi con 2,7 e 3,2 m.

```sh
printf '%s\n' '{"amplitude":2.7}' | science/.venv/bin/python street/validation/generate.py .cache/kuta27
printf '%s\n' '{"amplitude":3.2}' | science/.venv/bin/python street/validation/generate.py .cache/kuta32
node --import tsx street/validation/compare_response.ts public/street public/street/coupled .cache/kuta27 .cache/kuta32
RUN_STREET_GENERATOR_INTEGRATION=1 science/.venv/bin/python -m unittest street.validation.test_generate -v
```

Le chiavi numeriche di stdin sono facoltative. Le chiavi sconosciute, duplicate o fuori intervallo interrompono il calcolo.

| Parametro | Intervallo | Default |
| --- | --- | ---: |
| `amplitude` | 0,5–7 m | 2,4 |
| `duration` | 3–8 s | 5,3 |
| `drawdown` | 0–2 m | 1 |
| `direction` | −25°…+25° | 0 |
| `resistance` | 0,75 oppure 1 oppure 1,25 | 1 |

Il [generatore](generate.py) compila una copia temporanea di [bore.cpp](../bore.cpp). Controlla valori finiti, positività, formato e un limite CFL bidimensionale di 0,85 a ogni passo, compreso il bordo imposto. Al superamento del limite riparte da zero dimezzando il passo. Pubblica insieme `bore.i16.gz`, `flow.i16.gz` e `summary.json` solo al completamento. Lo stesso riepilogo JSON va su stdout. Gli errori vanno su stderr e il codice di uscita è diverso da zero.

Le serie contengono 241 fotogrammi in 60 s. Il primo campo comprende anche il fondo e usa millimetri su 513 × 457 celle da 0,5 m. Il secondo ha velocità x e z intercalate in cm/s su 257 × 139 punti da 1 m, tra z = −18 e 120 m. Il riferimento rigido ha 129 righe da z = −8 m. Fuori fascia le velocità restituite dall'app sono convenzionali. Il [confronto strutturale](compare_response.ts) accetta anche `bore.bin` e `flow.bin` e restituisce gli istanti per lotto e le impronte SHA-256 dei dati decompressi.

## Controlli indipendenti sul riferimento rigido

- [Bilancio del volume](BALANCE.md) e [prova con impulso da 5 m](STRONG.md). Alle pareti il flusso di massa è nullo. Residui cumulativi massimi inferiori a 3 × 10⁻¹¹ m³.
- [Soluzione analitica della rottura di diga](ANALYTIC.md) e [sensibilità alla risoluzione](RELAZIONE.md). La mediana dell'estensione a 5 cm passa da 91,5 a 95,5 e 98 m alle risoluzioni di 1, 0,5 e 0,25 m con battigia comune. Lo scarto misura la sensibilità numerica.
- [Rimozione delle impronte](OBSTACLES.md), [varco singolo](OPENING.md) e [variazione con 14 aperture](PARTIAL_RESULTS.md). Il replay di riferimento usa ostacoli rigidi. Nel [ricalcolo separato](PARTIAL.md) i tempi di cedimento impongono varchi con soglie residue. Il picco al centro strada passa da 2,953 a 2,830 m. Il ricalcolo non aggiorna a sua volta i cedimenti e non sostituisce il campo distribuito.

La scena e i confronti hanno finalità illustrative. Per valutare un rischio reale occorrono strategie di validazione e dati locali specifici.
