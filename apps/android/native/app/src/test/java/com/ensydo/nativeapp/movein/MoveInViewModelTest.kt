package com.ensydo.nativeapp.movein

import android.app.Application
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.core.MoveGate
import java.io.File
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** The first start after the update, as its page asks for it (s0w7UGSM). */
// @feature:app.move-in
@RunWith(RobolectricTestRunner::class)
class MoveInViewModelTest {
    private val app: Application = ApplicationProvider.getApplicationContext()

    @Before
    fun oldApp() {
        MoveGate.forget()
        MoveGate.successor = { true }
        File(app.dataDir, "app_webview").mkdirs()
    }

    @After
    fun forget() {
        MoveGate.forget()
        MoveGate.successor = { false }
    }

    private fun waitFor(what: String, met: () -> Boolean) {
        val end = System.nanoTime() + 20_000_000_000
        while (!met()) {
            check(System.nanoTime() < end) { "never saw $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(5)
        }
    }

    /** The work in the background moved it meanwhile: the app opens, and what stayed behind is still said. */
    @Test
    fun aCopyAskedForAfterItMovedSaysWhatStayedBehind() {
        MoveGate.settle(app, 3, "u1")
        val vm = MoveInViewModel(app)
        waitFor("the end") { vm.ended.value != null }
        assertEquals(Moved.Done(3), vm.ended.value)
        vm.saveCopy()
        waitFor("the copy's end") { vm.copying.value == Copying.Failed }
        assertEquals(Moved.Done(3), vm.ended.value)
    }

    /** Cancelled while it reads: the page's ways on are back, and nothing of the copy stays. */
    @Test
    fun aCopyCanBeCancelledWhileItReads() {
        MoveGate.settle(app, 3, "u1")
        val vm = MoveInViewModel(app)
        waitFor("the end") { vm.ended.value != null }
        // Held here, it can't end by itself.
        check(Mover.one.tryLock())
        try {
            vm.saveCopy()
            assertEquals(Copying.Reading, vm.copying.value)
            vm.cancelCopy()
            waitFor("the cancelled copy's end") { vm.copying.value == null }
            assertNull(vm.copying.value)
        } finally {
            Mover.one.unlock()
        }
        vm.saveCopy()
        waitFor("the next one") { vm.copying.value == Copying.Failed }
    }
}
