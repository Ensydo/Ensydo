package com.ensydo.nativeapp.screens

import com.ensydo.nativeapp.core.ScreenSource
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's own states (loading, missing) aren't a model that failed to parse. */
@RunWith(RobolectricTestRunner::class)
class ScreenViewModelTest {
    private class Fake(@Volatile var model: String?) : ScreenSource {
        var onChange: () -> Unit = {}

        override fun watch(key: String, onChange: () -> Unit): AutoCloseable {
            this.onChange = onChange
            onChange()
            return AutoCloseable {}
        }

        override fun read(key: String) = model

        override fun send(event: () -> JSONObject) = Unit
    }

    private class TitleViewModel(screens: ScreenSource) : ScreenViewModel<String>(screens, """{"screen":"x"}""") {
        override fun parse(json: JSONObject): String = json.getString("title")
    }

    private fun TitleViewModel.next(want: (ScreenState<String>) -> Boolean) =
        runBlocking { withTimeout(5_000) { state.first(want) } }

    @Test
    fun theCoresLoadingAndMissingAreTheirOwnStates() {
        val source = Fake("""{"screen":"loading"}""")
        val vm = TitleViewModel(source)
        assertEquals(ScreenState.Loading, vm.next { it == ScreenState.Loading })
        source.model = """{"title":"Today"}"""
        source.onChange()
        assertEquals(ScreenState.Ready("Today"), vm.next { it is ScreenState.Ready })
        source.model = """{"screen":"missing"}"""
        source.onChange()
        assertEquals(ScreenState.Missing, vm.next { it != ScreenState.Ready("Today") })
        // The core closed: nothing to read, so not the last model either.
        source.model = null
        source.onChange()
        assertEquals(ScreenState.Loading, vm.next { it != ScreenState.Missing })
    }
}
