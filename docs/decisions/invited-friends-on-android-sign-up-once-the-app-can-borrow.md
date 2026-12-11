# Invited friends on Android sign up once; the app can borrow the browser's session

An invitation opened on an Android phone shouldn't make the account in the browser and then need
a second sign-in and unlock in the app.

- **The join page sends the invitation to the app** ("Sign up in the app", by the app's scheme,
  falling back to the download page). On servers whose app comes from Google Play, the invitation
  goes through Play's install referrer instead: [Invitations go through Google Play's install
  referrer](invitations-go-through-google-play-s-install-referrer.md).
- **The app's login has "Continue with the browser":** the browser, already signed in and
  unlocked, gives the app a session of its own and the master key through a device link, after
  one tap ([auth](../architecture/auth.md), "The app from the browser").

**Why:** sending the invitation to the app needs no new crypto; the hand-off reuses the app
login's code exchange and the device link's sealing, so the server still never sees a key, and it
also helps anyone who installs the app after using the web.
