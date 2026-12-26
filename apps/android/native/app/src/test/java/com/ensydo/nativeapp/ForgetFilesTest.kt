package com.ensydo.nativeapp

import android.app.Application
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.ui.CardCalendar
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** A log-out leaves none of the account's plaintext copies in the cache (m6z6i52m). */
@RunWith(RobolectricTestRunner::class)
class ForgetFilesTest {
    private val app: Application = ApplicationProvider.getApplicationContext()

    // The shared .ics files (a task's title and notes) go, the one just shared too.
    // @feature:account.logout
    @Test
    fun logOutDeletesTheSharedCalendarFiles() {
        val dir = CardCalendar.dirOf(app).apply { mkdirs() }
        File(dir, "Pay rent.ics").writeText("BEGIN:VCALENDAR Pay rent")
        File(dir, "Just now.ics").apply { writeText("BEGIN:VCALENDAR Just now") }.setLastModified(System.currentTimeMillis() + 60_000)
        AppViewModel.forgetFiles(app)
        assertEquals(0, dir.list()?.size ?: 0)
    }

    // The push app's registration goes last: it may wait behind a wake sync, and what the account
    // left here must be gone by then.
    // @feature:account.logout
    @Test
    fun logOutClearsWhatsHereBeforeThePushRegistration() {
        val dir = CardCalendar.dirOf(app).apply { mkdirs() }
        File(dir, "Pay rent.ics").writeText("BEGIN:VCALENDAR Pay rent")
        val prefs = app.getSharedPreferences("forget-test", 0)
        prefs.edit().putString(com.ensydo.nativeapp.core.ColdStart.LAST_SPACE, "list:1").putString(com.ensydo.nativeapp.core.ColdStart.LAST_VIEW, "upcoming").commit()
        val start = app.getSharedPreferences("ensydo-start", 0)
        start.edit().putBoolean("synced", true).commit()
        val dones = app.getSharedPreferences(com.ensydo.nativeapp.screens.smart.PrefsSmartLookStore.DONES, 0)
        dones.edit().putString("tag:therapy", "{\"showDone\":true}").commit()
        val looks = app.getSharedPreferences("list-looks", 0)
        looks.edit().putString("folded-subtasks", "[\"t1\"]").putString("look:l1", "{}").commit()
        var left: Int? = null
        var place: String? = "unset"
        var view: String? = "unset"
        Thread {
            AppViewModel.signedOutHere(app, prefs) {
                left = dir.list()?.size ?: 0
                place = prefs.getString(com.ensydo.nativeapp.core.ColdStart.LAST_SPACE, null)
                // The view shown last too (the web's `ensydo:view` in `PLACE_KEYS`).
                view = prefs.getString(com.ensydo.nativeapp.core.ColdStart.LAST_VIEW, null)
            }
        }.apply { start() }.join()
        assertEquals(0, left)
        assertEquals(null, place)
        assertEquals(null, view)
        // A tag's Completed choice names the tag (the web's `ensydo:view-done` in `PLACE_KEYS`).
        assertEquals(emptyMap<String, Any?>(), dones.all)
        // The tasks folded here are the account's ids; a list's own look stays.
        assertEquals(null, looks.getString("folded-subtasks", null))
        assertEquals("{}", looks.getString("look:l1", null))
        assertEquals("the next account's guide waits for its own sync", false, start.contains("synced"))
    }

    // Delete everything takes a local profile's attachments with it (F5Jo95EE).
    // @feature:attachments.add
    @Test
    fun deletingALocalProfileDeletesItsFiles() {
        val local = com.ensydo.nativeapp.core.Transfers.localOf(app).apply { mkdirs() }
        File(local, "a.local").writeBytes(byteArrayOf(1, 2, 3))
        val db = File(app.filesDir, "local-test.db").apply { writeText("db") }
        Thread { AppViewModel.deletedLocally(app, com.ensydo.nativeapp.core.DeviceKeys(app), db, move = false) }.apply { start() }.join()
        assertFalse(local.exists())
        assertFalse(db.exists())
    }

    // The backup folder was the account's: the next one's backups don't go there by themselves.
    // @feature:account.logout
    // @feature:backup.auto-folder
    @Test
    fun logOutForgetsTheBackupFolder() {
        val backup = app.getSharedPreferences(com.ensydo.nativeapp.backup.BackupFolder.prefsName(app.packageName), 0)
        backup.edit().putString("tree", "content://com.example.docs/tree/backups").putString("last", "{}").commit()
        Thread { AppViewModel.signedOutHere(app, app.getSharedPreferences("forget-test", 0)) {} }.apply { start() }.join()
        assertEquals(null, backup.getString("tree", null))
        assertEquals(null, backup.getString("last", null))
    }

    // A group by tag is folded by the tag's name: the next person here doesn't read it (Z7G98xrG).
    // @feature:account.logout
    // @feature:views.sort-group
    @Test
    fun logOutForgetsTheFoldedGroups() {
        val store = com.ensydo.nativeapp.screens.list.PrefsListStore(app)
        store.setFolded("today:tag:#therapy", true)
        Thread { AppViewModel.signedOutHere(app, app.getSharedPreferences("forget-test", 0)) {} }.apply { start() }.join()
        assertEquals(emptySet<String>(), store.folded())
    }

    // The account's index for search by meaning (its tasks' vectors, sealed) goes at a log-out;
    // the model, public and the same for every account, stays (docs/crypto-details.md).
    // @feature:search.by-meaning
    @Test
    fun logOutDeletesTheIndexForSearchByMeaning() {
        val db = app.noBackupFilesDir.resolve(AppViewModel.DB)
        val index = com.ensydo.nativeapp.meaning.MeaningFiles.indexOf(db)
        val files = listOf(index, File(index.path + "-wal"), File(index.path + "-shm"))
        for (f in files) f.apply { parentFile?.mkdirs() }.writeBytes(byteArrayOf(1, 2, 3))
        val model = com.ensydo.nativeapp.meaning.MeaningFiles.modelsDir(app).apply { mkdirs() }
        val kept = File(model, "a6022dd8").apply { writeBytes(byteArrayOf(4)) }
        val prefs = com.ensydo.nativeapp.meaning.MeaningPrefs.of(app).apply { knownBase = "https://tasks.example/models" }
        Thread { AppViewModel.signedOutHere(app, app.getSharedPreferences("forget-test", 0)) {} }.apply { start() }.join()
        for (f in files) assertFalse(f.path, f.exists())
        assertTrue("the model stays", kept.exists())
        // Where that account's server said the model is goes too (the download it asked for stops).
        assertEquals(null, prefs.knownBase)
    }

    // Delete everything takes a local profile's index for search by meaning with it.
    // @feature:search.by-meaning
    @Test
    fun deletingALocalProfileDeletesItsIndexForSearchByMeaning() {
        val db = File(app.filesDir, "local-meaning.db").apply { writeText("db") }
        val index = com.ensydo.nativeapp.meaning.MeaningFiles.indexOf(db).apply { writeBytes(byteArrayOf(1)) }
        val prefs = com.ensydo.nativeapp.meaning.MeaningPrefs.of(app).apply { knownBase = "https://ensydo.example/models" }
        Thread { AppViewModel.deletedLocally(app, com.ensydo.nativeapp.core.DeviceKeys(app), db, move = false) }.apply { start() }.join()
        assertFalse(index.exists())
        assertEquals(null, prefs.knownBase)
    }
}
