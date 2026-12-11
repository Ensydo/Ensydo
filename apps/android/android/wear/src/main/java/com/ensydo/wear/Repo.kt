package com.ensydo.wear

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * The watch's state: the phone's last view (kept, so the watch shows it while the phone is away),
 * the ticks still in their undo window, and the outbox. Screens and the tile read [state]; every
 * change goes through here.
 */
object Repo {
    const val PREFS = "ensydo-wear"
    private const val VIEW = "view"
    /** How long a tick can be undone before it goes into the outbox: the phone app's UNDO_MS */
    const val UNDO_MS = 6000L

    data class State(
        /** Nothing came from the phone yet */
        val empty: Boolean,
        val view: PhoneView,
        /** Today without what was ticked here */
        val today: List<PhoneView.Task>,
        val upcoming: List<PhoneView.Task>,
        /** null: the phone app is older than the watch's Inbox page */
        val inbox: List<PhoneView.Task>?,
        /** Actions the phone hasn't taken yet */
        val waiting: Int,
        /** The newest tick still in its undo window, which Undo brings back */
        val undo: PhoneView.Task? = null,
        /** When its window ends ([now]'s clock), for Undo's ring */
        val undoUntil: Long = 0,
    )

    private class Pending(val task: PhoneView.Task, val until: Long)

    private val flow = MutableStateFlow(State(true, PhoneView.NONE, emptyList(), emptyList(), null, 0))
    val state: StateFlow<State> get() = flow

    /** Ticks in their undo window, oldest first: hidden at once, in the outbox only after it. */
    private val pending = mutableListOf<Pending>()

    /**
     * Ticks the phone took since its last view ("id|occ"): hidden until a newer view, which leaves
     * them out, comes (else they'd show again for that moment).
     */
    private val taken = mutableSetOf<String>()

    /** Sends the outbox (Phone.flush); tests put their own. */
    var send: (Context) -> Unit = { Phone.flush(it) }
    /** After a change the tile shows (TodayTile); tests put their own. */
    var changed: (Context) -> Unit = { TodayTile.update(it) }
    /** Monotonic, as the Handler's delays (and Robolectric's clock in tests) */
    fun now(): Long = SystemClock.uptimeMillis()
    /** Runs `then` after `ms` on the main thread (tests advance Robolectric's looper) */
    private fun later(ms: Long, then: () -> Unit) {
        Handler(Looper.getMainLooper()).postDelayed(then, ms)
    }

    /** The app is on screen (MainActivity's onStart to onStop): only then can a tick be undone */
    private var shown = false

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun key(t: PhoneView.Task) = "${t.id}|${t.occ}"

    @Synchronized
    fun load(c: Context): State {
        val json = prefs(c).getString(VIEW, null)
        val view = PhoneView.parse(json)
        val out = Outbox.all(c)
        val ticked = Outbox.ticked(out) + pending.map { key(it.task) } + taken
        val open = { t: PhoneView.Task -> key(t) !in ticked }
        val v = view ?: PhoneView.NONE
        return State(
            empty = view == null,
            view = v,
            today = v.today.filter(open),
            upcoming = v.upcoming.filter(open),
            inbox = v.inbox?.filter(open),
            waiting = out.size,
            undo = pending.lastOrNull()?.task,
            undoUntil = pending.lastOrNull()?.until ?: 0,
        ).also { flow.value = it }
    }

    /** A new view from the phone. */
    fun onView(c: Context, json: String) {
        if (PhoneView.parse(json) == null) return
        synchronized(this) { taken.clear() }
        prefs(c).edit().putString(VIEW, json).commit()
        load(c)
        changed(c)
    }

    /** A new task, into the Inbox; `start` the page's date (Page.start). */
    fun add(c: Context, title: String, list: String?, start: String? = null) {
        val t = title.trim()
        if (t.isEmpty()) return
        Outbox.add(c, t, list, start)
        load(c)
        changed(c)
        send(c)
    }

    /**
     * Ticked: gone from the lists at once, and Undo can bring it back for [UNDO_MS]; only then
     * does it go to the phone (the phone app's undo works the same way).
     */
    fun tick(c: Context, task: PhoneView.Task) {
        val app = c.applicationContext
        val undoable = synchronized(this) {
            if (pending.any { key(it.task) == key(task) }) return
            // Ticked as the app was left (the row's moment): nobody can undo it, and a process
            // in the background may not live to the window's end. Straight to the phone.
            if (shown) pending += Pending(task, now() + UNDO_MS) else Outbox.done(app, task.id, task.occ)
            shown
        }
        load(app)
        changed(app)
        if (undoable) later(UNDO_MS) { settle(app) } else send(app)
    }

    /** MainActivity's onStart (true) and onStop (false, which sends the ticks at once) */
    fun shown(c: Context, on: Boolean) {
        synchronized(this) { shown = on }
        if (!on) settle(c, all = true)
    }

    /** Undo: the newest tick still in its window comes back. */
    fun undo(c: Context): PhoneView.Task? {
        val t = synchronized(this) { pending.removeLastOrNull()?.task } ?: return null
        load(c)
        changed(c)
        return t
    }

    /**
     * The ticks whose window is over go into the outbox and to the phone; `all`: every one now
     * (the app is left, so nobody can undo them any more).
     */
    fun settle(c: Context, all: Boolean = false) {
        val due = synchronized(this) {
            val t = now()
            val due = pending.filter { all || it.until <= t }
            pending.removeAll(due)
            // In the same lock: a load() between the two would show the task again for a moment.
            for (p in due) Outbox.done(c, p.task.id, p.task.occ)
            due
        }
        if (due.isEmpty()) return
        load(c)
        changed(c)
        send(c)
    }

    /** The phone took these from the outbox. */
    fun sent(c: Context, qids: Set<String>) {
        synchronized(this) {
            taken += Outbox.ticked(Outbox.all(c).filter { it.qid in qids })
            Outbox.remove(c, qids)
        }
        load(c)
    }

    /** Tests and the debug build's TestHooks: no ticks left over */
    @Synchronized
    internal fun reset(shown: Boolean = true) {
        pending.clear()
        taken.clear()
        this.shown = shown
    }
}
