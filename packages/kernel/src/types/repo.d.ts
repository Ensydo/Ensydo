/**
 * Local edits on top of the sync engine. Every changed field gets a fresh HLC timestamp.
 * One module per record kind in repo/; this re-exports what the clients use.
 */
export { PRUNED, TRASH_DAYS } from './repo/write';
export {
  type AttachmentValues,
  addAttachment,
  setAttachmentDeleted,
  setAttachmentText,
  tidyText,
  clipText,
  ATTACHMENT_TEXT_VERSION,
  ATTACHMENT_TEXT_FILE,
  ATTACHMENT_TEXT_RECORD,
  readAttachment,
  attachmentRefs,
  missingFiles,
  restoreFiles,
  removedFileRefs,
  deleteRemovedFiles,
} from './repo/attachments';
export { createComment, commentPayload, editComment, deleteComment } from './repo/comments';
export {
  type ItemValues,
  createItem,
  itemPayload,
  updateItem,
  updateItems,
  withSubtasksAlong,
  subtasksAlong,
  type AlongTask,
  type ChecklistValues,
  updateChecklist,
  deleteItem,
  moveItem,
  descendantIds,
  trashTree,
  moveTree,
  restoreItem,
  itemChanges,
  changeItem,
  duplicateItem,
} from './repo/items';
export {
  completeItem,
  completeChanges,
  skipItem,
  skipChanges,
  undoComplete,
} from './repo/complete';
export {
  createList,
  listPayload,
  type ListValues,
  type SectionValues,
  createSection,
  sectionPayload,
  updateSection,
  deleteSection,
  updateList,
  deleteList,
  markRoutineLists,
} from './repo/lists';
export {
  type TemplateValues,
  createTemplate,
  updateTemplate,
  listContent,
  createListFrom,
  type DuplicateSummary,
  duplicateList,
} from './repo/templates';
export {
  type HabitValues,
  type HabitPrefsValues,
  createHabit,
  updateHabit,
  setCheckin,
  setHabitDay,
  joinHabit,
  foldOldHabits,
  habitOf,
  checkInOnce,
  moveHabit,
  type HabitCategoryValues,
  createHabitCategory,
  updateHabitCategory,
  deleteHabitCategory,
} from './repo/habits';
export { type CalendarValues, createCalendar, updateCalendar } from './repo/calendars';
export {
  type ChecklistChange,
  type ChecklistMode,
  changeChecklist,
  setChecklistMode,
} from './repo/checklist';
export { type FilterValues, createFilter, updateFilter } from './repo/filters';
export {
  type KeepInput,
  type KeepLeftWhy,
  type KeepLeft,
  type KeepPreview,
  type KeepAttach,
  type KeepMade,
  KEEP_MAX_NOTE_FILE,
  KEEP_MAX_FILES,
  isKeepNote,
  keepPreview,
  importKeep,
} from './repo/keep';
export {
  markRead,
  markSeen,
  markLooked,
  registerDevice,
  markReminderSeen,
  setFollow,
  setNotifyLevel,
  setListLayout,
  moveListLayouts,
} from './repo/marks';
export {
  type SettingsValues,
  updateSettings,
  withDefaultReminder,
  DEFAULT_REMINDER,
  defaultReminderOf,
  defaultReminder,
  ownAvatar,
  settingsFields,
} from './repo/settings';
export { purgeItems, purgeList, purgeExpired, takeBackCopy, trashedOf } from './repo/trash';
export { alignSubtaskSections, SUBTASK_SECTIONS_SINCE } from './repo/subtask-sections';
export {
  type ShoppingOn,
  type ShoppingOff,
  setShoppingWords,
  sortShopping,
  turnOnShopping,
  undoShoppingOn,
  turnOffShopping,
  undoShoppingOff,
  oftenBought,
  buyAgain,
} from './repo/shopping';
export {
  type Draft,
  type DraftChange,
  type DraftFate,
  drafts,
  draftFate,
  restoreDraft,
  letGoDraft,
} from './repo/drafts';
export { type ShownChange, changedId, withShownFields, newRecord, sameShown } from './repo/shown';
