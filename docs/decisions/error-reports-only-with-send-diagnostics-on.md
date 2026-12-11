# Error reports only with Send diagnostics on

Client errors, console warnings and problem reports (`/api/client-errors`) go only from users who
turned on Send diagnostics; the server drops the rest (also from older clients). Before the first
login check of a device and on servers without telemetry, nothing is sent. The service worker
can't read the choice, so it hands its errors to an open page.

**Why:** the app sends nothing at all by default. The cost is that failures on devices of users
with the default stay invisible.
