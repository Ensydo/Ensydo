# Attachments

- **Files live on the server's disk (a volume), encrypted on the device with a key per file kept in the task.** The server stores ciphertext only, next to a row with the list, the task's record ID and the size.
  **Why:** a volume is the simplest storage to self-host. A key per file, inside the encrypted task, lets everyone in the list open it and keeps working when the list key rotates.
- **The server deletes files whose task is gone**, by comparing with its records (purged, list deleted, never arrived), instead of clients sending deletes.
  **Why:** purges happen offline and on any device; the server already sees record IDs, so this is reliable and leaks nothing new.
- **No separate thumbnails:** pictures are shown from the full file, cached encrypted on the device.
  **Why:** thumbnails would be a second encrypted file per picture.
- **Attachments are off unless `ENSYDO_FILES_DIR` is set** (the image sets it to `/data/files`, where a volume must be mounted).
  **Why:** without a volume, files would land in the container and be lost on the next update.
