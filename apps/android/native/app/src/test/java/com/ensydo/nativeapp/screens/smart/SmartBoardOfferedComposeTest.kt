package com.ensydo.nativeapp.screens.smart

import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.screens.list.ListLook
import com.ensydo.nativeapp.screens.today.TodayScreen
import com.ensydo.nativeapp.screens.today.TodayViewModel
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.HeaderMenu
import kotlinx.coroutines.Dispatchers
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertFalse
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Today as a board is offered to everyone: a look kept as a board watches the board's key and
 * draws it, and View options' Layout offers it.
 */
class SmartBoardOfferedComposeTest : NotesComposeTest() {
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

    // @feature:views.smart-board
    @Test
    fun aLookKeptAsABoardIsTheBoardAndLayoutOffersIt() {
        val screens = Fake()
        val vm = TodayViewModel(screens, looks = Kept(), io = Dispatchers.Default)
        val ui = Chrome().apply { headerMenu = HeaderMenu.View }
        rule.setContent { EnsydoTheme { TodayScreen(vm, ui, {}, { _, _ -> }) } }
        await { screens.watched.contains(SmartView.Today.boardKey(ListLook())) }
        assertFalse(screens.watched.contains(SmartView.Today.key(ListLook(layout = "board"))))
        await { vm.showsBoard.value }
        await { count("view-layout") > 0 }
    }
}
