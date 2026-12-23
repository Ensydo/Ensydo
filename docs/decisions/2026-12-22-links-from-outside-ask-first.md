# Links from outside ask before they change anything

BaHoIE74. Any page, mail or app can open a link into the app. Two of them did something at once: an invitation switched the app to its server, and one opened in local mode went on to move the tasks into a new account.

- **An invitation for another server than the app's asks "Join on <host>?" first**, and so does one opened in local mode, whatever its server. Before the yes the token isn't kept, the server isn't switched and nothing is sent to it. The question shows the whole host (punycode as it is) and the server the app uses now. The same goes for the server named in Google Play's install referrer, and in the native Android app for password reset links.
  **Why:** the login screen after the switch takes a password, and a page can make the link. An invitation for the server the app uses anyway needs no question: that is every ordinary invitation to app.ensydo.com.
- **Only https servers**, as before (plain http to this machine for development).
  **Why:** a password typed for a cleartext server can be read on the way.
- **Shared text is saved at once, with a notice and Undo** (osTSPFyK; the owner's choice). The installed web app gets what's shared to it through a link, `/share`, which other pages can open too.
  **Why:** asking first would cost every share one more tap. The notice shows what was saved and where its link goes, and Undo takes it out again, to the Trash: the task opened with the caret in its title and may have been written on since. Another page can't do it unseen inside a frame: the server's pages refuse to be framed.
