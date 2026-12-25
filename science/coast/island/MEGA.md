# Lombok · Caso sismico Mw 9,3

[Vista della sorgente](http://127.0.0.1:5173/?view=mega&source=1) · [Ampenan durante l’allagamento](http://127.0.0.1:5173/?view=mega&city=ampenan&streetview=1&t=2100&zoom=23) · [Riflusso a sud](http://127.0.0.1:5173/?view=mega&lon=116.515203&lat=-8.777352&zoom=136&t=2160)

È una **prova didattica estrema**. La magnitudo è il massimo dell’editor. La faglia rettangolare e la sua posizione sono ipotesi di progetto, senza stima di probabilità o verifica di compatibilità tettonica. Il risultato è inadatto a previsioni, piani di evacuazione e valutazioni del rischio. Il caso è indipendente da H77, dagli [impulsi dai quattro lati](README.md) e dai cinque esperimenti costieri da 10 m.

## Lettura del replay

La finestra copre due ore con 361 campioni a 20 s. Il tempo zero è già successivo alla deformazione istantanea. La depressione iniziale del mare vicino a Lombok compare nel primo campione. In altre posizioni il minimo si osserva più tardi.

| Località | Minimo in mare | Arrivo a terra | Riflusso |
| --- | ---: | ---: | ---: |
| Kuta | 00:00 | 09:40 | 36:00 |
| Ampenan | 04:00 | 23:40 | 56:20 |
| Labuhan Lombok | 08:40 | 34:20 | 59:40 |
| Tanjung | 00:00 | 39:20 | indeterminato |
| Lembar | 00:00 | 28:40 | 83:20 |

Tempi in minuti e secondi. [Fasi](../../../src/coast/megaPhases.json) calcolate su dischi di 5 km intorno alle località. Il minimo è la quota marina più bassa fra le celle bagnate prima dell’arrivo. L’arrivo richiede almeno una cella di terra con 5 cm d’acqua in due campioni consecutivi. Il riflusso è il primo campione dopo il picco con area bagnata scesa al 70% o meno e velocità media costiera orientata verso mare oltre 0,5 mm/s. Si richiedono almeno dieci celle al picco. A Tanjung se ne contano due. Le tre fasi possono riferirsi a celle differenti nello stesso disco. La ricerca per coordinate restituisce il disco più vicino.

La [verifica numerica](../../../public/coast/mega/validation.json) misura un massimo simultaneo di **79,059 km²** a 39 min 20 s sull’isola principale, con soglia di 5 cm. Le celle bagnate almeno una volta sono 12.360 nei passi interni e 12.359 nei campioni esportati. Il massimo tirante a terra nei passi interni è 17,81 m. Il volume d’acqua a terra culmina prima, a 19 min 20 s con 260,12 milioni di m³. La superficie può ancora crescere mentre l’acqua si distribuisce e il volume diminuisce.

A due ore rimangono **42,13 km²** bagnati e **34,45 milioni di m³** a terra, circa il 13,2% del volume massimo. Il [controllo del deflusso](../../../public/coast/mega/drainage.json) registra una diminuzione di volume in tutti gli ultimi 90 intervalli sull’isola e nei dischi di Kuta e Ampenan. Le rispettive velocità mediane nelle celle bagnate alla fine sono 0,052, 0,040 e 0,021 m/s. La portata netta stimata verso mare per l’intera isola è ancora circa 4.350 m³/s. Circa metà del volume finale occupa depressioni sotto la quota di sfioro nel DSM. Questa è un’indicazione topografica di possibile ristagno. La durata del ristagno dipende anche da drenaggi, ostacoli e infiltrazione che il modello omette. La simulazione termina in fase di deflusso, senza forzare lo svuotamento o il rientro di ogni detrito.

## Sorgente e calcolo

- [Richiesta](mega.json) con centro del piano proiettato a 116,28° E e 9,55° S, circa 73 km a sud di Kuta. Lunghezza 420 km, larghezza 140 km, strike 270°, dip 15°, rake 90°, tetto a 5 km e fondo a 41,23 km. Per rigidità 64 GPa e momento 1,122 × 10²³ N·m lo scorrimento uniforme è 29,816 m.
- [GeoClaw e Okada](https://www.clawpack.org/okada.html) forniscono la deformazione verticale tramite la [stessa sorgente parametrica dell’editor](../source.py). Velocità iniziali nulle. A mare il tirante iniziale è max(0, Δz − quota del fondo). Terra inizialmente asciutta e fondo fisso. L’intervallo di Δz a mare è da −5,31 a +13,56 m sul dominio esterno e da −5,31 a −0,97 m su quello interno. Nessuna animazione preliminare inventata del ritiro.
- La propagazione usa il [solutore SWE 2D](solver.cpp) a volumi finiti con ricostruzione idrostatica, celle bagnabili e attrito di Manning. [Fonti del rilievo, metodo e limiti](README.md#rilievo-e-attribuzioni). La griglia esterna ha 960 × 840 celle di circa 913 × 927 m fra 112° e 120° E e fra 13,5° e 6,5° S. ETOPO 2022 a 15″ è mediato a 30″. La griglia interna ha 1200 × 1040 celle di 100,78 × 102,11 m fra 115,72° e 116,82° E e fra 9,095° e 8,14° S.
- [Accoppiamento unidirezionale](nest.py) tramite la caratteristica entrante ai bordi, interpolando quote e velocità normali della griglia esterna ogni 20 s e conservando la profondità di riferimento interna. La griglia fine non restituisce flussi alla grossolana. Il bilancio di ciascun dominio è verificato separatamente. Il solutore compie 5.040 e 24.480 passi, rispettivamente. CFL massimo sotto 0,835 e residuo relativo massimo di volume ai campioni sotto 7,74 × 10⁻¹⁴. Sono verifiche numeriche, senza confronto con osservazioni di un evento reale.
- Nelle celle di terra con almeno 5 cm d’acqua la soglia dimostrativa sul carico è 0,5 × 1025 × 1,8 × h × (u² + v²) ≥ 25.000 N/m. Primo superamento a 489 s. La superano 4.019 celle. Molti edifici possono condividere una cella. La soglia non misura la vulnerabilità di una struttura specifica.
- La batimetria nativa è circa 460 m. Dove è discordante con la costa si usa il raccordo numerico a 1 km del caso regionale. Questo influenza fortemente la battigia esposta. L’allagamento deriva dai flussi calcolati sulla griglia. Edifici e strade non deviano il flusso a questa scala. Coriolis, marea, dispersione, erosione e interazione bidirezionale con strutture o detriti sono omessi. Le sensibilità quantitative della prova a quattro lati riguardano solo quella forzante.

## Dati e resa

Il [manifesto](../../../public/coast/mega/manifest.json) riporta le impronte SHA-256 dei file gzip. Ordine dei dati per fotogramma, righe da nord e colonne da ovest, little-endian. La maschera vale 0 sul mare, 1 su Lombok e 2 sulle altre terre. Il raster dei primi superamenti è uint16 in secondi, 65535 se assente. Gli indici uint32 della terra selezionano celle raggiunte nei campioni. I tiranti uint16 sono in centimetri. Le statistiche usano i dati prima della quantizzazione.

La quota marina media sulle sole celle bagnate è int16 in cm con −32768 per dato assente, su blocchi interni 4 × 4 ed esterni 3 × 3. La velocità media marina dei blocchi interni ha due componenti int8 verso est e sud a 0,125 m/s per unità. Gli 86.949 punti marini con fondo fino a 20 m conservano sul reticolo originale profondità del fondo e tirante istantaneo in cm. Un tirante sotto 5 cm viene codificato zero. La quota a riva è ricostruita sottraendo la profondità del fondo al tirante. Le [correnti a terra](../../../island/urban/currents.py) condividono indici e clock con i tiranti. I traccianti di D usano le velocità originali su tutta la griglia.

La vista d’insieme colora i livelli. La superficie ravvicinata interpola le quote e sfuma il fronte solo nelle celle bagnate. Per evitare sovrapposizioni con il globo, la resa 3D ravvicinata limita gli abbassamenti a 9 m e aggiunge un piccolo scarto grafico alla superficie. Il terreno di scena può differire dal rilievo del calcolo. Increspature, schiuma e spruzzi sono illustrativi. Lo zoom non aumenta la risoluzione idraulica.

### Quota georiferita e fronte

Vedi [superficie libera e tempi del fronte](README.md#superficie-libera-e-tempi-del-fronte) per il contratto dei tre campi ravvicinati. La fascia nativa del caso sismico comprende 114.480 celle marine. Per esempio, a 116,325458° E e 8,913642° S il profilo verso sud a 600 s passa da circa −0,65 a +3,67 m in quattro passi di griglia, circa 408 m. È il gradiente di un’onda lunga. La quota non implica una parete d’acqua verticale.

## Riproduzione dalla radice

Servono gli ambienti Python del progetto, i rilievi in cache, GCC con OpenMP e circa 6 GiB temporanei. I due calcoli hanno richiesto circa 18 e 80 s su questo Mac, esclusa l’esportazione. Per rifare anche i derivati di D, conservare i file intermedi fino al termine dell’estrazione dei traccianti e delle correnti.

```sh
geo/.venv/bin/python science/coast/island/bed.py
science/.venv/bin/python science/coast/island/mega.py outer --threads 5
science/.venv/bin/python science/coast/island/mega.py inner --threads 6
science/.venv/bin/python science/coast/island/pack_mega.py
science/.venv/bin/python science/coast/island/phases.py
science/.venv/bin/python science/coast/island/verify_mega.py
science/.venv/bin/python science/coast/island/drainage.py
science/.venv/bin/python island/urban/currents.py
science/.venv/bin/python -m unittest discover -s science/coast/island -v
node --import tsx --test tests/coast-*.test.ts tests/island-hydro*.test.ts
node --import tsx science/coast/island/check_surface.mjs
```
