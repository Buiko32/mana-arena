# Mana Arena — Piano delle prossime modifiche

Base di lavoro **0.01.42**, pubblicata su GitHub il 26 novembre 2026. Il piano raccoglie le funzionalità già disponibili, le regole concordate per i prossimi sviluppi e le decisioni ancora aperte. [Codice della 0.01.42](https://github.com/Buiko32/mana-arena/commit/1626f65e225c6ae6417c220018ce882f3c4bdc59) · [Test e pubblicazione Docker](https://github.com/Buiko32/mana-arena/actions/runs/45776436488)

## Funzionalità già pubblicate

| Area | Stato nella 0.01.42 |
|---|---|
| Classifica | È evidenziata solo la riga del profilo selezionato. Ogni giocatore ha il proprio saldo Frammenti Mana con l’icona del cristallo. |
| Profili | Il piazzamento Elo mostra il conteggio e la barra fino a 30/30. Le etichette dei tutti contro tutti entrano nei riquadri delle ultime cinque partite. Il profilo mostra il saldo. Tutti i giocatori possono acquistare e usare i potenziamenti indipendentemente dalla posizione in classifica. |
| Live | Schede compatte con avatar e PV, animazioni per i guadagni e le perdite di vita, ultimi valori visibili durante un’interruzione degli aggiornamenti e accesso dal torneo. |
| Storico | Calendario compatto con filtri per avversario, formato e proprie partite. |
| Segnavita | Pulsante Termina partita in rosso e D20 orientato verso ciascun giocatore. Nel tutti contro tutti si aggiungono da 3 a 5 giocatori distinti e ognuno riceve automaticamente un contatore. Alla fine sono proposti piazzamenti modificabili con le foto profilo, usando i PV e l’ordine di discesa sotto zero. |
| Riepilogo confermato | Per ciascun partecipante mostra variazione Elo, posizione in classifica e Frammenti ottenuti. Il tutti contro tutti supporta tavoli da 3, 4 e 5 giocatori. |

### Regole di guadagno già attive

| Evento | Frammenti |
|---|---:|
| Partecipazione a una partita confermata, compresi sconfitta e pareggio | +1 |
| Vittoria confermata | +2 aggiuntivi |
| Terza vittoria consecutiva in amichevole | +10 aggiuntivi |
| Quinta vittoria consecutiva in amichevole | +20 aggiuntivi |
| Vittoria di un torneo concluso | +30 aggiuntivi |

I premi della terza e della quinta vittoria si cumulano. Una nuova serie di amichevoli può farli ottenere nuovamente. Il saldo attuale viene ricavato dallo storico confermato. La 0.01.42 offre il guadagno e la visualizzazione del saldo. Acquisti e attivazione dei bonus sono sviluppi successivi.

### Regola tutti contro tutti dalla 0.01.44

L’ultimo riceve 1 Frammento, ogni posizione superiore ne vale uno in più e il vincitore riceve anche il bonus di vittoria da 2. Dal primo all’ultimo, i premi sono `5, 2, 1` in 3, `6, 3, 2, 1` in 4 e `7, 4, 3, 2, 1` in 5. Il premio di partecipazione è compreso. Le serie si aggiungono al premio del tavolo.

### Riepilogo con podio dalla 0.01.44

- Con 3 giocatori risalta solo il vincitore. Con 4 e 5 giocatori il podio mostra le foto dei primi tre, con il vincitore al centro e il secondo in argento su un gradino più alto del terzo. Gli altri piazzamenti appaiono in righe compatte.
- Il riepilogo mostra il movimento Elo e i Frammenti accanto al piazzamento. Il movimento nella classifica globale si apre dal dettaglio dedicato.
- Nel segnavita il riepilogo usa i piazzamenti del risultato dopo la sincronizzazione e la conferma.

## Prossime modifiche

### 1. Traguardi e catalogo delle ricompense

- Nel profilo mostrare saldo, progresso verso il prossimo traguardo e ricompense disponibili.
- Aggiungere un catalogo di personalizzazioni acquistabili con Frammenti Mana. Il primo catalogo proposto include cornici per avatar, temi del segnavita e animazioni di vittoria.
- Registrare gli acquisti e le ricompense del giocatore in modo che siano disponibili anche da un altro dispositivo. Definire come le correzioni dei risultati influiscono sui Frammenti già spesi.

## Emporio Arcano

### Apertura e prove

Il negozio parte chiuso. Da **Organizza → Emporio** puoi aprirlo e chiuderlo senza perdere saldo e oggetti. La chiusura blocca gli acquisti e le nuove attivazioni, lasciando disponibili i rimborsi. I bonus già rivelati restano validi.

Il Laboratorio offre tre pagine per provare il primo accesso, fare acquisti e lanciare il D20. I pulsanti in alto consentono di passare tra le pagine nella stessa scheda, mantenendo i dati simulati. Ricaricando la pagina si riparte da 500 frammenti. Il laboratorio non invia acquisti o tiri al server.

Al primo accesso dopo l’apertura, ogni giocatore sceglie in privato una delle tre immagini estratte tra i primi 151 Pokémon ancora disponibili. Se restano meno di tre immagini vengono mostrate quelle rimaste. La conferma è esclusiva. Se due giocatori hanno ricevuto la stessa immagine, la prima conferma valida la riserva e l’altro giocatore riceve una proposta aggiornata. Il ripristino da Organizza libera la scelta.

In caso di doppioni assegnati prima dell’aggiornamento, conserva la scelta il primo profilo registrato nella tabella delle adesioni. Gli altri riceveranno una nuova proposta senza perdere saldo o inventario. Per autorizzare un’operazione, il selettore mostra tutte le immagini, così non rivela quali siano state assegnate.

Le illustrazioni statiche del selettore sono servite da `app/static/partners`. Provengono dal campo `sprites.other.official-artwork.front_default` di [PokéAPI](https://pokeapi.co/docs/v2#pokemon), per gli ID da 1 a 151. [Fonte dei PNG](https://github.com/PokeAPI/sprites/tree/master/sprites/pokemon/other/official-artwork). Pokémon e le illustrazioni appartengono ai rispettivi titolari.

Conviene effettuare la prima scelta sul proprio telefono. Il promemoria in **Profilo** si vede solo nella sessione e nel browser della scelta e si nasconde dopo dieci secondi. Se si cambia sessione e si dimentica il Pokémon, chi organizza può azzerare la scelta senza leggerla. La scelta è legata alla chiave di sessione del server, quindi dopo una rotazione della chiave va ripristinata.

La selezione del nome al primo accesso presuppone che ciascuno usi il proprio profilo. Il Pokémon protegge dagli utilizzi accidentali. Con sole 151 possibilità, è opportuno evitare di condividere la propria scelta o lasciare incustodita la sessione originale.

### Catalogo

Le scorte sono comuni a tutti i profili dell’arena. Si rinnovano il lunedì alle 00:00 in Italia. Il catalogo è consultabile anche senza selezionare un profilo. L’amministratore può modificare le quantità da **Organizza → Emporio**. Gli acquisti della settimana vengono detratti dal nuovo totale e gli oggetti già acquistati restano nell’inventario. Se un risultato viene corretto, il saldo viene ricalcolato mantenendo le spese effettuate.

| Oggetto | Frammenti | Scorte settimanali | Limite per profilo |
|---|---:|---:|---:|
| Seconda occasione | 15 | 10 | 5 |
| Benedizione della fortuna | 20 | 8 | 3 |
| Destino protetto | 15 | 6 | 5 |
| Doppio destino | 30 | 4 | 2 |
| Triplice destino | 50 | 2 | 1 |
| Gloria minore | 35 | 5 | 2 |
| Scudo dell’onore | 30 | 5 | 2 |
| Gloria maggiore | 70 | 3 | 1 |
| Scudo superiore | 60 | 3 | 1 |
| Equilibrio arcano | 65 | 2 | 1 |
| Protezione assoluta | 120 | 1 | 1 |
| Riscrivi il destino | 10 | 10 | 5 |
| Missione extra | 15 | 5 | 3 |
| Memoria arcana | 15 | 4 | 3 |
| Passo avanti | 20 | 5 | 3 |
| Patto dell’avventuriero | 25 | 3 | 1 |

### Al tavolo

1. Avviate un’amichevole nel Segnavita con profili registrati e il profilo attivo tra i partecipanti. Per le squadre sono supportati fino a tre membri per lato.
2. Lanciate tutti i dadi prima di modificare i punti vita. Se nessuno usa bonus, confermate subito i risultati. Il dado base funziona anche offline.
3. Sul dispositivo condiviso passate il telefono a turno. Chi gioca da un’altra sessione tocca il proprio Pokémon per autorizzare i bonus della partita. Per un acquisto su un altro telefono, prima seleziona il tuo profilo e poi conferma il Pokémon. L’autorizzazione vale per una sola operazione e scade dopo dieci minuti.
4. Si può scegliere un bonus Dadi per dado e uno Elo per giocatore. Le scelte restano nascoste sullo schermo fino alla rivelazione comune. In caso di parità ritirano soltanto i lati a pari merito, senza altri bonus.
5. Le magie si scalano alla rivelazione. Annullando dal Segnavita prima della registrazione si recuperano gli oggetti. Per il rimborso serve la connessione. Chiudere la pagina lascia la partita salvata sul dispositivo.

I primi tre possono acquistare e usare solo magie delle missioni. Sono consentite due attivazioni Elo per profilo alla settimana. Le magie Elo modificano la variazione Elo positiva o negativa, anche nei tutti contro tutti.

### Missioni

Dall’inventario si possono attivare Missione extra e Patto dell’avventuriero una volta ciascuno a settimana. Contano rispettivamente cinque partite o sette vittorie dopo l’attivazione. Le missioni extra e quelle conservate dalla settimana precedente non concorrono a Specialista della settimana. Se manca un’alternativa dello stesso valore, Riscrivi il destino rimane nell’inventario.

La vendita di dadi personalizzati e le carte collezionabili sono rinviate.
