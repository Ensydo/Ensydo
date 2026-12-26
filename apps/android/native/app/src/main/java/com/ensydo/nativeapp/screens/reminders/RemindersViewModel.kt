package com.ensydo.nativeapp.screens.reminders

import android.content.Context
import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.ScreenState
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** The kinds the Reminders tool shows on this device (the web's `ensydo:reminders-kinds`). */
interface RemindersStore {
    fun kinds(): Set<ReminderKind>

    fun save(kinds: Set<ReminderKind>)

    /** Keeps nothing (a test, a preview). */
    object None : RemindersStore {
        override fun kinds() = emptySet<ReminderKind>()

        override fun save(kinds: Set<ReminderKind>) = Unit
    }

    companion object {
        /** The app's SharedPreferences. */
        fun prefs(context: Context): RemindersStore = object : RemindersStore {
            private val prefs by lazy { context.getSharedPreferences("reminders-page", Context.MODE_PRIVATE) }

            override fun kinds() = prefs.getStringSet(KEY, null).orEmpty().mapNotNull(ReminderKind::of).toSet()

            override fun save(kinds: Set<ReminderKind>) {
                prefs.edit().putStringSet(KEY, kinds.map { it.wire }.toSet()).apply()
            }
        }

        private const val KEY = "kinds"
    }
}

/**
 * The Reminders tool over the core's `reminders` screen. The kinds chosen in the filter are kept
 * on the device ([RemindersStore], off the main thread) and travel in the screen's key, as a
 * list's look does: a new choice is a new key, so the old one is hidden and the new one shown
 * while [state] keeps the last model until the core's next arrives. The core picks the rows, their
 * lines and days; this parses them off the main thread.
 *
 * Opening the page sends the core a `tick`, so what came due while it was away moves to Missed,
 * and so does the moment the model names ([RemindersModel.nextChangeAt]).
 */
class RemindersViewModel(
    private val screens: ScreenSource,
    private val store: RemindersStore = RemindersStore.None,
) : ViewModel() {
    private val kinds = MutableStateFlow<Set<ReminderKind>?>(null)
    private val _state = MutableStateFlow<ScreenState<RemindersModel>>(ScreenState.Loading)
    val state: StateFlow<ScreenState<RemindersModel>> = _state.asStateFlow()

    /** A kind's chip: on, or off again (`toggleKind`). */
    // @feature:reminders.page
    fun toggle(kind: ReminderKind) {
        val now = kinds.value ?: return
        val next = if (kind in now) now - kind else now + kind
        kinds.value = next
        viewModelScope.launch(Dispatchers.IO) { store.save(next) }
    }

    /** Missed ones marked seen (`markReminderSeen`, the page passes those not seen yet): their dots go on every device. */
    // @feature:reminders.missed
    fun seen(missed: List<MissedReminder>) = sendSeen(screens, missed)

    /** The box: a task done (its occurrence), a routine checked in for its day, as a notification's Done. */
    fun done(r: ReminderRow) = sendDone(screens, r)

    /** Snoozed for a short while, as a notification's Snooze. */
    fun snooze(r: ReminderRow) = sendSnooze(screens, r)

    private fun tick() {
        val now = System.currentTimeMillis()
        screens.send { JSONObject().put("feature", "screens").put("event", "tick").put("now", now) }
    }

    init {
        tick()
        viewModelScope.launch(Dispatchers.IO) { kinds.value = store.kinds() }
        viewModelScope.launch(Dispatchers.Default) {
            kinds.filterNotNull().distinctUntilChanged().collectLatest { follow(remindersKey(it)) }
        }
        viewModelScope.launch {
            state.map { (it as? ScreenState.Ready)?.model?.nextChangeAt }.distinctUntilChanged().collectLatest { at ->
                if (at == null) return@collectLatest
                delay((at - System.currentTimeMillis()).coerceAtLeast(0) + TICK_LATE_MS)
                tick()
            }
        }
    }

    /** Watches [key] until a newer choice replaces it, reading its model on each change. */
    private suspend fun follow(key: String) {
        val changes = Channel<Unit>(Channel.CONFLATED)
        val watch = screens.watch(key) { changes.trySend(Unit) }
        try {
            for (ignored in changes) {
                // Null or loading: the last model stays until this key's arrives.
                val json = screens.read(key)?.let(::JSONObject) ?: continue
                if (json.optString("screen") != "reminders") continue
                _state.value = try {
                    ScreenState.Ready(RemindersModel.parse(json))
                } catch (e: JSONException) {
                    Log.w(TAG, "the reminders' model didn't parse: ${e::class.simpleName}")
                    ScreenState.Failed
                }
            }
        } finally {
            watch.close()
        }
    }

    private companion object {
        const val TAG = "EnsydoReminders"

        /** A moment after the change, so the core's clock is surely past it. */
        const val TICK_LATE_MS = 1_000L
    }
}

/** Missed ones marked seen (the reminder feature's `seen`), from the Reminders tool or For you. */
internal fun sendSeen(screens: ScreenSource, missed: List<MissedReminder>) {
    val now = System.currentTimeMillis()
    for (m in missed) {
        screens.send {
            JSONObject().put("feature", "reminder").put("event", "seen").put("now", now)
                .put("ids", JSONArray().put(m.last.id)).put("at", m.last.at)
        }
    }
}

/** A reminder's box: done (the reminder feature's `done`). */
internal fun sendDone(screens: ScreenSource, r: ReminderRow) {
    val now = System.currentTimeMillis()
    screens.send { JSONObject().put("feature", "reminder").put("event", "done").put("now", now).put("id", r.id).put("occ", r.occ) }
}

/** A task's reminder snoozed for a short while (the reminder feature's `snooze`). */
internal fun sendSnooze(screens: ScreenSource, r: ReminderRow) {
    val now = System.currentTimeMillis()
    screens.send { JSONObject().put("feature", "reminder").put("event", "snooze").put("now", now).put("id", r.id).put("until", "short").put("at", r.at) }
}
