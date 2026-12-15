package com.ensydo.shared

import java.util.concurrent.Callable
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
class VaultTest {

    @Before
    fun setUp() {
        // Robolectric has no AndroidKeyStore: Vault seals with a software key here.
        Vault.testKey = javax.crypto.KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
    }

    @Test
    fun warmUpRunsOnceAndSaysHowLongItTook() {
        Vault.warming.set(false)
        val ops = Vault.warmOps
        Vault.warm()
        val first = Vault.warmMs
        assertTrue("warm-up done: $first", first >= 0)
        assertEquals("the throwaway operation ran", ops + 1, Vault.warmOps)
        // Again (the activity made anew): nothing runs, the first's time stays.
        Vault.warm()
        assertEquals(ops + 1, Vault.warmOps)
        assertEquals(first, Vault.warmMs)
    }

    @Test
    fun callsRunSideBySideOnVaultsThreads() {
        // The start's opens (token, device copy, local key) at once, as NativePlugin runs them:
        // each waits until all three have begun, which only works when they run side by side.
        val sealed = (1..3).map { Vault.seal("value $it") }
        val begun = CountDownLatch(3)
        val opened = Vault.calls.invokeAll(
            sealed.map { s ->
                Callable {
                    begun.countDown()
                    assertTrue("side by side", begun.await(5, TimeUnit.SECONDS))
                    Vault.open(s)
                }
            },
            10,
            TimeUnit.SECONDS,
        )
        assertEquals((1..3).map { "value $it" }, opened.map { it.get() })
    }
}
