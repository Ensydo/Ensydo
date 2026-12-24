package com.ensydo.nativeapp.reading

import android.content.ComponentName
import android.content.Context
import android.content.ContextWrapper
import android.content.Intent
import android.content.ServiceConnection
import android.graphics.Bitmap
import android.os.DeadObjectException
import androidx.core.graphics.createBitmap
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.currentTime
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment

/** The app's side of the picture reader's process: what a picture that breaks or hangs it leaves behind. The process itself is the smoke's (smoke/attachments.sh). */
// @feature:attachments.text-search
@OptIn(ExperimentalCoroutinesApi::class)
@RunWith(RobolectricTestRunner::class)
class PictureReaderTest {
    private val name = ComponentName("com.ensydo.nativeapp", "ReaderService")

    /** The processes started, each with what [read] does in it. */
    private val bound = mutableListOf<ServiceConnection>()
    private var unbound = 0
    private var connect: (ServiceConnection) -> Unit = { it.onServiceConnected(name, process) }
    private var read: (IPictureWords) -> Unit = { it.words("the words") }

    private val process = object : IPictureReader.Stub() {
        override fun read(picture: Bitmap, answer: IPictureWords) = this@PictureReaderTest.read(answer)
    }

    private val context = object : ContextWrapper(RuntimeEnvironment.getApplication()) {
        override fun bindService(service: Intent, conn: ServiceConnection, flags: Int): Boolean {
            assertEquals(ReaderService::class.java.name, service.component?.className)
            assertEquals(Context.BIND_AUTO_CREATE, flags)
            bound += conn
            connect(conn)
            return true
        }

        override fun unbindService(conn: ServiceConnection) {
            assertEquals(bound.last(), conn)
            unbound++
        }
    }
    private val reader = PictureReader(context)

    @Test
    fun oneProcessReadsPicturesUntilItIsClosed() = runTest {
        val picture = createBitmap(2, 2)
        repeat(2) {
            assertTrue(reader.start())
            assertEquals("the words", reader.read(if (it == 0) picture else createBitmap(2, 2)))
        }
        assertTrue(picture.isRecycled)
        assertEquals(1, bound.size)
        assertEquals(0, unbound)
        reader.close()
        reader.close()
        assertEquals(1, unbound)
    }

    @Test
    fun aPictureThatCrashesTheReaderIsGivenUpAtOnceAndTheNextOneIsRead() = runTest {
        read = { bound.last().onServiceDisconnected(name) }
        assertTrue(reader.start())
        assertNull(reader.read(createBitmap(2, 2)))
        assertEquals(0, currentTime)
        // Or it's gone just before.
        read = { throw DeadObjectException() }
        assertTrue(reader.start())
        assertNull(reader.read(createBitmap(2, 2)))
        assertEquals(2, unbound)
        read = { it.words("the words") }
        assertTrue(reader.start())
        assertEquals("the words", reader.read(createBitmap(2, 2)))
        assertEquals(3, bound.size)
    }

    @Test
    fun aPictureThatHangsTheReaderIsEndedAfterTwoMinutesAndTheNextOneIsRead() = runTest {
        var late: IPictureWords? = null
        read = { late = it }
        assertTrue(reader.start())
        val words = async { reader.read(createBitmap(2, 2)) }
        advanceTimeBy(PictureReader.LIMIT)
        assertFalse(words.isCompleted)
        assertEquals(0, unbound)
        runCurrent()
        assertNull(words.await())
        assertEquals(1, unbound)
        read = { it.words("the words") }
        assertTrue(reader.start())
        late?.words("of the one before")
        assertEquals("the words", reader.read(createBitmap(2, 2)))
    }

    @Test
    fun oneThatEndedWhileIdleIsStartedAgain() = runTest {
        assertTrue(reader.start())
        bound.last().onServiceDisconnected(name)
        assertTrue(reader.start())
        assertEquals(listOf(2, 1), listOf(bound.size, unbound))
        assertEquals("the words", reader.read(createBitmap(2, 2)))
    }

    @Test
    fun aReadingNobodyWaitsForEndsItsProcess() = runTest {
        read = {}
        assertTrue(reader.start())
        val job = launch { reader.read(createBitmap(2, 2)) }
        runCurrent()
        job.cancel()
        runCurrent()
        assertEquals(1, unbound)
    }

    @Test
    fun aPhoneWhereItCannotStartIsNotAskedAgain() = runTest {
        // It can't load what it needs.
        connect = { it.onNullBinding(name) }
        assertFalse(reader.start())
        assertFalse(reader.start())
        assertEquals(listOf(1, 1), listOf(bound.size, unbound))
        // It breaks before it's there, or never comes.
        connect = {}
        assertFalse(PictureReader(context).start())
        assertEquals(PictureReader.START.inWholeMilliseconds, currentTime)
        assertEquals(listOf(2, 2), listOf(bound.size, unbound))
    }
}
