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
 * What the list widgets show and the lists to choose from, while the app's core is open: as
 * [GlanceWatch], for every place a widget is of ([WidgetPlaces]), one put on a place meanwhile too.
 * A list that isn't there is taken for deleted only once this phone has [synced] (or knew it):
 * right after a log-in it's still on its way.
 */
// @feature:capture.list-widget
class ListGlanceWatch(
    private val c: Context,
    private val screens: ScreenSource,
    private val unlocked: StateFlow<Session?>,
    private val synced: StateFlow<Boolean>,
    scope: CoroutineScope,
    private val work: Executor,
) : AutoCloseable {
    private val dirty = AtomicBoolean()
    private val choices = screens.watch(GlanceChoices.KEY) { changed() }

    /** By the places' keys; only on [work], and closed under its own lock. */
    private val watches = HashMap<String, AutoCloseable>()
    private var closed = false

    init {
        scope.launch { WidgetPlaces.changes.collect { changed() } }
        scope.launch { unlocked.collect { if (it != null) changed() } }
        scope.launch { synced.collect { if (it) changed() } }
    }

    private fun changed() {
        if (!dirty.compareAndSet(false, true)) return
        // (Refused: the app is closing.)
        runCatching {
            work.execute {
                dirty.set(false)
                keep()
            }
        }
    }

    private fun keep() {
        val places = WidgetPlaces.chosen(c)
        follow(places.mapTo(HashSet()) { it.key })
        val session = unlocked.value ?: return
        val read = HashMap<String, String>()
        screens.read(GlanceChoices.KEY)?.let { read[GlanceChoices.KEY] = it }
        for (p in places) screens.read(p.key)?.let { read[p.key] = it }
        // Another account's core since: its own change comes.
        if (unlocked.value?.userId != session.userId) return
        if (GlanceBook.saveLists(c, session.userId, read, whole = synced.value || session.local)) TodayWidget.update(c)
    }

    /** Watches [keys] and no others. */
    private fun follow(keys: Set<String>) = synchronized(watches) {
        if (closed) return@synchronized
        (watches.keys - keys).forEach { watches.remove(it)?.close() }
        for (k in keys) if (k !in watches) watches[k] = screens.watch(k) { changed() }
    }

    override fun close() {
        choices.close()
        synchronized(watches) {
            closed = true
            watches.values.forEach { it.close() }
            watches.clear()
        }
    }
}
