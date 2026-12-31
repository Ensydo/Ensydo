// Made from the core's screen readers (`ensydo_core::screen_readers!`,
// crates/ensydo-core/src/screens/readers.rs) by crates/ensydo-core-uniffi/tests/readers.rs.
// Don't edit: `UPDATE_READERS=1 cargo test -p ensydo-core-uniffi --test readers` writes it again.
package com.ensydo.nativeapp.core

import uniffi.ensydo_core_uniffi.Core

/** The core's screen readers, as JSON in and out. Each is null when it can't be read. Never on the main thread. */
interface CoreReaders {
    /** Runs [call] on the open core ([what] names it for the main-thread check); null when it's closed or [call] fails ([failed] goes to the log). */
    fun <T> reading(what: String, failed: String, call: (Core) -> T): T?

    /**
     * Quick add's reading of a new task's title as it's typed (`{"text":…,"ignored":[],
     * "now":…,"note":false}`): its date words' spans and what it sets.
     */
    fun quickAdd(input: String): String? = reading("core.quickAdd", "a new task's title couldn't be read") { it.quickAdd(input) }

    /**
     * What a date typed into the When picker reads as (`{"text":…,"now":…}`); `null`
     * while it isn't all date.
     */
    fun whenText(input: String): String? = reading("core.whenText", "a typed date couldn't be read") { it.whenText(input) }

    /**
     * The When picker's "Other…" reminder (`{"date":…,"time":…,"wheel":{…},"set":[…],
     * "now":…}`): the wheel's columns, the offset it stands for, when that fires and
     * whether it may be added.
     */
    fun reminderOther(input: String): String? = reading("core.reminderOther", "the other reminder couldn't be worked out") { it.reminderOther(input) }

    /**
     * A new task's card before it's added (`{"fields":…,"list":…,"now":…,"edit":…}`):
     * its picks after a tap, and the card that shows them.
     */
    fun draftCard(input: String): String? = reading("core.draftCard", "the draft card couldn't be read") { it.draftCard(input) }

    /**
     * A new task's notes and checklist after its checklist button (`{"on":…,"body":…,
     * "checklist":[{"text":…,"done":…}]}`), the same shape back.
     */
    fun draftChecklist(input: String): String? = reading("core.draftChecklist", "the draft's checklist couldn't be changed") { it.draftChecklist(input) }

    /**
     * Where a link the app was opened with leads (`{"url":…}`): a view, a task in
     * it, Settings' section, or a task or list this device doesn't have.
     */
    fun link(input: String): String? = reading("core.link", "a link couldn't be read") { it.link(input) }

    /**
     * The link to share of a list or task (`{"list":…,"task":…,"server":…}`).
     */
    fun shareLink(input: String): String? = reading("core.shareLink", "a link to share couldn't be made") { it.shareLink(input) }

    /**
     * Pasted text read as tasks for Settings › Import (`{"text":…,"now":…}`): what it
     * finds and the lists it can go into.
     */
    fun importPasted(input: String): String? = reading("core.importPasted", "pasted text couldn't be read") { it.importPasted(input) }

    /**
     * A Todoist account read for Settings › Import (`{"data":…,"now":…}`): its lists,
     * tasks and the names that clash with lists here.
     */
    fun importTodoist(input: String): String? = reading("core.importTodoist", "the Todoist account couldn't be read") { it.importTodoist(input) }

    /**
     * Files read for Settings › Import (`{"source":"ticktick","files":[{"name":…,
     * "text":…}],"now":…}`): their lists, tasks, the folders and lists whose names
     * are here, and an error for each file that isn't one.
     */
    fun importFile(input: String): String? = reading("core.importFile", "the file couldn't be read") { it.importFile(input) }

    /**
     * A Google Takeout file read for Settings › Import (`{"files":[{"name":…,
     * "text":…}],"entries":[{"name":…,"size":…}],"words":{…},"maxFileBytes":…}`):
     * what it holds of Google Keep and what can't come in; none without notes.
     */
    fun importKeep(input: String): String? = reading("core.importKeep", "the notes couldn't be read") { it.importKeep(input) }

    /**
     * The routine editor (`{"op":"start","id":…,"now":…}` or `{"op":"change",
     * "draft":…,"change":…}`); none for a routine that isn't there or that the user
     * only watches.
     */
    fun routineEditor(input: String): String? = reading("core.routineEditor", "the routine editor couldn't be read") { it.routineEditor(input) }

    /**
     * The saved filter editor (`{"op":"start","id":…}` or `{"op":"change","draft":…,
     * "change":…}`); none for a filter that isn't there.
     */
    fun filterEditor(input: String): String? = reading("core.filterEditor", "the filter editor couldn't be read") { it.filterEditor(input) }

    /**
     * A task as a calendar app takes it (`{"id":…,"now":…}`, Add to calendar):
     * the event's title, notes, start and end, and its .ics file and name; none
     * for a task without a date.
     */
    fun taskCalendar(input: String): String? = reading("core.taskCalendar", "the task couldn't be added to a calendar") { it.taskCalendar(input) }
}

/** The readers a screen asks through its [ScreenSource], worked out on the core's thread: null without a core. */
interface ScreenReaders {
    /** The open core's readers; null without one (a preview's or a test's fake overrides the readers it uses). */
    val readers: CoreReaders? get() = null

    /**
     * A new task's card before it's added (`{"fields":…,"list":…,"now":…,"edit":…}`):
     * its picks after a tap, and the card that shows them.
     */
    fun draftCard(input: String): String? = readers?.draftCard(input)

    /**
     * A new task's notes and checklist after its checklist button (`{"on":…,"body":…,
     * "checklist":[{"text":…,"done":…}]}`), the same shape back.
     */
    fun draftChecklist(input: String): String? = readers?.draftChecklist(input)

    /**
     * Where a link the app was opened with leads (`{"url":…}`): a view, a task in
     * it, Settings' section, or a task or list this device doesn't have.
     */
    fun link(input: String): String? = readers?.link(input)

    /**
     * The link to share of a list or task (`{"list":…,"task":…,"server":…}`).
     */
    fun shareLink(input: String): String? = readers?.shareLink(input)

    /**
     * Pasted text read as tasks for Settings › Import (`{"text":…,"now":…}`): what it
     * finds and the lists it can go into.
     */
    fun importPasted(input: String): String? = readers?.importPasted(input)

    /**
     * A Todoist account read for Settings › Import (`{"data":…,"now":…}`): its lists,
     * tasks and the names that clash with lists here.
     */
    fun importTodoist(input: String): String? = readers?.importTodoist(input)

    /**
     * Files read for Settings › Import (`{"source":"ticktick","files":[{"name":…,
     * "text":…}],"now":…}`): their lists, tasks, the folders and lists whose names
     * are here, and an error for each file that isn't one.
     */
    fun importFile(input: String): String? = readers?.importFile(input)

    /**
     * A Google Takeout file read for Settings › Import (`{"files":[{"name":…,
     * "text":…}],"entries":[{"name":…,"size":…}],"words":{…},"maxFileBytes":…}`):
     * what it holds of Google Keep and what can't come in; none without notes.
     */
    fun importKeep(input: String): String? = readers?.importKeep(input)

    /**
     * The routine editor (`{"op":"start","id":…,"now":…}` or `{"op":"change",
     * "draft":…,"change":…}`); none for a routine that isn't there or that the user
     * only watches.
     */
    fun routineEditor(input: String): String? = readers?.routineEditor(input)

    /**
     * The saved filter editor (`{"op":"start","id":…}` or `{"op":"change","draft":…,
     * "change":…}`); none for a filter that isn't there.
     */
    fun filterEditor(input: String): String? = readers?.filterEditor(input)

    /**
     * A task as a calendar app takes it (`{"id":…,"now":…}`, Add to calendar):
     * the event's title, notes, start and end, and its .ics file and name; none
     * for a task without a date.
     */
    fun taskCalendar(input: String): String? = readers?.taskCalendar(input)
}
