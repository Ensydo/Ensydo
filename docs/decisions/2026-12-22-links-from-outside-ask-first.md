# Links from outside ask before they change anything

BaHoIE74, osTSPFyK. Any page, mail or app can open a link into the app. Three of them did something at once: an invitation switched the app to its server, one opened in local mode went on to move the tasks into a new account, and `/share` saved a task.

- **An invitation for another server than the app's asks "Join on <host>?" first**, and so does one opened in local mode, whatever its server. Before the yes the token isn't kept, the server isn't switched and nothing is sent to it. The question shows the whole host (punycode as it is) and the server the app uses now. The same goes for the server named in Google Play's install referrer, and in the native Android app for password reset links.
  **Why:** the login screen after the switch takes a password, and a page can make the link. An invitation for the server the app uses anyway needs no question: that is every ordinary invitation to app.ensydo.com.
- **Only https servers**, as before (plain http to this machine for development).
  **Why:** a password typed for a cleartext server can be read on the way.
- **`/share` fills in a new task; only Add saves it.** Left as it came, a click beside it doesn't add it and it isn't kept; its title is taken as text (a date in the link is no date). Once the user changes it, it's a new task like any other. What another app shares into the Android app is still saved at once and opened.
  **Why:** `/share` is a plain GET address any site can link to or redirect to, so it can't tell a share from a visit. Android's share sheet is the user's own choice of our app.
