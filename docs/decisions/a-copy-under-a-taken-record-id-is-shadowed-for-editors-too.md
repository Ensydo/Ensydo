# A copy under a taken record ID is shadowed for editors too

- **A new record under the ID of a record in another shared list is `shadowed` whoever makes it,**
  editors and the owner of that list included ([before](the-server-keeps-record-ids-unique-between-shared-spaces.md):
  only from people outside it). It's still written and sent to everyone who doesn't have the
  original; a viewer's is dropped as before.
  **Why:** devices keep the first of two records with one ID, so which one a member saw depended on
  the order they came in. Now it's the one the server had first, also after its maker left that list.
  A move copies under a new ID, so apps rarely get there: a list restored from a backup beside the
  original keeps its items' IDs, and someone in both lists then sees the original's. Nothing is
  deleted: once the original is purged, a fresh pull brings the other.
