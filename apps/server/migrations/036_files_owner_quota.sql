-- Attachments count for the owner of the list they're in, like records (task HS7FANsw, part 4):
-- the server no longer keeps who uploaded a file, so a leaked dump or backup can't tell who
-- added what to a shared list. The quota is the owner's (space_members, role 'owner'); nothing
-- else takes the uploader's place. Every other value of every row stays. Safe to run again.
drop index if exists files_created_by;
alter table files drop column if exists created_by;
