package com.ensydo.nativeapp.screens.routines

import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.ui.CustomHue
import com.ensydo.nativeapp.ui.dates.WhenModel
import com.ensydo.nativeapp.ui.dates.repeatCard
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * The routine editor on the core's own JSON (src/test/resources/routine-editor.json, written by
 * crates/ensydo-core/tests/routine.rs): what each editor shows, and that the shell's taps and Save
 * are the inputs and event the core was given.
 */
// @feature:habits.create
// @feature:habits.kinds
// @feature:habits.goals
@RunWith(RobolectricTestRunner::class)
class RoutineEditorModelTest {
    private val sample = JSONObject(javaClass.getResource("/routine-editor.json")!!.readText())
    private val inputs = sample.getJSONArray("inputs")
    private val editors = sample.getJSONArray("editors")

    @Test
    fun readsTheEditors() {
        val opened = RoutineEditorModel.parse(editors.getJSONObject(0))
        assertEquals("Pages", opened.draft.name)
        assertEquals("build", opened.draft.kind)
        assertFalse(opened.creating)
        assertEquals(OftenSays.Daily, opened.often)
        assertEquals(listOf("daily", "weekdays", "week-3", "twice", "few-days", "custom"), opened.presets.map { it.id })
        assertEquals(listOf(true, false, false, false, false, false), opened.presets.map { it.on })
        assertNull(opened.presets.last().says)
        assertEquals(20, opened.draft.target)
        assertEquals("pages", opened.draft.amountUnit)
        assertEquals(5, opened.draft.step)
        assertFalse(opened.once)
        assertEquals(listOf(1, 2, 3, 4, 5, 6, 0), opened.days.map { it.day })
        assertEquals(1 to 999, opened.minEvery to opened.maxEvery)
        assertEquals(99999, opened.maxStep)

        val chore = RoutineEditorModel.parse(editors.getJSONObject(1))
        assertEquals("every", chore.draft.oftenType)
        assertEquals("week", chore.draft.unit)
        assertEquals("done", chore.draft.from)
        assertEquals(listOf("week", "weeks-2", "month", "custom"), chore.presets.map { it.id })

        val custom = RoutineEditorModel.parse(editors.getJSONObject(2))
        assertTrue(custom.custom)
        assertEquals("every", custom.shape)
        assertEquals(listOf("times", "every", "days"), custom.shapes)

        val new = RoutineEditorModel.parse(editors.getJSONObject(3))
        assertTrue(new.creating)
        assertEquals("", new.draft.name)
        assertEquals("sage", new.draft.color)
        assertTrue(new.once)
    }

    @Test
    fun readsTheIconColourAndReminders() {
        val look = sample.getJSONArray("lookEditors")
        val icon = RoutineEditorModel.parse(look.getJSONObject(0))
        assertEquals("lucide:dumbbell", icon.draft.icon)
        // A new routine starts with the kind's colour.
        assertFalse(icon.colors.none)
        assertEquals(listOf("sage"), icon.colors.swatches.filter { it.on }.map { it.color })
        assertEquals(22, icon.colors.swatches.size)
        assertEquals("red", icon.colors.swatches.first().color)
        assertNull(icon.colors.custom)

        val custom = RoutineEditorModel.parse(look.getJSONObject(1))
        assertEquals("hue:145", custom.draft.color)
        assertEquals(CustomHue(145, false), custom.colors.custom)
        assertFalse(custom.colors.none)
        assertTrue(custom.colors.swatches.none { it.on })

        val reminded = RoutineEditorModel.parse(look.getJSONObject(2))
        assertEquals(listOf("07:30"), reminded.draft.reminders)
        assertTrue(reminded.canAddReminder)
        assertEquals(emptyList<String>(), RoutineEditorModel.parse(editors.getJSONObject(3)).draft.reminders)
    }

    // @feature:habits.chores
    // @feature:habits.categories
    @Test
    fun readsWhereARoutineGoesAndWhoDoesIt() {
        val place = sample.getJSONArray("placeEditors")
        val build = RoutineEditorModel.parse(place.getJSONObject(0))
        assertTrue(build.showList)
        assertEquals(listOf(ListChoice("l1", "Home", 1, true), ListChoice("l2", "Garden", 0, false)), build.lists)
        assertTrue(build.inList)
        assertTrue(build.shared)
        assertTrue(build.showMode)
        assertEquals("together", build.draft.mode)
        // A list's routine has no category of the user's.
        assertFalse(build.showCategory)
        assertEquals(listOf(CategoryChoice("cat", "Health", false)), build.categories)
        assertFalse(build.showWho)
        assertEquals(WhoPanel("anyone", emptyList()), build.who)

        val chore = RoutineEditorModel.parse(place.getJSONObject(1))
        assertFalse(chore.showMode)
        assertTrue(chore.showWho)
        assertEquals(listOf("me", "u2"), chore.who.people.map { it.person.id })
        assertEquals(listOf(true, false), chore.who.people.map { it.person.you })
        assertEquals("bob", chore.who.people[1].person.name)
        assertEquals(PersonAvatar(null, "amber", "B"), chore.who.people[1].person.avatar)

        val turns = RoutineEditorModel.parse(place.getJSONObject(3))
        assertEquals("turns", turns.who.mode)
        assertEquals(listOf(false, true), turns.who.people.map { it.inTurns })
        // The last one in the turns stays in them.
        assertEquals(listOf(false, true), turns.who.people.map { it.fixed })
    }

    @Test
    fun thePlaceTapsAreTheCoresChanges() {
        val place = sample.getJSONArray("placeInputs")
        assertEquals(canon(place.getJSONObject(1).getJSONObject("change")), canon(EditorChanges.who("turns")()))
        assertEquals(canon(place.getJSONObject(2).getJSONObject("change")), canon(EditorChanges.turn("me", false)()))
        assertEquals(mapOf("change" to "list", "list" to null), canon(EditorChanges.list(null)()))
        assertEquals(mapOf("change" to "category", "category" to "cat"), canon(EditorChanges.category("cat")()))
        assertEquals(mapOf("change" to "mode", "mode" to "each"), canon(EditorChanges.mode("each")()))
        assertEquals(mapOf("change" to "one", "person" to "u2"), canon(EditorChanges.one("u2")()))
    }

    // @feature:habits.create
    @Test
    fun aNewRoutineStartsInItsList() = runBlocking {
        var asked: JSONObject? = null
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {}
            override fun routineEditor(input: String): String {
                asked = JSONObject(input)
                return sample.getJSONArray("placeEditors").getJSONObject(0).toString()
            }
        }
        val vm = RoutineEditorViewModel(screens, RoutineEditing.New(list = "l1"))
        withTimeout(5000) { vm.state.first { it != null } }
        val got = asked!!.apply { remove("now") }
        val want = JSONObject(sample.getJSONObject("placeStart").toString()).apply { remove("now") }
        assertEquals(canon(want), canon(got))
    }

    // @feature:habits.in-list @feature:habits.chores
    @Test
    fun theEditorShowsItsListsPeopleAndWordsTheDraftAgainWhenTheyChange() = runBlocking {
        val asked = mutableListOf<JSONObject>()
        val watched = mutableListOf<String>()
        var changed: (() -> Unit)? = null
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
                synchronized(watched) { watched += key }
                changed = onChange
                return AutoCloseable {}
            }
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {}
            override fun routineEditor(input: String): String {
                synchronized(asked) { asked += JSONObject(input) }
                return sample.getJSONArray("placeEditors").getJSONObject(0).toString()
            }
        }
        val vm = RoutineEditorViewModel(screens, RoutineEditing.New(list = "l1"))
        withTimeout(5000) { vm.state.first { it != null } }
        withTimeout(5000) { while (synchronized(watched) { watched.isEmpty() }) kotlinx.coroutines.delay(5) }
        assertEquals(listOf("""{"screen":"members","list":"l1"}"""), synchronized(watched) { watched.toList() })
        // Its people arrived: the same draft, worded again.
        changed!!()
        withTimeout(5000) { while (synchronized(asked) { asked.size } < 2) kotlinx.coroutines.delay(5) }
        val show = synchronized(asked) { asked[1] }
        assertEquals("show", show.getString("op"))
        assertEquals(canon(JSONObject(vm.state.value!!.draft.json)), canon(show.getJSONObject("draft")))
    }

    /** What the editor asks the core when it opens on [editing], without the time. */
    private fun askedFor(editing: RoutineEditing): JSONObject = runBlocking {
        var asked: JSONObject? = null
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {}
            override fun routineEditor(input: String): String {
                asked = JSONObject(input)
                return editors.getJSONObject(3).toString()
            }
        }
        val vm = RoutineEditorViewModel(screens, editing)
        withTimeout(5000) { vm.state.first { it != null } }
        asked!!.apply { remove("now") }
    }

    /** (The core reads these: `given` in crates/ensydo-core/tests/routine.rs.) */
    // @feature:habits.create
    @Test
    fun aNewRoutineStartsWithWhatItsGiven() {
        val idea = RoutineGiven("Water the plants", icon = "sprout", color = "green", often = GivenTimes(2, "week"))
        assertEquals(
            canon(JSONObject("""{"op":"start","id":null,"given":{"name":"Water the plants","icon":"sprout","color":"green",
                "often":{"type":"times","per":"week","count":2}}}""")),
            canon(askedFor(RoutineEditing.New(given = idea))),
        )
        val repeat = WhenModel.parse(JSONObject(repeatCard)).repeat
        assertEquals(
            canon(JSONObject("""{"op":"start","id":null,"given":{"name":"Water the plants",
                "repeat":{"freq":"weekly","interval":2,"days":[1,3],"ownDays":[1,3],"fromDone":false}}}""")),
            canon(askedFor(RoutineEditing.New(given = RoutineGiven("Water the plants", repeat = repeat)))),
        )
    }

    /** Where + was let go, as the core reads it: it works out the place (`routine_place.rs`). */
    // @feature:tasks.add-drag-plus
    @Test
    fun aNewOneByTheDraggedPlusSaysItsSpot() {
        fun spot(at: RoutineSpot?) = canon(askedFor(RoutineEditing.New(spot = at)))
        assertEquals(canon(JSONObject("""{"op":"start","id":null,"spot":{"routine":"r1","before":true,"category":""}}""")), spot(RoutineSpot.Beside("r1", before = true, category = "")))
        assertEquals(canon(JSONObject("""{"op":"start","id":null,"spot":{"category":"c1"}}""")), spot(RoutineSpot.In("c1")))
        assertEquals(canon(JSONObject("""{"op":"start","id":null}""")), spot(null))
    }

    @Test
    fun theTapsAreTheCoresChanges() {
        val look = sample.getJSONArray("lookInputs")
        assertEquals(canon(look.getJSONObject(0).getJSONObject("change")), canon(EditorChanges.lucide("dumbbell")()))
        assertEquals(canon(look.getJSONObject(1).getJSONObject("change")), canon(EditorChanges.customColor()()))
        assertEquals(canon(look.getJSONObject(2).getJSONObject("change")), canon(EditorChanges.addReminder("07:30")()))
        assertEquals(canon(inputs.getJSONObject(1).getJSONObject("change")), canon(EditorChanges.kind("chore")()))
        assertEquals(canon(inputs.getJSONObject(2).getJSONObject("change")), canon(EditorChanges.preset("custom")()))
    }

    @Test
    fun theEditorAsksTheCoreAndSavesItsDraft() = runBlocking {
        val asked = mutableListOf<JSONObject>()
        val sent = mutableListOf<JSONObject>()
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {
                sent += event()
            }
            override fun routineEditor(input: String): String {
                synchronized(asked) { asked += JSONObject(input) }
                return editors.getJSONObject(synchronized(asked) { asked.size } - 1).toString()
            }
        }
        val vm = RoutineEditorViewModel(screens, RoutineEditing.Edit("p"))
        withTimeout(5000) { vm.state.first { it != null } }
        vm.change("Pages", "", EditorChanges.kind("chore"))
        withTimeout(5000) { vm.state.first { it?.draft?.kind == "chore" } }
        vm.change("Pages", "", EditorChanges.preset("custom"))
        withTimeout(5000) { vm.state.first { it?.custom == true } }
        for (i in 0 until 3) {
            val want = inputs.getJSONObject(i)
            val got = asked[i]
            if (i == 0) {
                // Timed when it's opened.
                assertTrue(got.getLong("now") > 0)
                got.remove("now")
                want.remove("now")
            }
            assertEquals(canon(want), canon(got))
        }
        val saved = kotlinx.coroutines.CompletableDeferred<Unit>()
        vm.save("Pages", "") { saved.complete(Unit) }
        awaitOnMain(saved)
        val got = sent.single()
        assertTrue(got.getLong("now") > 0)
        got.remove("now")
        val want = sample.getJSONObject("save").apply { remove("now") }
        assertEquals(canon(want), canon(got))
    }

    /** The core's draft goes back whole, what the editor opened with too: the core saves only what differs from it (zrVb0iBW). */
    @Test
    fun theDraftGoesBackWithWhatTheEditorOpenedWith() = runBlocking {
        val asked = mutableListOf<JSONObject>()
        val sent = mutableListOf<JSONObject>()
        val editor = JSONObject(editors.getJSONObject(0).toString())
        val opened = JSONObject(editor.getJSONObject("draft").toString()).apply { remove("opened") }.put("description", "Before").put("later", 1)
        editor.getJSONObject("draft").put("opened", opened)
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {
                synchronized(sent) { sent += event() }
            }
            override fun routineEditor(input: String): String {
                synchronized(asked) { asked += JSONObject(input) }
                return editor.toString()
            }
        }
        val vm = RoutineEditorViewModel(screens, RoutineEditing.Edit("p"))
        withTimeout(5000) { vm.state.first { it != null } }
        vm.change("Notes", "Typed", EditorChanges.kind("chore"))
        val saved = kotlinx.coroutines.CompletableDeferred<Unit>()
        vm.save("Notes", "Typed") { saved.complete(Unit) }
        awaitOnMain(saved)
        for (draft in listOf(synchronized(asked) { asked[1] }, synchronized(sent) { sent.single() }).map { it.getJSONObject("draft") }) {
            assertEquals("Typed", draft.getString("description"))
            assertEquals(canon(opened), canon(draft.getJSONObject("opened")))
        }
    }

    @Test
    fun aTapRightBeforeSaveIsSaved() = runBlocking {
        val sent = mutableListOf<JSONObject>()
        var asked = 0
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {
                synchronized(sent) { sent += event() }
            }
            override fun routineEditor(input: String): String {
                // The core is slow: the change is still in line when Save is tapped.
                Thread.sleep(50)
                return editors.getJSONObject(asked++).toString()
            }
        }
        val vm = RoutineEditorViewModel(screens, RoutineEditing.Edit("p"))
        withTimeout(5000) { vm.state.first { it != null } }
        vm.change("Pages", "", EditorChanges.kind("chore"))
        val saved = kotlinx.coroutines.CompletableDeferred<Unit>()
        vm.save("Pages", "") { saved.complete(Unit) }
        awaitOnMain(saved)
        assertEquals("chore", synchronized(sent) { sent.single() }.getJSONObject("draft").getString("kind"))
    }

    @Test
    fun aRoutineThatsGoneHasNoEditor() = runBlocking {
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {}
            override fun routineEditor(input: String): String? = null
        }
        val vm = RoutineEditorViewModel(screens, RoutineEditing.Edit("gone"))
        withTimeout(5000) { vm.gone.first { it } }
        assertNull(vm.state.value)
    }

    @Test
    fun theCoresCallEndsQuietly() {
        // Saving toasts nothing: the editor closed when it was sent.
        assertNull(CheckinEnd.parse(sample.getJSONObject("call").toString()))
    }

    /** Waits for [done], running the main looper meanwhile (Save ends on the main thread, which this test holds). */
    private fun awaitOnMain(done: kotlinx.coroutines.CompletableDeferred<Unit>) {
        val until = System.currentTimeMillis() + 5000
        while (!done.isCompleted) {
            check(System.currentTimeMillis() < until) { "Save didn't end" }
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    /** [v] with its objects' keys in order, so JSON compares by value. */
    private fun canon(v: Any?): Any? = when (v) {
        is JSONObject -> v.keys().asSequence().sorted().associateWith { canon(v.get(it)) }
        is JSONArray -> List(v.length()) { canon(v.get(it)) }
        is Number -> v.toDouble()
        JSONObject.NULL -> null
        else -> v
    }
}
