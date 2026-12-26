# Search by meaning in the native Android app: memory and the old app's model

- **Low-RAM phones keep the ordinary search.** Where Android says the phone is low on memory (`ActivityManager.isLowRamDevice`), the native app neither downloads nor loads the model; Settings › Assist & search says why and the switch can't be turned on. The old (Capacitor) app had no such rule.
  **Why:** loading the model takes about 490 MB at its peak and keeps about 330 MB while loaded; on a phone Android already calls low on memory that would push the app and others out. Ordinary search still finds every task.
- **The model is loaded only for work and freed soon.** It loads for a round that has a task to read or for a search, is freed (its session and tokenizer) 30 s after its last use, and at once when Android asks for memory back; indexing then waits a minute.
  **Why:** a phone's memory is shared; 330 MB held for minutes after a search is more than the feature is worth. The web keeps its 2 minutes, where the tab is the only thing it competes with.
- **The old app's copy of the model is taken over, then deleted.** Its Cache Storage `ensydo-model` (about 124 MB, the same public files) is read through the move's hidden page; a file whose whole-file hash the core accepts is kept, and the cache is deleted either way (on a low-RAM phone only deleted). This is the one exception to "the Capacitor app's data stays" ([decision](the-capacitor-app-s-data-is-read-in-a-hidden-webview-and-stays.md)).
  **Why:** left there it is 124 MB nobody uses; it holds nothing of the user's, so an undo loses nothing: the Capacitor app downloads it again when it needs it.
- **Mobile data as in the old app.** By itself the model downloads only on an unmetered network while charging; Download now uses any network, mobile data included, without asking.
  **Why:** that is what the old app did, and Download now is the user's explicit ask; the size is shown beside it.
