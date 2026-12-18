-- In-app feedback (ouzTWmji, designed in yXgpLgmS, approved 2026-11-17): messages people send
-- from the app's "Send feedback", to the team of the server that takes feedback (app.ensydo.com,
-- ENSYDO_FEEDBACK), and the team's replies. Plain text on purpose: the sheet says it goes to the
-- team, it isn't end-to-end encrypted. The sender's device keeps a random reply key; the server
-- keeps only its SHA-256 and answers the threads of that key. No IP addresses. A thread is
-- deleted 180 days after its last message (feedback.ts). Additive: two new tables and a column.
create table feedback_threads (
  id uuid primary key default gen_random_uuid(),
  -- SHA-256 of the sender's reply key (32 random bytes on their device)
  key_hash bytea not null,
  -- Signed in on this server when they sent it: the account (and its email) goes along
  user_id uuid references users on delete set null,
  -- Typed in by someone without an account here, for a reply by email too
  email text,
  -- open (waits for us: new while we never answered), replied, fixed, closed
  status text not null default 'open' check (status in ('open', 'replied', 'fixed', 'closed')),
  -- "Fixed in <version>", what the sender sees
  fixed_in text,
  -- The app's language (en, de, ...), local or synced, and the device info they chose to send
  locale text not null,
  mode text not null check (mode in ('local', 'synced')),
  device jsonb,
  -- A reply an agent (or an admin) drafted; only an admin sends it
  draft text,
  draft_by uuid references users on delete set null,
  draft_at timestamptz,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);
create index feedback_threads_key on feedback_threads (key_hash);
create index feedback_threads_last on feedback_threads (last_message_at);

create table feedback_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references feedback_threads on delete cascade,
  -- false: the sender; true: the team (sent by an admin)
  team boolean not null,
  body text not null,
  -- The error a banner's "Tell us" attached (redacted on the device)
  error text,
  -- One picture, at most 2 MB
  screenshot bytea,
  screenshot_type text,
  sent_by uuid references users on delete set null,
  created_at timestamptz not null default now()
);
create index feedback_messages_thread on feedback_messages (thread_id, created_at);

-- An admin's agent may read feedback and write reply drafts, never send them (the user's call,
-- 2026-11-17). Off by default; only meaningful for agents of an admin.
alter table users add column feedback_drafts boolean not null default false;
