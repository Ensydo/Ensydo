package com.ensydo.nativeapp.screens.smart

import androidx.compose.runtime.CompositionLocalProvider
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.today.TodayScreen
import com.ensydo.nativeapp.screens.today.TodayViewModel
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.DevState
import com.ensydo.nativeapp.ui.DevSwitches
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.HeaderMenu
import com.ensydo.nativeapp.ui.LocalDev
import kotlinx.coroutines.Dispatchers
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Today as a board stays behind its developer switch (DevSwitches.SmartBoard) while it's made: off,
 * View options offer no Layout and a look kept as a board draws Today's list (nobody is stuck on a
 * board they can't leave); on, the board's key is watched and Layout offers it.
 */
class SmartBoardSwitchComposeTest : NotesComposeTest() {
    private class Fake : ScreenSource {
        val watched = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            watched.add(key)
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String): String {
            val options = JSONObject().put("group", "list").put("sort", "due").put("dir", "asc").put("doneMode", "off")
                .put("groupings", JSONArray()).put("sortings", JSONArray())
                .put("view", JSONObject().put("group", "list").put("sort", "due").put("dir", "asc"))
            return if (JSONObject(key).getString("screen") == "smartBoard") {
                """{"screen":"smartBoard","of":{"kind":"today"},"today":"2026-12-16","options":$options,"columns":[],"doneCount":0,"offersDone":true,"routines":[]}"""
            } else {
                """{"screen":"today","today":"2026-12-16","options":$options,"pinned":[],"overdue":[],"groups":[],"evening":[],"done":[]}"""
            }
        }

        override fun send(event: () -> JSONObject) {}
    }

    private class Kept : SmartLookStore {
        override fun look(view: SmartView) = ListLook(layout = "board")
        override fun saveLook(view: SmartView, look: ListLook) {}
    }

    private fun show(on: Boolean): Pair<Fake, TodayViewModel> {
        val screens = Fake()
        val vm = TodayViewModel(screens, looks = Kept(), io = Dispatchers.Default)
        val ui = Chrome().apply { headerMenu = HeaderMenu.View }
        rule.setContent {
            CompositionLocalProvider(LocalDev provides DevState().with(DevSwitches.SmartBoard, on)) {
                EnsydoTheme { TodayScreen(vm, ui, {}, { _, _ -> }) }
            }
        }
        return screens to vm
    }

    // @feature:views.smart-board
    @Test
    fun offALookKeptAsABoardIsTodaysListAndLayoutIsntOffered() {
        val (screens, vm) = show(on = false)
        await { count("view-card-options") > 0 }
        await { screens.watched.contains(SmartView.Today.key(ListLook(layout = "board"))) }
        assertFalse(screens.watched.any { JSONObject(it).getString("screen") == "smartBoard" })
        assertFalse(vm.showsBoard.value)
        assertEquals(0, count("view-layout"))
    }

    // @feature:views.smart-board
    @Test
    fun onTheBoardIsWatchedAndLayoutOffersIt() {
        val (screens, vm) = show(on = true)
        await { screens.watched.contains(SmartView.Today.boardKey(ListLook())) }
        await { vm.showsBoard.value }
        await { count("view-layout") > 0 }
    }
}
