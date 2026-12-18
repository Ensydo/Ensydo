-- One password for login and unlock (docs/decisions.md, 2026-10-12): clients now send a key
-- derived from the password instead of the password, so hashes of plain passwords no longer
-- match. Only test accounts had one; reset them with `cli.js set-password` if needed.
update users set password_hash = null where password_hash is not null;
