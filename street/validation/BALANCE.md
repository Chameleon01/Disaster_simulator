# Bilancio di volume e CFL del caso locale

Il comando richiede Python 3.11 o successivo e un compilatore C++17. Eseguilo dalla radice del repository.

```sh
python3 street/validation/balance.py
```

Per il caso da 2,4 m, lo script strumenta una copia temporanea del solver in `.cache/b-balance/`. Su 513 × 457 celle da 0,5 m, per tutti i 6.000 passi da 0,01 s, confronta la variazione del volume discreto Σ(h · Δx²) con il flusso numerico netto entrante al bordo marino, integrato come Σ(−Fₕ · Δx · Δt). La somma dei valori assoluti alle pareti rileva anche eventuali perdite di segno opposto. Le impronte SHA-256 dei due binari prodotti coincidono con quelle dei dati pubblicati decompressi.

| Misura nei 60 s | Risultato |
| --- | ---: |
| Volume iniziale → finale | 85.751,760293 → 89.573,757950 m³ |
| Ingresso e uscita al bordo marino | 58.117,995677 e 54.295,998020 m³ |
| Incremento di volume e ingresso netto | entrambi 3.821,997657 m³ |
| Residuo finale e massimo residuo cumulativo assoluto | 0 e 2,18 × 10⁻¹¹ m³ |
| Massimo residuo assoluto per passo | 2,87 × 10⁻¹¹ m³ |
| Volume assoluto transitato per pareti esterne e impronte | 0 m³ in entrambi i casi |
| Volume massimo nelle impronte e correzione delle profondità negative | 0 m³ in entrambi i casi |

Il CFL locale di cella, (Δt/Δx)(|u| + |v| + 2√(gh)), raggiunge **0,454777** a 14,93 s, nella cella a x = −107,5 m e z = 120 m. Il massimo CFL su una faccia, con la velocità caratteristica usata dal flusso e inclusi gli stati al contorno, è **0,251589**. Il doppio di questo valore, **0,503178**, maggiora la somma dei due contributi direzionali.

La verifica misura la conservazione discreta e le velocità caratteristiche del caso sintetico. La validazione rispetto all’inondazione del 1977 richiederebbe una verifica distinta.
