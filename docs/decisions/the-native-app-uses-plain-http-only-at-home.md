# The native Android app uses plain http only inside the own network

Plain http goes to this phone, private addresses and a VPN's, and past any proxy
(`core/ServerConnection.kt`; RnuUe3AC). A server on the internet needs https there; otherwise the
log-in says the server can't be reached. A name with both kinds of addresses, as many have at home
over IPv6, is reached at its own one only.

- **Why:** a self-hosted server at home should work without a certificate
  ([plain http works](plain-http-works-with-fewer-features.md)), but over the internet anyone on the
  way could read the session, and the app tells Google Play that everything it sends is encrypted on
  the way. The Capacitor app refused plain http altogether.
- **Why not in the manifest:** a network security config names hosts, not address ranges.
