/**
 * Areas (docs/decisions): every list lives in one area, an area holds lists and no
 * tasks, lists don't nest. An area is a list record with `kind: 'area'`; a list is in an area
 * through its parent (as shown: the shared parent, else this user's placement).
 *
 * Data from before areas may still nest lists in lists, until the owner's device folds it
 * (foldAreas): a top-level list with lists inside then shows as an area (its own tasks as a
 * list of its name inside it), and lists deeper than one level show in it with their path as
 * their name ("Garden › Beds").
 */

/** The group key of "Shared with you": lists shared with this user alone, not filed by them */
export const SHARED_WITH_YOU = 'shared-with-you';
/** The group key of the first area while the user has none: "Personal", made when needed */
export const DEFAULT_AREA = 'default-area';
