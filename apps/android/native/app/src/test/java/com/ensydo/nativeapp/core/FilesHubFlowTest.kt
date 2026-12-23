package com.ensydo.nativeapp.core

import kotlinx.coroutines.async
import kotlinx.coroutines.test.runTest
import kotlinx.coroutines.yield
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A files flow the app waits on (a backup's attachments, a restore's): it ends with its `Done`, or with the core. */
// @feature:backup.include-attachments
class FilesHubFlowTest {
    private fun done(transfer: String) = FilesNote.Done("backupFiles", null, transfer, null, "backupFiles", null, null, null, null, null)

    @Test
    fun aFlowEndsWithItsTransfersDone() = runTest {
        val hub = FilesHub()
        val end = async { hub.flow("t1") { true } }
        yield()
        hub.note(done("t2"))
        hub.note(done("t1"))
        assertEquals("t1", end.await()?.transfer)
    }

    @Test
    fun aFlowNoCoreTookEndsAtOnce() = runTest {
        assertNull(FilesHub().flow("t1") { false })
    }

    @Test
    fun aFlowEndsWhenTheCoreClosesMeanwhile() = runTest {
        // A log-out or a lock: no Done will come, and the backup or restore mustn't stay running.
        val hub = FilesHub()
        val end = async { hub.flow("t1") { true } }
        yield()
        assertFalse(end.isCompleted)
        hub.coreClosed()
        assertNull(end.await())
        assertTrue(end.isCompleted)
        // The next core's flows wait as before.
        val next = async { hub.flow("t2") { true } }
        yield()
        hub.note(done("t2"))
        assertEquals("t2", next.await()?.transfer)
    }
}
