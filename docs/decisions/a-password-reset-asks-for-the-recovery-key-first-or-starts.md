# A password reset asks for the recovery key first, or starts over empty

The reset link's page opens the data with the recovery key (or a passkey that unlocks) before it
sets the new password, and saves the re-wrapped key with it in one step. Without either, the only
way on is **Start over**: after typing DELETE, the account's data is deleted for good and the same
email gets an empty account with a new recovery key (not the old data kept locked for later). The
server refuses a reset of an account with data that brings neither. A device that's still signed
in doesn't count as a way to set a new password without the old one.

**Why:** a reset that sets the password first and asks for the recovery key afterwards leaves
someone without it logged in and locked out, with only Log out left (and no way to delete the
account, which needs Settings). Proton asks the same way round; Bitwarden and 1Password have no
reset at all. Whoever controls the email can wipe the data, as with Bitwarden's delete-by-email;
they could lock the owner out anyway.
