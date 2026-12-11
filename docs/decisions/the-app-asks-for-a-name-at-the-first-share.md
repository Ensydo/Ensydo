# The app asks for a name at the first share; invitations are a banner until answered

- **While the profile has no name, the share dialog (once someone is in the list) and the invitation banner ask for one inline** ("Add your name so … knows it's you"), started from a guess from the email (`ask-name.svelte.ts`). They say the name is end-to-end encrypted (it's in the profile space, shared only with people in a list with the user). **Why:** without a name everyone shows as their email's first part.
- **Invitations to shared lists show as a banner on top of every main view** (several: one line that opens them all), with no close button, and as a system notification when one arrives while the app is in the background. **Why:** a dot on a button alone is easy to miss.
