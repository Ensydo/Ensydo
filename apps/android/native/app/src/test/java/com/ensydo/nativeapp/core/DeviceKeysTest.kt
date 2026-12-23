package com.ensydo.nativeapp.core

import android.app.Application
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.shared.Vault
import java.io.File
import javax.crypto.spec.SecretKeySpec
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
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

    /**
     * A kept profile the Keystore can't read at this start (VGdZPQAR's review): signed out, but
     * neither a log-in, a sign-up nor an invitation or reset link may go over it.
     */
    // @feature:onboarding.local-mode
    @Test
    fun noAccountOverAProfileThatCantBeReadForNow() {
        val file = File(app.noBackupFilesDir, "device/session")
        DeviceKeys(app).localProfile()
        val sealed = file.readText()
        Vault.testKey = null // Robolectric has no AndroidKeyStore: reading throws.
        val vm = AppViewModel(app)
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        assertTrue(vm.states.value.keptLocal)

        vm.signIn("https://ensydo.example.org", "a@example.org", "password")
        assertFalse(vm.states.value.signingIn)
        vm.startSignUp("https://ensydo.example.org")
        vm.signUp("https://ensydo.example.org", "a@example.org", "password")
        assertFalse(vm.states.value.signingIn)
        assertEquals(sealed, file.readText())
    }

    /** Nor a sign-in with the browser or a passkey (m6z6i52m's review). */
    // @feature:account.app-handoff
    @Test
    fun noBrowserOrPasskeySignInOverAProfileThatCantBeReadForNow() {
        DeviceKeys(app).localProfile()
        Vault.testKey = null
        val vm = AppViewModel(app)
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        assertTrue(vm.states.value.keptLocal)

        vm.signInWithBrowser("https://ensydo.example.org")
        assertFalse(vm.states.value.signingIn)
        vm.signInWithPasskey("https://ensydo.example.org")
        assertFalse(vm.states.value.signingIn)
    }

    /** A browser's sign-in coming back with none waiting: no sign-in sheet over the kept profile. */
    // @feature:account.app-handoff
    @Test
    fun anExpiredBrowserSignInAsksNothingOverAProfileThatCantBeReadForNow() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        DeviceKeys(app).localProfile()
        Vault.testKey = null
        val vm = AppViewModel(app)
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        val said = vm.states.value.signInError // why the profile can't be read (App.kt)

        vm.openLink("com.ensydo.app://auth?code=c1&state=s1")
        settle()
        assertEquals(said, vm.states.value.signInError)
        assertTrue(vm.states.value.keptLocal)
    }

    /**
     * At a cold start, a browser's sign-in coming back waits for the kept profile to open: then it
     * finds a session, so it's a toast, not the sign-in sheet's "expired" over it.
     */
    // @feature:account.app-handoff
    @Test
    fun aBrowserSignInAtAColdStartWaitsForTheKeptProfile() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        DeviceKeys(app).localProfile()
        val vm = AppViewModel(app)
        assertEquals(Phase.Starting, vm.states.value.phase)
        vm.openLink("com.ensydo.app://auth?code=c1&state=s1", fresh = true)
        until("opened") { vm.states.value.phase == Phase.Ready }
        until("told") { vm.undoToast.value?.kind == "handoffExpired" }
        assertEquals(null, vm.states.value.signInError)
        assertFalse(vm.states.value.signingIn)
    }

    /** Lets what was started run its course. */
    private fun settle() {
        repeat(25) {
            shadowOf(Looper.getMainLooper()).idle()
            Thread.sleep(20)
        }
    }

    /** Nor an invitation or a reset link (they're read by the core, on the JVM only with -PrustLib). */
    // @feature:onboarding.local-mode
    @Test
    fun noLinkOverAProfileThatCantBeReadForNow() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val file = File(app.noBackupFilesDir, "device/session")
        DeviceKeys(app).localProfile()
        val sealed = file.readText()
        Vault.testKey = null
        val vm = AppViewModel(app)
        until("signed out") { vm.states.value.phase == Phase.SignedOut }

        vm.openLink("com.ensydo.app://join?server=https%3A%2F%2Fensydo.example.org&token=tok")
        until("the invitation refused") { vm.states.value.joinSignedIn }
        // It says to delete or move the profile, not to log out (App.kt's join_local).
        assertTrue(vm.states.value.localProfile)
        assertEquals(null, vm.states.value.join)
        vm.openLink("https://ensydo.example.org/reset-password#token=t&email=a%40example.org")
        until("the reset refused") { vm.states.value.resetSignedIn }
        assertEquals(null, vm.states.value.linkAsk)
        assertEquals(sealed, file.readText())
    }

    /**
     * Settings › Your data's Delete everything with a local profile (VGdZPQAR): the store, its key,
     * the profile and the places kept for it go, and the start screen shows with nothing kept.
     */
    // @feature:settings.local-delete
    @Test
    fun deleteEverythingRemovesTheLocalProfile() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = AppViewModel(app)
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.inboxId != null }
        val device = File(app.noBackupFilesDir, "device")
        val db = File(app.noBackupFilesDir, AppViewModel.DB)
        val prefs = app.getSharedPreferences("ensydo", 0)
        until("the Inbox kept") { prefs.getString(ColdStart.INBOX, null) != null }
        assertTrue(File(device, "session").exists())
        assertTrue(db.exists())
        val first = vm.states.value.session!!.userId

        vm.deleteEverything()
        until("deleted") { vm.states.value.phase == Phase.SignedOut && !vm.states.value.signingIn }
        assertFalse(vm.states.value.keptLocal)
        assertFalse(File(device, "session").exists())
        assertFalse(File(device, "storage-key").exists())
        assertFalse(db.exists())
        until("the places forgotten") { prefs.getString(ColdStart.INBOX, null) == null }
        assertEquals(null, DeviceKeys(app).session())
        // Get started again makes a new profile.
        vm.getStarted()
        until("started again") { vm.states.value.phase == Phase.Ready }
        assertTrue(vm.states.value.session!!.local)
        assertTrue(vm.states.value.session!!.userId != first)
    }
}
