# Novità

## 2.15.0 (13/12/2026)
- Aprire l'app non modifica più le schede.
- Salvando Rilevazioni o Stile, le voci scritte a mano restano nel file; un target personalizzato non viene sostituito da quello standard.
- Prima di ogni modifica la versione precedente va in `.backup/` (ultime 20 per file); i salvataggi non lasciano file a metà.
- File di Kazari, substrati, vasi o indice foto illeggibili non vengono più sovrascritti.
- Foto: collegamento pianta-cartella memorizzato in `plants/_collegamenti.json`, niente più abbinamenti per somiglianza parziale.
- Eliminando una pianta le foto vanno in `plants/_cestino/`.
- Le foto non ancora sincronizzate restano nell'indice.
- Lettura più veloce; le cartelle delle foto non vengono più scandagliate in cerca di schede.
- Test automatici in `tests/`.
- L'immagine Docker viene costruita da GitHub e pubblicata su `ghcr.io`: il NAS la scarica soltanto.

## 2.14.1 (13/12/2026)
- Le foto si leggono dalla cartella sincronizzata con Drive: `Shohin Kazari/Data/Images/Gallery`.
- Numero di versione allineato in interfaccia, server, Docker e README.
- Aggiunto `.gitignore` per non caricare foto e chiavi su GitHub.
