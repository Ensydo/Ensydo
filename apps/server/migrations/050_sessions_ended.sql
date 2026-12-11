-- Sync streams end as soon as their session does (cmMjtLZI, 2026-11-26). Every way a session
-- ends deletes its row (logout, revoking a device or agent, an API key revoked, a deleted
-- account's cascade, the expiry housekeeping), so one trigger tells every server process: it
-- sends the ended sessions' IDs on `ensydo_sessions_ended` (events.ts), 100 per NOTIFY (payloads
-- stay under Postgres's 8000 bytes), only once the deleting transaction commits. A stream then
-- checks its session itself only every few minutes, not on every ping.
-- Additive: functions and statement triggers; no table or row changes.
create function sessions_ended() returns trigger language plpgsql as $$
declare
  ids text[];
begin
  select array_agg(id::text) into ids from ended;
  if ids is null then
    return null;
  end if;
  for i in 0 .. (array_length(ids, 1) - 1) / 100 loop
    perform pg_notify('ensydo_sessions_ended', array_to_json(ids[i * 100 + 1 : i * 100 + 100])::text);
  end loop;
  return null;
end $$;
create trigger sessions_ended after delete on sessions
  referencing old table as ended for each statement execute function sessions_ended();

-- Read-only links stop working by side effect too (their list deleted or handed on: 038's
-- triggers; the owner's account deleted), and their viewers' streams check the link only every
-- few minutes now: a deleted link tells its viewers at once, as a change (`view:<list>` on
-- `ensydo_changes`, events.ts viewerKey; without a sending process, so every process delivers
-- it). The stream then finds the link gone and ends.
create function view_links_ended() returns trigger language plpgsql as $$
declare
  keys text[];
begin
  select array_agg(distinct 'view:' || space_id::text) into keys from ended;
  if keys is null then
    return null;
  end if;
  for i in 0 .. (array_length(keys, 1) - 1) / 100 loop
    perform pg_notify('ensydo_changes', json_build_object('u', keys[i * 100 + 1 : i * 100 + 100])::text);
  end loop;
  return null;
end $$;
create trigger view_links_ended after delete on view_links
  referencing old table as ended for each statement execute function view_links_ended();
