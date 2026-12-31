package com.ensydo.nativeapp.core

import android.app.Application
import android.database.sqlite.SQLiteDatabase
import android.net.Uri
import android.os.Looper
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.test.core.app.ApplicationProvider
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.LeftAccount
import com.ensydo.nativeapp.LinkAsk
import com.ensydo.nativeapp.CommentChange
import com.ensydo.nativeapp.DraftFile
import com.ensydo.nativeapp.DraftLine
import com.ensydo.nativeapp.NewCard
import com.ensydo.nativeapp.NewTaskDraft
import com.ensydo.nativeapp.Phase
import com.ensydo.nativeapp.backup.BackupHold
import com.ensydo.nativeapp.capture.QuickAdds
import com.ensydo.nativeapp.movein.OldCopy
import com.ensydo.nativeapp.reminders.AlarmBook
import com.ensydo.nativeapp.reminders.PendingActions
import com.ensydo.nativeapp.reminders.ReminderActions
import com.ensydo.nativeapp.screens.RealCore
import com.ensydo.nativeapp.screens.ScreenState
import com.ensydo.nativeapp.screens.routines.RoutineEditing
import com.ensydo.nativeapp.screens.routines.RoutineEditorViewModel
import com.ensydo.nativeapp.screens.settings.SettingsViewModel
import com.ensydo.nativeapp.ui.account.DeviceName
import com.ensydo.nativeapp.ui.account.DeviceRow
import com.ensydo.shared.Vault
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CopyOnWriteArraySet
import javax.crypto.spec.SecretKeySpec
import kotlin.concurrent.thread
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import uniffi.ensydo_core_uniffi.unbindStore

/** A new account's first minute: signed up in the app, with the real core and a server that has nothing yet. */
@RunWith(RobolectricTestRunner::class)
class AccountInboxTest {
    private val app: Application = ApplicationProvider.getApplicationContext()
    private var store = ViewModelStore()
    private var server = NewAccountServer()

    @Before
    fun key() {
        Vault.testKey = SecretKeySpec(ByteArray(32) { 7 }, "AES")
        AndroidHttp.use()
    }

    @After
    fun close() {
        stop()
        server.close()
        AppViewModel.clock = System::currentTimeMillis
        AndroidHttp.letGo()
        Vault.testKey = null
    }

    // @feature:account.sign-up
    /** Without an Inbox its own id stood in as the open list, and the first task was lost (a1jkqT0O). */
    @Test
    fun anAccountMadeHereHasItsInboxAndKeepsItsFirstTask() {
        assumeTrue(RealCore.available)
        val vm = signedUp()
        until("its Inbox") { vm.states.value.browse?.inbox?.id != null }
        val inbox = vm.states.value.inboxId
        assertNotEquals(NewAccountServer.USER, inbox)
        until("the Inbox open") { vm.states.value.spaceId == inbox }

        assertTrue(vm.addTask("Buy milk today", inbox = true))
        until("its first task") { vm.states.value.browse?.smart?.any { it.view == "today" && it.today == 1 } == true }
    }

    // @feature:tasks.draft-kept
    /** The core couldn't write it (a full disk, say): the task was gone, with only a log line (QbaTq6d6). */
    @Test
    fun aTaskThatCantBeWrittenIsKeptForTheNextOneAndSaid() {
        assumeTrue(RealCore.available)
        signedUp().let { vm -> until("its Inbox") { vm.states.value.browse?.inbox != null } }
        // (Only while the app is stopped: this is another SQLite than the core's.)
        fun sql(s: String) = SQLiteDatabase.openDatabase(app.noBackupFilesDir.resolve("ensydo.db").path, null, SQLiteDatabase.OPEN_READWRITE).use { it.execSQL(s) }
        stop()
        sql("create trigger full before insert on records begin select raise(abort, 'full'); end")
        start().let { vm ->
            until("the Inbox open") { vm.states.value.browse?.inbox != null }
            // One the app says elsewhere (the quick-add notification) isn't kept.
            var ended = false
            val waiting = CoroutineScope(Dispatchers.Main.immediate).launch { assertNull(vm.addEnds.next()); ended = true }
            // (Unlocked in the background: refused until then.)
            until("unlocked") { vm.addTask("Said elsewhere", inbox = true, keep = false) }
            until("its end") { ended }
            waiting.cancel()
            assertNull(vm.keptDrafts.value.value)
            assertNull(vm.undoToast.value)

            val draft = NewTaskDraft("At the post office", true, listOf(DraftLine("d0", "ID card")), """{"priority":2}""")
            assertTrue(vm.addTask("Pick up the parcel", ignored = listOf("up"), draft = draft, inbox = true, card = NewCard(null, "l1")))
            until("it's said") { vm.undoToast.value?.kind == "notAdded" }
            assertEquals("Pick up the parcel", vm.undoToast.value?.name)
            val kept = vm.keptDrafts.value.value!!
            assertEquals(listOf("Pick up the parcel", "At the post office", "ID card", """{"priority":2}""", "l1"), listOf(kept.title, kept.body, kept.lines.single().text, kept.picks, kept.list))
            assertEquals(listOf("up"), kept.ignored)
            // Signed out, the next account doesn't see its title.
            vm.forgetHere()
            assertNull(vm.undoToast.value)
        }
    }

    // @feature:sync.first-sync
    /**
     * Before the first sync went through there's no list for a task yet: it was sent anyway and
     * lost without a word. Now nothing is sent and the app says so; once the sync gets through
     * (the next start's here) the account has its Inbox, and it's added.
     */
    @Test
    fun aTaskBeforeTheFirstSyncIsRefusedAndTheNextStartMakesTheInbox() {
        assumeTrue(RealCore.available)
        server.down = true
        signedUp().let { vm ->
            until("a sync that failed") { "POST /sync/pull" in server.asked && vm.states.value.syncStatus == "error" }
            assertNull(vm.states.value.browse?.inbox)
            for (inbox in listOf(false, true)) {
                assertFalse(vm.addTask("Buy milk today", inbox = inbox))
                assertEquals("noInboxYet", vm.undoToast.value?.kind)
                vm.undoGone(vm.undoToast.value!!)
            }
        }
        stop()

        server.down = false
        val vm = start()
        until("its Inbox") { vm.states.value.browse?.inbox != null }
        assertTrue(vm.addTask("Buy milk today", inbox = true))
        until("its task") { vm.states.value.browse?.smart?.any { it.view == "today" && it.today == 1 } == true }
        assertEquals(1, inboxesOnTheServer(vm))
    }

    // @feature:sync.first-sync
    /** The account has its Inbox on the server (the web made it): this device's first sync brings it, and no second one is made. */
    @Test
    fun anInboxTheFirstSyncBringsIsTheOnlyOne() {
        assumeTrue(RealCore.available)
        val made = signedUp().let { vm ->
            until("its Inbox") { vm.states.value.browse?.inbox != null }
            assertEquals(1, inboxesOnTheServer(vm))
            vm.states.value.browse?.inbox?.id
        }
        stop()
        // This device has nothing of the account but its session, as a new one.
        SQLiteDatabase.openDatabase(app.noBackupFilesDir.resolve("ensydo.db").path, null, SQLiteDatabase.OPEN_READWRITE).use { db ->
            db.execSQL("delete from records")
            db.execSQL("delete from meta where key in ('cursors', 'pulledAll', 'spaces', 'sharesTag')")
        }
        for (p in File(app.dataDir, "shared_prefs").list().orEmpty()) app.getSharedPreferences(p.removeSuffix(".xml"), 0).edit().remove(ColdStart.INBOX).commit()

        val vm = start()
        until("the Inbox of the server") { vm.states.value.browse?.inbox != null }
        assertEquals(made, vm.states.value.browse?.inbox?.id)
        assertEquals(1, inboxesOnTheServer(vm))
    }

    // @feature:account.logout
    /** Log out asks first (HbQUoHdu); once more when a change can't reach the server, and only then it's lost. */
    @Test
    fun logOutAsksFirstAndAgainBeforeAnUnsyncedChangeIsLost() {
        assumeTrue(RealCore.available)
        val vm = signedUp()
        until("its Inbox") { vm.states.value.browse?.inbox != null && vm.states.value.syncStatus == "idle" }
        vm.askLogout()
        assertTrue(vm.states.value.logoutAsk)
        assertFalse(vm.states.value.loggingOut)
        vm.stayLoggedIn()
        assertFalse(vm.states.value.logoutAsk)
        assertEquals(Phase.Ready, vm.states.value.phase)

        // This phone's row in Settings asks the same.
        vm.logOutDevice(DeviceRow("s1", DeviceName.App, mobile = true, current = true, active = null, created = null))
        assertTrue(vm.states.value.logoutAsk)

        server.down = true
        assertTrue(vm.addTask("Buy milk", inbox = true))
        vm.logout()
        assertFalse(vm.states.value.logoutAsk)
        // A backup asked for meanwhile would never end: none begins (SOqbKiwX). (Also while the
        // log-out still waits: the first sync's end asks whether the recovery key check is due.)
        vm.downloadBackup(Uri.parse("content://com.ensydo.test/backup.zip"))
        assertFalse(vm.states.value.backup.running)
        assertNull(BackupHold.run)
        until("asked about the unsynced change") { vm.states.value.logoutUnsynced != null }
        assertEquals(Phase.Ready, vm.states.value.phase)
        // The store that a second move from the old app replaced goes with it.
        val before = File(MoveGate.dir(app), MoveGate.BEFORE).apply { parentFile!!.mkdirs(); writeText("sealed") }
        vm.logout(force = true)
        until("logged out") { vm.states.value.phase == Phase.SignedOut }
        assertNull(vm.states.value.logoutUnsynced)
        until("the store before gone") { !before.exists() }
    }

    // @feature:account.logout
    /**
     * A routine made offline in a list that another device deleted for good meanwhile is only on
     * this phone: logging out asks about it as about a task, and goes on when confirmed.
     */
    @Test
    fun logOutAsksAboutARoutineKeptFromAListThatsGone() {
        assumeTrue(RealCore.available)
        val vm = signedUp()
        until("its Inbox") { vm.states.value.browse?.inbox != null && vm.states.value.syncStatus == "idle" }
        // (On the server too: else it would come along with the new list.)
        until("its Inbox there") { server.lists.size == 1 }
        val had = server.lists.toSet()
        vm.createList("Party", board = false, color = null, icon = null)
        until("the list there") { (server.lists - had).size == 1 && vm.states.value.syncStatus == "idle" }
        val party = (server.lists - had).single()

        server.down = true
        val editor = RoutineEditorViewModel(vm.routineEditor.screens, RoutineEditing.New(list = party))
        until("the editor") { editor.state.value != null }
        var saved = false
        editor.save("Stretch", "") { saved = true }
        until("the routine") { saved }
        server.deleteList(party)
        server.down = false
        vm.sync()
        until("the list gone") { vm.states.value.browse?.let { it.place(party) == null } == true && vm.states.value.syncStatus == "idle" }

        vm.logout()
        until("asked about the routine") { vm.states.value.logoutUnsynced != null }
        assertEquals(1, vm.states.value.logoutUnsynced)
        assertEquals(Phase.Ready, vm.states.value.phase)
        vm.keepLoggedIn()
        assertNull(vm.states.value.logoutUnsynced)
        assertEquals(Phase.Ready, vm.states.value.phase)

        vm.logout()
        until("asked again") { vm.states.value.logoutUnsynced == 1 }
        vm.logout(force = true)
        until("logged out") { vm.states.value.phase == Phase.SignedOut }
    }

    // @feature:account.logout
    // @feature:settings.swipe-actions
    /**
     * Logged out, then another account on the same phone: it has none of the last one's settings, on
     * screen or in its record (on the web it took them over, the yes to sending crash reports too, VpYYdP0k).
     */
    @Test
    fun theNextAccountGetsNoneOfTheSettingsOfTheOneLoggedOut() {
        assumeTrue(RealCore.available)
        fun of(s: SettingsViewModel) = shown(s)?.let { it.swipeLeft to it.alwaysReports }
        // (The test's server keeps the records of its USER only: that's the next one.)
        server.user = "0190a000-0000-7000-8000-000000000002"
        val vm = signedUp()
        until("its Inbox") { vm.states.value.browse?.inbox != null && vm.states.value.syncStatus == "idle" }
        val settings = settingsOf(vm)
        until("its settings") { of(settings) == ("select" to false) }
        settings.setAll(mapOf("swipeLeft" to "none", "alwaysReports" to true))
        until("its choices") { of(settings) == ("none" to true) }
        vm.logout(force = true)
        until("logged out") { vm.states.value.phase == Phase.SignedOut && !vm.states.value.signingIn }

        server.user = NewAccountServer.USER
        vm.signUp(server.url, "b@example.org", "another long password")
        until("the next one's Inbox") { vm.states.value.session?.userId == NewAccountServer.USER && vm.states.value.browse?.inbox != null }
        until("its own settings") { of(settings) == ("select" to false) }
        // One change of theirs, so they have a settings record: the server's, on another device.
        settings.set("showCounts", false)
        until("their choice") { shown(settings)?.showCounts == false }
        synced(vm)
        stop()
        SQLiteDatabase.openDatabase(app.noBackupFilesDir.resolve("ensydo.db").path, null, SQLiteDatabase.OPEN_READWRITE).use { db ->
            db.execSQL("delete from records")
            db.execSQL("delete from meta where key in ('cursors', 'pulledAll', 'spaces', 'sharesTag')")
        }
        val there = settingsOf(start())
        until("their record") { shown(there)?.showCounts == false }
        assertEquals("select" to false, of(there))
    }

    // @feature:account.logout
    /** Tapped while another account flow runs, a log-out goes at its end, and no backup begins before it (EMPXEu4U). */
    @Test
    fun aLogOutTappedDuringAnotherFlowFollowsItAndNoBackupBeginsMeanwhile() {
        assumeTrue(RealCore.available)
        val vm = signedUp()
        until("its Inbox") { vm.states.value.browse?.inbox != null && vm.states.value.syncStatus == "idle" }
        val answer = java.util.concurrent.CountDownLatch(1)
        server.holdMe = answer
        val before = server.asked.size
        // Settings › Account asks whether the address is confirmed: that flow is under way until the answer.
        vm.accountSettingsShown()
        until("asked for the address") { "GET /me" in server.asked.drop(before) }
        vm.logout()
        assertFalse(vm.states.value.loggingOut)
        vm.downloadBackup(Uri.parse("content://com.ensydo.test/backup.zip"))
        assertFalse(vm.states.value.backup.running)
        assertNull(BackupHold.run)
        assertEquals(Phase.Ready, vm.states.value.phase)
        answer.countDown()
        until("logged out") { vm.states.value.phase == Phase.SignedOut }
    }

    // @feature:account.app-handoff
    /**
     * An invitation opened over a local profile (ZOF216ix, BaHoIE74; the web's app-handoff.spec):
     * asked first, Cancel changes nothing; with a yes the profile's tasks leave and the invitation's
     * sign-up opens, whose "Keep using this device only" brings them back; opened again, the new
     * account takes them in. Without it the app only said to delete or move them first.
     */
    @Test
    fun anInvitationOverALocalProfileMakesItsAccountAndTheTasksMoveIn() {
        assumeTrue(RealCore.available)
        val vm = start()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.browse?.inbox != null }
        val profile = vm.states.value.session!!.userId
        until("added") { vm.addTask("Came along today", inbox = true) }
        fun today() = vm.states.value.browse?.smart?.any { it.view == "today" && it.today == 1 } == true
        until("its task") { today() }
        val link = "com.ensydo.app://join?server=${URLEncoder.encode(server.url, "UTF-8")}&token=invited-here"

        // Asked first, also for its own server: Cancel leaves everything as it was.
        vm.openLink(link)
        until("asked") { vm.states.value.linkAsk != null }
        assertEquals(LinkAsk(server.url, local = true), vm.states.value.linkAsk)
        assertFalse(vm.states.value.joinSignedIn)
        vm.answerLink(false)
        settle()
        assertEquals(profile, vm.states.value.session?.userId)
        assertEquals(Phase.Ready, vm.states.value.phase)
        assertNull(vm.states.value.join)
        assertFalse(DeviceKeys(app).localMoveFile.exists())

        // A yes: the tasks leave the store, then the invitation's form for its address.
        fun joinOpened() {
            vm.openLink(link)
            until("asked") { vm.states.value.linkAsk?.local == true }
            vm.answerLink(true)
            until("the invitation") { vm.states.value.join?.email == "a@example.org" && !vm.states.value.signingIn }
            assertEquals(server.url, vm.states.value.join?.server)
            assertEquals(Phase.SignedOut, vm.states.value.phase)
            assertTrue(vm.states.value.localMoving)
            assertTrue(DeviceKeys(app).localMoveFile.exists())
        }
        joinOpened()
        // Keep using this device only: the profile comes back, the invitation doesn't by itself.
        vm.keepThisDevice()
        until("the profile back") { vm.states.value.phase == Phase.Ready && vm.states.value.session?.userId == profile && today() }
        assertNull(vm.states.value.join)
        assertNull(vm.states.value.startWay)

        // Opened again: the account, then the task moves in.
        joinOpened()
        vm.signUp(server.url, "a@example.org", "a long enough password")
        until("signed up") { vm.states.value.phase == Phase.Ready && vm.states.value.session?.local == false }
        assertTrue(server.signUps.single().contains("\"invited-here\""))
        until("its task moved in") { today() && !DeviceKeys(app).localMoveFile.exists() }
        assertNull(vm.states.value.localTasks)
    }

    // @feature:account.app-handoff
    /**
     * The app closed (or was killed) once the tasks left for an invitation, before its sign-up was
     * done: the next start opens the invitation again (the web keeps its token, keepJoinToken), kept
     * sealed with the move, never in the clear; the new account then takes the tasks.
     */
    @Test
    fun anInvitationWhoseAppClosedOpensAgainAtTheNextStart() {
        assumeTrue(RealCore.available)
        val vm = localProfileWithATask()
        vm.openLink(invitation)
        until("asked") { vm.states.value.linkAsk?.local == true }
        vm.answerLink(true)
        until("the invitation") { vm.states.value.join?.email == "a@example.org" && !vm.states.value.signingIn }
        val file = DeviceKeys(app).localMoveFile
        assertFalse(String(file.readBytes(), Charsets.ISO_8859_1).contains("invited-here"))
        stop()

        val next = start()
        until("the invitation again") { next.states.value.join?.email == "a@example.org" && !next.states.value.signingIn }
        assertEquals(server.url, next.states.value.join?.server)
        assertTrue(next.states.value.localMoving)
        next.signUp(server.url, "a@example.org", "a long enough password")
        until("signed up") { next.states.value.phase == Phase.Ready && next.states.value.session?.local == false }
        assertTrue(server.signUps.single().contains("\"invited-here\""))
        until("its task moved in") { next.states.value.browse?.smart?.any { it.view == "today" && it.today == 1 } == true && !file.exists() }
    }

    // @feature:account.app-handoff
    /**
     * Another invitation opened while the tasks wait for the first: it's the one a restart opens
     * (the web keeps the last token), never the first again.
     */
    @Test
    fun aSecondInvitationWhileTheTasksWaitIsTheOneARestartOpens() {
        assumeTrue(RealCore.available)
        val vm = localProfileWithATask()
        vm.openLink(invitation)
        until("asked") { vm.states.value.linkAsk?.local == true }
        vm.answerLink(true)
        until("the first invitation") { vm.states.value.join?.token == "invited-here" && !vm.states.value.signingIn }
        vm.openLink(invitation.replace("invited-here", "invited-again"))
        until("asked") { vm.states.value.linkAsk != null }
        vm.answerLink(true)
        until("the second invitation") { vm.states.value.join?.token == "invited-again" && !vm.states.value.signingIn }
        settle()
        stop()

        val next = start()
        until("an invitation again") { next.states.value.join?.email == "a@example.org" && !next.states.value.signingIn }
        assertEquals("invited-again", next.states.value.join?.token)
        next.signUp(server.url, "a@example.org", "a long enough password")
        until("signed up") { next.states.value.phase == Phase.Ready && next.states.value.session?.local == false }
        assertTrue(server.signUps.single().contains("\"invited-again\""))
        until("its task moved in") { next.states.value.browse?.smart?.any { it.view == "today" && it.today == 1 } == true && !DeviceKeys(app).localMoveFile.exists() }
    }

    // @feature:account.app-handoff
    /**
     * An invitation said yes to whose move stopped (unsent comments answered with Cancel) goes with
     * it: a plain Start syncing after it opens the start screen's ways, no invitation, and nothing
     * asks the invitation's server.
     */
    @Test
    fun aCancelledInvitationsMoveTakesTheInvitationAlong() {
        assumeTrue(RealCore.available)
        val vm = localProfileWithATask()
        vm.keepCommentDraft("task-1", "Not sent yet")
        vm.openLink(invitation)
        until("asked") { vm.states.value.linkAsk?.local == true }
        vm.answerLink(true)
        until("asked about the comments") { vm.states.value.unsentComments == 1 }
        vm.unsentCommentsSeen()
        assertNull(vm.states.value.startWay)
        assertEquals(Phase.Ready, vm.states.value.phase)

        vm.startSyncing()
        vm.startSyncingAnyway()
        until("moved out") { vm.states.value.phase == Phase.SignedOut && vm.states.value.localMoving && !vm.states.value.localMoveBusy }
        settle()
        assertNull(vm.states.value.join)
        assertNull(vm.states.value.linkAsk)
        assertNull(vm.states.value.startWay)
        assertFalse(server.asked.any { it == "POST /auth/invitation" })
        var kept: PendingMove? = null
        thread { kept = LocalMoves(DeviceKeys(app).localMoveFile).read() }.join()
        assertNull(kept?.invite)
        assertTrue(kept != null)
    }

    // @feature:account.login
    /**
     * Logged out from another device (Kg28w9cn): the app went on as if nothing was, and never synced
     * again. Now the log-in is asked for, nobody else gets in, and what wasn't synced is there after it.
     */
    @Test
    fun aSessionTheServerEndedAsksForTheLogInAndKeepsWhatWasntSynced() {
        assumeTrue(RealCore.available)
        val vm = withAnUnsyncedTask()
        AlarmBook.prefs(app).edit().putString("marker", "kept").commit()
        server.refused += "tok"
        server.down = false
        syncAfterFailed(vm)
        until("the log-in") { vm.states.value.phase == Phase.SignedOut && !vm.states.value.signingIn }
        assertEquals("locked", vm.states.value.signInError)
        assertNull(vm.states.value.session)
        assertNull(vm.states.value.browse)
        until("its session gone") { offMain { DeviceKeys(app).session() } == null }
        assertEquals("its reminders ring on", "kept", AlarmBook.prefs(app).getString("marker", null))

        // Another account, and a profile without one: refused.
        server.user = "0190a000-0000-7000-8000-000000000002"
        vm.signIn(server.url, "b@example.org", "another long password")
        until("another account refused") { !vm.states.value.signingIn }
        assertEquals("bound", vm.states.value.signInError)
        assertEquals(Phase.SignedOut, vm.states.value.phase)
        vm.getStarted()
        until("a profile refused") { !vm.states.value.signingIn && vm.states.value.phase == Phase.SignedOut }
        settle()
        assertEquals(Phase.SignedOut, vm.states.value.phase)

        logInAgain(vm)
    }

    // @feature:app.lost-key
    /**
     * Another account logs in on a phone that keeps the tasks of one whose session ended: they set them aside,
     * use the app and log out again. Then the first one logs in, and what they hadn't synced is there and goes up.
     */
    @Test
    fun anotherAccountSetsTheTasksAsideAndTheirOwnersLogInBringsThemBack() {
        assumeTrue(RealCore.available)
        val vm = withAnUnsyncedTask()
        server.refused += "tok"
        server.down = false
        syncAfterFailed(vm)
        until("the log-in") { vm.states.value.phase == Phase.SignedOut && !vm.states.value.signingIn }

        server.refused.clear()
        server.user = "0190a000-0000-7000-8000-000000000002"
        vm.signUp(server.url, "b@example.org", "another long password")
        until("another account refused") { !vm.states.value.signingIn }
        assertEquals("bound", vm.states.value.signInError)
        val pushed = server.pushed
        vm.setOthersAside()
        until("aside") { !vm.states.value.signingIn }
        assertNull(vm.states.value.signInError)
        vm.signIn(server.url, "b@example.org", "another long password")
        until("the other is in (${vm.states.value.signInError})") { vm.states.value.phase == Phase.Ready }
        settle()
        assertFalse("nothing of the first one's shows", today(vm))
        vm.logout()
        until("the other is out") { vm.states.value.phase == Phase.SignedOut && !vm.states.value.loggingOut }
        settle()
        assertEquals(listOf(NewAccountServer.USER), offMain { Aside.list(app) }.map { it.owner!!.userId })
        assertTrue(server.pushed >= pushed)

        logInAgain(vm)
        assertEquals(emptyList<Aside.Lost>(), offMain { Aside.list(app) })
    }

    // @feature:account.login
    /** Anything but the server's own "unauthenticated" is a sync error: a Wi-Fi's log-in page, a proxy, a server that fails. */
    @Test
    fun anotherErrorOfTheSyncEndsNoSession() {
        assumeTrue(RealCore.available)
        val vm = withAnUnsyncedTask()
        for (answer in listOf(401 to "", 401 to "<html>Log in to the Wi-Fi</html>", 403 to """{"error":"unauthenticated"}""", 500 to """{"error":"unauthenticated"}""", 401 to """{"error":"other"}""")) {
            server.syncs = answer
            val before = server.asked.size
            syncAfterFailed(vm)
            until("a sync for $answer") { server.asked.drop(before).any { it.startsWith("POST /sync/") } && vm.states.value.syncStatus == "error" }
            settle()
            assertEquals("$answer", Phase.Ready, vm.states.value.phase)
        }
        server.syncs = null
        server.down = false
        syncAfterFailed(vm)
        until("synced again") { vm.states.value.syncStatus == "idle" }
        assertEquals(false, offMain { DeviceKeys(app).session() }?.ended)
    }

    // @feature:account.login
    /** Refused with the app off screen, then closed: the next start shows the log-in, never the tasks, also offline. */
    @Test
    fun aSessionRefusedOffScreenEndsAtTheNextStartEvenOffline() {
        assumeTrue(RealCore.available)
        val vm = withAnUnsyncedTask()
        vm.shown(false)
        server.refused += "tok"
        server.down = false
        syncAfterFailed(vm)
        until("noted") { offMain { DeviceKeys(app).session() }?.ended == true }
        assertEquals(Phase.Ready, vm.states.value.phase)
        stop()

        server.down = true
        val next = start()
        val seen = mutableListOf<Any?>()
        until("the log-in") {
            next.states.value.let { s -> if (s.phase == Phase.Ready || s.browse != null) seen += s.phase }
            next.states.value.signInError == "locked"
        }
        assertEquals(emptyList<Any?>(), seen)
        assertNull(next.states.value.session)
        server.down = false
        logInAgain(next)
    }

    // @feature:app.move-in
    /**
     * What a second move from the old app leaves when its account was logged out there (its session is gone too:
     * no task shows, offline neither), or when both apps hold another master key (the same account's session
     * stays): nothing is sent, and after the log-in all of it is there and goes up.
     */
    @Test
    fun aStoreWithoutItsKeysWaitsForTheLogIn() {
        assumeTrue(RealCore.available)
        for (session in listOf(false, true)) {
            server.close()
            server = NewAccountServer()
            withAnUnsyncedTask()
            stop()
            offMain {
                val keys = DeviceKeys(app)
                unbindStore(app.noBackupFilesDir.resolve(AppViewModel.DB).path, keys.keptKey()!!, DeviceKeys.random32())
                if (!session) keys.forget()
            }
            for (down in listOf(true, false)) {
                server.down = down
                val pushed = server.pushed
                val before = server.asked.size
                val vm = start()
                val seen = mutableListOf<Any?>()
                until("the log-in") {
                    vm.states.value.let { s -> if (s.phase == Phase.Ready || s.browse != null) seen += s.phase }
                    vm.states.value.phase == Phase.SignedOut && !vm.states.value.signingIn
                }
                settle()
                if (!session) assertEquals(emptyList<Any?>(), seen)
                assertNull(vm.states.value.browse)
                assertFalse(server.asked.drop(before).any { it == "POST /sync/push" })
                assertEquals(pushed, server.pushed)
                if (!down) {
                    logInAgain(vm)
                    vm.logout(force = true)
                    until("logged out") { vm.states.value.phase == Phase.SignedOut }
                    settle()
                }
                stop()
            }
        }
    }

    // @feature:account.login
    /** Shown again before it was closed: ended then. */
    @Test
    fun aSessionRefusedOffScreenEndsOnceTheAppIsShownAgain() {
        assumeTrue(RealCore.available)
        val vm = withAnUnsyncedTask()
        vm.shown(false)
        server.refused += "tok"
        server.down = false
        syncAfterFailed(vm)
        until("noted") { offMain { DeviceKeys(app).session() }?.ended == true }
        vm.shown(true)
        until("the log-in") { vm.states.value.phase == Phase.SignedOut && !vm.states.value.signingIn }
        logInAgain(vm)
    }

    // @feature:account.login
    /** The old session's refusal comes in once its account logged in anew: the new session stays. */
    @Test
    fun aLateRefusalOfAnOldSessionLeavesTheNewLogIn() {
        assumeTrue(RealCore.available)
        val vm = withAnUnsyncedTask()
        val held = java.util.concurrent.CountDownLatch(1)
        server.refused += "tok"
        server.hold = held
        server.down = false
        val before = server.asked.size
        syncAfterFailed(vm)
        until("a sync under way") { server.asked.drop(before).any { it.startsWith("POST /sync/") } }
        vm.forgetHere()
        until("logged out") { vm.states.value.phase == Phase.SignedOut }
        settle()
        vm.signIn(server.url, "a@example.org", "a long enough password")
        until("logged in") { vm.states.value.phase == Phase.Ready }
        server.hold = null
        held.countDown()
        settle()
        until("synced") { vm.states.value.syncStatus == "idle" }
        assertEquals(Phase.Ready, vm.states.value.phase)
        assertEquals("tok2", vm.states.value.session?.token)
        assertEquals(false, offMain { DeviceKeys(app).session() }?.ended)
    }

    // @feature:account.logout @feature:capture.quick-add-over-apps
    /** Kept and not written yet as the log-out begins: it goes up first, and one typed from then on isn't taken. */
    @Test
    fun aTaskTypedOverOtherAppsGoesUpBeforeTheLogOut() {
        assumeTrue(RealCore.available)
        val vm = signedUp()
        until("synced") { vm.states.value.browse?.inbox != null && vm.states.value.syncStatus == "idle" }
        settle()
        val pushed = server.pushed
        assertEquals(QuickAdds.Kept.Kept, quickAdd("Buy milk"))
        vm.logout()
        until("on its way") { QuickAdds.leaving() || vm.states.value.phase == Phase.SignedOut }
        assertNotEquals(QuickAdds.Kept.Kept, quickAdd("Too late"))
        until("logged out") { vm.states.value.phase == Phase.SignedOut }
        settle()
        assertTrue(server.pushed > pushed)
        assertFalse(vm.states.value.changeNotSaved)
        assertFalse(QuickAdds.leaving())
    }

    // @feature:account.logout @feature:capture.quick-add-over-apps
    /** Asked and called off: what's typed over other apps is taken and written again. */
    @Test
    fun aLogOutCalledOffTakesTasksFromOutsideAgain() {
        assumeTrue(RealCore.available)
        val vm = withAnUnsyncedTask()
        vm.logout()
        until("asked") { vm.states.value.logoutUnsynced != null }
        assertFalse(vm.states.value.loggingOut)
        vm.keepLoggedIn()
        assertEquals(QuickAdds.Kept.Kept, quickAdd("Buy bread"))
        offMain { QuickAdds.write(app) }
        until("written") { !offMain { QuickAdds.any(app) } }
        assertTrue(vm.addTask("Buy eggs today", inbox = true))
        until("both of today") { vm.states.value.browse?.smart?.any { it.view == "today" && it.today == 2 } == true }
        server.down = false
        val pushed = server.pushed
        vm.sync()
        until("synced") { server.pushed > pushed && vm.states.value.syncStatus == "idle" }
    }

    // @feature:account.logout @feature:reminders.snooze
    /** Tapped or changed too late for the core: it goes with the account, and the start screen says so. */
    @Test
    fun aChangeTooLateForTheLogOutIsSaid() {
        assumeTrue(RealCore.available)
        val vm = signedUp()
        settle()
        offMain { PendingActions.add(app, JSONObject().put("feature", "reminder").put("event", "done").put("id", "t").put("occ", "2030-01-10").put("now", 1)) }
        vm.forgetHere(gone = OldCopy.What.Data)
        until("said") { vm.states.value.changeNotSaved }
        settle()
        assertTrue(offMain { PendingActions.all(app) }.isEmpty())

        vm.signIn(server.url, "a@example.org", "a long enough password")
        until("logged in") { vm.states.value.phase == Phase.Ready }
        assertFalse(vm.states.value.changeNotSaved)
        // A reminder only swiped away changes nothing.
        offMain { PendingActions.add(app, JSONObject().put("feature", "reminder").put("event", "seen").put("ids", JSONArray(listOf("t"))).put("at", 1).put("now", 1)) }
        vm.forgetHere(gone = OldCopy.What.Data)
        settle()
        assertFalse(vm.states.value.changeNotSaved)
        // An edit still on its way as the core closed.
        vm.listener.onSync(SyncNote.Failed("batch", "the engine was stopped"))
        until("said") { vm.states.value.changeNotSaved }
    }

    // @feature:account.logout @feature:comments.reply-edit-delete
    /** A comment's edit the core refused for the log-out: said by its own toast if that's called off, else by the start screen. */
    @Test
    fun aCommentsEditRefusedByTheLogOutIsSaid() {
        assumeTrue(RealCore.available)
        val vm = withAnUnsyncedTask()
        val refused = SyncNote.Failed("comment", "the engine was stopped", comment = CommentChange("c1", "edit"))
        vm.logout()
        assertTrue(vm.states.value.loggingOut)
        vm.listener.onSync(refused)
        until("asked") { vm.states.value.logoutUnsynced != null }
        assertEquals("notSaved" to "comments", vm.undoToast.value?.let { it.kind to it.call })
        vm.keepLoggedIn()

        vm.logout(force = true)
        vm.listener.onSync(refused)
        until("logged out") { vm.states.value.phase == Phase.SignedOut }
        assertTrue(vm.states.value.changeNotSaved)
        // Nor does its own toast wait for the next login, or come from one refused only now.
        assertNull(vm.undoToast.value)
        vm.listener.onSync(refused)
        settle()
        assertNull(vm.undoToast.value)
        assertTrue(vm.commentEdits.value.isEmpty())
    }

    private fun quickAdd(title: String) = offMain { QuickAdds.add(app, title, "", "", System.currentTimeMillis()) }

    // @feature:account.logout @feature:account.delete @feature:account.login-two-step
    /** The start screen says what was done, until the next log-in, which says how many backup codes are left. */
    @Test
    fun loggedOutIsSaidAndABackupCodeSaysHowManyAreLeft() {
        assumeTrue(RealCore.available)
        val vm = signedUp()
        assertNull(vm.states.value.leftAccount)
        vm.forgetHere(gone = OldCopy.What.Data)
        assertEquals(LeftAccount.LoggedOut, vm.states.value.leftAccount)
        settle()

        server.codesLeft = 7
        vm.signIn(server.url, "a@example.org", "a long enough password")
        until("asked for the code") { vm.states.value.twoStep && !vm.states.value.signingIn }
        vm.signInCode("abcd-efgh")
        until("logged in") { vm.states.value.phase == Phase.Ready }
        assertNull(vm.states.value.leftAccount)
        assertEquals("backupLeft" to 7, vm.undoToast.value?.let { it.kind to it.count })

        vm.forgetHere(gone = OldCopy.What.Account)
        assertEquals(LeftAccount.Deleted, vm.states.value.leftAccount)
        settle()
        // One that only leaves its store says nothing.
        vm.forgetHere()
        assertNull(vm.states.value.leftAccount)
    }

    /** Signed up and synced, then a task due today that couldn't be synced yet. */
    private fun withAnUnsyncedTask(): AppViewModel {
        val vm = signedUp()
        until("synced") { vm.states.value.browse?.inbox != null && vm.states.value.syncStatus == "idle" }
        // (What the first start writes goes up before.)
        settle()
        until("synced") { vm.states.value.syncStatus == "idle" }
        server.down = true
        assertTrue(vm.addTask("Buy milk today", inbox = true))
        until("its task") { today(vm) }
        until("not synced") { vm.states.value.syncStatus == "error" }
        return vm
    }

    /**
     * Syncs right after one that failed. The status says "error" a moment before the app hears that the failed sync
     * is over, and a sync asked for in that moment isn't sent: only its retry is, 15 s or more later. So: asked for
     * until one is out.
     */
    private fun syncAfterFailed(vm: AppViewModel) {
        fun pulls() = server.asked.count { it == "POST /sync/pull" }
        val before = pulls()
        until("a sync after the failed one") { (pulls() > before).also { out -> if (!out) vm.sync() } }
    }

    // @feature:sync.live
    /** The network went while a pull was out: back again, the next sync waited a minute for the one that hung (VPnHgBvN). */
    @Test
    fun backOnlineAPullThatHangsDoesntHoldUpTheNextSync() {
        assumeTrue(RealCore.available)
        val vm = signedUp()
        until("synced") { vm.states.value.browse?.inbox != null && vm.states.value.syncStatus == "idle" }
        settle()
        until("synced") { vm.states.value.syncStatus == "idle" }
        val hanging = server.hangNextPull()
        vm.sync()
        until("a pull that hangs") { hanging.asked }
        val pushed = server.pushed
        assertTrue(vm.addTask("Buy milk today", inbox = true))
        until("its task") { today(vm) }
        vm.online()
        until("its task on the server") { server.pushed > pushed && vm.states.value.syncStatus == "idle" }
        assertTrue(hanging.closed)
    }

    // @feature:account.logout
    /** Logged out while it hangs: the log-out's sync and what it waits for aren't given up. */
    @Test
    fun aPullThatHangsIsLeftToTheLogOut() {
        assumeTrue(RealCore.available)
        val vm = signedUp()
        until("synced") { vm.states.value.browse?.inbox != null && vm.states.value.syncStatus == "idle" }
        settle()
        until("synced") { vm.states.value.syncStatus == "idle" }
        val hanging = server.hangNextPull()
        vm.sync()
        until("a pull that hangs") { hanging.asked }
        vm.online()
        vm.logout()
        vm.online()
        // (The main thread's clock: well past the time a hung one gets.)
        repeat(20) {
            shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(500))
            Thread.sleep(20)
        }
        assertFalse(hanging.closed)
        hanging.letGo()
        until("logged out") { vm.states.value.phase == Phase.SignedOut }
        assertFalse(hanging.closed)
    }

    private fun today(vm: AppViewModel) = vm.states.value.browse?.smart?.any { it.view == "today" && it.today == 1 } == true

    /** The account's own log-in: its unsynced task is there, and goes up. */
    private fun logInAgain(vm: AppViewModel) {
        val pushed = server.pushed
        server.user = NewAccountServer.USER
        vm.signIn(server.url, "a@example.org", "a long enough password")
        until("logged in again (${vm.states.value.signInError})") { vm.states.value.phase == Phase.Ready }
        until("its task") { today(vm) }
        until("its task on the server") { server.pushed > pushed && vm.states.value.syncStatus == "idle" }
        assertEquals("tok2", offMain { DeviceKeys(app).session() }?.token)
    }

    private fun <T> offMain(work: () -> T): T {
        var out: Result<T>? = null
        thread { out = runCatching(work) }.join()
        return out!!.getOrThrow()
    }

    private val invitation get() = "com.ensydo.app://join?server=${URLEncoder.encode(server.url, "UTF-8")}&token=invited-here"

    /** A local profile with a task due today. */
    private fun localProfileWithATask(): AppViewModel {
        val vm = start()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.getStarted()
        until("its Inbox") { vm.states.value.phase == Phase.Ready && vm.states.value.browse?.inbox != null }
        until("added") { vm.addTask("Came along today", inbox = true) }
        until("its task") { vm.states.value.browse?.smart?.any { it.view == "today" && it.today == 1 } == true }
        return vm
    }

    /** Lets what was started run its course. */
    private fun settle() = repeat(25) {
        shadowOf(Looper.getMainLooper()).idle()
        Thread.sleep(20)
    }

    /** The lists on the server once this device has synced twice more (a second Inbox would be a second list). */
    private fun inboxesOnTheServer(vm: AppViewModel): Int {
        repeat(2) {
            val before = server.asked.count { it == "POST /sync/pull" }
            vm.sync()
            until("a sync") { server.asked.count { it == "POST /sync/pull" } > before && vm.states.value.syncStatus == "idle" }
        }
        return server.lists.size
    }

    private fun start() = ViewModelProvider.create(store, viewModelFactory { initializer { AppViewModel(app) } })[AppViewModel::class]

    // @feature:attachments.add
    /** A server restored from an older dump lost the file: this device has its copy, and nothing sent it again (8cg0xMcF). */
    @Test
    fun aFileTheServerLostGoesUpAgainAfterASync() {
        assumeTrue(RealCore.available)
        val vm = signedUp()
        until("the Inbox open") { vm.states.value.browse?.inbox?.id?.let { it == vm.states.value.spaceId } == true }
        assertTrue(vm.addTask("Passport", inbox = true))
        until("its task") { vm.addEnds.newest != null }
        val task = vm.addEnds.newest!!
        val scan = Uri.parse("content://scans/1")
        shadowOf(app.contentResolver).registerInputStreamSupplier(scan) { "my passport".byteInputStream() }
        vm.attachments.attachStaged(task, listOf(DraftFile("d1", scan, "scan.txt", 11, "text/plain")), System.currentTimeMillis())
        until("the file there") { server.files.size == 1 }
        val sent = server.files.entries.single().let { it.key to it.value.toList() }
        until("it's on the task") { vm.files.uploads.value.isEmpty() }

        server.files.clear()
        server.epoch = "restored"
        vm.sync()
        until("the file there again") { server.files.isNotEmpty() }
        assertEquals(sent, server.files.entries.single().let { it.key to it.value.toList() })
    }

    // @feature:billing.trial
    /**
     * A trial ended without a plan: before the server copy goes, this phone fetches the files it never opened and
     * holds them where Android doesn't clear them (zrVb0iBW); a log-out takes them.
     */
    @Test
    fun theFilesAreHeldHereBeforeTheServerCopyGoes() {
        assumeTrue(RealCore.available)
        val vm = signedUp()
        until("the Inbox open") { vm.states.value.browse?.inbox?.id?.let { it == vm.states.value.spaceId } == true }
        val task = added(vm, "Passport")
        val (here, cleared) = listOf("here.txt", "cleared.txt").map { attached(vm, task, it) }
        synced(vm)
        // One of them Android cleared from the cache since.
        assertTrue(File(Transfers.keptOf(app), "$cleared.kept").delete())
        fun held() = Transfers.heldOf(app).list().orEmpty().toSet()
        assertEquals(emptySet<String>(), held())

        server.plan = """{"plan":"free","status":"paused","until":"2026-12-10T11:00:00Z","syncs":false,"given":true,"trial":true,"deletes":"2099-01-01T00:00:00.000Z"}"""
        vm.planRead()
        until("both held") { held() == setOf("$here.kept", "$cleared.kept") }
        val sent = server.files.entries.associate { it.key.substringAfterLast('/') + ".kept" to it.value.toList() }
        assertEquals(sent, held().associateWith { File(Transfers.heldOf(app), it).readBytes().toList() })

        // The server copy went, and a plan came: they go up again from here.
        server.files.clear()
        server.epoch = "emptied"
        vm.sync()
        until("the files there again") { filesThere() == setOf(here, cleared) }

        vm.forgetHere(gone = OldCopy.What.Data)
        until("none held after a log-out") { held().isEmpty() }
    }

    // @feature:attachments.remove
    /** Nothing on a phone deleted a removed file: it stayed on the server for good (ZF7eDKR5). */
    @Test
    fun aRemovedFileGoesFromTheServerADayLaterAndOneTakenBackStays() {
        assumeTrue(RealCore.available)
        val vm = signedUp()
        until("the Inbox open") { vm.states.value.browse?.inbox?.id?.let { it == vm.states.value.spaceId } == true }
        val task = added(vm, "Passport")
        val (gone, back) = listOf("gone.txt", "back.txt").map { attached(vm, task, it) }
        vm.removeAttachment(task, gone)
        vm.removeAttachment(task, back)
        settle()
        assertTrue(vm.attachments.restore(task, back, System.currentTimeMillis()))
        settle()
        synced(vm)
        // Its Undo may still come.
        assertEquals(setOf(gone, back), filesThere())

        later(days = 2)
        // However late: an Undo that still shows must find the file.
        val toast = vm.undoToast.value!!
        synced(vm)
        assertEquals(setOf(gone, back), filesThere())

        vm.undoGone(toast)
        synced(vm)
        until("the removed one gone") { gone !in filesThere() }
        settle()
        assertEquals(setOf(back), filesThere())
    }

    // @feature:history.trash
    /** Without a server nothing emptied a phone's trash (ZF7eDKR5). Its files are the only copies: they stay. */
    @Test
    fun aLocalProfilesOldTrashGoesAfterThirtyDaysAndNothingElse() {
        assumeTrue(RealCore.available)
        lateinit var ids: List<String>
        localProfileWithATask().let { vm ->
            ids = listOf("Old", "Restored", "Kept").map { added(vm, it) }
            val scan = attached(vm, ids[2], "scan.txt", server = false)
            vm.trash(ids[0])
            vm.trash(ids[1])
            vm.removeAttachment(ids[2], scan)
            settle()
        }
        val files = localFiles()
        assertEquals(1, files.size)
        // Seen in the trash first now: the thirty days count from here too.
        later(days = 40)
        openedOnce()
        assertEquals(ids.toSet(), stored(ids))
        later(days = 69)
        openedOnce { vm -> vm.restoreTask(ids[1]) }
        assertEquals(ids.toSet(), stored(ids))
        later(days = 71)
        openedOnce()
        assertEquals(ids.drop(1).toSet(), stored(ids))
        assertEquals(files, localFiles())
    }

    /** The app's clock, [days] from now. */
    private fun later(days: Long) {
        AppViewModel.clock = { System.currentTimeMillis() + days * 24 * 60 * 60 * 1000 }
    }

    /** Task [title], once it's written: its id. */
    private fun added(vm: AppViewModel, title: String): String {
        val before = vm.addEnds.newest
        assertTrue(vm.addTask(title, inbox = true))
        until("$title added") { vm.addEnds.newest != before }
        return vm.addEnds.newest!!
    }

    /** File [name] on [task]: its id. */
    private fun attached(vm: AppViewModel, task: String, name: String, server: Boolean = true): String {
        fun there() = if (server) filesThere() else localFiles().map { it.removeSuffix(".local") }.toSet()
        val before = there()
        val uri = Uri.parse("content://scans/$name")
        shadowOf(app.contentResolver).registerInputStreamSupplier(uri) { name.byteInputStream() }
        vm.attachments.attachStaged(task, listOf(DraftFile(name, uri, name, name.length.toLong(), "text/plain")), System.currentTimeMillis())
        until("$name there") { there().size > before.size && vm.files.uploads.value.isEmpty() }
        return (there() - before).single()
    }

    private fun filesThere() = server.files.keys.map { it.substringAfterLast('/') }.toSet()

    private fun localFiles() = Transfers.localOf(app).list().orEmpty().filter { it.endsWith(".local") }.toSet()

    /** The settings as the app follows them, one for the activity. */
    private fun settingsOf(vm: AppViewModel) =
        ViewModelProvider.create(store, viewModelFactory { initializer { SettingsViewModel(vm.screens) } })[SettingsViewModel::class]

    private fun shown(settings: SettingsViewModel) = (settings.state.value as? ScreenState.Ready)?.model

    /** A sync, and what follows it. */
    private fun synced(vm: AppViewModel) {
        val before = server.asked.count { it == "POST /sync/pull" }
        vm.sync()
        until("a sync") { server.asked.count { it == "POST /sync/pull" } > before && vm.states.value.syncStatus == "idle" }
        settle()
    }

    /** Starts the app anew, lets it settle, and closes it. */
    private fun openedOnce(work: (AppViewModel) -> Unit = {}) {
        stop()
        val vm = start()
        until("open") { vm.states.value.phase == Phase.Ready && vm.states.value.browse?.inbox != null }
        settle()
        work(vm)
        settle()
        stop()
    }

    /** Which of records [ids] this phone has (while the app is stopped). */
    private fun stored(ids: List<String>): Set<String> =
        SQLiteDatabase.openDatabase(app.noBackupFilesDir.resolve("ensydo.db").path, null, SQLiteDatabase.OPEN_READONLY).use { db ->
            ids.filter { id -> db.rawQuery("select 1 from records where id = ?", arrayOf(id)).use { it.moveToFirst() } }.toSet()
        }

    // @feature:account.change-email
    /** Another device moved the account: this one, still logged in, would call the right password wrong. */
    @Test
    fun anAddressChangedOnAnotherDeviceIsHeardAtTheNextVisitToSettings() {
        assumeTrue(RealCore.available)
        signedUp().let { vm ->
            vm.accountSettingsShown()
            until("confirmed") { vm.states.value.accountSettings.emailVerified == true }
            vm.accountSettingsLeft()
            server.email = "b@example.org"
            vm.accountSettingsShown()
            until("the new address") { vm.states.value.session?.email == "b@example.org" }
            until("it's kept") { DeviceKeys(app).session()?.email == "b@example.org" }
        }
        stop()
        val vm = start()
        until("signed in") { vm.states.value.phase == Phase.Ready }
        assertEquals("b@example.org", vm.states.value.session?.email)
    }

    // @feature:account.change-email
    /** The server moved the account, and its answer got lost: the address is asked for once the network is back. */
    @Test
    fun anEmailChangeWhoseAnswerGotLostIsFoundOutOnceOnline() {
        assumeTrue(RealCore.available)
        val vm = signedUp()
        until("its Inbox") { vm.states.value.browse?.inbox != null }
        server.cut = true
        vm.changeEmail(" B@example.org ", "a long enough password", "123456")
        until("it failed") { vm.states.value.accountSettings.emailChange.error != null }
        assertEquals("b@example.org", server.email)
        assertEquals("a@example.org", vm.states.value.session?.email)
        until("asked in vain") { "GET /me" in server.asked.dropWhile { it != "POST /auth/email/change" } }
        server.cut = false
        until("the new address") {
            vm.online()
            vm.states.value.session?.email == "b@example.org"
        }
        assertEquals("b@example.org", vm.states.value.accountSettings.emailChange.done)
        assertNull(vm.states.value.accountSettings.emailChange.error)
    }

    // @feature:account.change-email
    /** The form opened again while a change still runs stays busy: a second one can't overtake it. */
    @Test
    fun theFormOpenedAgainWhileTheAddressChangesStaysBusy() {
        assumeTrue(RealCore.available)
        val vm = signedUp()
        until("its Inbox") { vm.states.value.browse?.inbox != null }
        vm.changeEmail("b@example.org", "a long enough password", "123456")
        until("it runs") { vm.states.value.accountSettings.emailChange.busy }
        vm.accountFormOpened()
        assertTrue(vm.states.value.accountSettings.emailChange.busy)
        until("moved") { vm.states.value.session?.email == "b@example.org" }
        assertFalse(vm.states.value.accountSettings.emailChange.busy)
    }

    private fun signedUp(): AppViewModel {
        val vm = start()
        until("signed out") { vm.states.value.phase == Phase.SignedOut }
        vm.startSignUp(server.url)
        until("asked how to sign up") { !vm.states.value.signingIn }
        vm.signUp(server.url, "a@example.org", "a long enough password")
        until("signed up") { vm.states.value.phase == Phase.Ready }
        return vm
    }

    private fun stop() {
        store.clear()
        store = ViewModelStore()
        shadowOf(Looper.getMainLooper()).idle()
        ReminderActions.closing.await(System.nanoTime() + 5_000_000_000L)
    }

    private fun until(what: String, test: () -> Boolean) {
        val end = System.currentTimeMillis() + 30_000
        while (!test()) {
            check(System.currentTimeMillis() < end) { "never: $what; asked: ${server.asked.takeLast(12)}, ${store.keys().mapNotNull { (store[it] as? AppViewModel)?.states?.value?.let { s -> "${s.phase} ${s.signInError} ${s.syncStatus}" } }}" }
            // (With its clock: what waits a moment, as a push does, comes too.)
            shadowOf(Looper.getMainLooper()).idleFor(java.time.Duration.ofMillis(20))
            Thread.sleep(20)
        }
    }
}

/** What a server answers to a new account's app: nothing stored yet, then what the app pushed ([down]: no sync gets through). */
private class NewAccountServer : AutoCloseable {
    private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    val url = "http://127.0.0.1:${socket.localPort}"
    val asked = CopyOnWriteArrayList<String>()

    /** The sign-ups' bodies. */
    val signUps = CopyOnWriteArrayList<String>()

    @Volatile
    var down = false

    /** The account's address. */
    @Volatile
    var email = "a@example.org"

    /** The account's plan, as `/me` says it. */
    @Volatile
    var plan = "null"

    /** The connection breaks once an email change went through, before its answer. */
    @Volatile
    var cut = false

    /** The tokens of sessions that ended. */
    val refused = CopyOnWriteArraySet<String>()

    /** What every sync gets instead of its answer, if anything; [hold]: what a refused one waits for first. */
    @Volatile
    var syncs: Pair<Int, String>? = null

    @Volatile
    var hold: java.util.concurrent.CountDownLatch? = null

    /** One pull that gets no answer until [letGo]; [closed]: the phone hung up on it. */
    class Hanging {
        @Volatile
        var asked = false

        @Volatile
        var closed = false
        private val go = java.util.concurrent.CountDownLatch(1)

        fun letGo() = go.countDown()

        /** False when the phone hung up. */
        fun wait(s: Socket): Boolean {
            asked = true
            s.soTimeout = 20
            while (go.count > 0) {
                try {
                    if (s.getInputStream().read() < 0) closed = true
                } catch (_: java.net.SocketTimeoutException) {
                } catch (_: java.io.IOException) {
                    closed = true
                }
                if (closed) return false
            }
            return true
        }
    }

    private val hanging = java.util.concurrent.atomic.AtomicReference<Hanging?>()

    fun hangNextPull() = Hanging().also(hanging::set)

    /** What the answer to `/me` waits for, if anything. */
    @Volatile
    var holdMe: java.util.concurrent.CountDownLatch? = null

    /** Who a log-in is. */
    @Volatile
    var user = USER

    /** Two-step sign-in is on: how many backup codes are left after the one used. */
    @Volatile
    var codesLeft: Int? = null

    /** The key blobs the accounts put here, as JSON. */
    private val blobs = java.util.concurrent.ConcurrentHashMap<String, String>()

    /** How many records came. */
    val pushed: Long @Synchronized get() = seq

    /** The records pushed, by space and id, and the lists they made. */
    private val records = LinkedHashMap<Pair<Any?, Any?>, Map<String, Any?>>()
    val lists = CopyOnWriteArraySet<String>()
    private val deleted = HashSet<String>()

    /** The files uploaded (sealed), by path. */
    val files = ConcurrentHashMap<String, ByteArray>()

    /** Another one: the server's database was restored. */
    @Volatile
    var epoch = "first"
    private var seq = 0L

    init {
        thread(isDaemon = true) {
            while (!socket.isClosed) runCatching { socket.accept() }.onSuccess { s -> thread(isDaemon = true) { runCatching { s.use(::serve) } } }
        }
    }

    override fun close() = socket.close()

    private fun serve(s: Socket) {
        val input = s.getInputStream().bufferedReader(Charsets.ISO_8859_1)
        val lines = generateSequence { input.readLine()?.ifEmpty { null } }.toList()
        val head = lines.drop(1).associate { it.substringBefore(':').lowercase() to it.substringAfter(':').trim() }
        val body = ByteArray(head["content-length"]?.toInt() ?: 0) { input.read().toByte() }
        val (method, path) = lines.first().split(' ')
        val ask = "$method ${path.removePrefix("/api")}"
        asked += ask
        if (ask == "POST /auth/password/signup") signUps += String(body, Charsets.UTF_8)
        if (ask == "GET /me") holdMe?.await()
        if (ask == "POST /sync/pull" && hanging.getAndSet(null)?.wait(s) == false) return
        val token = head["authorization"]?.removePrefix("Bearer ")
        val (status, answer) = when {
            token in refused && !ask.startsWith("POST /auth/") -> {
                if ("/sync/" in ask) hold?.await()
                401 to """{"error":"unauthenticated"}""".toByteArray()
            }
            "/sync/" in ask && syncs != null -> syncs!!.let { it.first to it.second.toByteArray() }
            else -> answer(ask, body)
        }
        if (cut && (ask == "POST /auth/email/change" || ask == "GET /me")) return
        s.getOutputStream().run {
            write("HTTP/1.1 $status Status\r\nContent-Length: ${answer.size}\r\nConnection: close\r\n\r\n".toByteArray())
            write(answer)
            flush()
        }
    }

    private fun answer(ask: String, body: ByteArray): Pair<Int, ByteArray> = when (ask) {
        "GET /auth/methods" -> json("""{"password":true,"signup":"open"}""")
        "POST /auth/password/signup" -> json("""{"token":"tok"}""")
        "POST /auth/invitation" -> json("""{"from":"Ann","email":"a@example.org"}""")
        "POST /auth/password/login" -> json(if (codesLeft == null) """{"token":"tok2"}""" else """{"twoStep":"c1"}""")
        "POST /auth/two-step" -> json("""{"token":"tok2","backupLeft":$codesLeft}""")
        "GET /me" -> json("""{"id":"$user","email":"$email","emailVerified":true,"plan":$plan}""")
        "GET /instance" -> json("""{"billing":{"prices":[],"sandbox":false,"trialDays":14,"trialKeepDays":30}}""")
        "POST /auth/email/change" -> json("{}").also { email = org.json.JSONObject(String(body, Charsets.UTF_8)).getString("email") }
        "PUT /keys" -> json("""{"rev":1}""").also { blobs[user] = org.json.JSONObject(String(body, Charsets.UTF_8)).getJSONObject("blob").toString() }
        "GET /keys" -> blobs[user]?.let { json("""{"blob":$it,"rev":1}""") } ?: (404 to """{"error":"not_found"}""".toByteArray())
        "PUT /session/key", "PUT /identity", "PUT /reminders" -> json("{}")
        "GET /shares" -> json("""{"shares":[]}""")
        "GET /groups" -> json("""{"groups":[]}""")
        "POST /sync/pull" -> if (down) 503 to ByteArray(0) else 200 to pack(pull(Unpack(body).value() as Map<*, *>))
        "POST /sync/push" -> if (down) 503 to ByteArray(0) else 200 to pack(push(Unpack(body).value() as Map<*, *>))
        "POST /files/missing" -> json(missing(String(body, Charsets.UTF_8)))
        else -> if (ask.startsWith("PUT /spaces/") && "/files/" in ask) {
            files[ask.removePrefix("PUT ").substringBefore('?')] = body
            json("{}")
        } else if (ask.startsWith("GET /spaces/") && "/files/" in ask) {
            files[ask.removePrefix("GET ")]?.let { 200 to it } ?: (404 to """{"error":"not_found"}""".toByteArray())
        } else if (ask.startsWith("DELETE /spaces/") && "/files/" in ask) {
            files.remove(ask.removePrefix("DELETE "))
            json("{}")
        } else {
            404 to """{"error":"not_found"}""".toByteArray()
        }
    }

    /** Which of the files asked about aren't here. */
    private fun missing(ask: String): String {
        val asked = org.json.JSONObject(ask).getJSONArray("files")
        val gone = (0 until asked.length()).map { asked.getJSONObject(it) }.filter { !files.containsKey("/spaces/${it.getString("space")}/files/${it.getString("id")}") }
        return org.json.JSONObject().put("missing", org.json.JSONArray(gone)).toString()
    }

    private fun json(body: String) = 200 to body.toByteArray()

    /** Every record past the asker's cursors. */
    @Synchronized
    private fun pull(ask: Map<*, *>): Map<String, Any?> {
        val cursors = ask["cursors"] as Map<*, *>
        // (Only the first account's records and lists are kept.)
        if (user != USER) return mapOf("spaces" to listOf(mapOf("id" to user, "kind" to "personal", "role" to "owner", "members" to 1L)), "records" to emptyList<Any>(), "purged" to emptyList<Any>(), "cursors" to mapOf(user to seq), "more" to false)
        val spaces = listOf(USER) + lists
        return mapOf(
            "spaces" to spaces.map { mapOf("id" to it, "kind" to if (it == USER) "personal" else "list", "role" to "owner", "members" to 1L) },
            "records" to records.values.filter { (it["seq"] as Long) > (cursors[it["space_id"]] as Long? ?: 0L) },
            "purged" to emptyList<Any>(),
            "cursors" to spaces.associateWith { seq },
            "more" to false,
            "epoch" to epoch,
        )
    }

    /** Another device deletes list [id] for good. */
    @Synchronized
    fun deleteList(id: String) {
        lists -= id
        deleted += id
        records.keys.removeAll { it.first == id }
    }

    /** Keeps what's pushed; a space it doesn't know is a new list, a deleted one's records are refused. */
    @Synchronized
    private fun push(ask: Map<*, *>): Map<String, Any?> {
        val (refused, taken) = (ask["records"] as List<*>).map { r -> (r as Map<*, *>).entries.associate { (k, v) -> k as String to v } }.partition { it["space_id"] in deleted }
        val accepted = taken.map { at ->
            val space = at["space_id"] as String
            if (space != USER && user == USER) lists += space
            seq++
            if (user != USER) return@map mapOf("space_id" to space, "id" to at["id"], "seq" to seq)
            records[space to at["id"]] = listOf("space_id", "id", "key_id", "ciphertext").associateWith { at[it] } + ("seq" to seq)
            mapOf("space_id" to space, "id" to at["id"], "seq" to seq)
        }
        return mapOf("accepted" to accepted) + listOf("conflicts", "purged").associateWith { emptyList<Any>() } + ("deleted_spaces" to refused.map { it["space_id"] }.distinct())
    }

    /** The sync's MessagePack, always with the longest heads. */
    private fun pack(value: Any?): ByteArray = ByteArrayOutputStream().also { put(DataOutputStream(it), value) }.toByteArray()

    private fun put(out: DataOutputStream, value: Any?) {
        when (value) {
            null -> out.write(0xc0)
            is Boolean -> out.write(if (value) 0xc3 else 0xc2)
            is Long -> { out.write(0xcf); out.writeLong(value) }
            is String -> { out.write(0xdb); value.toByteArray().let { out.writeInt(it.size); out.write(it) } }
            is ByteArray -> { out.write(0xc6); out.writeInt(value.size); out.write(value) }
            is List<*> -> { out.write(0xdd); out.writeInt(value.size); value.forEach { put(out, it) } }
            is Map<*, *> -> { out.write(0xdf); out.writeInt(value.size); value.forEach { (k, v) -> put(out, k); put(out, v) } }
            else -> error("not packed: $value")
        }
    }

    /** Reads the MessagePack the app sends (no floats, no negative numbers). */
    private class Unpack(bytes: ByteArray) {
        private val data = DataInputStream(bytes.inputStream())

        fun value(): Any? = when (val head = data.readUnsignedByte()) {
            in 0x00..0x7f -> head.toLong()
            in 0x80..0x8f -> map(head and 0x0f)
            in 0x90..0x9f -> list(head and 0x0f)
            in 0xa0..0xbf -> String(bytes(head and 0x1f))
            0xc0 -> null
            0xc2 -> false
            0xc3 -> true
            0xc4 -> bytes(data.readUnsignedByte())
            0xc5 -> bytes(data.readUnsignedShort())
            0xc6 -> bytes(data.readInt())
            0xcc -> data.readUnsignedByte().toLong()
            0xcd -> data.readUnsignedShort().toLong()
            0xce -> data.readInt().toLong() and 0xffffffffL
            0xcf -> data.readLong()
            0xd9 -> String(bytes(data.readUnsignedByte()))
            0xda -> String(bytes(data.readUnsignedShort()))
            0xdb -> String(bytes(data.readInt()))
            0xdc -> list(data.readUnsignedShort())
            0xdd -> list(data.readInt())
            0xde -> map(data.readUnsignedShort())
            0xdf -> map(data.readInt())
            else -> error("not read: $head")
        }

        private fun bytes(n: Int) = ByteArray(n).also(data::readFully)

        private fun list(n: Int) = List(n) { value() }

        private fun map(n: Int) = buildMap { repeat(n) { put(value(), value()) } }
    }

    companion object {
        const val USER = "0190a000-0000-7000-8000-000000000001"
    }
}
