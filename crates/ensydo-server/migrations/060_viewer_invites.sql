-- Watching a routine (task 6p0xZrPZ; the viewer role of mCJW4VFN as far as it needs): an
-- invitation to a list says the role its invitee joins with. Null is the usual editor; 'viewer'
-- reads the list and pushes nothing (the server refuses a viewer's pushes, as for profiles).
-- Additive: the previous release ignores the column and makes everyone it accepts an editor.
alter table space_shares add column role text check (role in ('editor', 'viewer'));
