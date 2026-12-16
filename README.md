# Bonsai Kazari — sezione "Le mie piante"

Web app (FastAPI + HTML/JS, nessuna dipendenza di build) che legge le schede
Markdown delle piante e le mostra con l'interfaccia Bonsai Kazari.

## Avvio rapido

```bash
# 1. metti le schede .md nella cartella ./piante
#    (oppure monta la cartella Drive sincronizzata, vedi sotto)
docker compose up -d --build
# 2. apri http://IP-DEL-NAS:8080
```

Solo immagine, senza compose:

```bash
docker build -t bonsai-kazari:2.20.0 .
docker run -d --name bonsai-kazari -p 8080:8080 \
  -v /percorso/Bonsai/Markdown:/data/piante \
  -v /percorso/bonsai-foto:/data/foto \
  --restart unless-stopped bonsai-kazari:2.20.0
```

## Cartella delle schede

L'app legge **tutti i file `.md`** in `/data/piante` a ogni richiesta, quindi
le modifiche fatte su Drive compaiono al refresh. Per usare la tua cartella
`Il Mio Drive\Bonsai\Markdown` sul NAS, sincronizzala sul NAS (Synology Drive
Client / Cloud Sync / rclone) e cambia il volume in `docker-compose.yml`:

```yaml
- /volume1/Drive/Bonsai/Markdown:/data/piante   # esempio
```

Se la cartella è montata in sola lettura (`:ro`) la lettura funziona, ma
"Aggiungi pianta" non potrà salvare: in quel caso usa un volume scrivibile.

## Formato della scheda

Vedi `app/modello.md` (scaricabile anche dall'app). Regole:

- `# Titolo — Sottotitolo` → nome e sottotitolo della pianta
- `## N. Sezione` → ogni sezione diventa una card
- `- **Chiave:** valore`, con sotto-livelli indentati di 2 spazi
- `- **40%** Componente` nella sezione che contiene "Substrato" → grafico a ciambella

Qualsiasi sezione o voce in più viene mostrata comunque. Riconosciuti per la
card di riepilogo: *Specie*, *Nome Volgare*, *Categoria per Dimensione*,
*Obiettivo di Stile*, *Data Intervento Prevista*.

## Foto e galleria

Ogni pianta ha una **galleria** con le foto archiviate per **data di scatto**,
così si segue la crescita nel tempo. Il pulsante *Aggiungi foto* accetta più
file insieme (jpg, png, webp). La data viene letta, in ordine, da:

1. EXIF (data di scatto vera)
2. nome del file (`IMG_20261128_141530.jpg`, `PXL_...`)
3. data di modifica del file
4. momento del caricamento

Le date dei punti 3 e 4 sono segnalate con ⚠ nella galleria e nella foto
ingrandita, dove puoi correggerle a mano. Le foto inviate da app di
messaggistica spesso perdono l'EXIF: meglio caricare l'originale.

Su disco, dentro `/data/foto`: `<id-pianta>/<anno>/<data_ora>_<hash>.jpg`,
più `index.json` e una cache di miniature (`.cache`). Una foto già presente
(stesso contenuto) non viene duplicata. Cliccando la foto profilo o una
miniatura si apre la vista ingrandita, con frecce, cambio data, scelta della
foto profilo ed eliminazione. Se non ne scegli una, il profilo è la più recente.

Le foto caricate con la v1.0 (una per pianta) vengono migrate automaticamente
nella galleria al primo accesso.

Google Foto: non c'è un'importazione diretta (le API di Google richiedono un
dominio HTTPS). Da smartphone il selettore file permette di scegliere anche da
Google Foto.

## Aggiungere una pianta

Pulsante **Aggiungi pianta**: carichi un `.md` oppure incolli il testo,
opzionalmente con una o più foto. Il file viene salvato in `/data/piante` con il
nome che indichi (o quello del file caricato). Una scheda con lo stesso nome
non viene sovrascritta, salvo spunta esplicita.

## API

| Metodo | Percorso | |
|---|---|---|
| GET | `/api/piante` | elenco piante |
| GET | `/api/piante/{id}` | scheda parsata + markdown |
| GET | `/api/piante/{id}/md` | download del file |
| POST | `/api/piante` | aggiunge (`file` o `testo`, `nome_file`, `foto`, `sovrascrivi`) |
| GET | `/api/piante/{id}/foto?w=thumb\|large` | foto profilo |
| GET/POST | `/api/piante/{id}/galleria` | elenco / aggiunta foto (`foto` multiplo, `modificati`) |
| GET | `/api/piante/{id}/galleria/{foto}?w=thumb\|large` | singola foto |
| PUT | `/api/piante/{id}/galleria/{foto}/profilo` | imposta foto profilo |
| PUT | `/api/piante/{id}/galleria/{foto}/data` | corregge la data (`data=AAAA-MM-GG`) |
| DELETE | `/api/piante/{id}/galleria/{foto}` | elimina foto |
| GET | `/api/modello` | modello di scheda |
| GET | `/healthz` | healthcheck |

Nota: l'app non ha autenticazione, usala solo in rete locale o dietro un reverse proxy con login.
