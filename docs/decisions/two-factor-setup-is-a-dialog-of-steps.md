# Setting up two-factor authentication is a dialog of steps

Changes how the web shows the setup of [Account security: email codes and two-step sign-in](account-security-email-codes-two-step-sign-in.md); what the server does stays.

- **The setup opens in its own dialog over Settings, one thing per step: scan (or type) the key, enter the code, save the backup codes.** Every step has the same size and its buttons in the same place; on phones it fills the screen. Manage and Turn off stay in the row, new backup codes use the dialog's last step. **Why:** folded out in the settings row, the QR code, the key, the code field and the codes were crowded between other settings. A larger settings window would have given the other settings room too, but left the setup among them, and helped neither small laptops nor phones. Chosen by the owner from three clickable directions.
- **Confirming who you are is a step of the same dialog** (`withReauth`'s `ask`), not a dialog over it. **Why:** three windows on top of each other for one task.
- **Once there are backup codes only Done closes it, and only with "I've saved my backup codes" ticked.** Not the X, Escape, a click outside or Back. **Why:** they can't be shown again, and without them a lost phone locks the account.
- **On touch, "Open in authenticator app" comes first and the QR code second.** **Why:** nobody can scan the screen they hold. With a mouse it's in the view for typing the key, for authenticator apps on the same computer.
