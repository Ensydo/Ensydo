package com.ensydo.nativeapp.screens.history

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.notes.NotesComposeTest
import com.ensydo.nativeapp.notes.inSight
import com.ensydo.nativeapp.ui.Chrome
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import java.util.concurrent.CopyOnWriteArrayList
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.robolectric.annotation.Config

/** Activity over a fake core: the cards, and each filter as a new key (a chip's menu, the search field, Clear filters, Show more). */
@Config(qualifiers = "w412dp-h915dp-xxhdpi")
class ActivityComposeTest : NotesComposeTest() {
    private class Fake : ScreenSource {
        val keys = CopyOnWriteArrayList<String>()

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            keys.add(key)
            onChange()
            return AutoCloseable { }
        }

        /** The model for [key]: its filters echoed as chosen, Clear filters while any is on. */
        override fun read(key: String): String {
            val k = JSONObject(key)
            val people = k.optJSONArray("people")?.toString().orEmpty()
            val kinds = k.optJSONArray("kinds")?.toString().orEmpty()
            val filtering = k.length() > 1 && !(k.length() == 2 && k.has("limit"))
            return MODEL
                .replace("\"CHOSEN_BOB\"", (people.contains("bob")).toString())
                .replace("\"CHOSEN_COMMENT\"", (kinds.contains("comment")).toString())
                .replace("\"FILTERING\"", filtering.toString())
        }

        override fun send(event: () -> JSONObject) {}

        fun last(): JSONObject = JSONObject(keys.last())
    }

    private val core = Fake()

    private fun show() {
        val vm = ActivityViewModel(core)
        rule.setContent {
            EnsydoTheme {
                Box(Modifier.background(LocalColors.current.background)) {
                    ActivityScreen(
                        vm,
                        remember { Chrome() },
                        ActivityActions(
                            onPerson = vm::person,
                            onList = vm::list,
                            onKind = vm::kind,
                            onAll = vm::all,
                            onQuery = vm::query,
                            onClear = vm::clear,
                            onMore = vm::more,
                        ),
                    )
                }
            }
        }
        await { count("feed-card") == 1 }
    }

    private fun tap(tag: String) = rule.onNode(hasTestTag(tag) and inSight).performClick()

    // @feature:history.activity
    @Test
    fun peopleChosenFromTheirChipFilterIt() {
        show()
        assertEquals(JSONObject("""{"screen":"activity"}""").toString(), core.keys.last())
        tap("history-people")
        tap("history-people-bob")
        await { core.last().optJSONArray("people")?.toString() == """["bob"]""" }
        // The menu stays open: several at a time.
        tap("history-people-u1")
        await { core.last().optJSONArray("people")?.length() == 2 }
        tap("history-people-all")
        await { !core.last().has("people") }
    }

    // @feature:history.activity
    @Test
    fun aKindChosenFromWhatHappenedFiltersIt() {
        show()
        tap("history-kinds")
        tap("history-kinds-comment")
        await { core.last().optJSONArray("kinds")?.toString() == """["comment"]""" }
    }

    // @feature:history.activity
    @Test
    fun wordsTypedFilterByTitleAndClearFiltersLetsAllGo() {
        show()
        rule.onNode(hasTestTag("history-search") and inSight).performTextInput("milk")
        await { core.last().optString("query") == "milk" }
        await { count("history-clear") == 1 }
        tap("history-clear")
        await { core.last().length() == 1 }
    }

    // @feature:history.activity
    @Test
    fun showMoreAsksForTheNextStep() {
        show()
        tap("history-more")
        await { core.last().optInt("limit") == 120 }
    }

    private companion object {
        private fun task(id: String) =
            """{"id":"$id","title":"Task $id","done":false,"listId":"l1","listName":"Home","tags":[],"listMark":{"icon":{"kind":"lucide","name":"list"},"color":null,"inbox":false}}"""

        val MODEL = """{"screen":"activity","any":true,
            "people":[{"id":"u1","name":"Chris","you":true,"avatar":{"picture":null,"color":"amber","letters":"C"},"chosen":false},
                      {"id":"bob","name":"Bob","you":false,"avatar":{"picture":null,"color":"teal","letters":"B"},"chosen":"CHOSEN_BOB"}],
            "lists":[],
            "kinds":[{"kind":"created","chosen":false},{"kind":"comment","chosen":"CHOSEN_COMMENT"}],
            "filtering":"FILTERING",
            "cards":[{"key":"a","item":"t1","day":{"date":"2026-12-16","time":null,"days":0,"word":"today"},"firstOfDay":true,"task":${task("t1")},
             "onList":false,"lines":[{"key":"c1","kind":"created","by":{"id":"bob","name":"Bob","you":false,"avatar":{"picture":null,"color":"teal","letters":"B"}},
              "fresh":false,"says":[{"said":"created","count":1}],"viaAi":false,"when":{"today":false,"time":"09:00"},"entries":1}],"folded":0,"fresh":0}],
            "more":true}"""
    }
}
