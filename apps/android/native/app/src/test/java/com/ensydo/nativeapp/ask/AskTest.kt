package com.ensydo.nativeapp.ask

import com.ensydo.nativeapp.core.SyncNote
import com.ensydo.nativeapp.core.syncNote
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** What [Ask] makes of the core's notes, and what it sends: no core here (AskRealCoreTest has it). */
@RunWith(RobolectricTestRunner::class)
class AskTest {
    private val sent = mutableListOf<JSONObject>()

    @Before
    fun attach() {
        Ask.attach { sent += it(); true }
        said("""{"call":"askSetup","choice":null,"key":false}""")
        sent.clear()
    }

    @After
    fun detach() = Ask.detach()

    private fun said(call: String, failed: Boolean = false) = Ask.note(AskNote.parse(JSONObject(call), failed)!!)
    private fun names() = sent.map { it.getString("event") }
    private fun lastCall() = sent.last { it.has("call") }.getInt("call")

    private val picked = """{"call":"askSetup","choice":{"provider":"ollama","base":"http://127.0.0.1:1/v1","model":"m"},"key":true}"""
    private val asks = """{"outcome":"needsConsent","provider":"ollama","base":"http://127.0.0.1:1/v1","host":"127.0.0.1:1","home":"this","shared":[{"id":"l1","name":"Trip"}]}"""

    // @feature:ask.model-settings
    @Test
    fun theCoresNotesReachAskAlsoWhenItsStoreFailed() {
        val note = syncNote(JSONObject("""{"op":"done","ok":false,"error":"store","call":{"call":"ask","asked":3,"outcome":null}}"""))
        assertEquals(AskNote.Ended(3, null), (note as SyncNote.Ask).note)
        assertNull(AskNote.parse(JSONObject("""{"call":"lists"}"""), false))
    }

    // @feature:ask.model-settings
    @Test
    fun aTypedKeyIsForgottenOnceSavedAndStaysOutOfEveryText() {
        Ask.pick(AskProvider.Anthropic)
        Ask.form.key = " secret-key "
        Ask.save()
        val e = sent.single()
        assertEquals("choose", e.getString("event"))
        assertEquals("secret-key", e.getJSONObject("key").getString("value"))
        said("""{"call":"askSetup","choice":{"provider":"anthropic","base":"https://api.anthropic.com","model":"claude-opus-5-5"},"key":true}""")
        assertEquals("", Ask.form.key)
        assertTrue(Ask.keyKept)
        assertEquals(AskStatus.Saved("Anthropic"), Ask.status)
        assertFalse(Ask.setup.toString().contains("secret"))
        // Nothing typed: the one that's kept.
        Ask.save()
        assertEquals("kept", sent.last().getJSONObject("key").getString("kind"))
    }

    // @feature:ask.model-settings
    @Test
    fun aKeyIsOnlyKeptForThePlaceItWasSavedFor() {
        // As at a start: the first word on what's set up fills the form.
        Ask.detach()
        Ask.attach { sent += it(); true }
        said(picked)
        assertTrue(Ask.keyKept)
        Ask.address("http://127.0.0.1:2/v1")
        assertFalse(Ask.keyKept)
        Ask.pick(AskProvider.Mistral)
        assertFalse(Ask.keyKept)
        // Back: what's saved for it, not its defaults.
        Ask.pick(AskProvider.Ollama)
        assertEquals("http://127.0.0.1:1/v1", Ask.form.base)
        assertEquals("m", Ask.form.model)
        assertTrue(Ask.keyKept)
    }

    // @feature:ask.model-settings
    @Test
    fun aRefusedOrFailedSaveKeepsWhatWasTyped() {
        Ask.pick(AskProvider.Other)
        Ask.address("ftp://x")
        Ask.form.model = "m"
        Ask.form.key = "k"
        Ask.save()
        said("""{"call":"askSetup","choice":null,"key":false,"problem":"address"}""")
        assertEquals(AskStatus.Wrong(AskProblem.Address), Ask.status)
        assertEquals("k", Ask.form.key)
        Ask.save()
        said("""{"call":"askSetup","choice":null,"key":false}""", failed = true)
        assertEquals(AskStatus.Failed(null), Ask.status)
        assertEquals("ftp://x", Ask.form.base)
    }

    // @feature:ask.model-settings
    @Test
    fun theListPicksAModelItHasAndAnotherAddressDropsIt() {
        Ask.pick(AskProvider.Ollama)
        Ask.loadModels()
        assertEquals(AskStatus.Busy, Ask.status)
        val call = lastCall()
        said("""{"call":"ask","asked":$call,"outcome":{"outcome":"models","models":["a","b"]}}""")
        assertEquals("a", Ask.form.model)
        assertNull(Ask.status)
        Ask.loadModels()
        val late = lastCall()
        Ask.address("http://other:1/v1")
        assertEquals("stop", sent.last().getString("event"))
        // The last place's answer comes too late.
        said("""{"call":"ask","asked":$late,"outcome":{"outcome":"models","models":["c"]}}""")
        assertEquals(emptyList<String>(), Ask.models)
    }

    // @feature:tasks.suggest-steps
    @Test
    fun stepsAskFirstAndGoOutOnlyAfterTheYes() {
        Ask.suggest("t")
        Ask.suggest("t") // Once at a time.
        assertEquals(listOf("steps"), names())
        said("""{"call":"ask","asked":${lastCall()},"outcome":$asks}""")
        Ask.agree("t")
        assertEquals(listOf("steps", "agree", "steps"), names())
        assertEquals("""["l1"]""", sent[1].getJSONArray("shared").toString())
        said("""{"call":"askSetup","choice":null,"key":false}""")
        said("""{"call":"ask","asked":${lastCall()},"outcome":{"outcome":"steps","steps":["a","b","c"]}}""")
        assertEquals(listOf("b"), Ask.keep("t", 1))
        assertEquals(StepDraft.Steps(listOf("a", "c")), Ask.drafts["t"])
        Ask.drop("t", 0)
        assertEquals(listOf("c"), Ask.keep("t"))
        assertNull(Ask.drafts["t"])
        assertEquals(emptyList<String>(), Ask.keep("t"))
    }

    // @feature:tasks.suggest-steps
    @Test
    fun aNoOrAStopSendsNothingMoreAndALateAnswerIsDropped() {
        Ask.suggest("t")
        said("""{"call":"ask","asked":${lastCall()},"outcome":$asks}""")
        Ask.drop("t")
        assertEquals(listOf("steps"), names())
        Ask.suggest("t")
        val call = lastCall()
        Ask.drop("t")
        assertEquals("stop", names().last())
        said("""{"call":"ask","asked":$call,"outcome":{"outcome":"steps","steps":["a"]}}""")
        assertNull(Ask.drafts["t"])
    }

    // @feature:tasks.suggest-steps
    @Test
    fun withNoModelTheSetupShowsAndAFailureSaysWhy() {
        Ask.suggest("t")
        said("""{"call":"ask","asked":${lastCall()},"outcome":{"outcome":"noModel"}}""")
        assertTrue(Ask.needsSetup)
        assertNull(Ask.drafts["t"])
        Ask.suggest("t")
        said("""{"call":"ask","asked":${lastCall()},"outcome":{"outcome":"failed","kind":"rate","message":null}}""")
        assertEquals(StepDraft.Failed(AskFailure("rate", null)), Ask.drafts["t"])
    }

    // @feature:ask.sent-log
    @Test
    fun nothingOfTheAccountStaysAfterItsCoreClosed() {
        said(picked)
        Ask.form.key = "k"
        Ask.suggest("t")
        val call = lastCall()
        said("""{"call":"askSent","entries":[{"slot":0,"at":5,"provider":"ollama","base":"http://127.0.0.1:1/v1","model":"m"}]}""")
        Ask.open(Ask.sent!!.single())
        said("""{"call":"askRequest","slot":0,"at":5,"prompt":{"system":"s","user":"u"}}""")
        assertEquals("s\n\nu", Ask.opened!!.second)
        Ask.detach()
        assertNull(Ask.setup)
        assertNull(Ask.sent)
        assertNull(Ask.opened)
        assertNull(Ask.form.provider)
        assertEquals("", Ask.form.key)
        said("""{"call":"ask","asked":$call,"outcome":{"outcome":"steps","steps":["a"]}}""")
        assertTrue(Ask.drafts.isEmpty())
    }

    /** The core makes an event on its own thread, later: by then the form may be another place's, with its key. */
    // @feature:ask.model-settings
    @Test
    fun whatIsSentIsWhatTheFormHeldAtTheTap() {
        val later = mutableListOf<() -> JSONObject>()
        Ask.attach { later += it; true }
        later.clear()
        for (go in listOf(Ask::loadModels, Ask::save)) {
            Ask.pick(AskProvider.Anthropic)
            Ask.form.key = "key-a"
            go()
            val event = later.last()
            Ask.pick(AskProvider.Mistral)
            Ask.form.key = "key-m"
            Ask.form.model = "other"
            val e = event()
            val place = e.optJSONObject("choice") ?: e
            assertEquals("anthropic", place.getString("provider"))
            assertEquals("https://api.anthropic.com", place.getString("base"))
            assertEquals("key-a", e.getJSONObject("key").getString("value"))
            if (place.has("model")) assertEquals("claude-opus-5-5", place.getString("model"))
        }
    }

    // @feature:ask.model-settings
    @Test
    fun leavingTheSettingsForgetsWhatWasNotSaved() {
        Ask.detach()
        Ask.attach { sent += it(); true }
        said(picked)
        Ask.pick(AskProvider.Mistral)
        Ask.form.key = "k"
        Ask.loadModels()
        Ask.leaveSettings()
        assertEquals("stop", sent.last().getString("event"))
        assertEquals("", Ask.form.key)
        assertEquals(AskProvider.Ollama, Ask.form.provider)
        assertNull(Ask.status)
    }

    // @feature:ask.sent-log
    @Test
    fun aListThatCannotBeReadIsSaidUntilItIsCleared() {
        said("""{"call":"askSent","entries":[]}""", failed = true)
        assertTrue(Ask.sentFailed)
        assertNull(Ask.sent)
        Ask.clearSent()
        said("""{"call":"askSent","entries":[]}""")
        assertFalse(Ask.sentFailed)
        assertEquals(emptyList<AskEntry>(), Ask.sent)
    }

    // @feature:tasks.suggest-steps
    @Test
    fun stepsAreOfferedOnlyForOpenTasksThatTakeSubtasks() {
        assertTrue(offersSteps(subtasks = true, done = false))
        assertFalse(offersSteps(subtasks = true, done = true))
        assertFalse(offersSteps(subtasks = false, done = false))
    }
}
