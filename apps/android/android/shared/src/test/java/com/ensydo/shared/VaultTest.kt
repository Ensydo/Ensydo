package com.ensydo.shared

import java.util.concurrent.Callable
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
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
    fun opensRunSideBySide() {
        // The start's opens (token, device copy, local key) at once:
        // each waits until all three have begun, which only works when they run side by side.
        val sealed = (1..3).map { Vault.seal("value $it") }
        val begun = CountDownLatch(3)
        val threads = Executors.newFixedThreadPool(3)
        val opened = threads.invokeAll(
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
        threads.shutdown()
    }

    /** A Keystore of our own: [says] is what it answers, one after the other, and then what it holds. */
    private inner class Phone(vararg says: javax.crypto.SecretKey?) {
        private val next = says.toMutableList()
        private var held: javax.crypto.SecretKey? = null
        var made = 0

        init {
            Vault.testKey = null
            Vault.forgetFound()
            Vault.find = { if (next.isEmpty()) held else next.removeAt(0) }
            Vault.make = { made++; software().also { held = it } }
        }
    }

    private fun software() = javax.crypto.KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()

    @After
    fun tearDown() {
        Vault.forgetFound()
        Vault.testKey = null
    }

    /** A new one would take its place, and nothing sealed before would ever open again (1vUnh4mw). */
    @Test
    fun aKeyThatIsNotFoundOnceIsAskedForAgain() {
        val key = software()
        Vault.testKey = key
        val sealed = Vault.seal("the token")
        val writing = Phone(null, key)
        val more = Vault.seal("more")
        assertEquals("no other key", 0, writing.made)
        assertEquals("the token", Vault.open(sealed))
        val reading = Phone(null, key)
        assertEquals("more", Vault.open(more))
        assertEquals(0, reading.made)
    }

    /** A Keystore that fails isn't one without a key: it's said, and the next try finds the key. */
    @Test
    fun aKeystoreThatFailsMakesNoKey() {
        val key = software()
        val phone = Phone()
        var fails = 2
        Vault.find = { if (fails-- > 0) throw java.security.ProviderException("busy") else key }
        assertThrows(java.security.ProviderException::class.java) { Vault.seal("the token") }
        assertThrows(java.security.ProviderException::class.java) { Vault.open("ks1:" + "A".repeat(40)) }
        assertEquals("the token", Vault.open(Vault.seal("the token")))
        assertEquals(0, phone.made)
    }

    @Test
    fun aNewPhoneGetsItsKeyOnce() {
        val phone = Phone()
        val sealed = Vault.seal("the token")
        assertEquals("the token", Vault.open(sealed))
        assertEquals("more", Vault.open(Vault.seal("more", first = false)))
        assertEquals(1, phone.made)
    }

    @Test
    fun whatIsNotTheFirstMakesNoKey() {
        val phone = Phone()
        assertThrows(IllegalStateException::class.java) { Vault.seal("a draft", first = false) }
        assertThrows(Vault.Gone::class.java) { Vault.open("ks1:" + "A".repeat(40)) }
        assertEquals(0, phone.made)
    }
}
