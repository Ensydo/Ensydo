package com.ensydo.nativeapp.core

import android.app.Application
import android.os.Looper
import android.provider.DocumentsContract
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.KeptMove
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.backup.BackupFolderWriteTest
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.writesWhileMoving
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.screens.onboarding.StartWay
import com.ensydo.shared.Vault
import java.io.File
import javax.crypto.spec.SecretKeySpec
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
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

    /** The view models a test made with [vmHere]: cleared after it, their cores closed (none left holding memory). */
    private val stores = mutableListOf<ViewModelStore>()

    @After
    fun noKey() {
        Vault.testKey = null
        if (stores.isEmpty()) return
        stores.forEach { it.clear() }
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(ReminderActions.closing.await(System.nanoTime() + 5_000_000_000L))
    }

    /** A view model cleared after the test ([noKey]). */
    private fun vmHere() = vmIn(ViewModelStore().also { stores += it })

    // @feature:onboarding.local-mode
    @Test
    fun getStartedAgainOpensTheSameProfile() {
        val first = DeviceKeys(app).localProfile()
        assertTrue(first.local)
        assertEquals(first, DeviceKeys(app).localProfile())
        assertEquals(first, DeviceKeys(app).session())
    }

    // @feature:account.login
    @Test
    fun onlyTheSessionTheServerRefusedIsNotedAsEnded() {
        val keys = DeviceKeys(app)
        val old = Session("https://a.example", "ada@example.org", "u1", "old")
        val new = old.copy(token = "new")
        keys.save(new)
        keys.ended(old)
        assertEquals("a new log-in is another session", new, keys.session())
        keys.ended(new)
        assertEquals(new.copy(ended = true), keys.session())
        assertEquals(new.copy(ended = true), Session.fromJson(new.copy(ended = true).toJson()))
        keys.save(old)
        assertEquals("a log-in replaces it", old, keys.session())
        keys.forget()
        // A profile of this device has no server to end it.
        val local = keys.localProfile()
        keys.ended(local)
        assertEquals(local, keys.session())
    }

    /** The phone lost its Keystore key (1vUnh4mw): the profile's tasks exist nowhere else (AsideTest: what then). */
    // @feature:onboarding.local-mode
    @Test
    fun aLostKeystoreKeyDeletesNoTasks() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val keys = DeviceKeys(app)
        keys.localProfile()
        val db = File(app.noBackupFilesDir, AppViewModel.DB)
        keys.storageKey(db)
        val sealed = File(app.noBackupFilesDir, "device/storage-key").readText()
        db.writeText("its tasks")
        File("${db.path}-wal").writeText("its newest tasks")
        Vault.testKey = SecretKeySpec(ByteArray(32) { 8 }, "AES")
        assertThrows(LostStoreException::class.java) { keys.storageKey(db) }
        assertEquals("its tasks", db.readText())
        assertEquals("its newest tasks", File("${db.path}-wal").readText())
        assertEquals(sealed, File(app.noBackupFilesDir, "device/storage-key").readText())
    }

    /** One start at which the Keystore fails, then a tap on Get started. */
    // @feature:onboarding.local-mode
    @Test
    fun getStartedAfterAFailedStartKeepsTheProfile() {
        val kept = DeviceKeys(app).localProfile()
        Vault.testKey = null // Robolectric has no AndroidKeyStore: reading throws.
        val vm = vmHere()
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
        val vm = vmHere()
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
        val vm = vmHere()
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
        val vm = vmHere()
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
        val vm = vmHere()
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
        val vm = vmHere()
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
        val vm = vmHere()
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

    /**
     * Delete everything also deletes a kept Start syncing's move, the profile's tasks too: after
     * the store, before the storage key and the profile (lane 5).
     */
    // @feature:settings.local-delete
    @Test
    fun deleteLocalDeletesAKeptMoveAfterTheStoreBeforeTheKeys() {
        val keys = DeviceKeys(app)
        keys.localProfile()
        val db = File(app.noBackupFilesDir, "order.db").apply { writeText("") }
        keys.localMoveFile.writeText("sealed")
        val gone = mutableListOf<String>()
        keys.deleteLocal(db, move = true) { f -> gone += f.name; f.delete() }
        assertFalse(keys.localMoveFile.exists())
        assertEquals(null, keys.session())
        val at = { name: String -> gone.indexOf(name).also { assertTrue("$name never deleted", it >= 0) } }
        assertTrue(at("order.db") < at("local-move"))
        assertTrue(at("local-move") < at("storage-key"))
        assertTrue(at("storage-key") < at("session"))
    }

    /** Another profile's kept move, or one that can't be read, isn't this profile's to delete (review H2). */
    // @feature:settings.local-delete
    @Test
    fun deleteLocalKeepsAMoveThatIsntThisProfiles() {
        val keys = DeviceKeys(app)
        keys.localProfile()
        val db = File(app.noBackupFilesDir, "order.db").apply { writeText("") }
        keys.localMoveFile.writeText("sealed")
        // What a write cut short left goes all the same.
        val tmp = File(keys.localMoveFile.path + ".tmp").apply { writeText("sealed") }
        keys.deleteLocal(db, move = false)
        assertEquals("sealed", keys.localMoveFile.readText())
        assertFalse(tmp.exists())
        assertEquals(null, keys.session())
    }

    /**
     * A kept move that can't be read (not one that isn't there): Get started makes no new profile
     * over it; with no profile kept here, the ways with an account stay, and its Delete (the word
     * typed) lets Get started go on (review H2, round 3 M1).
     */
    // @feature:sync.start
    @Test
    fun noNewProfileOverAMoveThatCantBeRead() {
        val keys = DeviceKeys(app)
        keys.localMoveFile.parentFile?.mkdirs()
        keys.localMoveFile.writeText("not sealed")
        val vm = vmHere()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("refused") { !vm.states.value.signingIn && vm.states.value.keptMove != null }
        assertFalse(vm.states.value.keptMove!!.open)
        assertFalse(vm.states.value.keptLocal)
        assertEquals(null, keys.session())
        assertEquals("not sealed", keys.localMoveFile.readText())
        vm.deleteKeptMove()
        until("deleted") { vm.states.value.keptMove == null }
        assertFalse(keys.localMoveFile.exists())
        vm.getStarted()
        until("a profile") { keys.session()?.local == true }
    }

    /**
     * On the start screen with a kept move that can't be read, its profile still kept here: the
     * typed Delete takes the move, never the profile's attachments, whose only copies these are.
     */
    // @feature:sync.start
    @Test
    fun deletingAnUnreadableMoveKeepsTheProfilesAttachments() {
        val keys = DeviceKeys(app)
        keys.localProfile()
        keys.localMoveFile.writeText("not sealed")
        val file = File(Transfers.localOf(app).apply { mkdirs() }, "a.local").apply { writeText("sealed") }
        val vm = vmHere()
        until("stopped at the start") { vm.states.value.phase == Phase.SignedOut && vm.states.value.keptMove != null }
        assertTrue(vm.states.value.keptMove!!.broken)
        assertTrue(vm.states.value.keptMove!!.open)
        assertTrue(vm.states.value.keptLocal)
        vm.deleteKeptMove()
        until("deleted") { vm.states.value.keptMove == null }
        assertFalse(keys.localMoveFile.exists())
        assertEquals("sealed", file.readText())
    }

    /** A view model of its own, cleared when [store] is (as the activity's goes). */
    private fun vmIn(store: ViewModelStore) =
        ViewModelProvider.create(store, viewModelFactory { initializer { AppViewModel(app) } })[AppViewModel::class]

    /** A local profile with its Inbox, then a cold start with a kept move that can't be read; [clear]: its store gone too. */
    private fun profileWithAnUnreadableMove(clear: Boolean): Pair<AppViewModel, String?> {
        val first = ViewModelStore()
        val vm = vmIn(first)
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.browse?.inbox?.id != null }
        val inbox = vm.states.value.browse?.inbox?.id
        first.clear()
        shadowOf(Looper.getMainLooper()).idle()
        // Its store closed before its files go (no fixed wait).
        assertTrue(ReminderActions.closing.await(System.nanoTime() + 5_000_000_000L))
        if (clear) for (suffix in listOf("", "-wal", "-shm")) File(app.noBackupFilesDir, AppViewModel.DB + suffix).delete()
        DeviceKeys(app).localMoveFile.writeText("not sealed")
        val again = vmHere()
        until("stopped at the start") { again.states.value.phase == Phase.SignedOut && again.states.value.keptMove != null }
        assertTrue(again.states.value.keptMove!!.open)
        assertTrue(again.states.value.keptLocal)
        return again to inbox
    }

    /** The profile's store still holds it: Open as it is opens it, its Inbox the same, the kept move left alone (round 3, M1). */
    // @feature:sync.start
    @Test
    fun aProfileOpensAsItIsOverItsOwnStore() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, inbox) = profileWithAnUnreadableMove(clear = false)
        vm.openAsItIs()
        until("open") { vm.states.value.phase == Phase.Ready && vm.states.value.browse?.inbox?.id != null }
        assertEquals(inbox, vm.states.value.browse?.inbox?.id)
        assertEquals("not sealed", DeviceKeys(app).localMoveFile.readText())
    }

    /** Its store cleared (its tasks only in the kept move): no new key over it, and opening it isn't offered again (round 3, M1). */
    // @feature:sync.start
    @Test
    fun aClearedStoreDoesntOpenAsItIs() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, _) = profileWithAnUnreadableMove(clear = true)
        val session = DeviceKeys(app).session()
        vm.openAsItIs()
        until("refused") { vm.states.value.phase == Phase.SignedOut && vm.states.value.keptMove?.open == false && !vm.states.value.signingIn }
        assertTrue(vm.states.value.keptLocal)
        assertEquals(session, DeviceKeys(app).session())
        assertEquals("not sealed", DeviceKeys(app).localMoveFile.readText())
    }

    /** Delete everything while a Start syncing runs: refused, with what to do (lane 5). */
    // @feature:settings.local-delete
    @Test
    fun deleteEverythingWaitsForAMoveThatRuns() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = vmHere()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.inboxId != null }
        val db = File(app.noBackupFilesDir, AppViewModel.DB)
        vm.startSyncing()
        vm.deleteEverything()
        assertEquals("moving", vm.states.value.localMoveError)
        assertTrue(db.exists())
        // The move goes on to its end: the start screen, the tasks kept aside.
        until("moved out") { vm.states.value.phase == Phase.SignedOut && vm.states.value.localMoving && !vm.states.value.localMoveBusy }
        assertTrue(DeviceKeys(app).localMoveFile.exists())
        // Get started brings the profile back, and the kept move goes once its tasks are in.
        vm.getStarted()
        until("back") { vm.states.value.phase == Phase.Ready && !vm.states.value.localMoving }
        until("the move done") { !DeviceKeys(app).localMoveFile.exists() }
    }

    /** The kept move's spaces (the profile's lists, its Inbox among them), read back from the file. */
    private fun keptSpaces(): Int {
        val move = LocalMoves(DeviceKeys(app).localMoveFile).let { m -> m.read() }
        return org.json.JSONObject(move!!.bundle).getJSONObject("spaces").length()
    }

    /**
     * Start syncing, then Get started back: the profile's own Inbox comes back, and no second one
     * is made beside it (review H1: the Inbox was made before the profile's records were in).
     */
    // @feature:sync.start
    @Test
    fun goingBackMakesNoSecondInbox() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = vmHere()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.inboxId != null }
        val inbox = vm.states.value.inboxId
        vm.startSyncing()
        until("moved out") { vm.states.value.phase == Phase.SignedOut && vm.states.value.localMoving && !vm.states.value.signingIn && !vm.states.value.localMoveBusy }
        val spaces = keptSpaces()
        vm.getStarted()
        until("back") { vm.states.value.phase == Phase.Ready && !vm.states.value.localMoving }
        until("its tasks in") { !DeviceKeys(app).localMoveFile.exists() }
        until("the Inbox named") { vm.states.value.browse?.inbox?.id != null }
        assertEquals(inbox, vm.states.value.browse?.inbox?.id)
        // Packed again: the same lists, no new Inbox among them.
        vm.startSyncing()
        until("moved out again") { vm.states.value.phase == Phase.SignedOut && vm.states.value.localMoving && !vm.states.value.signingIn && !vm.states.value.localMoveBusy }
        assertEquals(spaces, keptSpaces())
    }

    /** A sealed move kept on this phone whose bundle the core can't read: its tasks never come back. */
    private fun keepABrokenMove(userId: String) =
        LocalMoves(DeviceKeys(app).localMoveFile).write(PendingMove("{}", LocalCounts(1, emptyList(), 0, 0), userId))

    /**
     * Get started back from kept tasks that can't come back (bad_bundle): said on the start
     * screen with their Delete, not a silent tap that fails again each time (round 4, M-a).
     */
    // @feature:sync.start
    @Test
    fun getStartedBackFromABrokenMoveSaysSoAndOffersItsDelete() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        keepABrokenMove("profile-x")
        val vm = vmHere()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        assertTrue(vm.states.value.localMoving)
        vm.getStarted()
        until("refused") { vm.states.value.keptMove != null && !vm.states.value.signingIn }
        assertEquals(KeptMove(broken = true, open = false), vm.states.value.keptMove)
        assertTrue(DeviceKeys(app).localMoveFile.exists())
        vm.deleteKeptMove()
        until("deleted") { vm.states.value.keptMove == null }
        assertFalse(DeviceKeys(app).localMoveFile.exists())
        vm.getStarted()
        until("a profile") { vm.states.value.phase == Phase.Ready }
    }

    /**
     * A start that goes back to the profile whose move was cut short (its session still kept):
     * no log-in or sign-up over its store meanwhile (round 4, L-a), and one that fails says so
     * with the Delete (M-a).
     */
    // @feature:sync.start
    @Test
    fun aMoveCutShortOffersNoAccountAndSaysWhyItDidntComeBack() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val profile = DeviceKeys(app).localProfile()
        val sealed = File(app.noBackupFilesDir, "device/session").readText()
        keepABrokenMove(profile.userId)
        val vm = vmHere()
        until("stopped at the start") { vm.states.value.phase == Phase.SignedOut && vm.states.value.keptMove != null && !vm.states.value.signingIn }
        assertTrue(vm.states.value.keptLocal)
        assertEquals(KeptMove(broken = true, open = false), vm.states.value.keptMove)
        vm.signIn("https://ensydo.example.org", "a@example.org", "password")
        assertFalse(vm.states.value.signingIn)
        vm.startSignUp("https://ensydo.example.org")
        vm.signUp("https://ensydo.example.org", "a@example.org", "password")
        assertFalse(vm.states.value.signingIn)
        assertEquals(sealed, File(app.noBackupFilesDir, "device/session").readText())
    }

    /**
     * While Start syncing packs the profile and clears its store, the app says so and takes no new
     * task: one added then would be lost with the store (round 4, M-c).
     */
    // @feature:sync.start
    @Test
    fun nothingIsWrittenWhileTheTasksMove() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = vmHere()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.inboxId != null }
        vm.startSyncing()
        assertTrue(vm.states.value.localMoveBusy)
        assertFalse(vm.addTask("Bought in the move", inbox = true))
        until("moved out") { vm.states.value.phase == Phase.SignedOut && vm.states.value.localMoving && !vm.states.value.signingIn && !vm.states.value.localMoveBusy }
        assertFalse(vm.states.value.localMoveBusy)
        assertEquals(0L, LocalMoves(DeviceKeys(app).localMoveFile).read()!!.counts.tasks)
    }

    /** A task typed over other apps just before the tap isn't held off by the move: it's in what's packed. */
    // @feature:sync.start
    // @feature:capture.quick-add-over-apps
    @Test
    fun aTaskTypedOverOtherAppsMovesAlong() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = profileOpen()
        assertEquals(QuickAdds.Kept.Kept, off { QuickAdds.add(app, "Typed over a map", "", "", 1) })
        vm.startSyncing()
        assertTrue(vm.states.value.localMoveBusy)
        movedOut(vm)
        assertEquals(1L, LocalMoves(DeviceKeys(app).localMoveFile).read()!!.counts.tasks)
    }

    /** One that can't be read for now: the profile stays, says so, and takes tasks again. */
    // @feature:sync.start
    // @feature:capture.quick-add-over-apps
    @Test
    fun aMoveThatDoesntStartLetsTasksInAgain() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = profileOpen()
        val kept = app.getSharedPreferences("ensydo-quick-adds", 0)
        kept.edit().putString("other", "not sealed").commit()
        vm.startSyncing()
        assertFalse(vm.addTask("Meanwhile", inbox = true))
        until("refused") { vm.states.value.localMoveError != null && !vm.states.value.localMoveBusy }
        assertEquals(Phase.Ready, vm.states.value.phase)
        assertFalse(DeviceKeys(app).localMoveFile.exists())
        assertTrue(vm.addTask("After", inbox = true))
        kept.edit().clear().commit()
    }

    private fun <T> off(work: () -> T): T {
        var out: Result<T>? = null
        Thread { out = runCatching(work) }.apply { start() }.join()
        return out!!.getOrThrow()
    }

    /**
     * The folder's backup doesn't start while Start syncing packs the profile and clears its store:
     * one of the cleared store would be empty and push out a full one.
     */
    // @feature:sync.start
    // @feature:backup.auto-folder
    @Test
    fun noBackupIntoTheFolderWhileTheTasksMove() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        BackupFolderWriteTest.FakeFolder.dir = File(app.cacheDir, "folder-${System.nanoTime()}").apply { mkdirs() }
        Robolectric.setupContentProvider(BackupFolderWriteTest.FakeFolder::class.java, "folder.test")
        val vm = profileOpen()
        vm.backupFolderChosen(DocumentsContract.buildTreeDocumentUri("folder.test", "root"))
        // Its first backup waits for the recovery key it opens with.
        until("the key shown") { vm.states.value.accountSettings.recovery.key != null }
        vm.saveRecoveryKey(vm.states.value.accountSettings.recovery.key!!.value)
        until("the first backup") { vm.states.value.backup.run { folder != null && recoveryKnown == true && !running && (done != null || failed) } }
        vm.startSyncing()
        assertTrue(vm.states.value.localMoveBusy)
        vm.backupNow()
        assertFalse(vm.states.value.backup.running)
        movedOut(vm)
    }

    /**
     * A core of the reminders' own (a Done, the quick-add notification, the job) never gives the
     * store a Start syncing cleared a new key, whatever is kept: the profile's session still there
     * (the app killed before it went, or the button beside the app's leave), with the kept move or
     * even without it in sight. The action waits on disk, and the next start brings the profile
     * back from its kept tasks (round 5, H1).
     */
    // @feature:sync.start
    @Test
    fun aCoreOfTheRemindersNeverGivesAClearedStoreAKey() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val first = ViewModelStore()
        val vm = vmIn(first)
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.browse?.inbox?.id != null }
        val inbox = vm.states.value.browse?.inbox?.id
        val profile = vm.states.value.session!!
        vm.startSyncing()
        until("moved out") { vm.states.value.phase == Phase.SignedOut && vm.states.value.localMoving && !vm.states.value.signingIn && !vm.states.value.localMoveBusy }
        // The session went before the core did.
        assertEquals(null, DeviceKeys(app).session())
        first.clear()
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(ReminderActions.closing.await(System.nanoTime() + 5_000_000_000L))
        // Killed before it went: the profile's session over the cleared store.
        DeviceKeys(app).save(profile)
        val done = org.json.JSONObject().put("feature", "reminder").put("event", "done").put("now", 1L).put("id", "t").put("occ", "o")
        fun background(): Boolean? {
            var added: Boolean? = true
            Thread { added = ReminderActions.add(app, "Bought meanwhile") }.apply { start() }.join()
            Thread { ReminderActions.write(app) }.apply { start() }.join()
            return added
        }
        fun waiting(): Int {
            var n = -1
            Thread { n = com.ensydo.nativeapp.reminders.PendingActions.all(app).size }.apply { start() }.join()
            return n
        }
        Thread { com.ensydo.nativeapp.reminders.PendingActions.add(app, done) }.apply { start() }.join()
        assertEquals(false, background())
        assertEquals(1, waiting())
        // Even with the kept move out of sight: only the key the store holds (`kept`), none here.
        val move = DeviceKeys(app).localMoveFile
        val aside = File(move.parentFile, "aside")
        assertTrue(move.renameTo(aside))
        assertEquals(false, background())
        assertEquals(1, waiting())
        assertTrue(aside.renameTo(move))
        // The next start goes back to the profile, its own Inbox and all.
        val again = vmHere()
        until("back") { again.states.value.phase == Phase.Ready && !again.states.value.localMoving && again.states.value.session?.local == true }
        assertEquals(null, again.states.value.keptMove)
        until("its tasks in") { !move.exists() }
        until("the Inbox named") { again.states.value.browse?.inbox?.id != null }
        assertEquals(inbox, again.states.value.browse?.inbox?.id)
        assertEquals(profile.userId, again.states.value.session?.userId)
    }

    /**
     * A cold start with no profile kept here and a kept move that can't be read: the start screen
     * says so at once, with its Delete, not only once Get started is tapped (round 5, M3).
     */
    // @feature:sync.start
    @Test
    fun aMoveThatCantBeReadIsSaidAtAColdStartWithoutAProfile() {
        val keys = DeviceKeys(app)
        keys.localMoveFile.parentFile?.mkdirs()
        keys.localMoveFile.writeText("not sealed")
        val vm = vmHere()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        val move = vm.states.value.keptMove
        assertTrue("said: $move", move != null && !move.open)
        assertTrue(vm.states.value.localMoving)
        assertFalse(vm.states.value.keptLocal)
        assertEquals(null, keys.session())
        assertEquals("not sealed", keys.localMoveFile.readText())
    }

    /**
     * What the core is refused while a profile leaves its store: every write (each event of a
     * feature that writes records, `sync`'s write, a comment draft or calendar kept, every account
     * event but the move's own and a backup written: no other key, no sign-out); reads and what
     * the screens draw go on (round 5, L1).
     */
    // @feature:sync.start
    @Test
    fun onlyWritesAreRefusedWhileTheTasksMove() {
        fun e(feature: String, event: String) = org.json.JSONObject().put("feature", feature).put("event", event)
        for (a in listOf("packLocal", "leaveLocal", "restoreLocal", "addLocal", "checkLocal", "writeBackup")) assertFalse(a, writesWhileMoving(e("account", a)))
        for (a in listOf("openBackup", "restoreBackup", "startLocal", "signOut", "deleteLocal", "backupState")) assertTrue(a, writesWhileMoving(e("account", a)))
        for (screen in listOf("start", "show", "hide", "window", "tick", "cardTask", "changed", "noticesTold", "ownGone", "refreshCalendars", "forgetCalendarCheck")) {
            assertFalse(screen, writesWhileMoving(e("screens", screen)))
        }
        assertTrue(writesWhileMoving(e("screens", "commentDraft")))
        assertTrue(writesWhileMoving(e("screens", "tryCalendar")))
        // The shown screens would go back into the cleared store, in plain text.
        assertTrue(writesWhileMoving(e("screens", "keep")))
        assertFalse(writesWhileMoving(e("list", "open")))
        assertFalse(writesWhileMoving(e("sync", "sync")))
        assertFalse(writesWhileMoving(e("sync", "open")))
        assertTrue(writesWhileMoving(e("sync", "write")))
        assertTrue(writesWhileMoving(e("sync", "writeText")))
        for (f in com.ensydo.nativeapp.WRITE_FEATURES) assertTrue(f, writesWhileMoving(e(f, "any")))
        // Ask keeps its key, its yes and what was sent in the store: only a stop goes through.
        assertFalse(writesWhileMoving(e("ask", "stop")))
        assertTrue(writesWhileMoving(e("add", "add")))
        assertTrue(writesWhileMoving(e("reminder", "done")))
    }

    /**
     * Every feature of the core's `Event` is either a write ([com.ensydo.nativeapp.WRITE_FEATURES])
     * or one the hold lets through on purpose: a new feature fails this until it's placed (L1).
     */
    // @feature:sync.start
    @Test
    fun everyCoreFeatureIsPlacedForTheHold() {
        var dir: File? = File(System.getProperty("user.dir")!!).absoluteFile
        while (dir != null && !File(dir, "crates/ensydo-core/src/core.rs").exists()) dir = dir.parentFile
        val core = File(requireNotNull(dir) { "the core's sources" }, "crates/ensydo-core/src/core.rs").readText()
        val body = core.substringAfter("pub enum Event {").substringBefore("\n}")
        val features = Regex("""^    ([A-Z][A-Za-z]*)\(""", RegexOption.MULTILINE).findAll(body).map { it.groupValues[1].replaceFirstChar(Char::lowercaseChar) }.toSet()
        assertTrue(features.size > 10)
        // Let through: reads (`list`), the engine's own (`sync`: its write is refused by event),
        // what's drawn (`screens`: likewise), the move's own (`account`: likewise), this device's
        // choice (`usage`), the server's keys (`access`, never a local profile's), a crash
        // report (`report`: never in local mode, it writes nothing) and the plan (`plan`: the
        // server's, never a local profile's; its banners put off on this device).
        val through = setOf("list", "sync", "screens", "account", "usage", "access", "report", "plan")
        assertEquals(features, com.ensydo.nativeapp.WRITE_FEATURES + through)
    }

    /** A local profile opened with its Inbox, in a view model cleared after the test. */
    private fun profileOpen(): AppViewModel {
        val vm = vmHere()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.inboxId != null }
        return vm
    }

    private fun movedOut(vm: AppViewModel) =
        until("moved out") { vm.states.value.phase == Phase.SignedOut && vm.states.value.localMoving && !vm.states.value.signingIn && !vm.states.value.localMoveBusy }

    /**
     * A photo taken in a local profile isn't attached (its upload has no server): it's only in the
     * taken files, which the leave deletes, and the bundle can't carry it. Start syncing says so,
     * and the profile and the photo stay as they are (round 6, M-1).
     */
    // @feature:sync.start
    @Test
    fun aPhotoNotAttachedYetKeepsTheProfileHere() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = profileOpen()
        val photo = TakenFiles(TakenFiles.dirOf(app)).create("Photo 2026-12-23 10.00.jpg", "task-1")!!.apply { writeText("jpeg") }
        vm.startSyncing()
        until("refused") { vm.states.value.localMoveError != null && !vm.states.value.localMoveBusy }
        assertEquals("photos", vm.states.value.localMoveError)
        assertEquals(Phase.Ready, vm.states.value.phase)
        assertTrue(photo.exists())
        assertFalse(DeviceKeys(app).localMoveFile.exists())
        assertTrue(DeviceKeys(app).session()?.local == true)
        // Discarded: it goes.
        TakenFiles(TakenFiles.dirOf(app)).discard(photo)
        vm.localMoveErrorSeen()
        vm.startSyncing()
        movedOut(vm)
        assertTrue(DeviceKeys(app).localMoveFile.exists())
    }

    /**
     * Comments typed and not sent aren't carried: Start syncing asks first, Cancel leaves
     * everything as it is, Continue moves (round 6, L-b).
     */
    // @feature:sync.start
    @Test
    fun unsentCommentsAreAskedAboutBeforeStartSyncing() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = profileOpen()
        vm.keepCommentDraft("task-1", "Not sent yet")
        vm.keepCommentDraft("task-2", " ")
        vm.startSyncing()
        assertEquals(1, vm.states.value.unsentComments)
        assertFalse(vm.states.value.localMoveBusy)
        vm.unsentCommentsSeen()
        assertEquals(null, vm.states.value.unsentComments)
        assertEquals(Phase.Ready, vm.states.value.phase)
        vm.startSyncing()
        vm.startSyncingAnyway()
        assertEquals(null, vm.states.value.unsentComments)
        movedOut(vm)
    }

    /**
     * Start syncing tapped while a cold start's unlock runs (it waits for it), which then fails and
     * closes the core: the step that waited ends with it, so Start syncing works again once the
     * profile opens (round 6, L-a).
     */
    // @feature:sync.start
    @Test
    fun startSyncingDuringAFailingUnlockDoesntStayBusy() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val first = ViewModelStore()
        val vm = vmIn(first)
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.inboxId != null }
        val profile = vm.states.value.session!!
        first.clear()
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(ReminderActions.closing.await(System.nanoTime() + 5_000_000_000L))
        // A session the store's key doesn't open: the cold start's unlock fails.
        DeviceKeys(app).save(profile.copy(userId = "someone-else"))
        val again = vmHere()
        // One task at a time, up to the one that shows the app and sends the unlock: its answer
        // hasn't come yet.
        val main = shadowOf(Looper.getMainLooper())
        val end = System.currentTimeMillis() + 20_000
        while (again.states.value.phase != Phase.Ready) {
            check(System.currentTimeMillis() < end) { "never ready" }
            if (main.isIdle) Thread.sleep(2) else main.runOneTask()
        }
        again.startSyncing()
        until("the unlock failed") { again.states.value.phase == Phase.SignedOut && again.states.value.keptLocal }
        // The profile's own session again: Get started opens it, and Start syncing goes.
        DeviceKeys(app).save(profile)
        again.getStarted()
        until("open") { again.states.value.phase == Phase.Ready && again.states.value.session?.userId == profile.userId }
        again.startSyncing()
        movedOut(again)
        assertTrue(DeviceKeys(app).localMoveFile.exists())
    }

    /**
     * The profile's session file goes before its core closes once its tasks are packed and its
     * store cleared, so no core of the reminders' own opens the cleared store meanwhile (round 5;
     * round 6 asked for the order's own test). Watched from another thread: the moment the core
     * closes (the app lets go of the comments typed, in the same step), the file is gone already.
     */
    // @feature:sync.start
    @Test
    fun theSessionGoesBeforeTheCoreCloses() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val vm = profileOpen()
        val session = File(app.noBackupFilesDir, "device/session")
        assertTrue(session.exists())
        vm.keepCommentDraft("task-1", "Not sent yet")
        var thereAtClose: Boolean? = null
        val watch = Thread {
            val end = System.currentTimeMillis() + 20_000
            while (vm.commentDrafts.value.isNotEmpty() && System.currentTimeMillis() < end) Unit
            thereAtClose = session.exists()
        }.apply { start() }
        vm.startSyncing()
        vm.startSyncingAnyway()
        movedOut(vm)
        watch.join()
        assertEquals(false, thereAtClose)
    }

    /** A profile kept here that this start couldn't read: the start screen over it, the Keystore back. */
    private fun startOverAKeptProfile(): Pair<AppViewModel, String> {
        val first = ViewModelStore()
        val vm = vmIn(first)
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.inboxId != null }
        val profile = vm.states.value.session!!.userId
        first.clear()
        shadowOf(Looper.getMainLooper()).idle()
        assertTrue(ReminderActions.closing.await(System.nanoTime() + 5_000_000_000L))
        Vault.testKey = null
        val again = vmHere()
        until("signed out over it") { again.states.value.phase == Phase.SignedOut && again.states.value.keptLocal }
        key()
        return again to profile
    }

    /**
     * Sync my devices and Log in over a kept local profile: it opens, its tasks leave the store,
     * and only then the way's sheet shows; the tasks are kept aside for the account.
     */
    // @feature:onboarding.start-choice
    // @feature:sync.start
    @Test
    fun aWayWithAnAccountOverAKeptProfileTakesItsTasksOutFirst() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, profile) = startOverAKeptProfile()
        vm.startWith(StartWay.LogIn)
        assertEquals(StartWay.LogIn, vm.states.value.startWay)
        movedOut(vm)
        assertEquals(StartWay.LogIn, vm.states.value.startWay)
        assertFalse(vm.states.value.keptLocal)
        assertTrue(DeviceKeys(app).session() == null)
        assertEquals(profile, LocalMoves(DeviceKeys(app).localMoveFile).read()?.userId)
        vm.startWayShown()
        assertEquals(null, vm.states.value.startWay)
    }

    /** The profile still doesn't open: nothing leaves, no sheet, and it says why. */
    // @feature:onboarding.start-choice
    @Test
    fun aWayWithAnAccountOverAProfileThatDoesntOpenChangesNothing() {
        val file = File(app.noBackupFilesDir, "device/session")
        DeviceKeys(app).localProfile()
        val sealed = file.readText()
        Vault.testKey = null
        val vm = vmHere()
        until("signed out") { vm.states.value.phase == Phase.SignedOut && vm.states.value.keptLocal }
        vm.startWith(StartWay.Sync)
        until("refused") { !vm.states.value.signingIn }
        assertEquals("device", vm.states.value.signInError)
        assertEquals(null, vm.states.value.startWay)
        assertTrue(vm.states.value.keptLocal)
        assertEquals(sealed, file.readText())
        assertFalse(DeviceKeys(app).localMoveFile.exists())
    }

    /** Unsent comments are asked about on the way too; Cancel leaves the profile open, and no sheet follows. */
    // @feature:onboarding.start-choice
    @Test
    fun cancelledOverUnsentCommentsTheProfileStaysOpen() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", RealCore.available)
        val (vm, profile) = startOverAKeptProfile()
        vm.startWith(StartWay.Sync)
        vm.keepCommentDraft("task-1", "Not sent yet")
        until("asked") { vm.states.value.unsentComments == 1 }
        vm.unsentCommentsSeen()
        assertEquals(null, vm.states.value.startWay)
        assertEquals(Phase.Ready, vm.states.value.phase)
        assertEquals(profile, vm.states.value.session?.userId)
        assertFalse(DeviceKeys(app).localMoveFile.exists())
    }

    /** Without a kept profile there's nothing to take out first. */
    // @feature:onboarding.start-choice
    @Test
    fun noWayStartsWithoutAKeptProfile() {
        val vm = vmHere()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.startWith(StartWay.Sync)
        assertEquals(null, vm.states.value.startWay)
        assertFalse(vm.states.value.signingIn)
    }

    // @feature:account.change-email
    @Test
    fun aChangedEmailIsKeptForThatSessionOnly() {
        val keys = DeviceKeys(ApplicationProvider.getApplicationContext())
        val open = Session("https://example.org", "a@example.org", "u1", "token-1")
        keys.save(open)
        keys.readdress(open, "b@example.org")
        assertEquals(open.copy(email = "b@example.org"), keys.session())
        // A log-in since then is another session.
        val later = Session("https://example.org", "c@example.org", "u1", "token-2")
        keys.save(later)
        keys.readdress(open, "b@example.org")
        assertEquals(later, keys.session())
    }
}
