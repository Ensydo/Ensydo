package com.ensydo.nativeapp.screens.routines

import com.ensydo.nativeapp.core.ScreenSource
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * A routine's Share sheet on the core's own JSON (src/test/resources/routine-share.json, written by
 * crates/ensydo-core/tests/routine.rs): what it offers and says, the event Share sends, and what
 * its end shows.
 */
// @feature:habits.share @feature:share.routines
@RunWith(RobolectricTestRunner::class)
class RoutineShareTest {
    private val sample = JSONObject(javaClass.getResource("/routine-share.json")!!.readText())
    private fun sheet(i: Int) = RoutineShareModel.parse(sample.getJSONArray("sheets").getJSONObject(i))

    @Test
    fun readsTheSheetAsTheCoreGivesIt() {
        val first = sheet(0)
        assertEquals(listOf("sam", "kim"), first.people.map { it.id })
        assertEquals(emptyList<SharePick>(), first.picks)
        assertEquals(ShareWay.People, first.opens)
        // What ticking Sam puts in, the core's.
        assertEquals(SharePick(id = "sam"), first.people[0].pick)
        assertEquals(ShareAction.Share, first.action)
        assertFalse(first.canShare)
        assertFalse(first.inList)

        val picked = sheet(1)
        assertEquals(ShareAction.ShareWith(3, null), picked.action)
        assertTrue(picked.canShare && picked.inList)
        assertEquals("each", picked.mode)
        val address = picked.people[2]
        assertTrue(address.byEmail)
        assertEquals("new@example.com", address.name)
        assertEquals("N", address.avatar.letters)
        assertEquals(SharePick(email = "new@example.com"), address.pick)
        assertEquals(SharePick(id = "kim", watches = true), picked.people[1].pick)
        assertEquals(listOf("new@example.com"), picked.byEmail)
        // In one of the user's lists: it opens In a list.
        assertEquals(ShareWay.List, sheet(2).opens)
        // The core's picks, which a change starts from, are the ones Share sends.
        val event = sample.getJSONArray("events").getJSONObject(0).getJSONArray("picks")
        assertEquals(event.toString(), org.json.JSONArray(picked.picks.map { it.json() }).toString())
    }

    @Test
    fun theSheetsKeyCarriesThePicksAndMode() {
        assertEquals("""{"screen":"routineShare","id":"h"}""", RoutineShareViewModel.key("h", null, null))
        assertEquals(
            """{"screen":"routineShare","id":"h","picks":[{"id":"sam"},{"id":"kim","watches":true},{"email":"new@example.com"}],"mode":"each"}""",
            RoutineShareViewModel.key("h", sheet(1).picks, "each"),
        )
    }

    @Test
    fun shareSendsTheCoresEvent() {
        val sent = mutableListOf<JSONObject>()
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {
                sent += event()
            }
        }
        val s = sheet(1)
        screens.shareRoutine(s.id, s.picks, s.mode, widen = false, local = false)
        val got = sent.single()
        assertTrue(got.getLong("now") > 0)
        assertFalse(got.getBoolean("local"))
        // The app's language, for an invitation by email.
        assertEquals("en", got.getString("locale"))
        val want = sample.getJSONArray("events").getJSONObject(0)
        for (k in listOf("now", "local", "locale")) {
            got.remove(k)
            want.remove(k)
        }
        assertEquals(want.toString(), got.toString())
    }

    @Test
    fun sharedSaysWhatTheCoreToastsAndAsks() {
        val call = sample.getJSONArray("calls").getJSONObject(0)
        val end = ShareEnd.parse(call.toString())!!
        assertEquals("h", end.id)
        assertEquals(call.getString("moved"), end.moved)
        assertEquals(ShareToast.Invited(listOf("sam", "kim", "new@example.com"), "Read"), end.toast)
        assertEquals(emptyList<ShareAsk>(), end.asks)
        // Its check-in toast has nothing to say: the routine's own Share does.
        assertNull(CheckinEnd.parse(sample.getJSONArray("calls").getJSONObject(0).toString()))
        // A refused Share: a failed write's, not Share's.
        assertNull(ShareEnd.parse(sample.getJSONArray("calls").getJSONObject(0).put("error", "no account").toString()))
    }

    @Test
    fun theNoteIsTheCores() {
        val picked = RoutineShareModel.parse(sample.getJSONArray("sheets").getJSONObject(1))
        assertEquals(listOf(NotePart.Sees(listOf("sam", "new@example.com")), NotePart.Yours), picked.note)
        assertEquals(listOf(NotePart.Watch(listOf("kim"), "Read")), picked.watchNote)
        assertEquals(emptyList<NotePart>(), RoutineShareModel.parse(sample.getJSONArray("sheets").getJSONObject(0)).note)
    }

    @Test
    fun aChangedKeyIsAskedAboutAndAnsweredThroughTheCore() {
        val end = ShareEnd.parse(sample.getJSONArray("calls").getJSONObject(1).toString())!!
        assertNull(end.toast)
        val ask = end.asks.single() as ShareAsk.KeyChanged
        val list = sample.getJSONArray("calls").getJSONObject(1).getString("list")
        assertEquals(list, ask.list)
        assertEquals(listOf("Pages", "sam@example.com", "sam"), listOf(ask.listName, ask.email, ask.name))
        assertFalse(ask.watches)

        val sent = mutableListOf<JSONObject>()
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {
                sent += event()
            }
        }
        // The yes sends the ask back as the core gave it.
        screens.answer(ask)
        val got = sent.single()
        val want = sample.getJSONArray("events").getJSONObject(1)
        for (k in listOf("now", "locale")) {
            got.remove(k)
            want.remove(k)
        }
        assertEquals(want.toString(), got.toString())

        // How it went, as the core words it: invited, no new ask.
        val answered = ShareEnd.parse(sample.getJSONArray("calls").getJSONObject(2).toString())!!
        assertNull(answered.id)
        assertEquals(ShareToast.Invited(listOf("sam"), "Pages"), answered.toast)
        assertEquals(emptyList<ShareAsk>(), answered.asks)
        assertNull(ShareEnd.parse("""{"effect":"sharing","op":"done","call":{"call":"members","list":"$list"},"result":{"outcome":"left"}}"""))
    }

    @Test
    fun theViewModelKeepsShareAsksAndAnswersThemInOrder() {
        val ended = kotlinx.coroutines.flow.MutableSharedFlow<String>(extraBufferCapacity = 4)
        val sent = mutableListOf<JSONObject>()
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {
                sent += event()
            }
            override val checkins = ended
        }
        val vm = RoutineLayerViewModel(screens)
        val asked = sample.getJSONArray("calls").getJSONObject(1).toString()
        awaitOnMain { ended.subscriptionCount.value > 0 }
        ended.tryEmit(asked)
        ended.tryEmit(asked)
        awaitOnMain { vm.asks.value.size == 2 }
        val ask = vm.asks.value.first()
        // No: the next one shows, nothing sent. Yes: the core's answer event.
        vm.answer(ask, yes = false)
        assertEquals(1, vm.asks.value.size)
        vm.answer(ask, yes = true)
        assertTrue(vm.asks.value.isEmpty())
        assertEquals("answer", sent.single().getString("event"))
        // The sheet's draft is the view model's: the same routine opens as it was, another afresh.
        vm.openShare("h")
        vm.editShare { it.copy(way = ShareWay.List) }
        vm.openShare("h")
        assertEquals(ShareWay.List, vm.draft.value?.way)
        vm.openShare("p")
        assertNull(vm.draft.value?.way)
        vm.closeShare()
        assertNull(vm.draft.value)
    }

    // Every page with routines has a layer, and those under the top page live on: an ask is queued
    // once for all of them, and answered once.
    // @feature:habits.share @feature:habits.in-list
    @Test
    fun two_layers_dont_both_queue_an_ask_or_answer_it_twice() {
        val ended = kotlinx.coroutines.flow.MutableSharedFlow<String>(extraBufferCapacity = 4)
        val sent = mutableListOf<JSONObject>()
        val screens = object : ScreenSource {
            override fun watch(key: String, onChange: () -> Unit) = AutoCloseable {}
            override fun read(key: String): String? = null
            override fun send(event: () -> JSONObject) {
                sent += event()
            }
            override val checkins = ended
        }
        val scope = kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.SupervisorJob() + kotlinx.coroutines.Dispatchers.Main)
        try {
            val asks = ShareAsks(screens, scope)
            val routines = RoutineLayerViewModel(screens, asks)
            val list = RoutineLayerViewModel(screens, asks)
            awaitOnMain { ended.subscriptionCount.value > 0 }
            assertEquals(1, ended.subscriptionCount.value)
            ended.tryEmit(sample.getJSONArray("calls").getJSONObject(1).toString())
            awaitOnMain { routines.asks.value.isNotEmpty() }
            assertEquals(1, routines.asks.value.size)
            assertEquals(routines.asks.value, list.asks.value)
            // Yes on one page; the page under it shows no dialog for it, and a second Yes sends nothing.
            val ask = list.asks.value.single()
            list.answer(ask, yes = true)
            routines.answer(ask, yes = true)
            assertTrue(routines.asks.value.isEmpty())
            assertEquals(1, sent.count { it.getString("event") == "answer" })
        } finally {
            scope.coroutineContext[kotlinx.coroutines.Job]?.cancel()
        }
    }

    /** Runs the main looper until [done] (the view model collects on it). */
    private fun awaitOnMain(done: () -> Boolean) {
        val until = System.currentTimeMillis() + 5000
        while (!done()) {
            check(System.currentTimeMillis() < until) { "never happened" }
            org.robolectric.Shadows.shadowOf(android.os.Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }
}
