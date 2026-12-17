package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.screens.RealCore
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The marks the real core gives a new task's title, as [QuickMark] reads them. */
@RunWith(RobolectricTestRunner::class)
class QuickMarksRealCoreTest {
    private fun marks(core: RealCore, text: String, kept: List<String> = emptyList()) = QuickMark.parse(
        core.quickAdd(JSONObject().put("text", text).put("ignored", JSONArray(kept)).put("now", RealCore.NOON).put("note", false).toString()),
    )

    // @feature:tasks.quick-add-parsing
    // @feature:tasks.quick-add-keep-text
    @Test
    fun theDateWordsAreMarkedUnlessKeptAsText() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        RealCore(emptyMap()).use { core ->
            core.start()
            assertEquals(listOf(QuickMark(6, 12, deadline = false)), marks(core, "lunch friday"))
            assertEquals(listOf(QuickMark(6, 16, deadline = true)), marks(core, "lunch {tomorrow}"))
            assertEquals(emptyList<QuickMark>(), marks(core, "lunch friday", listOf("friday")))
        }
    }
}
