package com.ensydo.nativeapp.backup

import com.ensydo.nativeapp.backup.BackupFolder.Made
import org.junit.Assert.assertEquals
import org.junit.Test

/** Which backups in the folder go after a new one: only this install's, never the last complete one. */
// @feature:backup.auto-folder
class BackupFolderTest {
    private fun made(id: String, written: Boolean = true, complete: Boolean = true) = Made(id, 0, written, complete)

    @Test
    fun asTheCapacitorAppsSuccessorItLeavesThatAppsBackupSettingsAlone() {
        // Its "backup" preferences hold lists in another form: going back to it must not crash on ours.
        assertEquals("backup", BackupFolder.prefsName("com.ensydo.nativeapp"))
        assertEquals("backup-native", BackupFolder.prefsName("com.ensydo.app"))
        // Its channel is silent, and stays so.
        assertEquals("backup-stopped", BackupNotice.channel("com.ensydo.app"))
    }

    @Test
    fun theFirstBackupDeletesNothingItDidntMake() {
        // Another phone's, a reinstall's or a download saved there aren't in the list: never dropped.
        assertEquals(emptyList<String>(), BackupFolder.toDrop(listOf(made("new")), "new"))
    }

    @Test
    fun theLastTwoStayAndTheOlderOnesOfThisInstallGo() {
        assertEquals(listOf("a", "b"), BackupFolder.toDrop(listOf(made("a"), made("b"), made("c"), made("new")), "new"))
    }

    @Test
    fun aRunCutOffHalfWayIsDeletedByTheNext() {
        val made = listOf(made("a"), made("cut", written = false), made("new"))
        assertEquals(listOf("cut"), BackupFolder.toDrop(made, "new"))
    }

    @Test
    fun theNewestCompleteBackupStaysWhileNewerOnesMissSomething() {
        val made = listOf(made("a"), made("b"), made("c", complete = false), made("new", complete = false))
        assertEquals(listOf("a"), BackupFolder.toDrop(made, "new"))
        // Once a complete one is the newest or the one before, the older complete one goes.
        val later = listOf(made("b"), made("c", complete = false), made("new"))
        assertEquals(listOf("b"), BackupFolder.toDrop(later, "new"))
    }
}
