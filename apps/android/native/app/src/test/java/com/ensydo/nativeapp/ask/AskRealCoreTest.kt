package com.ensydo.nativeapp.ask

import android.app.Application
import android.os.Looper
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import androidx.work.testing.WorkManagerTestInitHelper
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.nav.Route
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CopyOnWriteArrayList
import javax.crypto.spec.SecretKeySpec
import java.time.LocalDate
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** Ask through the app and the real core (`-PrustLib`, skipped without it) to a fake model server on this machine. */
@RunWith(RobolectricTestRunner::class)
class AskRealCoreTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private val store = ViewModelStore()
    private val asked = CopyOnWriteArrayList<String>()
    private val server = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val base = "http://127.0.0.1:${server.localPort}/v1"

    @Before
    fun setUp() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        WorkManagerTestInitHelper.initializeTestWorkManager(app)
        Thread {
            while (!server.isClosed) {
                val s = try { server.accept() } catch (_: Exception) { return@Thread }
                runCatching {
                    val input = s.getInputStream()
                    val head = StringBuilder()
                    while (!head.endsWith("\r\n\r\n")) head.append(input.read().also { check(it >= 0) }.toChar())
                    val length = Regex("content-length: (\\d+)", RegexOption.IGNORE_CASE).find(head)?.groupValues?.get(1)?.toInt() ?: 0
                    val request = head.toString() + String(input.readNBytes(length))
                    asked += request
                    val body = if (head.startsWith("GET")) """{"data":[{"id":"fake"}]}""" else answer(
                        when {
                            request.contains("Rename") -> CHANGE
                            request.contains("Plan the trip") -> PLAN
                            else -> STEPS
                        },
                    )
                    s.getOutputStream().write("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${body.toByteArray().size}\r\nconnection: close\r\n\r\n$body".toByteArray())
                }
                s.close()
            }
        }.apply { isDaemon = true }.start()
    }

    private fun answer(content: String): String = JSONObject().put(
        "choices",
        JSONArray().put(
            JSONObject().put("finish_reason", "stop")
                .put("message", JSONObject().put("role", "assistant").put("content", content)),
        ),
    ).toString()

    @After
    fun done() {
        server.close()
        store.clear()
        Tips.detach()
        Guide.detach()
        Ask.detach()
        shadowOf(Looper.getMainLooper()).idle()
        Vault.testKey = null
    }

    private fun until(what: String, done: () -> Boolean) {
        val end = System.currentTimeMillis() + 20_000
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never: $what (${Ask.status}, ${Ask.drafts}, ${asked.size} asked)" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    /**
     * Task [title], once the core's screens have it: its id. An add ends when the task is stored, a
     * moment before the core has read it back, and Ask knows only the tasks read (a later one is gone to it).
     */
    private fun added(vm: AppViewModel, title: String): String {
        val before = vm.addEnds.newest
        vm.addTask(title, inbox = true)
        until("$title stored") { vm.addEnds.newest != before }
        val id = vm.addEnds.newest!!
        val key = Route.Card(id).coreKey
        vm.screens.watch(key) {}.use {
            until("$title in the core's screens") {
                vm.screens.read(key)?.let { JSONObject(it).optJSONObject("row")?.optString("id") } == id
            }
        }
        return id
    }

    // @feature:ask.ask @feature:ask.make-tasks
    @Test
    fun aQuestionMakesTheTickedTasks() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = AppViewModel(app).also { store.put("app", it) }
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("ready") { vm.states.value.phase == Phase.Ready && vm.states.value.browse?.inbox != null }
        until("Ask's setup") { Ask.setup != null }
        Ask.pick(AskProvider.Ollama)
        Ask.address(base)
        Ask.form.model = "fake"
        Ask.save()
        until("saved") { Ask.setup?.choice != null }

        Ask.talk.draft = "Plan the trip"
        Ask.talk.send()
        val ex = Ask.talk.exchanges.single()
        until("the question") { ex.reply is AskReply.Asks }
        assertEquals("nothing before the yes", 0, asked.size)
        Ask.talk.agree(ex)
        until("the answer") { ex.reply is AskReply.Answer }
        val answer = (ex.reply as AskReply.Answer).answer
        assertEquals("Two tasks.", answer.text)
        assertEquals(listOf("Buy tickets", "Pack"), answer.make.map { it.title })

        Ask.talk.pick(ex, 1)
        Ask.talk.make(ex)
        until("made") { ex.made == setOf(1) }
        until("in Today") { vm.states.value.browse!!.smart.any { it.today == 1 } }
        // The next question goes with the tasks there are now: the ticked one, not the other.
        Ask.talk.draft = "And now?"
        Ask.talk.send()
        until("the second answer") { Ask.talk.exchanges.last().reply is AskReply.Answer }
        assertTrue(asked.last().contains("Pack"))
        assertFalse(asked.last().contains("Buy tickets"))
    }

    // @feature:ask.changes
    @Test
    fun tickedChangesAreWrittenAndUndone() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = AppViewModel(app).also { store.put("app", it) }
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("ready") { vm.states.value.phase == Phase.Ready && vm.states.value.browse?.inbox != null }
        until("Ask's setup") { Ask.setup != null }
        Ask.pick(AskProvider.Ollama)
        Ask.address(base)
        Ask.form.model = "fake"
        Ask.save()
        until("saved") { Ask.setup?.choice != null }
        added(vm, "Pack")

        Ask.talk.draft = "Rename it and do it today"
        Ask.talk.send()
        val ex = Ask.talk.exchanges.single()
        until("the question") { ex.reply is AskReply.Asks }
        Ask.talk.agree(ex)
        until("the changes") { ex.changes != null }
        val changes = ex.changes!!
        assertEquals(listOf("title", "start", "priority"), changes.tasks.single().fields.map { it.after.id })
        changes.pick(0, 0)
        fun today() = vm.states.value.browse!!.smart.any { it.today == 1 }
        assertFalse(today())
        Ask.talk.change(ex)
        until("changed") { changes.written == 1 }
        until("in Today") { today() }

        until("it can be undone") { Ask.talk.last != null }
        Ask.talk.startUndo()
        until("what it would put back") { Ask.talk.last?.changes?.tasks?.single()?.fields?.size == 2 }
        Ask.talk.undo()
        until("undone") { Ask.talk.undone == 1 }
        until("out of Today") { !today() }
        until("nothing more to undo") { Ask.talk.last == null }
    }

    // @feature:tasks.suggest-steps
    // @feature:ask.consent @feature:ask.sent-log
    @Test
    fun stepsGoOutOnlyAfterTheYesAndAreInWhatWasSent() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = AppViewModel(app).also { store.put("app", it) }
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("ready") { vm.states.value.phase == Phase.Ready && vm.states.value.browse?.inbox != null }
        until("Ask's setup") { Ask.setup != null }
        val task = added(vm, "Trip to Rome")

        // No model: the setup, nothing sent.
        Ask.suggest(task)
        until("the setup") { Ask.needsSetup }

        Ask.pick(AskProvider.Ollama)
        Ask.address(base)
        Ask.form.key = "fake-token"
        Ask.loadModels()
        until("the list") { Ask.models == listOf("fake") }
        Ask.save()
        until("saved") { Ask.status is AskStatus.Saved }
        assertTrue(Ask.keyKept)
        assertEquals(1, asked.size)
        assertFalse("the list needs no task", asked[0].contains("Rome"))

        Ask.suggest(task)
        until("the question") { Ask.drafts[task] is StepDraft.Asks }
        assertEquals("nothing before the yes", 1, asked.size)
        assertEquals("this", (Ask.drafts[task] as StepDraft.Asks).consent.home)
        Ask.agree(task)
        until("the steps") { Ask.drafts[task] is StepDraft.Steps }
        assertEquals(listOf("Find the passport", "Book the train today #trip"), (Ask.drafts[task] as StepDraft.Steps).steps)
        assertEquals(2, asked.size)
        assertTrue(asked[1].contains("Bearer fake-token"))
        assertTrue(asked[1].contains("Trip to Rome"))

        Ask.loadSent()
        until("what was sent") { Ask.sent?.size == 1 }
        Ask.open(Ask.sent!!.single())
        until("its text") { Ask.opened?.second != null }
        assertTrue(Ask.opened!!.second!!.contains("Trip to Rome"))
        assertFalse(Ask.opened!!.second!!.contains("fake-token"))

        // A step kept is a subtask word for word, its "today" and "#trip" too: the next request
        // names it so (the yes is kept: no question again).
        Ask.keep(task, 1).forEach { vm.keepStep(task, it) }
        until("the subtask") {
            assertFalse("asked again", Ask.drafts[task] is StepDraft.Asks)
            val answered = Ask.drafts[task] is StepDraft.Steps
            val there = answered && asked.last().contains("Book the train today #trip")
            if (answered && !there) {
                Ask.drop(task)
                Ask.suggest(task)
            }
            there
        }
        val requests = asked.size

        // Removing the model takes the yes and the key along.
        Ask.remove()
        until("removed") { Ask.setup?.choice == null }
        Ask.pick(AskProvider.Ollama)
        Ask.address(base)
        Ask.form.model = "fake"
        Ask.save()
        until("saved again") { Ask.setup?.choice != null }
        assertFalse(Ask.setup!!.key)
        Ask.drop(task)
        Ask.suggest(task)
        until("asked again") { Ask.drafts[task] is StepDraft.Asks }
        assertEquals(requests, asked.size)
    }

    private companion object {
        const val STEPS = """{"steps":["Find the passport","Book the train today #trip"]}"""
        val CHANGE = """{"answer":"","tasks":[],"make":[],"change":[{"task":"t1","title":"Pack the bag","start":"${LocalDate.now()}","deadline":null,"priority":"high","addTags":[],"removeTags":[],"list":null,"done":null}]}"""
        val PLAN = """{"answer":"Two tasks.","tasks":[],"make":[{"title":"Buy tickets","list":null,"date":null,"note":null},{"title":"Pack","list":null,"date":"${LocalDate.now()}","note":"Warm things"}]}"""
    }
}
