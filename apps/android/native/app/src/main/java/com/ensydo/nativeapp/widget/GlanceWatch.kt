package com.ensydo.nativeapp.widget

import android.content.Context
import com.ensydo.app.TodayWidget
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.core.Session
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * The Today widget's tasks, while the app's core is open: kept ([GlanceBook]) for the account
 * [unlocked] says they're of, and the widget drawn again. Its work is on [work], never on the
 * caller's thread.
 */
// @feature:capture.today-widget
class GlanceWatch(
    private val c: Context,
    private val screens: ScreenSource,
    private val unlocked: StateFlow<Session?>,
    scope: CoroutineScope,
    private val work: Executor,
) : AutoCloseable {
    private val dirty = AtomicBoolean()
    private val watch = screens.watch(GlanceModel.KEY) { changed() }

    init {
        // The screens start before the unlock, and what they said until then was of nobody yet:
        // the core tells of a model once, so it's read again now.
        scope.launch { unlocked.collect { if (it != null) changed() } }
    }

    private fun changed() {
        if (!dirty.compareAndSet(false, true)) return
        // (Refused: the app is closing.)
        runCatching {
            work.execute {
                dirty.set(false)
                val user = unlocked.value?.userId ?: return@execute
                val json = screens.read(GlanceModel.KEY) ?: return@execute
                // Another account's core since: its own change comes.
                if (unlocked.value?.userId != user) return@execute
                if (GlanceBook.save(c, user, json)) TodayWidget.update(c)
            }
        }
    }

    override fun close() = watch.close()
}
