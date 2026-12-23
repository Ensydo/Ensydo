# A full account is not handed a list

2026-12-23, fimxAitW.

Making another member the owner of a list is refused when that person's account has no room for it: its records, their size, the markers of its deleted records, its attachments and the list itself count for their limits from then on, and there must be room for something new after that. The app says so, and nothing changes. Full attachments only stop a list that has some.

It holds for the lists inside it that would go along too: if one of them doesn't fit, none goes. Someone who hands their lists over on leaving a group stays in it when its owner has no room for them.

The owner's app asks the server first (`GET /api/spaces/:id/owner?to=`), because it tells the members who the next owner is before the roles change.

Deleting an account still hands its shared lists on without this check.

**Why:** a list counts for its owner's limits, whoever writes in it. In a full account its new tasks would stop syncing for everyone in it, and the person who got it never asked for that. Refusing only the handover itself would leave the members' devices expecting an owner who never came. Deleting an account must always work, so there the list goes on.
