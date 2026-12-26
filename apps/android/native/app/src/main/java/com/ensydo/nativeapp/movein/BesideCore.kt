package com.ensydo.nativeapp.movein

import android.content.Context
import com.ensydo.nativeapp.core.ClosingStores
import com.ensydo.nativeapp.core.CoreLibrary
import com.ensydo.nativeapp.core.DeviceKeys
import com.ensydo.nativeapp.core.Driver
import com.ensydo.nativeapp.core.DriverListener
import com.ensydo.nativeapp.core.Http
import com.ensydo.nativeapp.core.Session
import com.ensydo.nativeapp.core.SyncNote
import com.ensydo.nativeapp.core.TransferNet
import com.ensydo.nativeapp.core.Transfers
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.feedback.Crashes
import com.ensydo.nativeapp.reminders.ReminderActions
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.Core
import uniffi.ensydo_core_uniffi.SqliteStore

/**
 * A core of its own over [store], a file that isn't the app's: the old data of profile [id], which is
 * on this phone only. It has no server, and nothing of it is shown. [stepMs]: how long one of its
 * steps may take. Blocking, off the main thread.
 */
internal class BesideCore(
    private val app: Context,
    store: File,
    key: String,
    private val id: String,
    private val stepMs: Long,
    deadline: Long,
    transfers: (TransferNet) -> Transfers? = { null },
) : AutoCloseable {
    private val notes = ReminderActions.Notes(deadline)
    private val said = AtomicBoolean(false)
    private val driver: Driver

    init {
        CoreLibrary.load()
        notes.bug = { Crashes.note(app, it) }
        val listener = object : DriverListener by notes {
            override fun onSync(note: SyncNote) {
                if (note is SyncNote.Warn) said.set(true)
                notes.onSync(note)
            }
        }
        val http = Http("", "")
        driver = Driver(Core.withSeed(DeviceKeys.random32()), rust { SqliteStore.open(store.absolutePath, key, DeviceKeys.random32()) }, http, listener, transfers(http))
    }

    /** Text the old app hadn't stored couldn't all be put in its place. */
    val warned get() = said.get()

    /** Unlocks it and opens its engine; false when that didn't end well. */
    fun ready() = ReminderActions.ready(app, driver, Session("", "", id, "", local = true), notes, stepMs)

    /** Sends [event] and waits for the first note [match] takes; null when none came in time. */
    fun <T> ask(event: JSONObject, match: (Any) -> T?): T? {
        driver.send { event }
        return notes.await(stepMs, match = match)
    }

    override fun close() {
        driver.closeAndWait(ClosingStores())
    }
}
