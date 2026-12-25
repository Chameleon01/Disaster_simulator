# Bilancio del caso accoppiato a 2,4 m

La prova usa i parametri standard (`{}`, resistenza 1), 25 sottopassi per fotogramma e la griglia nativa di 513 × 457 celle da 0,5 m. Lo script strumenta una copia del solutore generato. Per ogni passo da 0,01 s registra il flusso di massa effettivo di Lax–Friedrichs locale (LLF) e misura il volume dalle profondità native in doppia precisione. I due binari esportati dalla replica coincidono per SHA-256 con gli archivi decompressi della corsa accoppiata standard.

```sh
science/.venv/bin/python -B street/validation/coupled_balance.py --output .cache/b-coupled-balance/report.json
```

Si aprono **14 lotti su 25**, tra **26,50 e 28,75 s**. Ogni varco attiva nove facce da 0,5 m in facciata e nove sul retro. Le celle restano asciutte e le portate nulle fino all’apertura consentita. Il controllo verifica la maschera ad ogni passo e conta le facce effettivamente attive. Dopo l’apertura, il flusso sul retro può andare in entrambi i sensi. Tutti i 14 lotti aperti scaricano acqua dal retro durante la prova.

| Soglia, somma dei 14 lotti | Volume entrante | Volume uscente |
| --- | ---: | ---: |
| Facciata a mare | 3.337,578 m³ | 123,163 m³ |
| Retro a terra | 238,777 m³ | 3.091,251 m³ |

La portata netta entrante massima in una facciata è **48,402 m³/s** al lotto 20, a 28,75 s. La portata netta uscente massima sul retro è **30,412 m³/s** al lotto 21, a 31,75 s. I tempi delle portate indicano l’inizio del passo. I volumi entranti e uscenti si sommano per faccia prima di integrare nel tempo.

Il volume interno complessivo ha un massimo di **1.229,768 m³** a 33,15 s e vale **361,941 m³** a 60 s. Lo scarto cumulativo massimo fra volume interno e ingresso netto dalle soglie è **2,84 × 10⁻¹⁴ m³** per lotto. Nel dominio, l’ingresso netto dal mare è **7.550,986 m³**, pari alla variazione del volume entro un residuo cumulativo massimo di **2,18 × 10⁻¹¹ m³**. Il flusso assoluto integrato su tutte le pareti riflettenti è nullo.

Le portate caratterizzano i varchi e la scabrezza dei detriti prescritti dal modello. Il picco di facciata coincide con l’apertura istantanea di quel varco. La prova ha valore di verifica numerica per questo scenario sintetico. [Misure per lotto](coupled-balance.json)
