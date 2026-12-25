# Terremoto a sud di Lombok · Mw 9,3

[Via dei negozi a Kuta](http://127.0.0.1:5173/?view=mega&impact=1&play=1) · [Costa sud](http://127.0.0.1:5173/?view=mega&impact=2&play=1) · [Ampenan dalla strada](http://127.0.0.1:5173/?view=mega&city=ampenan&streetview=3&zoom=1.7&t=0) · [Sorgente](http://127.0.0.1:5173/?view=mega&source=1) · [Riflusso con detriti](http://127.0.0.1:5173/?view=mega&phase=debris&play=1)

## Come leggere la sequenza

[Segui onda](http://127.0.0.1:5173/?view=mega&wave=1&play=1) accompagna la prima avanzata a Kuta est da 11:14 a 12:00 a velocità doppia. Per vedere la forma del fronte apri la [vista radente](http://127.0.0.1:5173/?view=mega&lon=116.32603&lat=-8.90845&zoom=22&yaw=140&tilt=78&t=690) e la [spiaggia cinque secondi dopo](http://127.0.0.1:5173/?view=mega&lon=116.32603&lat=-8.90815&zoom=24&yaw=116&tilt=74&t=695). Il [video di 26 secondi](../../artifacts/strata-d/Spiaggia-Kuta.mp4) segue l’avanzata a velocità 1× su tre inquadrature a orologio continuo, dalle 11:24 alle 11:50 della simulazione. Puoi confrontare i due renderer nel [filmato a camera fissa seguito dal sorvolo](../../artifacts/strata-d/Fronte-Lombok.mp4) o selezionare il singolo secondo nella [sequenza offline](../../artifacts/strata/Mega/Onda.html).

Lo scenario ipotetico usa il massimo dell’editor, Mw 9,3. Il centro proiettato del piano di faglia è a 116,28° E e 9,55° S, circa 72 km a sud di Kuta. La sorgente è estesa per 420 × 140 km. Il tempo zero segue la deformazione istantanea del fondale. Il caso serve a esplorare la risposta del modello, senza valore di previsione locale, di stima strutturale o di guida alla sicurezza. I parametri e i limiti del calcolo sono nel [manifesto](../../public/coast/mega/manifest.json) e nel [rapporto di calcolo](../../science/coast/island/MEGA.md).

La panoramica e il volo fino alla quota di un pedone mostrano lo stesso evento lungo 7.200 secondi con 361 fotogrammi calcolati ogni 20 s. Il modello regionale usa due domini e una griglia interna di circa 101 m. La schermata in strada mantiene questo passo. La spiaggia emersa dipende dalle celle marine poco profonde, le tinte e la schiuma accentuano il movimento. A distanza ravvicinata possono vedersi bordi di cella e differenze fra il terreno scenografico e il fondale numerico.

| Dove guardare | Cosa osservare nel modello |
| --- | --- |
| [Ampenan dall’inizio](http://127.0.0.1:5173/?view=mega&city=ampenan&streetview=1&zoom=48&t=0&play=1) | Il minimo iniziale in mare nel raggio di 5 km si presenta a 240 s e raggiunge −3,76 m. Il primo allagamento della zona si verifica a 1.420 s. L’acqua raggiunge questa strada più tardi. |
| [Kuta dalla spiaggia](http://127.0.0.1:5173/?view=mega&beach=1&play=1) | Il campo parte già deformato, con minimo iniziale di −5,12 m nella zona. L’area bagnata nel raggio di 5 km raggiunge il massimo a 1.300 s. |
| [Kuta, primo impatto](http://127.0.0.1:5173/?view=mega&impact=1&play=1) | Le vetrine si bagnano e gli edifici cedono in due gruppi, a circa 862 e 867 s. I tempi dipendono dalla cella del centroide. |
| [Panoramica a 39 min 20 s](http://127.0.0.1:5173/?view=mega&t=2360) | La massima estensione simultanea sulla terra principale è 79,06 km². Il volume massimo si ha prima, a 1.160 s. |
| [Fine osservazione](http://127.0.0.1:5173/?view=mega&t=7200) | Rimangono 42,13 km² con almeno 5 cm e circa il 13,2% del volume massimo. Il volume continua a calare durante gli ultimi 30 minuti. Le depressioni del modello possono trattenere acqua. [Controllo del deflusso](../../public/coast/mega/drainage.json) |

## Come viene disegnato il fronte

Sotto i 5 km dalla camera entra una superficie tridimensionale più fitta, con transizione completa a 2,7 km. La maglia segue la curvatura terrestre. La quota della superficie libera è la somma del fondo numerico e del tirante. Per l’interpolazione spaziale concorrono solo le celle bagnate. Al largo si passa alla media su gruppi di 4 × 4 celle. Il dettaglio del fondale vicino alla costa e i tempi di primo arrivo sono forniti insieme ai [dati pubblicati](../../public/coast/mega/manifest.json).

Il primo passaggio a 5 cm di tirante a terra o a +60 cm di livello in mare dà un riferimento temporale per ciascuna cella. La [ricostruzione](../../src/island/urban/hydro/bore.ts) ritarda la cresta di 4–15 s rispetto al primo passaggio, in funzione del tempo di attraversamento locale. La variazione della quota in 20 s, la profondità e la corrente limitano lo spostamento grafico. Sulla linea di cresta si formano schiuma e spruzzi. Il riflusso può lasciare scie di turbolenza ma non ripete l’animazione di primo arrivo. Il disegno del frangente fra celle, la sua curvatura e gli spruzzi sono illustrativi. Il calcolo e le letture dei due sensori virtuali conservano le quote numeriche originali.

Nel corridoio di 30 m centrato sull’inquadratura iniziale la linea ricostruita avanza di circa 245 m fra 674 e 706 s. Le [prove su tre coste](../../tests/island-wave-arrival.test.ts) verificano il verso di propagazione e l’inversione delle correnti. La [diagnostica del terreno](terrain_check.ts) confronta il piano dei triangoli e il livello numerico in 1.761.405 campioni bagnati sui 361 istanti. L’infittimento costiero riduce la frequenza del terreno grafico sopra il livello calcolato dal 24,2% al 6,3% su desktop e dal 35,1% al 9,0% su mobile. La misura è geometrica, al centro delle celle. Rimangono localmente discordanze dovute ai differenti modelli di quota.

```sh
node --import tsx island/urban/terrain_check.ts
node --import tsx --test tests/island-hydro-*.test.ts tests/island-wave-arrival.test.ts tests/island-terrain.test.ts
python3 scripts/check_wave.py http://127.0.0.1:5173/
# Dopo npm run build, registra i 624 fotogrammi dalla versione in dist
python3 island/urban/film_shore.py
```

## Edifici e vita di strada

La scena carica per settori il catalogo di 1.265.583 impronte e 76.054 tratti viari da [OpenStreetMap](https://www.openstreetmap.org/copyright) e conserva il terreno durante il volo. Il catalogo include anche isole limitrofe. La soglia di esposizione riguarda la sola Lombok principale. Le altezze di 1.265.439 edifici sono stimate. Il [catalogo e le altre prove](README.md) descrivono copertura e attribuzioni.

Sotto i 215 m di distanza, il quartiere viene preparato in memoria prima di sostituire il precedente. Il raggio di estrazione è 235 m, con livelli di dettaglio diversi per le singole geometrie. Le facciate seguono le impronte. Dove forma e spazio lo consentono, alcuni fronti sono sostituiti dai cinque modelli Blender della strada dimostrativa. Le copie condividono geometrie e materiali mediante [InstancedMesh](https://threejs.org/docs/pages/InstancedMesh.html). Tetti, botteghe, palme, arredi, pedoni e finiture illustrano il quartiere. Non sono rilievi delle attività o degli abitanti. La distribuzione dipende dalla copertura delle strade e dai limiti di disegno.

Il carico orizzontale indicativo è 0,5 × 1025 × 1,8 × h × |v|². In 8.872 casi la cella del centroide ha superato 25 kN/m. La rottura visiva, reversibile durante il riavvolgimento, è un’ipotesi di esposizione. Il calcolo regionale mantiene il proprio attrito e ignora le macerie come barriere. Solo le [prove urbane indipendenti](README.md) a circa 10 m includono una riduzione del contributo delle facciate alla resistenza dopo il cedimento. Non vengono innestate artificialmente nel caso sismico.

## Trasporto e verifica

[backwash.py](backwash.py) campiona 12.000 traccianti associati ai centroidi esposti con maggior peso vicino alla costa. L’integrazione usa profondità e velocità medie verticali del dominio interno e sottointervalli al massimo di 2 s. La risposta alla corrente è esponenziale. Un frammento si arresta quando il tirante locale scende sotto il suo pescaggio e può tornare a galla. Vento, collisioni, ostruzione da detriti e retroazione sulle correnti sono esclusi. Il browser interpola i campioni pubblicati a 20 s e carica i [pacchetti di due minuti](../../public/island/backwash/manifest.json) vicino alla camera. Il conteggio cumulativo «Tornati in mare» raggiunge 8.517. A due ore 8.031 sono in mare, 3.159 arenati e 810 ancora a galla sulla terra allagata. Si tratta del campione simulato.

Per riprodurre i pacchetti occorrono l’uscita completa di [mega.py](../../science/coast/island/mega.py) in `.cache/c-mega/inner` e il campo regionale già pubblicato con gli indici sparsi. `currents.py` conserva due componenti con passo 0,125 m/s nell’ordine degli indici, est e sud positivi. I traccianti usano i dati originari del calcolo. Il campo compatto serve alla scena interattiva.

```sh
bay/.venv/bin/python island/urban/backwash.py --threshold public/coast/mega/load-threshold.u16.gz
bay/.venv/bin/python island/urban/currents.py
bay/.venv/bin/python -m unittest island.urban.test_backwash
node --import tsx --test tests/island-mega-replay.test.ts tests/island-drift.test.ts
python3 island/urban/check_mega.py --url http://127.0.0.1:5173/
```

Le prove verificano l’orologio, il legame fra soglie, centroidi e correnti, i confini fra tutti i 60 pacchetti, i conteggi di fine osservazione e il riavvolgimento in Chrome. Il [filmato](../../artifacts/strata-d/Megatsunami-Lombok.mp4) è ottenuto da riprese dell’app con [film_mega.py](film_mega.py).

## Arredi durante il riflusso

Confronta la stessa inquadratura della spiaggia a [11:30](http://127.0.0.1:5173/?view=mega&lon=116.32603&lat=-8.90815&zoom=24&yaw=116&tilt=74&t=690), a [11:35](http://127.0.0.1:5173/?view=mega&lon=116.32603&lat=-8.90815&zoom=24&yaw=116&tilt=74&t=695) e [dopo due ore](http://127.0.0.1:5173/?view=mega&lon=116.32603&lat=-8.90815&zoom=24&yaw=116&tilt=74&t=7200). Nella [vista delle botteghe](http://127.0.0.1:5173/?view=mega&lon=116.3260286&lat=-8.9077696&zoom=39&yaw=181.4&tilt=49&t=7200) alcuni ombrelloni restano tra le macerie.

Il sistema di [trasporto](../../src/island/district/transport.ts) ricostruisce il percorso degli arredi in metri e secondi a partire dalla storia locale di tirante e corrente. Il passo di integrazione dipende dalla corrente e dal tempo trascorso dal primo arrivo. Rotazione permanente, inerzia e passaggio tra scorrimento, galleggiamento e arresto sono parametri illustrativi diversi fra 13 classi di oggetti. I lampioni si piegano alla base. Il percorso può arrestarsi davanti a una parete o riprendere durante il riflusso. Il calcolo è deterministico anche con salti nell’orologio.

Questi dettagli non modificano la soluzione idraulica. La scala regionale resta di circa 101 m con campioni ogni 20 s. Per le cinque prove urbane indipendenti il [generatore](furniture_field.py) estrae uno storico ridotto degli arredi a circa 40 m e 4 s, con velocità quantizzate a 0,15 m/s. I piccoli oggetti sfumano oltre 236 m dal centro del quartiere e il loro tracciamento termina oltre 285 m. Il conteggio dei traccianti regionali che tornano in mare è indipendente dagli arredi di scena. La simulazione non stima la sorte reale degli oggetti.

Da radice del progetto, `node --import tsx island/urban/prop_check.ts` confronta 61 punti di posa a Kuta est in dieci istanti, con riavvolgimento e riapertura diretta. Usa la griglia e lo storico pubblicati. I controlli su disposizione e traiettorie precedono i limiti di disegno della GPU. Dopo la build, `python3 island/urban/film_props.py` registra le due viste e il salto a fine osservazione.
