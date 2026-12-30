package com.ensydo.nativeapp.screens.routines

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.ensydo.nativeapp.notes.await
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.Looked
import com.github.takahirom.roborazzi.captureScreenRoboImage
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableSharedFlow
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.robolectric.annotation.Config

/** A routine's sheet: its ⋯ menu, Move and Share, as sheets over it (as it is) or as pages of it (a look). */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
open class RoutineSheetTest : NotesComposeTest() {
    /** The sheet's look (DevSwitches.Sheets); null: as it is. */
    protected open val look: String? = null

    private val sent = mutableListOf<JSONObject>()
    protected var open by mutableStateOf<String?>("h")

    private fun json(file: String) = JSONObject(javaClass.getResource("/$file.json")!!.readText())

    /** How the core's writes ended. */
    private val ends = MutableSharedFlow<String>(extraBufferCapacity = 4)

    /** The core's sample screens. */
    private val screens = object : ScreenSource {
        override val checkins: Flow<String> get() = ends

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String? = when (JSONObject(key).getString("screen")) {
            "routine" -> json("routine-people").getJSONObject("together").toString()
            "routineMove" -> json("routine-move").getJSONArray("sheets").getJSONObject(if (key.contains("pick")) 1 else 0).toString()
            "routineShare" -> json("routine-share").getJSONArray("sheets").getJSONObject(0).toString()
            else -> null
        }

        override fun send(event: () -> JSONObject) {
            sent += event()
        }
    }

    protected fun show(): RoutineLayerViewModel {
        val vm = RoutineLayerViewModel(screens)
        rule.setContent { Looked(look) { Box(Modifier.fillMaxSize()) { RoutineLayer(vm, remember { Chrome() }, open, { open = it }) } } }
        await { count("routine-menu-open") > 0 }
        return vm
    }

    protected fun tap(tag: String, then: String) {
        rule.onNodeWithTag(tag).performClick()
        await { count(then) > 0 }
        rule.waitForIdle()
    }

    // @feature:habits.move
    @Test
    fun moveIsReachedFromTheMenuAndSendsThePick() {
        show()
        tap("routine-menu-open", "routine-menu")
        tap("routine-menu-move", "routine-move")
        rule.onNodeWithTag("routine-move-list-c0313260-388a-4928-b303-b7e22c7f1065").performClick()
        await { rule.waitForIdle(); count("routine-move-save") > 0 }
        rule.await { rule.onNodeWithTag("routine-move-save").performClick(); sent.isNotEmpty() }
        rule.waitForIdle()
        assertEquals("h", sent.single().getString("id"))
        assertEquals("h", open)
        // Moved: back at the details.
        assertEquals(0, count("routine-move"))
        assertEquals(0, count("routine-menu"))
        assertEquals(1, count("routine-details"))
    }

    /** Moved again while the first move was still being saved: both end at once, and its details follow it all the way (1gWBt7gI). */
    // @feature:habits.move
    @Test
    fun movedTwiceInARowItsDetailsFollowBothMoves() {
        show()
        fun moved(id: String, to: String) =
            assertTrue(ends.tryEmit("""{"call":"routineMoved","id":"$id","moved":"$to","name":"Read","list":null,"listName":null,"toast":false}"""))
        rule.runOnUiThread {
            moved("h", "h-a")
            moved("h-a", "h-b")
            // Both are here before the page is drawn again.
            Thread.sleep(300)
        }
        rule.await { rule.waitForIdle(); open != "h" }
        assertEquals("h-b", open)
    }

    /** Another routine's reminder tapped while Share is open: the first one's picks don't wait for it. */
    // @feature:habits.share
    @Test
    fun anotherRoutineOpenedDropsTheFirstsShare() {
        val vm = show()
        vm.openShare("h")
        open = "h2"
        rule.waitForIdle()
        assertNull(vm.draft.value)
    }

    // @feature:habits.archive-delete
    @Test
    fun deletingClosesTheWholeSheet() {
        show()
        tap("routine-menu-open", "routine-menu")
        rule.onNodeWithTag("routine-menu-delete").performClick()
        rule.waitForIdle()
        assertNull(open)
        assertEquals(1, sent.size)
        assertEquals(0, count("routine-details"))
    }
}

/** The same as pages of one sheet (look A). */
open class RoutineSheetLookTest : RoutineSheetTest() {
    override val look: String? = "A"

    @Test
    fun eachArrowGoesOnePageUp() {
        show()
        tap("routine-menu-open", "routine-menu")
        assertEquals(0, count("routine-details"))
        tap("routine-menu-move", "routine-move")
        assertEquals(0, count("routine-menu"))
        tap("page-back", "routine-menu")
        assertEquals(0, count("routine-move"))
        tap("page-back", "routine-details")
        assertEquals(0, count("page-back"))
        assertEquals("h", open)
    }

    // @feature:habits.share
    @Test
    fun shareIsAPageToo() {
        show()
        tap("routine-share-open", "routine-share-way-people")
        rule.onNodeWithText("Share “Read”").assertExists()
        tap("page-back", "routine-details")
        assertEquals(0, count("routine-share-way-people"))
    }

    @Test
    fun screenshot() {
        show()
        tap("routine-menu-open", "routine-menu")
        captureScreenRoboImage("screenshots/routine-menu-$look-light.png")
    }

    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun screenshotDark() {
        show()
        tap("routine-menu-open", "routine-menu")
        captureScreenRoboImage("screenshots/routine-menu-$look-dark.png")
    }
}

class RoutineSheetLookBTest : RoutineSheetLookTest() {
    override val look = "B"
}

class RoutineSheetLookCTest : RoutineSheetLookTest() {
    override val look = "C"
}
