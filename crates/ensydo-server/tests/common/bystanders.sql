-- People who take no part in a test (bystanders.rs), with some of everything the server keeps for
-- people. Every ID starts with b0b0b0b0, which is how their rows are found again, and sealed text
-- says so too, which is how a response that shows it is noticed.
-- They have nothing in billing, grants, invitations by mail, feedback, app codes and usage: a query
-- that forgets whose rows it's about isn't noticed there.
-- 1 owns the lists and the group, 2 is in both, 3 is invited to both, 4 is 1's agent.
insert into users (id, password_hash, email_verified, owner_id, email_hmac)
select ('b0b0b0b0-0000-4000-8000-00000000000' || n)::uuid, 'not-a-hash', true,
       case when n = 4 then 'b0b0b0b0-0000-4000-8000-000000000001'::uuid end,
       case when n < 4 then sha256(('b0b0b0b0' || n)::bytea) end
from generate_series(1, 4) n order by n;

insert into user_keys (user_id, public_key, kem_public_key, kem_at)
select id, 'b0b0b0b0', 'b0b0b0b0', now() from users where id::text like 'b0b0b0b0%';
insert into key_blobs (user_id, blob, rev)
select id, '{"b0b0b0b0":1}', 1 from users where id::text like 'b0b0b0b0%';
insert into sessions (token_hash, user_id, id, expires_at)
select sha256(id::text::bytea), id, overlay(id::text placing '1' from 25)::uuid, now() + interval '30 days'
from users where id::text like 'b0b0b0b0%';
insert into api_keys (id, user_id, auth_hash, sealed, name)
values ('b0b0b0b0-0000-4000-8000-000000000021', 'b0b0b0b0-0000-4000-8000-000000000001', 'b0b0b0b01', '{"b0b0b0b0":1}', '{}'),
       ('b0b0b0b0-0000-4000-8000-000000000024', 'b0b0b0b0-0000-4000-8000-000000000004', 'b0b0b0b04', '{"b0b0b0b0":1}', '{}');
insert into handshakes (kind, id, user_id, agent_id, data, expires_at)
values ('pairing', 'b0b0b0b0', 'b0b0b0b0-0000-4000-8000-000000000001',
        'b0b0b0b0-0000-4000-8000-000000000004', '{}', now() + interval '1 day');

insert into spaces (id, kind, seq)
values ('b0b0b0b0-0000-4000-8000-000000000031', 'list', 2),
       ('b0b0b0b0-0000-4000-8000-000000000033', 'list', 0),
       ('b0b0b0b0-0000-4000-8000-000000000032', 'personal', 1);
insert into space_members (space_id, user_id, role, direct)
values ('b0b0b0b0-0000-4000-8000-000000000031', 'b0b0b0b0-0000-4000-8000-000000000001', 'owner', true),
       ('b0b0b0b0-0000-4000-8000-000000000031', 'b0b0b0b0-0000-4000-8000-000000000002', 'editor', false),
       ('b0b0b0b0-0000-4000-8000-000000000031', 'b0b0b0b0-0000-4000-8000-000000000004', 'viewer', true),
       ('b0b0b0b0-0000-4000-8000-000000000033', 'b0b0b0b0-0000-4000-8000-000000000001', 'owner', true),
       ('b0b0b0b0-0000-4000-8000-000000000032', 'b0b0b0b0-0000-4000-8000-000000000001', 'owner', true);
insert into records (space_id, id, key_id, seq, ciphertext)
values ('b0b0b0b0-0000-4000-8000-000000000031', 'b0b0b0b0-0000-4000-8000-000000000041', 'k', 1, 'b0b0b0b0'),
       ('b0b0b0b0-0000-4000-8000-000000000031', 'b0b0b0b0-0000-4000-8000-000000000042', null, 2, null),
       ('b0b0b0b0-0000-4000-8000-000000000032', 'b0b0b0b0-0000-4000-8000-000000000043', 'k', 1, 'b0b0b0b0');
insert into files (space_id, id, item_id, size)
values ('b0b0b0b0-0000-4000-8000-000000000031', 'b0b0b0b0-0000-4000-8000-000000000051',
        'b0b0b0b0-0000-4000-8000-000000000041', 6);
insert into view_links (id, space_id, owner_id, token_hash, sealed)
values ('b0b0b0b0-0000-4000-8000-000000000061', 'b0b0b0b0-0000-4000-8000-000000000031',
        'b0b0b0b0-0000-4000-8000-000000000001', 'b0b0b0b0', 'b0b0b0b0');

insert into groups (id, owner_id)
values ('b0b0b0b0-0000-4000-8000-000000000071', 'b0b0b0b0-0000-4000-8000-000000000001');
insert into group_members (group_id, user_id, sealed)
values ('b0b0b0b0-0000-4000-8000-000000000071', 'b0b0b0b0-0000-4000-8000-000000000001', 'b0b0b0b0'),
       ('b0b0b0b0-0000-4000-8000-000000000071', 'b0b0b0b0-0000-4000-8000-000000000002', 'b0b0b0b0');
insert into space_groups (space_id, group_id)
values ('b0b0b0b0-0000-4000-8000-000000000031', 'b0b0b0b0-0000-4000-8000-000000000071'),
       ('b0b0b0b0-0000-4000-8000-000000000033', 'b0b0b0b0-0000-4000-8000-000000000071');
insert into space_member_groups (space_id, user_id, group_id)
values ('b0b0b0b0-0000-4000-8000-000000000031', 'b0b0b0b0-0000-4000-8000-000000000002',
        'b0b0b0b0-0000-4000-8000-000000000071');
insert into group_invites (id, group_id, from_user, to_user, sealed)
values ('b0b0b0b0-0000-4000-8000-000000000081', 'b0b0b0b0-0000-4000-8000-000000000071',
        'b0b0b0b0-0000-4000-8000-000000000001', 'b0b0b0b0-0000-4000-8000-000000000003', 'b0b0b0b0');
insert into space_shares (id, space_id, from_user, to_user, kind, sealed, group_id, group_invite_id, role)
values ('b0b0b0b0-0000-4000-8000-000000000091', 'b0b0b0b0-0000-4000-8000-000000000031',
        'b0b0b0b0-0000-4000-8000-000000000001', 'b0b0b0b0-0000-4000-8000-000000000003', 'invite',
        'b0b0b0b0', null, null, 'viewer'),
       ('b0b0b0b0-0000-4000-8000-000000000092', 'b0b0b0b0-0000-4000-8000-000000000033',
        'b0b0b0b0-0000-4000-8000-000000000001', 'b0b0b0b0-0000-4000-8000-000000000003', 'invite',
        'b0b0b0b0', 'b0b0b0b0-0000-4000-8000-000000000071', 'b0b0b0b0-0000-4000-8000-000000000081', null),
       ('b0b0b0b0-0000-4000-8000-000000000093', 'b0b0b0b0-0000-4000-8000-000000000031',
        'b0b0b0b0-0000-4000-8000-000000000001', 'b0b0b0b0-0000-4000-8000-000000000002', 'key',
        'b0b0b0b0', null, null, null);
insert into pending_shares (id, space_id, group_id, from_user, via, email_hmac, expires_at)
values ('b0b0b0b0-0000-4000-8000-0000000000a1', 'b0b0b0b0-0000-4000-8000-000000000031', null,
        'b0b0b0b0-0000-4000-8000-000000000001', 'email', sha256('someone'), now() + interval '7 days'),
       ('b0b0b0b0-0000-4000-8000-0000000000a2', null, 'b0b0b0b0-0000-4000-8000-000000000071',
        'b0b0b0b0-0000-4000-8000-000000000001', 'email', sha256('someone'), now() + interval '7 days');

-- Signing in: 1 has a passkey, a second step (an open login of 2's waits for its own), a link to
-- a new password and a code to a new address under way; 2's key blob opens with the password.
update key_blobs set blob = '{"b0b0b0b0":1,"passphrase":{"login":1}}'
where user_id = 'b0b0b0b0-0000-4000-8000-000000000002';
insert into passkeys (id, user_id, public_key, wrapped_key)
values ('b0b0b0b0', 'b0b0b0b0-0000-4000-8000-000000000001', 'b0b0b0b0', '{"b0b0b0b0":1}');
insert into totp_factors (user_id, confirmed_at, secret_enc)
select id, now(), 'b0b0b0b0' from users
where id::text ~ '^b0b0b0b0.*[12]$';
insert into totp_backup_codes (user_id, code_hash)
values ('b0b0b0b0-0000-4000-8000-000000000001', sha256('backup'));
insert into totp_challenges (token_hash, user_id, expires_at)
select sha256(('challenge' || id)::bytea), id, now() + interval '1 day' from users
where id::text ~ '^b0b0b0b0.*[12]$';
insert into password_resets (token_hash, user_id, expires_at)
select sha256(('reset' || id)::bytea), id, now() + interval '1 day' from users
where id::text ~ '^b0b0b0b0.*[12]$';
insert into email_codes (purpose, user_id, code_hash, expires_at, email_hmac)
select purpose, 'b0b0b0b0-0000-4000-8000-000000000001', sha256('code'), now() + interval '1 day',
       sha256('b0b0b0b0new')
from unnest(array['change', 'confirm']) purpose;
insert into handshakes (kind, id, user_id, data, expires_at)
values ('passkey', 'b0b0b0b0', 'b0b0b0b0-0000-4000-8000-000000000001', '"b0b0b0b0"', now() + interval '1 day');

-- Reminders, and the devices they go to.
insert into push_subscriptions (endpoint, session_id, user_id, p256dh, auth)
values ('https://push.test/b0b0b0b0', 'b0b0b0b0-0000-4000-8000-100000000001',
        'b0b0b0b0-0000-4000-8000-000000000001', 'b0b0b0b0', 'b0b0b0b0');
insert into wake_subscriptions (session_id, user_id, transport, endpoint)
values ('b0b0b0b0-0000-4000-8000-100000000001', 'b0b0b0b0-0000-4000-8000-000000000001', 'fcm', 'b0b0b0b0');
insert into reminders (user_id, fire_at, token)
values ('b0b0b0b0-0000-4000-8000-000000000001', now() + interval '1 day', 'b0b0b0b0');
