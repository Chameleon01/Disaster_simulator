# Persone nei quartieri di Strata

Il punto di ingresso è `createLife(d)` in [index.ts](../../src/island/life/index.ts). Il distretto fornisce strade, impronte, arredi, illuminazione, camera e campione del campo idraulico corrente. Le coordinate locali sono metri, con x a est e z a sud. La trasformazione del gruppo applica la scala del globo. I sette modelli con scheletro provengono dalla [scena Blender di Kuta](../../street/people/README.md). Modelli, materiali d’origine e animazioni restano condivisi e i colori variano per personaggio.

Il percorso segue le polilinee delle strade. Le larghezze dei marciapiedi sono schematiche. Il piano calpestabile è rialzato di 21 cm sul marciapiede e di 11 cm sull’asfalto. Una verifica degli ingombri attorno a edifici e arredi devia il percorso. La correzione è approssimata, soprattutto dove le polilinee si incrociano e gli arredi possono spostarsi. Entro 115 m si mostrano al massimo 20 persone contemporaneamente. Il limite scende a 12 oltre tale distanza e i modelli scompaiono entro 198 m. Lo stesso livello viene usato per le cinque città e per i due scenari insulari.

## Relazione con il replay

Il generatore registra, per ogni cella di terra, il primo fotogramma esportato con profondità quantizzata di almeno 10 cm. Nelle cinque città i pacchetti esprimono decimetri, con griglia di circa 10 m e cadenza di 4 s. Nei due scenari insulari i dati esprimono centimetri, con griglia di circa 100 m e cadenza di 20 s. Il file `{id}.arrival.gz` è un raster uint16 little endian di secondi, con righe da sud a nord, colonne da ovest a est e valore 65535 per le celle senza osservazione sopra soglia. Il JSON contiene dimensioni, passo temporale in secondi, limiti geografici della griglia e SHA-256 dei byte decompressi.

La corsa anticipa l’arrivo interpolato dell’acqua. Nelle viste regionali il riferimento è l’istante della cresta ricostruita in `WaterHistory.crestAt`, nelle cinque città il primo arrivo sull’atlante. Sulla spiaggia di Kuta est due gruppi seguono percorsi fra palme, arredi e sentieri. Nell’esperimento della strada, i 34 attori usano il campo locale, personalizzato o predefinito.

## Perdita di appoggio e trasporto

[drift.ts](../../src/island/life/drift.ts) ricostruisce il contatto lungo la traiettoria a piedi. Profondità, velocità e una piccola variazione per attore regolano una soglia di animazione. L’impulso verticale è limitato dalla velocità di corrente e segue una parabola con accelerazione di 9,81 m/s². Il corpo tende alla velocità orizzontale del flusso con inerzia e rallenta nelle zone poco profonde. Scivola lungo gli ingombri schematizzati, può arenarsi o essere ripreso da una corrente successiva. La posa segue la superficie attualmente visibile e conserva rotazione e abiti bagnati al ritiro. Le traiettorie sono ricostruite da passi interi ancorati al tempo dello scenario. Riavvolgere o ricaricare la stessa inquadratura non richiede di riprodurre il filmato dall’inizio.

Per Mega e Lombok lo storico è condiviso con il campo regionale. Nelle cinque città la derivazione offline conserva i tre canali originali, profondità e velocità est e nord, in tessere da 64 × 64 celle, righe da sud a nord, 121 fotogrammi. Dal secondo fotogramma si memorizza lo XOR col precedente, poi si applica gzip. Il client carica solo le tessere che intersecano una finestra di ±300 m e inverte il segno della velocità nord per l’asse z della scena. Nella strada la fascia di velocità del caso accoppiato arriva a z = −18 m.

La folla è illustrativa. Il moto non retroagisce sull’acqua. Parametri di spinta, galleggiamento e rotazione servono alla resa grafica e non consentono conclusioni su persone reali, esiti sanitari o itinerari di evacuazione. La scena limita la simulazione ai dintorni del quartiere e alle impronte disponibili. Quando un attore supera il limite della traiettoria locale non se ne ricostruisce il successivo percorso in mare aperto. Le soglie di distanza e il numero massimo di modelli limitano le persone visibili. Se manca lo storico urbano si usa il solo campo corrente per le animazioni di base.

## Rigenerazione e prove

Dalla radice del progetto, con Python e NumPy nell’ambiente locale, rigenerare i dati quando cambiano i replay di origine.

```sh
python3 island/life/arrivals.py
python3 island/life/island_arrivals.py
python3 island/life/local_history.py
node --import tsx --test tests/island-life*.test.ts
```

Per le prove visive servono Google Chrome e il pacchetto Python Playwright. Si può usare un server Vite separato su 5193 con `npm run dev -- --port 5193 --strictPort`. Gli script di controllo accettano anche `--url`. Le immagini e la registrazione rimangono sotto `.cache/b-life/`.

```sh
python3 island/life/check_browser.py
python3 island/life/check_neighbourhoods.py --zoom 58 --time 0
python3 island/life/check_neighbourhoods.py --zoom 1.7
python3 island/life/check_zoom.py
python3 island/life/record.py --site lembar --start 59 --duration 9 --fps 24 --width 1440 --out .cache/b-life/Lembar-strada.mp4
```

La scena di controllo confronta le trasformazioni e i fotogrammi acquisiti prima e dopo un riavvolgimento, sia in metri sia su un gruppo scalato in chilometri. Il controllo dei quartieri verifica il caricamento dei GLB e gli errori WebGL. Nella modalità ordinaria di tutta Lombok la distanza richiesta viene limitata a 150 m dal controllo del volo. La registrazione richiede anche `imageio-ffmpeg` e cattura i fotogrammi dell’app in pausa con il suo cursore temporale.
