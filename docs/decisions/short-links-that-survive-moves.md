# Short links that survive moves

- **Task links are `/t/<code>`, list links `/l/<code>`, where the code is the last 8 characters of the Base62 ID** (about 47 random bits), found in the device's own data. No list in a task's link: task IDs are unique on their own. Should two records share a code, their links use the full 22-character ID.
  **Why:** short links like other apps have. Server-assigned numbers (Linear's `ENG-123`, GitHub's `#123`) don't fit: clients create IDs offline and the server can't read the data. Short random codes do (Trello's card links); the last characters rather than the first, which in Base62 carry less than 3 bits.
- **A moved task keeps its old IDs** (`formerIds` on the item), because a move copies the task under a new ID (items are encrypted with their list's key). Links to any of them open the task where it is now.
  **Why:** links must keep working when tasks are moved.
