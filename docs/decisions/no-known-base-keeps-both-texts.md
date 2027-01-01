# Without a known base, both texts stay

When the server turns out to have a record this device made but never heard confirmed, and no version noted in `sent` matches, the lines both versions have are taken as the base: every line only one side has stays, and what both have is there once. A line changed after the unconfirmed push can then stand there twice, old and new.

Records from a backup, and all of them when the server starts over, are marked in `sent` (`Sent::elsewhere`) and merge as before: the newer text wins.

**Why:** nobody can say which of the lines one side lacks were taken out and which were never there. A line too many is seen and deleted; one too few is gone. The mark is on the rare records instead of on every new one, so a device without a server stores and reads nothing more for it. For a backup the lines missing in the newer version mostly were taken out, and would otherwise all come back.
