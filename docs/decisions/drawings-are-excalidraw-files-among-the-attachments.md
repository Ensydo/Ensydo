# Drawings are Excalidraw files among the attachments

A task or comment can have drawings: Excalidraw (MIT) scenes stored as encrypted `.excalidraw`
attachments, through the attachments as they are (no new record field, no server change). A new
one starts from the paperclip (a menu on the desktop: Files · Drawing; a row in the phones'
paperclip sheet), the editor is full screen and saves when it closes (no Save button; Undo in the
"Drawing saved" note), and a drawing shows as a picture tile with a small pen badge among the
photos. No multiplayer; it works offline (the editor ships with the apps and the service
worker caches it, a save made offline waits on the device until it can go up).

A saved edit replaces the file (new file ID, the old one deleted after Undo) instead of changing
the entry in place, as an edited picture does: a file's ID is where it lives on the server. The
versions of one drawing are told apart by their shared `addedAt`; versions saved apart (two
devices offline) are merged element by element when one is opened or saved, so nothing drawn is
lost. Until one of them is opened, both show as tiles.

**Why:** attachments are already encrypted, synced and shared, so drawings need nothing new on the
server. Saving on close with Undo means no edit is lost to a forgotten Save. Excalidraw adds
~3.2 MB of code (1.1 MB compressed) and 0.5 MB of fonts, loaded only when a drawing opens or a
drawing's preview is made; Chinese/Japanese lettering (Xiaolai, 13 MB) is left out and falls back
to a system font.
