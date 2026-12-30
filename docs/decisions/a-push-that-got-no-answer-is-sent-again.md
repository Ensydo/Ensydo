# A push that got no answer is sent again

When the connection closes before the push service has answered, the server sends the same push once more: at once, on a new connection, within the same time limit. That goes for reminders and wakes (Web Push, UnifiedPush, FCM) and for the sign-in at Google (before an FCM wake, and for Play billing). Any answer, a timeout, or a host that can't be reached is not tried again. Reminders are still claimed once: a crash or a later check never repeats one ([at most once](dates-reminders-live-sync.md)); this is the one exception to that rule.

**Why:** the server keeps connections open to reuse them, and push services close idle ones after a while. A reminder that went out just then was lost without anyone noticing (tgfcKd1K). Whether the service had read it can't be known, so the second one may be a duplicate. A lost reminder is worse: the device alerts once per reminder anyway (`claimReminder`, or the same tag for a task it doesn't have yet), and a second wake only makes it sync again.

**Not chosen:**

- A `Topic` per reminder, so that the push service replaces the first with the second. It would only do so while the first is still waiting, and FCM keeps only four collapse keys per device and says it doesn't choose which ([FCM](https://firebase.google.com/docs/cloud-messaging/customize-messages/collapsible-message-types)): of five reminders for a laptop that's offline, one could be lost.
- A new connection for every push: a burst of reminders to the same few services would pay for a TLS handshake each.
- Trying again after a timeout or an error status: the service may be overloaded, and the time limit that keeps one service from holding up everyone's reminders is used up.
