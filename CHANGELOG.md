# Novità

## 2.32.0
- **Due nuove classi dimensionali:** **Hachi-uye** (102 – 152 cm) e **Imperial** (152 – 203 cm), disponibili nella procedura guidata, nel menu Classe della scheda e nei calcoli (target altezza, calibro tronco minimo, larghezza nebari).
- Calibro tronco ≈ altezza/6 (come per le altre classi): Hachi-uye Ø 17 – 25 cm, Imperial Ø 25 – 34 cm; nebari Ø 26 – 38 e 38 – 51 cm (stima, modificabile).


## 2.31.0
- **Disegno vettoriale dello stile** nella card Stile, generato dagli stessi dati delle formule (altezza Target H): tronco, rami (numerati come nella tabella Impalcatura Rami), chiome, vaso, roccia dove serve (Ishizuki, Sekijoju) e quota H. Per Kengai e Han-Kengai la quota indica la caduta sotto il bordo vaso.
- Coperti i 14 stili con formule; il disegno è una sagoma indicativa del prodotto finito, lato dominante destra.


## 2.30.0
- **Card Stile calcolata sul Target:** le quote usano l'altezza *Target Altezza Finale* (o, in mancanza, il target della Classe), non le misurazioni attuali: mostrano il prodotto finito. Solo se non esiste alcun target si ripiega sull'altezza attuale, e la riga "Altezza di Riferimento" lo dichiara.
- **Tabelle leggibili:** "Curve del Tronco" e "Impalcatura Rami" ora sono tabelle (punto/nodo, quota da terra, spostamento a destra/sinistra, lato, lunghezza) invece di formule.
- "Vincoli e note (Main_v1.4)" diventa **Dettagli Stile <nome stile>**.
- **Trunk Chop:** solo Sì o No (Sì se registrato in Interventi o previsto nel Calendario Operazioni).


## 2.29.0
- **Card Stile con le formule di Main_v1.4:** per 14 stili (Chokkan, Moyogi, Kengai, Ishizuki, Shakan, Ikadabuki, Bunjingi, Fukinagashi, Kabudachi, Hokidachi, Sokan, Sekijoju, Han-Kengai, Yose-ue) curve del tronco e rami principali sono ora calcolati in cm dall'altezza di riferimento H (nodi, quote, lunghezze, angoli, scostamenti), con i vincoli e le note dello stile.
- Default delle formule: lato dominante **destra**; fusti N/M = valori predefiniti indicati (Ishizuki 3, Ikadabuki 5, Kabudachi 3, Yose-ue 7). Gli stili non coperti (Nejikan, Sharimiki, Sabamiki, Bankin) mantengono i valori precedenti.


## 2.28.0
- **Stato in base alla data (ripristinato):** nei moduli di inserimento una data passata o odierna propone **Eseguito**, una data futura **Da eseguire**; il campo Stato si aggiorna cambiando la data e resta modificabile. Un intervento pianificato resta tale finché non lo segni con ✔ (o lo poni con ⏭ Posponi).
- **Filtro Nutrizione da protocollo ChemTL:** interruttore per mostrare o nascondere gli interventi del file ChemTL, sia nella scheda pianta (Interventi) sia in Strumenti → Interventi. La scelta viene ricordata dal browser.
- **Priorità alle lavorazioni manuali:** nota esplicita nei due riquadri; nella scheda le lavorazioni (pianificate ed eseguite) stanno prima e la nutrizione compare in una sezione separata in sola lettura; in Strumenti → Interventi le righe di nutrizione (stato "Nutrizione") sono sempre dopo quelle manuali. Nuova API `/api/protocollo/interventi`.


## 2.27.0
- **Nuovo intervento = "Da eseguire" di default:** nei moduli (scheda pianta e Operazioni di gruppo) c'è il campo **Stato** (Da eseguire / Eseguito). Prima gli interventi con data di oggi o passata nascevano già eseguiti, senza conferma; ora li confermi con ✔ (oppure scegli "Eseguito" se lo registri a cose fatte).
- **Home:** rimosso il contatore degli interventi pianificati.
- **Scheda → Interventi:** rimossa la card "Prossimi interventi · protocollo"; "Diario Interventi" diventa **Interventi**. Le concimazioni e i trattamenti del protocollo (con etichetta "Protocollo", in sola lettura) compaiono ora tra i Pianificati insieme ai tuoi, in ordine di data: prima ne mancavano perché il protocollo ne mostrava solo 4 e non erano nell'elenco. Si vedono i primi 10, con il pulsante "Mostra tutti".


## 2.26.0
- **Storico Interventi** (rinominato) ora è una tabella allineata: Data · Pianta · Intervento · Stato · Azioni; la descrizione si apre cliccando la riga.
- **Stato degli interventi:** non vengono più considerati "eseguiti" solo perché la data è passata. Un intervento pianificato resta "Da eseguire" (o "Scaduto" se la data è passata) finché non lo confermi. Nel Markdown è segnato con ⏳ a fine riga; le righe già presenti senza segno restano "Eseguito".
- **Nuovi pulsanti** ✔ Eseguito (se la data era futura, la porta a oggi) e ⏭ Posponi (finestra per scegliere la nuova data), sia nello Storico sia nella scheda pianta.
- Gli interventi futuri inseriti dal modulo nascono "Da eseguire"; quelli con data odierna o passata nascono "Eseguiti". Modificare un intervento ne mantiene lo stato.
- **Paginazione:** massimo 10 interventi per pagina, con Precedente / Successiva. In cima i da eseguire.
- Il contatore in home conta anche gli interventi scaduti non eseguiti.


## 2.25.0
- **Interventi più leggibili:** ogni riga mostra ora Data → Nome pianta → Tipo di intervento; la descrizione compare solo espandendo la riga (clic o freccia ▾). Vale sia per lo Storico Interventi Collezione sia per l'elenco dentro la scheda.
- Risolta la data ripetuta due volte nelle righe senza tipo.
- **Nuova scheda:** la procedura guidata non crea più l'intervento "Scheda creata tramite procedura guidata" (le schede già esistenti non vengono toccate).
- **Home – interventi pianificati:** il contatore leggeva solo il campo "Prossimo intervento" delle schede e mostrava sempre 0. Ora conta gli esemplari con almeno un intervento futuro, sia scritto nella scheda sia previsto dal protocollo ChemTL (turni da saltare esclusi). Le API `/api/piante` espongono `n_prossimi`.


## 2.24.2 (17/12/2026)
Verifica di tutti i riquadri modificabili (apertura del modulo e coerenza tra vista e campi).
- **Corretto – Substrato:** il pulsante ✎ non apriva nessun modulo (mancava il codice). Ora si apre il modulo con nome miscela e componenti (aggiungi/rimuovi, carica preset salvato, salva). Le note della miscela vengono conservate; la scheda si aggiorna subito con litri e grammi.
- **Corretto – Sezioni generiche** (es. Note fisiologiche e altre sezioni non standard): anche il loro ✎ non faceva nulla. Ora apre l'editor del testo della sezione, con Annulla e Salva.
- **Procedura guidata:** tolti i campi «Altezza rami principali» e «Trunk chop» aggiunti nella 2.23.0: nella scheda sono valori calcolati dallo stile e sovrascrivevano quanto inserito.
- Verificati e coerenti: Tassonomia (conserva anche il Gruppo Botanico), Classe (selettore nell'intestazione; cambiando classe si aggiornano target, larghezza tronco minima e nebari), Misurazioni, Stile, Coltivazione.

## 2.24.1 (17/12/2026)
- **Disegno del Meshpot rifatto** sul modello del cesto quadrato in plastica nera: pareti rastremate verso il fondo, bordo piatto sporgente attorno all'apertura, fessure verticali con nervatura centrale, fascia piena in alto e in basso, interno visibile con il substrato. Numero di fessure in proporzione alle dimensioni; prospettiva meno schiacciata anche per gli altri vasi.

## 2.24.0 (17/12/2026)
- **Disegno del vaso** nel riquadro Coltivazione: immagine vettoriale in proporzione alle dimensioni (larghezza, altezza, profondità) con le quote. Per i vasi di tipo **Meshpot** ha l'aspetto di un vaso in rete di plastica (fori quadrati, bordi e montanti pieni, substrato in vista); per forma ovale/rotonda un vaso a cilindro, per gli altri un vaso pieno.
- **Rimosso lo Storico Vasi / Contenitori** (riquadro, modulo di aggiunta e scrittura nel Markdown). Le vecchie voci «Storico Vasi» già presenti nelle schede vengono eliminate al prossimo salvataggio del riquadro (restano le copie in `.backup`).
- 2.23.1: il riquadro Substrato spiega perché litri e grammi non compaiono quando manca un vaso con capacità nota.

## 2.23.1 (17/12/2026)
- **Substrato:** quando la pianta non ha un vaso con capacità nota (come nelle schede create dalla procedura guidata senza scegliere il vaso) il riquadro spiega perché litri e grammi non compaiono e dove assegnare il vaso.

## 2.23.0 (17/12/2026)
- **Barre di scorrimento** in tinta con il tema: sottili, color bronzo scuro su fondo trasparente (prima erano bianche).
- **Procedura guidata, passo 3 – Substrato:** si sceglie un preset di substrato dall'elenco (con anteprima della composizione) oppure si seleziona «＋ Crea un nuovo preset…» e lo si compone sul momento (nome, componenti con percentuali, totale in tempo reale, note). Il preset nuovo viene salvato anche tra i preset di Strumenti e assegnato alla scheda.
- **Passo 3 – Vaso:** con coltivazione «In Vaso» si può scegliere un preset di vaso (Meshpot, Certré…), con tipologia, materiale, forma e capacità già compilati nel riquadro Coltivazione.
- **Passo 1 – campi in più:** Descrizione stile, Altezza rami principali, Trunk chop e **Gruppo botanico** (automatico oppure Conifere/Latifoglie/Acidofile) per completare ogni campo della scheda già alla creazione.
- **Ricerca dati botanici:** ora interroga prima il database online gratuito **GBIF** (nome scientifico o comune → specie con autore, divisione, famiglia, genere, categoria e nomi volgari italiani/inglesi). Non pesca più dalle altre schede dell'archivio. Se il NAS è offline o il nome non viene trovato, usa l'atlante interno e lo dichiara nella fonte.

## 2.22.1 (17/12/2026)
- **Finestre a dimensione corretta:** la «Nuova Essenza» e il dettaglio del giorno nel Calendario (clic su un evento) si aprivano larghe 560 px mentre il contenuto ne richiedeva di più, con testo tagliato e barre di scorrimento orizzontali. Ora la larghezza è impostata sulla finestra stessa (Nuova Essenza fino a 820 px, dettaglio giorno fino a 860 px, modifica intervento 680 px), senza barre orizzontali e con a capo automatico dei testi lunghi. Sul telefono occupano la larghezza dello schermo. Se il contenuto è più alto dello schermo resta solo lo scorrimento verticale.

## 2.22.0 (16/12/2026)
- **Nuovo riquadro «Protocollo Nutrizionale»** nel tab Coltivazione (dopo Substrato): gruppo botanico (Conifere, Latifoglie, Acidofile) e **grafico a linee** mese per mese (marzo-novembre, grammi sull'asse verticale) con Azoto (giallo), Fosforo (viola), Potassio (fucsia), su sfondo scuro con leggero effetto neon. Passando sui punti si vede il valore.
- **Valori dal ChemTL:** il grafico somma gli interventi del gruppo nel prontuario più recente. NPK dai nomi dei concimi liquidi (es. 30-10-10) e dal catalogo dei granulari (OrtoFast 20-10-10, OrtoSlow 12-12-17, OrtoFruit 5-6-14). Fosforo e potassio sono espressi come P₂O₅ e K₂O (come in etichetta). Liquidi: dose per tanica da 6 L; granulari: grammi per vaso (centro dell'intervallo). Per le piante in crescita indisturbata gli interventi da saltare sono esclusi.
- **Assegnazione alla creazione:** quando si crea una scheda, se manca, viene scritta in Tassonomia la voce `Gruppo Botanico`, scelta da: Kanuma nel substrato, genere acidofilo, divisione/genere delle conifere, altrimenti Latifoglie. Le schede esistenti non vengono modificate.
- **Tab Generale:** il Gruppo Botanico compare tra le informazioni botaniche (anche per le schede che non hanno ancora la voce).
- Il riquadro del tab Interventi è stato rinominato «Prossimi interventi · protocollo …».

## 2.21.0 (16/12/2026)
- **Nuovo tab «Coltivazione»** nella scheda della pianta, tra Specifiche e Interventi. Contiene, in quest'ordine, i riquadri **Coltivazione** (vaso) e **Substrato**, spostati dal tab Specifiche, che ora è più leggero (Classe, Misurazioni, Stile, altre sezioni). Modifica, salvataggio e calcoli restano invariati.

## 2.20.2 (16/12/2026)
- **Substrato:** barre estese fino ai valori, così il riquadro non ha più vuoti a destra. Ogni componente è una fascia unica (nome, barra e valori % · L · g dentro lo stesso contenitore) e i numeri sono allineati esattamente alla linea della barra.
- Rimossi il titolo «Ripartizione Miscela» e il «Totale: 100%» nei due angoli in alto del riquadro.

## 2.20.1 (16/12/2026)
- **Substrato:** tolta la tabella separata. Il diagramma torna con nome sopra la barra (barre più corte rispetto alla 2.19.0) e, sulla stessa riga, tre colonne a fianco: percentuale, litri, grammi, senza ripetere il nome del componente. In fondo la riga del totale (litri del vaso e peso complessivo). Senza vaso resta solo la percentuale.

## 2.20.0 (16/12/2026)
- **Substrato:** barre più corte e compatte (nome · barra · %), con sotto una **tabella** con componente, percentuale, litri e peso a secco. Con un vaso scelto la riga finale riporta il totale (litri del vaso e peso complessivo); senza vaso la tabella mostra solo le percentuali.
- **Stile e classe facoltativi:** nella creazione di una nuova pianta ora l'opzione predefinita è «Da decidere» sia per lo stile sia per la classe (prima venivano forzati Moyogi e Shohin). La scheda riporta «[Da definire]», il titolo e il nome del file non includono stile/classe, e si potranno scegliere più avanti dalla matita ✎ delle card Stile e Classe (che permettono anche di tornare a «Da definire»).

## 2.19.0 (16/12/2026)
- **Substrato, diagramma a barre:** se la pianta ha un vaso con capacità nota, ogni componente mostra percentuale, litri e peso a secco in grammi (es. «40% · 1,14 L · 915 g»). In fondo compare il **totale della miscela**, uguale ai litri del vaso scelto, con il peso complessivo.
- Senza vaso (o con capacità non calcolabile) il diagramma resta com'era, solo con le percentuali.
- I pesi sono stime a secco da densità indicative (akadama 0,85, pomice 0,6, lapillo 1,0 g/mL ecc.; componenti sconosciuti 0,8).

## 2.18.0 (16/12/2026)
- **Vasi nella scheda:** i vasi scelti da Strumenti › Ricette e vasi › Vasi e contenitori (e il rinvaso di gruppo) ora compaiono nel riquadro *Coltivazione*. Prima venivano scritti in una sezione separata in fondo alla scheda; ora vengono scritti in «Informazioni Bonsai & Hardware» (o in «Coltivazione», se presente) senza toccare Categoria per Dimensione, Obiettivo di Stile, Supporti Strutturali. «Contenitore Attuale» si aggiorna con il nome del vaso.
- Le schede che hanno già una sezione «Coltivazione» creata dall'app la mostrano nel riquadro.
- **Misurazioni:** rimosso il parametro *Larghezza Nebari (Calibro)* (scheda, modulo di modifica, creazione nuova pianta). Il valore già scritto in vecchie schede viene eliminato al prossimo salvataggio della sezione (restano le copie in `.backup`).
- **Classe:** nuova riga *Larghezza Tronco (Calibro) minima*, calcolata dalla classe scelta (es. Shohin ≥ 2,5 cm = 25 mm), con confronto con il diametro misurato (raggiunto / mancano X cm). Si aggiorna da sola cambiando classe.

## 2.17.0 (15/12/2026)
- Il calendario legge il nuovo prontuario **ChemTL v1.1** con i tre protocolli per gruppo botanico (Conifere, Latifoglie, Acidofile): ogni sabato mostra l'intervento di ciascun gruppo e le piante a cui si applica. Il vecchio formato continua a funzionare.
- Gruppo di ogni pianta: dalla voce `Gruppo Botanico` nella scheda se presente; altrimenti Kanuma nel substrato = Acidofile, divisione o genere delle conifere = Conifere, il resto = Latifoglie.
- Eccezione «crescita indisturbata» (es. *Pinus parviflora*): niente OrtoFast e un solo richiamo di Vialca 30-10-10 a maggio; i passaggi da saltare compaiono barrati.
- Nuova card **Protocollo nutrizionale** nel tab Interventi della pianta, con gruppo, motivo e prossimi interventi.
- Se esistono più versioni del prontuario, viene usata la più recente.

## 2.16.0 (15/12/2026)
- Strumenti riorganizzato in due tab: **Operazioni di gruppo** (selezioni le piante una volta sola) e **Ricette e vasi** (archivio).
- Nuovo **Rinvaso completo**: data, vaso e ricetta applicati insieme a più piante, con riepilogo di conferma e aggiornamento di Coltivazione, Substrato e Interventi. Mostra quanti litri e grammi di miscela servono.
- Vasi: campo **Capacità** calcolato in automatico dalle misure (scritto anche nella scheda); aggiunti i Meshpot quadrati 19×19×9 e 11×11×11 cm.
- Corretto il tab Vasi, che non si apriva (elenchi di tipologie, materiali e forme mancanti) e il modulo che condivideva l'id con una finestra.
- Corretto il filtro per Kazari, che svuotava l'elenco delle piante.
- Corrette le icone mancanti nei tab.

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
