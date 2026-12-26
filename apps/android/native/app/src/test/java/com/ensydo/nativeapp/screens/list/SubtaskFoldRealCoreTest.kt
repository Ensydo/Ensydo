package com.ensydo.nativeapp.screens.list

import android.app.Application
import android.os.Looper
import androidx.lifecycle.ViewModelStore
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.guide.Guide
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.tips.Tips
import com.ensydo.shared.Vault
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/**
 * Folded subtasks end to end on the real core (skipped without `-PrustLib`): the look's folded
 * tasks in the list's key, the core's model read whole and by windows, without the folded
 * parent's subtasks and with its `fold` (SubtaskRows.svelte).
 */
// @feature:tasks.subtask-fold
@RunWith(RobolectricTestRunner::class)
class SubtaskFoldRealCoreTest {
    private fun item(id: String, order: String, parent: String? = null) = RealCore.record(
        id,
        JSONObject().put("kind", "task").put("title", id).put("order", order).apply { parent?.let { put("parent", it) } },
        space = "home",
    )

    @Test
    fun aFoldedParentsSubtasksAreLeftOut() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val records = linkedMapOf(
            "home" to RealCore.record("home", JSONObject().put("name", "Home").put("order", "a0"), type = "list", space = "home"),
            "p" to item("p", "a0"),
            "k1" to item("k1", "a0", parent = "p"),
            "k2" to item("k2", "a1", parent = "p"),
            "q" to item("q", "a1"),
        )
        RealCore(records).use { core ->
            core.start()
            fun rows(look: ListLook, windowed: Boolean): List<Pair<String, Boolean?>> {
                val key = listKey("home", look)
                if (windowed) core.run(RealCore.screens("window").put("key", JSONObject(key)).put("from", 0).put("to", 60))
                core.run(RealCore.screens("show").put("key", JSONObject(key)))
                return ListModel.parse(JSONObject(core.screen(key))).parts.flatMap { it.rows }.map { it.task.id to it.fold }
            }
            for (windowed in listOf(false, true)) {
                assertEquals(listOf("p" to false, "k1" to null, "k2" to null, "q" to null), rows(ListLook(), windowed))
                assertEquals(listOf("p" to true, "q" to null), rows(ListLook(foldedSubtasks = listOf("p")), windowed))
            }
            // A subtask's card names its parent, which "Show in list" unfolds (ListViewModel.unfoldFor).
            val card = JSONObject().put("screen", "task").put("id", "k1")
            core.run(RealCore.screens("show").put("key", card))
            assertEquals("p", JSONObject(core.screen(card.toString())).optString("parent"))
        }
    }

    private val app: Application = ApplicationProvider.getApplicationContext()

    private fun until(what: String, done: () -> Boolean) {
        val end = System.currentTimeMillis() + 20_000
        while (!done()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    @After
    fun done() {
        Tips.detach()
        Guide.detach()
        shadowOf(Looper.getMainLooper()).idle()
        Vault.testKey = null
    }

    // A subtask added under a folded task unfolds it, so the new one shows (`actions.svelte.ts` `addSubtask`).
    @Test
    fun addingASubtaskUnfoldsItsParent() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        val store = ViewModelStore()
        val vm = AppViewModel(app).also { store.put("app", it) }
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.inboxId != null }
        PrefsListStore(app).setSubtasksFolded("p", true)
        PrefsListStore(app).setSubtasksFolded("x", true)
        vm.addSubtask("p", "Garage")
        until("p unfolded") { PrefsListStore(app).foldedSubtasks() == listOf("x") }
        store.clear()
    }
}
