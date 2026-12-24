package com.ensydo.nativeapp.testing

import android.os.Looper
import androidx.compose.runtime.LaunchedEffect
import com.ensydo.nativeapp.notes.NotesComposeTest
import kotlinx.coroutines.flow.MutableStateFlow
import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

class MainThreadDispatcherTest : NotesComposeTest() {
    @Test
    fun a_flow_set_on_another_thread_is_heard_of_on_the_main_one() {
        val flow = MutableStateFlow(0)
        val heard = CopyOnWriteArrayList<Pair<Int, Boolean>>()
        rule.setContent {
            LaunchedEffect(Unit) { flow.collect { heard += it to (Looper.myLooper() == Looper.getMainLooper()) } }
        }
        await { heard.size == 1 }
        thread { flow.value = 1 }.join()
        await { heard.size == 2 }
        assertEquals(listOf(0 to true, 1 to true), heard)
    }
}
