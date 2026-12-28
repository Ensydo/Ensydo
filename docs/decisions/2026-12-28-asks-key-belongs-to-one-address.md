# Ask's key belongs to the address it was typed for

- **A model's key is kept per provider and address** (its origin: scheme, host and port), the same
  place the consent is for. Another address of the same provider has no key until one is typed.
  **Why:** a home computer's address can be changed, and a key kept by provider alone would go
  to whatever address is typed next.
- **Remove forgets the key and the consent of every place,** not only the saved model's. **Why:**
  nothing in Settings would show that others are still kept.
- **Looking for models sends no key** ("Find on this computer", "Find on your Wi-Fi"). **Why:** any
  computer on the network may have the port open.
- **A redirect is an error** (`redirect: 'error'`). **Why:** the consent and the key are for the
  address shown, not for where it points.
- **A request goes out only once it's in "What was sent"** (`sendKept`), and logging out forgets the
  model along with the key, the log and the consent. **Why:** the list has to be complete to mean
  anything, and the next person on the device sets up their own.
- Keys kept before this (by provider alone, behind the developer flag) are dropped: which address
  they were typed for isn't known.
