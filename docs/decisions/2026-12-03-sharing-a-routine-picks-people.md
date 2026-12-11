# 2026-12-03: Sharing a routine picks people; a list of its own holds them

A routine's Share starts with people (KSGxtCti, option A; the user's pick on 2026-12-03: "land it with your recommendations"). Ticking people the user already shares a list with gives the routine a list of its own, named after it, shown in the sidebar like any list, with them invited. "Or put it in a list" stays below. `lib/routine-share.ts` (`planShare`) decides what Share does with the ticks:

- the same people as the list picked: it goes (or stays) there; nobody: back to "Only me";
- the routine's own list (one only it is in, which the user owns): that list's people change (invited, or removed with a new key version as usual);
- anything else: a new list of its own. When people were only added to a list it's in, "Add … to all of <list> instead" is the second button (they'd see every task in it).

The sheet says by name what happens before Share ("Kathi isn't in Flat. So … moves out of it into its own list …", "Bob won't see … any more").

- **Why people first:** Share means "who", not "where"; needing to know that a routine is shared through a list wasn't explained (NATTSBKu item 4).
- **Why a list underneath, not routines with their own members (option C):** a routine is encrypted with its space's key. Its own members would be a new kind of shared space (keys, invitations, sync, server): weeks of work and risk. A list is all of that already, and `moveHabit` already carries everyone's check-ins between lists.
- **Why "list plus one more person" moves it out by default:** one routine can't sit in two spaces, and adding someone to the whole list shows them every task in it. Moving it into its own list shows nobody more than the user meant; the other way is one button away.
- **Invitations** go out with the key the user's lists know for that person (`checkKey`; a new one trusted on first use as Share does, a changed one only in the list's Share dialog, which then opens). Offline or refused, the list's Share dialog opens to finish. Nothing here is new to the server: it sees a new list and invitations, as before.
- **Later, if the sidebar fills up:** hide lists made for a routine (shown only under Routines).
