---
title: Sharing and working together
description: Share a list or an area, assign tasks, comment, and see what others changed, end-to-end encrypted.
order: 6
shot: share-desktop
device: browser
alt: The share dialog of a moving list on the desktop, ready to add someone by email
---

Share a list with the people you plan with: your household, a friend helping you move, a small
team. Everyone sees the same tasks, and they're still end-to-end encrypted: only the list's members
can read them.

Sharing needs an Ensydo account that syncs. Without one, **Share…** offers **Start syncing to
share** first (see [Sync and encryption](/guide/sync/)). The people you invite join free: they need
an account, not a plan of their own ([pricing](/#pricing)).

## Sharing a list

Open the list's **⋯** menu and choose **Share…** (on a phone, **Share** in the list's sheet). Type
their email address and tap **Add**. The Inbox can't be shared.

- **They have an account:** they get an invitation in the app, a note at the top and
  **Invitations** in the sidebar, and choose **Accept** or **Decline**.
- **They don't have one yet:** choose **Email them an invite**. They get a link to sign up, and
  the list's invitation reaches them once they have. The link works for 14 days. On a server that only lets people in by
  invitation, the button asks the server's admin to invite them instead.
- Until they accept, they show in the dialog as invited, and you can **Withdraw** the invitation.

The emailed invitation says who invited them, never the list's name.

**Share an area** the same way to share all of its lists at once. A list you move into a shared
area is shared with everyone in it; Ensydo asks before it moves.

## Who can do what

A shared list has one **Owner** and any number of members. For each of them, pick
one of two in the share dialog, before you add them or later:

- **Can change:** they add, change, complete and delete tasks, comment, and invite more people.
- **Can look:** they see everything in the list, its comments and files too, and can't change it.
  Its tasks stay out of their Today and don't remind them.

If you let someone only look who was still changing things offline, what hadn't been sent is kept in
their **History › Drafts**; the list goes back to how everyone else has it.

- Only the owner says who can change and who can look, removes members, turns the view link on or off, deletes the list, and hands it to
  someone else with **Make owner** (the old owner stays on as a member).

## Assigning tasks

Open a task and choose **Assign** to give it to one of the list's members. They're told the next
time their app syncs, and **Assigned to me** in their sidebar collects everything that's theirs.
The sidebar shows it once you're in a shared list.

## Comments and what changed

- **Comments** sit in the task, for everyone in the list. Reply to one, edit or delete your own.
- **Updates** shows what's new for you, **History › Activity** everything that happened in your
  shared lists, and an open task its own activity.
- Choose what you hear about in **Settings › Notifications › Activity in shared lists**: a task
  assigned to you, comments on tasks you follow, a task you follow is done, or all activity. Each
  list's menu can change that for the list, and **Follow** on a task keeps you posted about it.
  These notes show on your devices while the app is open, and on Android in the background too.

## A link to look at

**Anyone with the link** in the share dialog makes a view-only link: no account needed, no
changes possible. Choose how long it works (a day, a week, 30 days or until you turn it off).
The part of the link that unlocks the list stays in the link and never reaches the server, so
anyone you send it to can read the list: share it like a key.

## Leaving and removing

- A member uses **Leave list…** in the list's menu. Its tasks disappear from their devices, and the
  owner can invite them again later.
- The owner removes someone from the share dialog. They lose the list's tasks.
- After someone leaves, the owner's device makes a new key for the list and gives it to everyone
  who's still in, so new changes are out of the old member's reach.
- The owner leaves by handing the list to someone else first.

## Sharing and encryption

- Someone who can only look holds the list's key, or they couldn't read it. The server refuses their
  changes; the encryption alone wouldn't.
- Your device locks the list's key for each member with their own key, and the server only passes
  it on. It can't read the list, its name or who is assigned what.
- What the server does know: the members' email addresses, who is in which list, and how much is
  stored when.
- To be sure an invitation went to the right person, compare the **Security code** beside them in
  the share dialog with **Your safety code** on their phone (Settings › Profile). If their key ever
  changes, Ensydo warns you.
