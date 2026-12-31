package com.ensydo.nativeapp.lock

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.SystemClock
import android.util.Log
import androidx.core.content.ContextCompat
import com.ensydo.app.TodayWidget
import com.ensydo.nativeapp.capture.QuickAddNotice
import com.ensydo.nativeapp.core.OffMain
import com.ensydo.nativeapp.reminders.NoticeGroup
import java.io.File
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext

/**
 * The app's lock (Settings › Privacy, 3etOF200): off unless switched on here, for this phone alone,
 * with or without an account. It covers the screen and touches no key: sync, reminders and backups
 * go on under it (docs/decisions/the-app-lock-covers-the-screen.md).
 *
 * This is when it's locked; [LockHost] covers the window and asks. That it's unlocked is known in
 * this object alone, never on disk or in a saved state: a new process asks, however long the time
 * chosen is. Time is counted since the phone's start ([SystemClock.elapsedRealtime]), which nobody
 * can set. Called on the main thread but for what says otherwise.
 */
// @feature:settings.app-lock
class AppLock(private val file: LockFile, private val now: () -> Long = SystemClock::elapsedRealtime) {
    /** What counts; before the file was read, the strictest. */
    @Volatile
    private var counts: LockSetting? = if (file.exists()) LockSetting.Strictest else null

    @Volatile
    private var read = counts == null

    private val _setting = MutableStateFlow(counts)

    /** The setting as Settings shows it: on only once the notices and the widget say no title any more. */
    val setting: StateFlow<LockSetting?> = _setting.asStateFlow()

    private val _locked = MutableStateFlow(counts != null)
    val locked: StateFlow<Boolean> = _locked.asStateFlow()

    /** Since when the app is left; null while it's in front. */
    private var leftAt: Long? = null

    /** The activity in front: one started in another's place is there before the other one stops. */
    private var front: Any? = null

    /** Another app was started for a result (the camera, a picker): its way back has [GRACE_MS] at least. */
    private var grace = false

    /** Only the [grace] let this return in. */
    private var byGrace = false

    /** Off the main thread, in any process of the app with or without its screen: the file, read once. */
    fun load(): LockSetting? = synchronized(file) {
        if (!read) {
            counts = file.read() ?: LockSetting.Strictest
            read = true
            _setting.value = counts
        }
        counts
    }

    /** The notices and the widget say no title, name or count. Off the main thread. */
    fun hidesTasks(): Boolean = load()?.showsTasks == false

    /** [who] left the screen. */
    fun left(who: Any) {
        if (front !== who) return
        front = null
        byGrace = false
        if (leftAt == null) leftAt = now()
    }

    /** [who] comes to the screen, new or back: locked if the app was away too long. Before its next frame. */
    fun came(who: Any) {
        front = who
        val since = leftAt ?: return
        leftAt = null
        val set = counts ?: return
        val away = now() - since
        val chosen = away < set.after.ms
        val lets = chosen || grace && away < GRACE_MS
        byGrace = lets && !chosen
        grace = false
        if (!lets) _locked.value = true
    }

    /** In front and used: a grace that wasn't needed ends (a picker that only lay over the app), and so does what it let in. */
    fun resumed() {
        grace = false
        byGrace = false
    }

    /** Another app is started for a result. */
    fun leavesForResult() {
        if (counts != null) grace = true
    }

    fun staysAfterAll() {
        grace = false
    }

    /** A notification, a link or the launcher opened the app: that isn't the way back the [grace] is for. */
    fun newIntent() {
        grace = false
        if (byGrace) _locked.value = true
        byGrace = false
    }

    /** The phone's screen went off, with the app in front or not. */
    fun screenOff() {
        grace = false
        if (counts == null) return
        if (leftAt == null) leftAt = now()
        if (counts?.after == LockAfter.AtOnce) _locked.value = true
    }

    /** On again: a window that was never stopped (split screen) gets no other word of it. */
    fun screenOn() {
        front?.let(::came)
    }

    /** Whether something of the app's outside [LockHost]'s window must not show: locked, or away too long. */
    fun shut(): Boolean {
        if (_locked.value) return true
        val set = counts ?: return false
        return leftAt?.let { now() - it >= set.after.ms } == true
    }

    /** The phone's owner was there (or the phone has no lock of its own any more). */
    fun open() {
        _locked.value = false
        if (front != null) leftAt = null
    }

    suspend fun awaitOpen() {
        locked.first { !it }
    }

    /**
     * Sets it (null: off), whatever becomes of the caller; whether it could be kept. Switched on, the
     * notices on screen and the widget lose their titles first ([redraw]), then [setting] says on.
     */
    suspend fun set(to: LockSetting?, redraw: () -> Unit): Boolean = withContext(Dispatchers.IO + NonCancellable) {
        try {
            synchronized(file) {
                if (to == null) file.delete() else file.write(to)
                counts = to
                read = true
            }
        } catch (e: IOException) {
            Log.w(TAG, "the lock's setting couldn't be kept: ${e::class.simpleName}")
            return@withContext false
        }
        if (to == null) _locked.value = false
        redraw()
        _setting.value = to
        true
    }

    /** The account was logged out or the profile deleted: there's nothing left to lock. Blocking, off the main thread. */
    fun forget() {
        OffMain.check("AppLock.forget")
        synchronized(file) {
            file.delete()
            counts = null
            read = true
        }
        _setting.value = null
        _locked.value = false
    }

    companion object {
        private const val TAG = "EnsydoLock"

        /** The least time for a photo, a pick or a scan started from the app. */
        const val GRACE_MS = 5 * 60_000L

        @Volatile
        private var app: AppLock? = null

        /** The process's one lock. Its first call looks for the file: before strict mode, or off the main thread. */
        fun of(context: Context): AppLock = app ?: synchronized(this) {
            app ?: context.applicationContext.let { c ->
                AppLock(LockFile(File(c.noBackupFilesDir, "app-lock.json"))).also {
                    app = it
                    watch(c, it)
                }
            }
        }

        private fun watch(c: Context, lock: AppLock) {
            val screen = object : BroadcastReceiver() {
                override fun onReceive(context: Context, intent: Intent) {
                    if (intent.action == Intent.ACTION_SCREEN_OFF) lock.screenOff() else lock.screenOn()
                }
            }
            val which = IntentFilter(Intent.ACTION_SCREEN_OFF).apply { addAction(Intent.ACTION_SCREEN_ON) }
            ContextCompat.registerReceiver(c, screen, which, ContextCompat.RECEIVER_NOT_EXPORTED)
        }

        /** The notices on screen and the widget, as the lock now says. Off the main thread. */
        fun redraw(c: Context) {
            runCatching { NoticeGroup.hideShown(c) }
            runCatching { QuickAddNotice.refresh(c) }
            runCatching { TodayWidget.update(c) }
        }

        /** A test's own (null: from the disk again). */
        internal fun replace(lock: AppLock?) {
            app = lock
        }
    }
}
