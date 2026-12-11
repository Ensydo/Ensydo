# The Android app tells autofill the server's domain

The app's page runs at `https://localhost` (Capacitor), and Chromium reports that origin as the
autofill web domain of the login form and each field, so password managers don't offer what was
saved on the server's website. The app's WebView (`EnsydoWebView.kt`) wraps the `ViewStructure`
autofill hands it and reports the server's origin instead (https only; the web code passes it from
the login screen's server field and at start). Password managers trust a non-browser app's web
domain only when that domain's `/.well-known/assetlinks.json` names the app (`get_login_creds`),
so it can't claim a domain that doesn't vouch for the APK. The manifest has `asset_statements`
too (the app's side, for Google Password Manager).

- **Why not Capacitor's `server.hostname`** (its autofill guide): the page's origin would change,
  which loses everything the app keeps in localStorage and IndexedDB (the offline copy, the vault
  token), and Capacitor would serve every request to that host from the APK, so the API calls to
  the server would break.
- Rejected: offering passwords through Credential Manager (`GetPasswordOption`) on the login
  screen: only providers that take part in Credential Manager would see it, and it adds a sheet the
  inline autofill doesn't need.
