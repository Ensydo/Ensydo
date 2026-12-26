package com.ensydo.nativeapp.store

import android.content.Context
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import java.time.Duration

/** Play's install referrer is read once and kept (vRcXnnYn); Play itself is a fake here. */
@RunWith(RobolectricTestRunner::class)
class InstallReferrerTest {
    private val c: Context = ApplicationProvider.getApplicationContext()
    private var asked = 0
    private var answer: InstallReferrer.Result? = null
    private var late: ((InstallReferrer.Result) -> Unit)? = null

    @Before
    fun fakePlay() {
        c.getSharedPreferences("ensydo-install-referrer", Context.MODE_PRIVATE).edit().clear().commit()
        InstallReferrer.source = InstallReferrer.Source { _, done ->
            asked++
            answer?.let(done) ?: run { late = done }
        }
    }

    @After
    fun realPlay() {
        InstallReferrer.source = InstallReferrer.Source { _, done -> done(InstallReferrer.Result.Retry) }
    }

    private fun get(): List<String?> {
        val got = mutableListOf<String?>()
        InstallReferrer.get(c) { got += it }
        return got
    }

    @Test
    fun aReferrerIsReadOnceAndKept() {
        answer = InstallReferrer.Result.Ok("ensydo_invite=h&server=https%3A%2F%2Fapp.ensydo.com")
        assertEquals(listOf("ensydo_invite=h&server=https%3A%2F%2Fapp.ensydo.com"), get())
        answer = InstallReferrer.Result.Ok("other")
        assertEquals(listOf("ensydo_invite=h&server=https%3A%2F%2Fapp.ensydo.com"), get())
        assertEquals(1, asked)
    }

    @Test
    fun anEmptyReferrerIsNone() {
        answer = InstallReferrer.Result.Ok("")
        assertEquals(listOf<String?>(null), get())
        assertEquals(listOf<String?>(null), get())
        assertEquals(1, asked)
    }

    @Test
    fun aPhoneWithoutTheServiceIsNotAskedAgain() {
        answer = InstallReferrer.Result.Gone
        assertEquals(listOf<String?>(null), get())
        get()
        assertEquals(1, asked)
    }

    @Test
    fun aPassingFailureAsksAgainNextStart() {
        answer = InstallReferrer.Result.Retry
        assertEquals(listOf<String?>(null), get())
        answer = InstallReferrer.Result.Ok("from-play")
        assertEquals(listOf("from-play"), get())
        assertEquals(2, asked)
    }

    @Test
    fun noAnswerEndsAfterTheTimeoutAndALateOneIsDropped() {
        answer = null
        val got = get()
        assertEquals(emptyList<String?>(), got)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(3))
        assertEquals(listOf<String?>(null), got)
        late!!(InstallReferrer.Result.Ok("too late"))
        assertEquals(listOf<String?>(null), got)
        // Not kept: the next start asks Play again.
        answer = InstallReferrer.Result.Ok("next time")
        assertEquals(listOf("next time"), get())
    }

    @Test
    fun aThrowingClientCountsAsAPassingFailure() {
        InstallReferrer.source = InstallReferrer.Source { _, _ -> throw IllegalStateException("no Play") }
        assertNull(get().single())
    }
}
