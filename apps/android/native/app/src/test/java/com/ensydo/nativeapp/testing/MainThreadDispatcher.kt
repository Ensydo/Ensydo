// (TestDispatcher's constructor is internal; the rule takes no other kind of dispatcher.)
@file:Suppress("INVISIBLE_MEMBER", "INVISIBLE_REFERENCE")

package com.ensydo.nativeapp.testing

import android.os.Handler
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.junit4.createComposeRule
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.test.TestCoroutineScheduler
import kotlinx.coroutines.test.TestDispatcher
import kotlin.coroutines.CoroutineContext

/** [createComposeRule], its coroutines on the main thread as in the app ([MainThreadDispatcher]). */
@OptIn(ExperimentalTestApi::class)
fun composeRule() = createComposeRule(MainThreadDispatcher())

/** [createAndroidComposeRule] in the same way. */
@OptIn(ExperimentalTestApi::class)
inline fun <reified A : ComponentActivity> androidComposeRule() = createAndroidComposeRule<A>(MainThreadDispatcher())

/**
 * Compose's coroutines in a test, kept on the main thread as they are in the app: at once there,
 * and from any other thread through the main looper.
 *
 * The rule's own (UnconfinedTestDispatcher) runs them on whichever thread wakes them. So a view
 * model that set a flow on Dispatchers.Default wrote Compose's state there too, beside the main
 * thread composing: a change to a state the composition was just reading for the first time was told
 * to nobody, and the screen kept the old value (q5Z4lEGq); or that thread drew the screen itself
 * (CalledFromWrongThreadException).
 */
@OptIn(ExperimentalCoroutinesApi::class)
class MainThreadDispatcher : TestDispatcher() {
    override val scheduler = TestCoroutineScheduler()
    private val main = Handler(Looper.getMainLooper())

    // Always: the rule asks only as a coroutine starts, not again as another thread wakes it.
    override fun isDispatchNeeded(context: CoroutineContext) = true

    override fun dispatch(context: CoroutineContext, block: Runnable) {
        if (Looper.myLooper() == Looper.getMainLooper()) block.run() else main.post(block)
    }
}
