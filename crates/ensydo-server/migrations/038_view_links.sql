-- Live read-only links to a list (task 1i6f9mqd, decided 2026-11-14): `/v/<token>#<secret>`, one
-- per list, made and turned off by its owner. The server keeps the token's SHA-256 (the token is
-- in the link's path), the blob the owner's device sealed with the secret (which stays in the
-- link's fragment: the server never sees it), when it expires, and how often it was opened. A
-- link works only while its maker owns the list (a handover or a deleted account ends it).
-- Additive: a new table and two triggers that delete a list's link once the list is deleted or
-- its owner hands it on; no existing row changes.
create table view_links (
  -- Made by the owner's device: it's in the sealed blob's AAD
  id uuid primary key,
  space_id uuid not null unique references spaces on delete cascade,
  owner_id uuid not null references users on delete cascade,
  token_hash bytea not null unique,
  -- base64 of nonce ‖ XChaCha20-Poly1305 ciphertext
  sealed text not null,
  -- null: never
  expires_at timestamptz,
  opens integer not null default 0,
  last_opened_at timestamptz,
  created_at timestamptz not null default now()
);
create index view_links_owner on view_links (owner_id);

-- A deleted list (spaces.deleted_at: the row stays) takes its link along.
create function view_links_list_deleted() returns trigger language plpgsql as $$
begin
  delete from view_links where space_id = new.id;
  return null;
end $$;
create trigger view_links_list_deleted after update of deleted_at on spaces
  for each row when (new.deleted_at is not null) execute function view_links_list_deleted();

-- So does a list whose maker is no longer its owner (handed over): only the owner's devices have
-- its secret, so nobody could turn it off any more.
create function view_links_owner_gone() returns trigger language plpgsql as $$
begin
  delete from view_links where space_id = old.space_id and owner_id = old.user_id;
  return null;
end $$;
create trigger view_links_owner_handed after update of role on space_members
  for each row when (old.role = 'owner' and new.role <> 'owner')
  execute function view_links_owner_gone();
create trigger view_links_owner_left after delete on space_members
  for each row when (old.role = 'owner') execute function view_links_owner_gone();
