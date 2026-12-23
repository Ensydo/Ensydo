package com.ensydo.nativeapp.screens.tags

import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Where a tag's page goes after its own Rename, Remove and the rename's Undo, as the app's view
 * model drives it with the core's ends of the batch calls (AppViewModel's `onSync`).
 */
class TagPageNavTest {
    private val nav = Nav(listOf(Route.Today, Route.Tag("work")))
    private val pages = TagPageNav(nav)

    private fun renamedTo(name: String, undo: Long = 7) = UndoToast(undo = undo, kind = "tagRenamed", count = 2, name = name)

    // @feature:tags.view
    @Test
    fun aRenameMovesThePageToTheNewName() {
        pages.renaming("work")
        pages.toast(renamedTo("job"))
        assertEquals(listOf(Route.Today, Route.Tag("job")), nav.stack.value)
    }

    /** The core cleans nothing to rename: it ends without a toast, and the page stays. */
    // @feature:tags.view
    @Test
    fun aRenameThatChangesNothingKeepsThePage() {
        pages.renaming("work")
        pages.ended(null)
        assertEquals(listOf(Route.Today, Route.Tag("work")), nav.stack.value)
    }

    // @feature:tags.view
    @Test
    fun removeLeavesThePage() {
        pages.removing("work")
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
    }

    /** The Undo goes back to the old name's page, as the web's; back from it goes where it went before. */
    // @feature:tags.view
    @Test
    fun undoOfARenameGoesBackToTheOldPage() {
        pages.renaming("work")
        pages.toast(renamedTo("job", undo = 7))
        // Another Undo's end changes nothing.
        pages.ended(3)
        assertEquals(listOf(Route.Today, Route.Tag("job")), nav.stack.value)
        pages.ended(7)
        assertEquals(listOf(Route.Today, Route.Tag("work")), nav.stack.value)
        assertEquals(true, nav.back())
        assertEquals(listOf<Route>(Route.Today), nav.stack.value)
        // Once only.
        nav.go(Route.Tag("job"))
        pages.ended(7)
        assertEquals(Route.Tag("job"), nav.current)
    }

    /** Another batch call ending in between (a colour picked) doesn't lose the rename waited for. */
    // @feature:tags.view
    @Test
    fun anotherCallEndingInBetweenKeepsTheRename() {
        pages.renaming("work")
        pages.ended(null)
        pages.toast(renamedTo("job"))
        assertEquals(Route.Tag("job"), nav.current)
    }

    /** A rename that failed is forgotten: a later rename's toast from Settings moves no page. */
    // @feature:tags.view
    @Test
    fun aFailedRenameIsForgotten() {
        pages.renaming("work")
        pages.failed(null)
        pages.toast(renamedTo("job"))
        assertEquals(Route.Tag("work"), nav.current)
    }

    /** A rename's toast that comes once the page isn't on top any more moves nothing. */
    // @feature:tags.view
    @Test
    fun aRenameMovesOnlyThePageItCameFrom() {
        pages.renaming("work")
        nav.go(Route.Upcoming)
        pages.toast(renamedTo("job"))
        assertEquals(listOf(Route.Today, Route.Tag("work"), Route.Upcoming), nav.stack.value)
    }
}
