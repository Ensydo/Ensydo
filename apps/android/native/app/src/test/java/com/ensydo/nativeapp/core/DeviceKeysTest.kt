package com.ensydo.nativeapp.core

import android.app.Application
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.shared.Vault
import java.io.File
import javax.crypto.spec.SecretKeySpec
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf

/** What Get started opens: a local profile's tasks are nowhere else, so its id must survive a failed start. */
@RunWith(RobolectricTestRunner::class)
class DeviceKeysTest {
    private val app: Application = ApplicationProvider.getApplicationContext()

    @Before
    fun key() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
    }

    @After
    fun noKey() {
        Vault.testKey = null
    }

    // @feature:onboarding.local-mode
    @Test
    fun getStartedAgainOpensTheSameProfile() {
        val first = DeviceKeys(app).localProfile()
        assertTrue(first.local)
        assertEquals(first, DeviceKeys(app).localProfile())
        assertEquals(first, DeviceKeys(app).session())
    }

    /** One start at which the Keystore fails, then a tap on Get started. */
    // @feature:onboarding.local-mode
    @Test
    fun getStartedAfterAFailedStartKeepsTheProfile() {
        val kept = DeviceKeys(app).localProfile()
        Vault.testKey = null // Robolectric has no AndroidKeyStore: reading throws.
        val vm = AppViewModel(app)
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        key()
        vm.getStarted()
        until("started") { !vm.states.value.signingIn }
        assertEquals(kept, DeviceKeys(app).session())
    }

    private fun until(what: String, test: () -> Boolean) {
        val end = System.currentTimeMillis() + 20_000
        while (!test()) {
            check(System.currentTimeMillis() < end) { "never: $what" }
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(20)
        }
    }

    @Test
    fun aProfileThatCantBeReadForNowIsNotReplaced() {
        val kept = DeviceKeys(app).localProfile()
        val file = File(app.noBackupFilesDir, "device/session")
        val sealed = file.readText()
        // The Keystore fails for now: this key isn't one AES takes.
        Vault.testKey = SecretKeySpec(ByteArray(5), "AES")
        assertThrows(Exception::class.java) { DeviceKeys(app).localProfile() }
        assertEquals(sealed, file.readText())
        key()
        assertEquals(kept, DeviceKeys(app).localProfile())
    }
}
