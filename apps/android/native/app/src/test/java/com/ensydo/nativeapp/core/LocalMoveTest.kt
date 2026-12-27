package com.ensydo.nativeapp.core

import java.io.File
import java.util.concurrent.Executors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.runBlocking
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/**
 * Start syncing and the question after the log-in ([LocalMove]): the profile's tasks are kept
 * until an account (or the profile again) has them, or an explicit Delete.
 */
@RunWith(RobolectricTestRunner::class)
class LocalMoveTest {
    @get:Rule
    val dir = TemporaryFolder()

    // The file's work on a thread of its own, as on the phone (never the main thread).
    private val disk = Executors.newSingleThreadExecutor()

    @After
    fun stop() = disk.shutdown()

    private val bundle = JSONObject().put("v", 1).put("userId", "profile-1").put("records", "…").toString()
    private val made = LocalCounts(2, listOf("Garden"), 0, 0)
    private val account = Session("https://example.com", "ada@example.com", "account-1", "token")

    private val other = Session("https://example.com", "bob@example.com", "account-2", "token")

    private inner class Setup {
        val file by lazy { File(dir.root, "device/local-move") }
        /** The thread the kept move was last read on. */
        var readOn: Thread? = null
        /** What reached the disk, in order: a file's bytes synced, a rename, a directory synced. */
        val synced = mutableListOf<String>()
        val moves = LocalMoves(
            file,
            seal = { "sealed:$it" },
            open = { f -> readOn = Thread.currentThread(); f.takeIf { it.exists() }?.readText()?.removePrefix("sealed:") },
            syncFile = { synced += "file" },
            syncDir = { d -> synced += if (file.exists()) "dir" else "dir-before-rename"; assertEquals(file.parentFile, d) },
        )
        val sent = mutableListOf<JSONObject>()
        /** Everything the move did, in order. */
        val log = mutableListOf<String>()
        var left = 0
        var opened: Pair<String, JSONObject>? = null
        var asked: LocalTasksAsk? = null
        var failed: String? = null
        /** What [LocalMove.Host.notBack] said: (kept, broken), and whether the store was another's. */
        var notBack: Pair<Boolean, Boolean>? = null
        var bound: Boolean? = null
        /** What [LocalMove.Host.waiting] was told last. */
        var waiting: LocalCounts? = null
        /** The time the move reads ([LocalMove]'s clock). */
        var now = 0L
        /** [LocalMove.Host.left] is cut short (its scope cancelled meanwhile). */
        var leftFails = false
        /** What [LocalMove.Host.unsentFiles] says: photos or scans taken here not attached yet. */
        var filesLeft = false
        /** What [LocalMove.Host.restoringFiles] says. */
        var restoring = false
        /** The attachments stored on the phone ([LocalMove.Host.storedFiles]); null: they can't be listed. */
        var stored: List<String>? = emptyList()
        /** What [LocalMove.Host.sendFiles] answers: how many the server still lacks, null when it couldn't. */
        var lacks: Int? = 0
        /** What runs while they go up. */
        var whileSending: suspend () -> Unit = {}
        /** What [LocalMove.Host.filesWaiting] was told, in order. */
        val filesWaiting = mutableListOf<Int>()
        /** What [LocalMove.Host.moving] was told, in order. */
        val moving = mutableListOf<Boolean>()
        val move = LocalMove(
            CoroutineScope(Dispatchers.Unconfined),
            moves,
            object : LocalMove.Host {
                override fun run(event: (Long) -> JSONObject): Boolean {
                    sent += event(1)
                    log += "run:" + sent.last().getString("event")
                    return true
                }

                override suspend fun unsentFiles() = filesLeft

                override fun restoringFiles() = restoring

                override suspend fun storedFiles() = stored ?: throw java.io.IOException("not listed")

                override suspend fun sendFiles(files: List<String>): Int? {
                    log += "send:" + files.joinToString(",")
                    whileSending()
                    return lacks
                }

                override suspend fun filesSent(files: List<String>) {
                    log += "sent:" + files.joinToString(",") + if (file.exists()) ":kept" else ""
                    stored = stored.orEmpty() - files.toSet()
                }

                override suspend fun deleteFiles() {
                    log += "deleteFiles"
                    stored = emptyList()
                }

                override fun filesWaiting(n: Int) {
                    filesWaiting += n
                }

                override suspend fun left() {
                    if (leftFails) throw kotlinx.coroutines.CancellationException("the scope went")
                    // The session file goes on another thread: the next step waits for it.
                    kotlinx.coroutines.yield()
                    this@LocalMoveTest.disk.submit {}.get()
                    left++
                    log += "left"
                }

                override suspend fun reopen() = true

                override suspend fun openLocal(userId: String, first: JSONObject): Boolean {
                    opened = userId to first
                    log += "openLocal"
                    return true
                }

                override fun ask(ask: LocalTasksAsk?) {
                    asked = ask
                }

                override fun failed(code: String) {
                    failed = code
                }

                override fun notBack(kept: Boolean, broken: Boolean, bound: Boolean) {
                    notBack = kept to broken
                    this@Setup.bound = bound
                }

                override fun waiting(counts: LocalCounts?) {
                    waiting = counts
                }

                override fun moving(on: Boolean) {
                    moving += on
                    log += "moving:$on"
                }

                override fun ownAdded() {
                    log += "ownAdded"
                }
            },
            io = this@LocalMoveTest.disk.asCoroutineDispatcher(),
            retryAfter = 0,
            clock = { now },
        )

        /** The file's work so far is done. */
        fun settle() = repeat(3) { this@LocalMoveTest.disk.submit {}.get() }

        val last get() = sent.last().getString("event")

        /** Reads the kept move, as a start does. */
        fun load() = kotlinx.coroutines.runBlocking { move.load() }

        fun kept(): PendingMove? = this@LocalMoveTest.disk.submit<PendingMove?> { moves.read() }.get()

        /** A profile that started syncing: its bundle kept, the store cleared. */
        fun started(counts: LocalCounts = made) {
            move.startSyncing()
            move.done(LocalPacked(bundle, counts, "profile-1"))
            settle()
            move.done(AccountNote.SignedOut)
            settle()
        }
    }

    @Test
    fun startSyncingClearsTheStoreOnlyOnceTheBundleIsKept() {
        val s = Setup()
        s.move.startSyncing()
        assertEquals("packLocal", s.last)
        s.move.done(LocalPacked(bundle, made, "profile-1"))
        s.settle()
        // Kept sealed, and read back for the core to check.
        assertTrue(s.file.readText().startsWith("sealed:"))
        assertEquals("leaveLocal", s.last)
        assertEquals(bundle, s.sent.last().getString("bundle"))
        assertEquals(0, s.left)
        s.move.done(AccountNote.SignedOut)
        s.settle()
        assertEquals(1, s.left)
        assertEquals("profile-1", s.move.pending?.userId)
    }

    @Test
    fun aProfileTheCoreWontClearKeepsItsTasksAndDropsTheCopy() {
        val s = Setup()
        s.move.startSyncing()
        s.move.done(LocalPacked(bundle, made, "profile-1"))
        s.settle()
        s.move.done(AccountNote.Failed("not_this_profile"))
        s.settle()
        assertEquals(0, s.left)
        assertNull(s.move.pending)
        assertFalse(s.file.exists())
        // And it says so (review item 8).
        assertEquals("not_this_profile", s.failed)
        assertFalse(s.move.busy)
    }

    // @feature:sync.local-tasks-choice
    @Test
    fun aSignedInAccountAsksAndTheTasksGoOnlyOnceTheServerHasThem() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        assertEquals(made, s.asked?.counts)
        assertEquals("leaveLocal", s.last)
        s.move.add()
        s.settle()
        assertEquals("addLocal", s.last)
        assertTrue(s.sent.last().getBoolean("join"))
        // In, but not all on the server: kept, answered, and checked at the next start, quietly.
        s.move.done(LocalAdded(synced = false))
        s.settle()
        assertNull(s.asked)
        assertEquals(true, s.kept()?.join)
        val again = Setup()
        again.load()
        again.move.opened(account, newAccount = false)
        again.settle()
        assertEquals("checkLocal", again.last)
        assertNull(again.asked)
        again.move.done(LocalAdded(synced = true))
        again.settle()
        assertFalse(again.file.exists())
    }

    // @feature:sync.local-tasks-choice
    @Test
    fun anAddThatFailsOffersTryAgainAndKeepsTheTasks() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(AccountNote.Failed("unreachable"))
        assertEquals(LocalTasksAsk(made, error = "unreachable", retry = true), s.asked)
        assertNotNull(s.kept())
    }

    // @feature:sync.start
    @Test
    fun aNewAccountTakesTheTasksWithoutAQuestion() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = true)
        s.settle()
        assertNull(s.asked)
        assertEquals("addLocal", s.last)
        assertFalse(s.sent.last().getBoolean("join"))
    }

    @Test
    fun nothingMadeGoesWithoutAQuestion() {
        val s = Setup()
        s.started(LocalCounts(0, emptyList(), 0, 0))
        s.move.opened(account, newAccount = false)
        s.settle()
        assertNull(s.asked)
        assertFalse(s.file.exists())
    }

    // @feature:sync.local-tasks-choice
    @Test
    fun keepSignsOutOfTheAccountAndTheProfileComesBackWithItsTasks() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.keep()
        s.settle()
        assertEquals("signOut", s.last)
        assertFalse(s.sent.last().getBoolean("force"))
        s.move.done(AccountNote.SignedOut)
        s.settle()
        assertNull(s.asked)
        assertEquals(2, s.left)
        assertEquals("restoreLocal", s.last)
        s.move.done(LocalRestored("profile-1"))
        s.settle()
        assertEquals("profile-1", s.opened?.first)
        assertEquals("addLocal", s.opened?.second?.getString("event"))
        assertTrue(s.file.exists())
        s.move.done(LocalAdded(synced = true))
        s.settle()
        assertFalse(s.file.exists())
    }

    @Test
    fun keepWithChangesNotOnTheServerStaysOnTheQuestion() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.keep()
        s.settle()
        s.move.done(AccountNote.Failed("unsynced", count = 1))
        assertEquals("unsynced", s.asked?.error)
        assertEquals(1, s.left)
        assertTrue(s.file.exists())
    }

    // @feature:sync.local-tasks-choice
    @Test
    fun onlyDeleteDropsTheTasks() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.settle()
        assertTrue(s.file.exists())
        s.move.delete()
        s.settle()
        assertNull(s.asked)
        assertFalse(s.file.exists())
    }

    /** The bundle is on disk for good before the store may be cleared (review item 2). */
    // @feature:sync.start
    @Test
    fun theBundleIsSyncedToDiskBeforeTheLeave() {
        val s = Setup()
        s.move.startSyncing()
        s.move.done(LocalPacked(bundle, made, "profile-1"))
        s.settle()
        assertEquals(listOf("file", "dir"), s.synced)
        assertEquals("leaveLocal", s.last)
    }

    /** A disk that can't sync: no leave, the store stays. */
    @Test
    fun aBundleThatCantBeSyncedKeepsTheStore() {
        val s = Setup()
        val failing = LocalMoves(s.file, seal = { it }, open = { null }, syncFile = { throw java.io.IOException("full") })
        val sent = mutableListOf<String>()
        var failed: String? = null
        val move = LocalMove(
            CoroutineScope(Dispatchers.Unconfined),
            failing,
            object : LocalMove.Host {
                override fun run(event: (Long) -> JSONObject) = true.also { sent += event(1).getString("event") }
                override suspend fun unsentFiles() = false
                override fun restoringFiles() = false

                override suspend fun storedFiles() = emptyList<String>()
                override suspend fun sendFiles(files: List<String>): Int? = null
                override suspend fun filesSent(files: List<String>) = Unit
                override suspend fun deleteFiles() = Unit
                override fun filesWaiting(n: Int) = Unit
                override suspend fun left() = Unit
                override suspend fun reopen() = true
                override suspend fun openLocal(userId: String, first: JSONObject) = true
                override fun ask(ask: LocalTasksAsk?) = Unit
                override fun failed(code: String) { failed = code }
                override fun notBack(kept: Boolean, broken: Boolean, bound: Boolean) = Unit
                override fun waiting(counts: LocalCounts?) = Unit
                override fun moving(on: Boolean) = Unit
                override fun ownAdded() = Unit
            },
            io = disk.asCoroutineDispatcher(),
        )
        move.startSyncing()
        move.done(LocalPacked(bundle, made, "profile-1"))
        s.settle()
        assertEquals(listOf("packLocal"), sent)
        assertEquals("device", failed)
        assertNull(move.pending)
    }

    /** An edit after the pack (the core's `changed`) packs again; a call still running (`busy`) leaves again. */
    // @feature:sync.start
    @Test
    fun aLeaveTheCoreRefusesForNowIsTriedAgain() {
        val s = Setup()
        s.move.startSyncing()
        s.move.done(LocalPacked(bundle, made, "profile-1"))
        s.settle()
        s.move.done(AccountNote.Failed("busy"))
        s.settle()
        assertEquals("leaveLocal", s.last)
        assertEquals(2, s.sent.count { it.getString("event") == "leaveLocal" })
        s.move.done(AccountNote.Failed("changed"))
        s.settle()
        assertEquals("packLocal", s.last)
        assertNull(s.move.pending)
        assertTrue(s.move.busy)
        s.move.done(LocalPacked(bundle, made, "profile-1"))
        s.settle()
        s.move.done(AccountNote.SignedOut)
        s.settle()
        assertEquals(1, s.left)
        assertNull(s.failed)
    }

    /**
     * An Add answered for one account, then a log-in to another (the Add failed offline, a log-out):
     * it asks again instead of adding into the other one (review item 3).
     */
    // @feature:sync.local-tasks-choice
    @Test
    fun anotherAccountThanTheOneAnsweredForAsksAgain() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(AccountNote.Failed("unreachable"))
        assertEquals("account-1", s.kept()?.into)
        val again = Setup()
        again.load()
        again.move.opened(other, newAccount = false)
        again.settle()
        assertEquals(made, again.asked?.counts)
        assertTrue(again.sent.isEmpty())
        // Answered there: now for that one.
        again.move.add()
        again.settle()
        assertEquals("addLocal", again.last)
        assertEquals("account-2", again.kept()?.into)
    }

    /** A new account's move, then a log-in to another account: asked too. */
    @Test
    fun aNewAccountsMoveDoesntGoIntoAnotherAccount() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = true)
        s.settle()
        s.move.done(AccountNote.Failed("unreachable"))
        val again = Setup()
        again.load()
        again.move.opened(other, newAccount = false)
        again.settle()
        assertEquals(made, again.asked?.counts)
        // Added there, it joins what that account has: the first one was new, this one isn't.
        again.move.add()
        again.settle()
        assertEquals(true, again.sent.last().getBoolean("join"))
    }

    /** What an Add gave back (the lists' ids in the account) is kept and sent with the next Add (review item 6). */
    // @feature:sync.local-tasks-choice
    @Test
    fun theListsIdsOfAnAddAreKeptForTheNextOne() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(LocalAdded(synced = false, skipped = 1, moved = "{\"into\":\"account-1\"}"))
        s.settle()
        assertEquals("{\"into\":\"account-1\"}", s.kept()?.moved)
        val again = Setup()
        again.load()
        again.move.opened(account, newAccount = false)
        // Asked: Try again sends it all once more, with the lists' ids it gave back.
        again.move.add()
        again.settle()
        assertEquals("{\"into\":\"account-1\"}", again.sent.last().getString("moved"))
        // Into another account they don't go.
        assertNull(PendingMove(bundle, made, "profile-1", true, "account-1", "x").answered(true, "account-2").moved)
    }

    /** Records left out of an Add: the bundle, their only copy, stays (review item 5). */
    // @feature:sync.local-tasks-choice
    @Test
    fun anAddThatLeftRecordsOutKeepsTheBundle() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(LocalAdded(synced = false, skipped = 1))
        s.settle()
        assertNotNull(s.kept())
        // Back into the profile too.
        val own = Setup()
        own.started()
        own.move.opened(account, newAccount = false)
        own.move.keep()
        own.settle()
        own.move.done(AccountNote.SignedOut)
        own.settle()
        own.move.done(LocalRestored("profile-1"))
        own.settle()
        own.move.done(LocalAdded(synced = false, skipped = 1))
        own.settle()
        assertNotNull(own.kept())
    }

    /**
     * An invitation opened over the profile is kept with its move, sealed, so a restart opens it
     * again; never in the move's text, a plain Start syncing doesn't take an earlier one along, and
     * the answer for the new account drops it.
     */
    // @feature:account.app-handoff
    @Test
    fun anInvitationIsKeptSealedWithItsMoveUntilItsAccountTakesTheTasks() {
        val s = Setup()
        s.move.startSyncing(MoveInvite("https://example.com", "invited-here"))
        s.move.done(LocalPacked(bundle, made, "profile-1"))
        s.settle()
        s.move.done(AccountNote.SignedOut)
        s.settle()
        assertTrue(s.file.readText().startsWith("sealed:"))
        assertEquals(MoveInvite("https://example.com", "invited-here"), s.kept()?.invite)
        assertFalse(s.kept().toString().contains("invited-here"))
        assertFalse(MoveInvite("https://example.com", "invited-here").toString().contains("invited-here"))
        // Read again at a start.
        val again = Setup()
        again.load()
        assertEquals("invited-here", again.move.pending?.invite?.token)
        // The new account's answer: it's used.
        again.move.opened(account, newAccount = true)
        again.settle()
        assertNull(again.kept()?.invite)
    }

    // @feature:account.app-handoff
    @Test
    fun anInvitationPutAsideIsntOpenedAgainNorTakenByTheNextMove() {
        val s = Setup()
        s.move.startSyncing(MoveInvite("https://example.com", "invited-here"))
        s.move.done(LocalPacked(bundle, made, "profile-1"))
        s.settle()
        s.move.done(AccountNote.SignedOut)
        s.settle()
        // Another one opened meanwhile takes its place.
        runBlocking { assertTrue(s.move.keepInvite(MoveInvite("https://example.com", "invited-again"))) }
        assertEquals("invited-again", s.kept()?.invite?.token)
        runBlocking { assertTrue(s.move.forgetInvite()) }
        assertNull(s.move.pending?.invite)
        assertNull(s.kept()?.invite)
        assertEquals("profile-1", s.kept()?.userId)

        // A Start syncing whose invitation went (Cancel before it packed), then a plain one: none kept.
        val next = Setup()
        next.file.delete()
        next.move.startSyncing(MoveInvite("https://example.com", "invited-here"))
        next.move.done(AccountNote.Failed("changed_too_often"))
        next.settle()
        next.move.startSyncing()
        next.move.done(LocalPacked(bundle, made, "profile-1"))
        next.settle()
        assertNull(next.kept()?.invite)
    }

    /** The kept user id is read from the file, never from the bundle (review item 7). */
    @Test
    fun theUserIdIsKeptApartFromTheBundle() {
        val p = PendingMove.parse(PendingMove("not json at all", made, "profile-1").toJson())
        assertEquals("profile-1", p.userId)
        // One kept before it was: still read (never dropped, and never written over).
        val older = JSONObject().put("bundle", bundle).put("counts", made.toJson()).toString()
        assertEquals("profile-1", PendingMove.parse(older).userId)
    }

    /** Keep: the account's session file is gone before the profile's is written (review item 10). */
    // @feature:sync.local-tasks-choice
    @Test
    fun keepForgetsTheAccountsSessionBeforeTheProfileOpens() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.keep()
        s.settle()
        s.move.done(AccountNote.SignedOut)
        s.settle()
        s.move.done(LocalRestored("profile-1"))
        s.settle()
        val tail = s.log.dropWhile { it != "run:signOut" }
        assertEquals(listOf("run:signOut", "left", "run:restoreLocal", "openLocal"), tail)
    }

    /** A start with the profile's own session and its move kept (a crash around the clear) goes back by its bundle (review item 4). */
    // @feature:sync.start
    @Test
    fun aMoveCutShortResumesByItsBundle() {
        val s = Setup()
        s.started()
        val again = Setup()
        again.load()
        val profile = Session("", "", "profile-1", "", local = true)
        assertTrue(again.move.resumes(profile))
        assertFalse(again.move.resumes(account))
        assertFalse(again.move.resumes(Session("", "", "profile-2", "", local = true)))
        again.move.restore()
        again.settle()
        assertEquals("restoreLocal", again.last)
        again.move.done(LocalRestored("profile-1"))
        again.settle()
        // Its own tasks first: the Inbox is made only after them (AppViewModel.startLocal).
        assertEquals("addLocal", again.opened?.second?.getString("event"))
    }

    /** Delete everything waits for a step that runs, and drops a kept move (lane 5). */
    // @feature:settings.local-delete
    @Test
    fun aMoveThatRunsIsBusyAndAKeptOneIsDropped() {
        val s = Setup()
        s.move.startSyncing()
        assertTrue(s.move.busy)
        s.move.done(LocalPacked(bundle, made, "profile-1"))
        s.settle()
        assertTrue(s.move.busy)
        s.move.done(AccountNote.SignedOut)
        s.settle()
        assertFalse(s.move.busy)
        s.move.dropped()
        assertNull(s.move.pending)
    }

    /**
     * An Add that wrote all it could but didn't reach the server yet: not added again at each
     * start, only checked; Start syncing waits until it's gone (review M1).
     */
    // @feature:sync.local-tasks-choice
    @Test
    fun anAddInFullIsCheckedNotAddedAgain() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(LocalAdded(synced = false))
        s.settle()
        assertTrue(s.kept()?.added == true)
        val again = Setup()
        again.load()
        again.move.opened(account, newAccount = false)
        assertEquals("checkLocal", again.last)
        assertNull(again.asked)
        again.move.done(LocalAdded(synced = true))
        again.settle()
        assertNull(again.kept())
        assertNull(again.move.pending)
    }

    /** Records the account no longer has after all: asked, and the tasks stay kept here. */
    // @feature:sync.local-tasks-choice
    @Test
    fun aCheckThatMissesRecordsAsksAndKeepsTheTasks() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(LocalAdded(synced = false, moved = "ids"))
        s.settle()
        val again = Setup()
        again.load()
        again.move.opened(account, newAccount = false)
        assertEquals("checkLocal", again.last)
        again.move.done(LocalAdded(synced = false, skipped = 2))
        again.settle()
        assertEquals("skipped", again.asked?.error)
        assertEquals(2L, again.kept()?.skipped)
        assertEquals("ids", again.kept()?.moved)
        // Try again adds all of it once more.
        again.move.add()
        again.settle()
        assertEquals("addLocal", again.last)
    }

    /** Notes reach the log: the lists' ids don't. */
    // @feature:sync.local-tasks-choice
    @Test
    fun anAddsIdsAreNotInItsText() {
        assertFalse(LocalAdded(synced = false, skipped = 1, moved = "list-id").toString().contains("list-id"))
    }

    /** The profile's own records in as far as they go (some can't be opened): no restore again at the next start (review M1). */
    // @feature:sync.start
    @Test
    fun theProfilesOwnRecordsAreNotRestoredAtEveryStart() {
        val s = Setup()
        s.started()
        s.move.restore()
        s.settle()
        s.move.done(LocalRestored("profile-1"))
        s.settle()
        s.move.done(LocalAdded(synced = false, skipped = 1))
        s.settle()
        assertNotNull(s.kept())
        val again = Setup()
        again.load()
        val profile = Session("", "", "profile-1", "", local = true)
        assertFalse(again.move.resumes(profile))
        again.move.opened(profile, newAccount = false)
        assertTrue(again.sent.isEmpty())
        // Start syncing says why it can't start, and writes over nothing.
        again.move.startSyncing()
        assertEquals("kept", again.failed)
        assertTrue(again.sent.isEmpty())
    }

    /** Some of an Add left out: asked, and Keep and Delete are there besides Try again (review M2). */
    // @feature:sync.local-tasks-choice
    @Test
    fun anAddThatLeftSomeOutAsks() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(LocalAdded(synced = false, skipped = 2))
        s.settle()
        val again = Setup()
        again.load()
        again.move.opened(account, newAccount = false)
        // The add's lists went in, so it says some of this phone's tasks are in already (round 5, L6).
        assertEquals(LocalTasksAsk(made, error = "skipped", retry = true, partly = true), again.asked)
        assertTrue(again.sent.isEmpty())
    }

    /** The profile's Inbox is made once its own records are in, whatever came of them, never before (review H1). */
    // @feature:sync.start
    @Test
    fun theInboxWaitsForTheProfilesOwnRecords() {
        for (end in listOf<AccountNote>(LocalAdded(synced = true), LocalAdded(synced = false, skipped = 1))) {
            val s = backInto()
            assertFalse(s.log.contains("ownAdded"))
            s.move.done(end)
            s.settle()
            assertEquals("ownAdded", s.log.last())
        }
    }

    /** The profile restored, its own Add sent: as far as a start that goes back gets. */
    private fun backInto(): Setup {
        val s = Setup()
        s.file.delete()
        s.started()
        s.move.restore()
        s.settle()
        s.move.done(LocalRestored("profile-1"))
        s.settle()
        return s
    }

    /**
     * None of its own tasks in: no Inbox (the next start goes back again, and its own Inbox comes
     * then); one that never gets in says so, and only its Delete makes the Inbox (round 3, H2).
     */
    // @feature:sync.start
    @Test
    fun aFailedOwnAddMakesNoInbox() {
        val s = backInto()
        s.move.done(AccountNote.Failed("not_open"))
        s.settle()
        assertFalse(s.log.contains("ownAdded"))
        assertEquals("back", s.failed)
        assertTrue(s.move.resumes(Session("", "", "profile-1", "", local = true)))
        val broken = backInto()
        broken.move.done(AccountNote.Failed("bad_bundle"))
        broken.settle()
        assertFalse(broken.log.contains("ownAdded"))
        assertEquals("broken", broken.failed)
        kotlinx.coroutines.runBlocking { broken.move.discard() }
        assertFalse(broken.file.exists())
        assertNull(broken.move.pending)
    }

    /**
     * An Add marked added, then the account's store cleared (a forced log-out): the check says
     * it's not there, and the bundle is added again with the lists' ids, never dropped (round 3, H1).
     */
    // @feature:sync.local-tasks-choice
    @Test
    fun aCheckOverAClearedStoreAddsAgain() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(LocalAdded(synced = false, moved = "{\"into\":\"account-1\"}"))
        s.settle()
        val again = Setup()
        again.load()
        again.move.opened(account, newAccount = false)
        assertEquals("checkLocal", again.last)
        assertEquals("profile-1", again.sent.last().getString("from"))
        again.move.done(AccountNote.Failed("not_here"))
        again.settle()
        assertEquals("addLocal", again.last)
        assertEquals("{\"into\":\"account-1\"}", again.sent.last().getString("moved"))
        assertNotNull(again.kept())
        assertFalse(again.kept()!!.added)
    }

    /** A log-out of the account: a move marked added there is added again at the next log-in (round 3, H1). */
    // @feature:sync.local-tasks-choice
    @Test
    fun aClearedAccountStoreAddsAgain() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(LocalAdded(synced = false))
        s.settle()
        s.move.storeCleared()
        s.settle()
        assertFalse(s.kept()!!.added)
        val again = Setup()
        again.load()
        again.move.opened(account, newAccount = false)
        again.settle()
        assertEquals("addLocal", again.last)
    }

    /** Keep: the move isn't answered for the account any more before it's signed out of (round 3, L2). */
    // @feature:sync.local-tasks-choice
    @Test
    fun keepForgetsTheAnswerFirst() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(AccountNote.Failed("failed"))
        assertEquals(true, s.kept()?.join)
        s.move.keep()
        s.settle()
        assertEquals("signOut", s.last)
        assertNull(s.kept()?.join)
        // A log-in into it again asks, never adds quietly.
        val again = Setup()
        again.load()
        again.move.opened(account, newAccount = false)
        again.settle()
        assertEquals(LocalTasksAsk(made), again.asked)
        assertTrue(again.sent.none { it.getString("event") == "addLocal" })
    }

    /** A quiet Add that can never get in is asked, not left failing unseen at each start (round 3, L3). */
    // @feature:sync.local-tasks-choice
    @Test
    fun aQuietAddThatNeverGetsInAsks() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(AccountNote.Failed("unreachable"))
        val again = Setup()
        again.load()
        again.move.opened(account, newAccount = false)
        again.settle()
        assertEquals("addLocal", again.last)
        assertNull(again.asked)
        again.move.done(AccountNote.Failed("bad_key"))
        assertEquals(LocalTasksAsk(made, error = "bad_key", retry = true), again.asked)
        // One that only waits for the network covers nothing (the app works offline): it's said
        // quietly, and goes in once online (round 5, M1).
        val offline = Setup()
        offline.load()
        offline.move.opened(account, newAccount = false)
        offline.settle()
        offline.move.done(AccountNote.Failed("unreachable"))
        assertNull(offline.asked)
        assertEquals(made, offline.waiting)
        assertTrue(offline.file.exists())
        assertEquals(true, offline.kept()?.join)
    }

    /**
     * A new account's move that fails for now (offline): nothing covers the app, it says quietly
     * that the tasks go in once online, and each sync that gets through tries again, waiting
     * longer after each failure (round 5, M1). One that fails for a reason that lasts asks with
     * Try again (round 4, M-b); only one whose core went says nothing.
     */
    // @feature:sync.local-tasks-choice
    @Test
    fun aNewAccountsMoveThatFailsAsks() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = true)
        s.settle()
        assertEquals("addLocal", s.last)
        assertNull(s.asked)
        s.move.done(AccountNote.Failed("unreachable"))
        assertNull(s.asked)
        assertEquals(made, s.waiting)
        val sent = s.sent.size
        // Online again: tried at once.
        s.move.synced()
        s.settle()
        assertEquals(sent + 1, s.sent.size)
        assertEquals("addLocal", s.last)
        assertNull(s.asked)
        s.move.done(AccountNote.Failed("unreachable"))
        // Not at every sync: only once its wait is over, each one longer.
        s.move.synced()
        s.settle()
        assertEquals(sent + 1, s.sent.size)
        s.now += 15_000
        s.move.synced()
        s.settle()
        assertEquals(sent + 2, s.sent.size)
        s.move.done(AccountNote.Failed("unreachable"))
        s.now += 15_000
        s.move.synced()
        assertEquals(sent + 2, s.sent.size)
        s.now += 15_000
        s.move.synced()
        s.settle()
        assertEquals(sent + 3, s.sent.size)
        assertEquals(made, s.waiting)
        // In at last: nothing waits any more, and the kept tasks go.
        s.move.done(LocalAdded(synced = true))
        s.settle()
        assertNull(s.waiting)
        assertFalse(s.file.exists())

        for (code in listOf("bad_moves", "not_this_profile", "storage")) {
            val quiet = Setup()
            quiet.file.delete()
            quiet.started()
            quiet.move.opened(account, newAccount = true)
            quiet.settle()
            quiet.move.done(AccountNote.Failed(code))
            assertEquals(code, LocalTasksAsk(made, error = code, retry = true), quiet.asked)
        }
        val gone = Setup()
        gone.file.delete()
        gone.started()
        gone.move.opened(account, newAccount = true)
        gone.settle()
        gone.move.done(AccountNote.Failed("not_open"))
        assertNull(gone.asked)
    }

    /**
     * A Get started back that fails says why: the kept tasks with their Delete when the bundle
     * can't come back (for good: bad_bundle, bad_key) or the store is another's (bound), else
     * that it didn't work (round 4, M-a).
     */
    // @feature:sync.start
    @Test
    fun aRestoreThatFailsSaysWhatsKept() {
        val s = Setup()
        s.started()
        for ((code, said) in listOf("bad_bundle" to (true to true), "bad_key" to (true to true), "bound" to (true to false), "storage" to (false to false))) {
            val again = Setup()
            again.load()
            again.move.restore()
            again.settle()
            assertEquals("restoreLocal", again.last)
            again.move.done(AccountNote.Failed(code))
            assertEquals(code, said, again.notBack)
            assertEquals(code, code == "bound", again.bound)
            assertFalse(again.move.busy)
            assertNull(again.failed)
            // Its kept tasks stay.
            assertNotNull(again.move.pending)
        }
    }

    /**
     * Start syncing says it's moving from the pack until the core is gone after the leave, and
     * not between the two; one that stops says it isn't any more (round 4, M-c).
     */
    // @feature:sync.start
    @Test
    fun aMoveSaysItsMovingUntilTheCoreIsGone() {
        val s = Setup()
        s.started()
        assertEquals(listOf(true, false), s.moving)
        assertEquals(listOf("moving:true", "run:packLocal", "run:leaveLocal", "left", "moving:false"), s.log)

        val stopped = Setup()
        stopped.move.startSyncing()
        stopped.move.done(AccountNote.Failed("files"))
        assertEquals(listOf(true, false), stopped.moving)
        // Tried again after an edit since the pack: moving throughout.
        s.file.delete()
        val again = Setup()
        again.move.startSyncing()
        again.move.done(AccountNote.Failed("changed"))
        again.settle()
        again.move.done(LocalPacked(bundle, made, "profile-1"))
        again.settle()
        again.move.done(AccountNote.Failed("busy"))
        again.settle()
        assertEquals(listOf(true), again.moving)
    }

    /** The kept move is read where it's written ([LocalMove]'s io), never on the caller's thread (round 4, L-b). */
    // @feature:sync.start
    @Test
    fun theKeptMoveIsReadWhereItsWritten() {
        val s = Setup()
        s.started()
        val again = Setup()
        again.load()
        val io = disk.submit<Thread> { Thread.currentThread() }.get()
        assertEquals(io, again.readOn)
        assertNotNull(again.move.pending)
    }

    /** The profile's own start never adds from [LocalMove.opened]: that's [LocalMove.resumes]'s (round 3, L4). */
    // @feature:sync.start
    @Test
    fun theProfilesOwnStartAddsNothingWhenOpened() {
        val s = Setup()
        s.started()
        val sent = s.sent.size
        s.move.opened(Session("", "", "profile-1", "", local = true), newAccount = false)
        assertEquals(sent, s.sent.size)
    }

    /** A move whose file will never read is told apart from one the Keystore can't open for now (round 3, M1). */
    // @feature:sync.start
    @Test
    fun aBrokenMoveIsToldApartFromALockedOne() {
        val s = Setup()
        s.file.parentFile?.mkdirs()
        s.file.writeText("sealed:not json")
        s.load()
        assertTrue(s.move.unreadable)
        assertTrue(s.move.broken)
        val locked = LocalMove(
            CoroutineScope(Dispatchers.Unconfined),
            LocalMoves(s.file, open = { throw IllegalStateException("the Keystore failed") }),
            object : LocalMove.Host {
                override fun run(event: (Long) -> JSONObject) = true
                override suspend fun unsentFiles() = false
                override fun restoringFiles() = false

                override suspend fun storedFiles() = emptyList<String>()
                override suspend fun sendFiles(files: List<String>): Int? = null
                override suspend fun filesSent(files: List<String>) = Unit
                override suspend fun deleteFiles() = Unit
                override fun filesWaiting(n: Int) = Unit
                override suspend fun left() = Unit
                override suspend fun reopen() = true
                override suspend fun openLocal(userId: String, first: JSONObject) = true
                override fun ask(ask: LocalTasksAsk?) = Unit
                override fun failed(code: String) = Unit
                override fun notBack(kept: Boolean, broken: Boolean, bound: Boolean) = Unit
                override fun waiting(counts: LocalCounts?) = Unit
                override fun moving(on: Boolean) = Unit
                override fun ownAdded() = Unit
            },
            io = this@LocalMoveTest.disk.asCoroutineDispatcher(),
        )
        kotlinx.coroutines.runBlocking { locked.load() }
        assertTrue(locked.unreadable)
        assertFalse(locked.broken)
        // Its Delete, once asked: the file goes, and nothing holds the profile back.
        kotlinx.coroutines.runBlocking { s.move.discard() }
        assertFalse(s.file.exists())
        assertFalse(s.move.unreadable)
    }

    /**
     * A start offline with the tasks' Add answered for this account (or a new account's): the app
     * is used as it is, nothing covers it, and the account sheet says what waits; a sync that gets
     * through adds them (round 5, M1).
     */
    // @feature:sync.local-tasks-choice
    @Test
    fun anOfflineStartCoversNothingAndSaysWhatWaits() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = true)
        s.settle()
        s.move.done(AccountNote.Failed("unreachable"))
        // The next start, still offline.
        val cold = Setup()
        cold.load()
        cold.move.opened(account, newAccount = false)
        cold.settle()
        assertEquals("addLocal", cold.last)
        cold.move.done(AccountNote.Failed("unreachable"))
        assertNull(cold.asked)
        assertEquals(made, cold.waiting)
        assertFalse(cold.move.busy)
        // Online: in.
        cold.move.synced()
        cold.settle()
        assertEquals("addLocal", cold.last)
        cold.move.done(LocalAdded(synced = true))
        cold.settle()
        assertNull(cold.waiting)
        assertFalse(cold.file.exists())
    }

    /**
     * Add, tapped offline: the question says so, with Not now, which leaves it without signing
     * out; the move stays answered and kept, and goes in once online (round 5, M1).
     */
    // @feature:sync.local-tasks-choice
    @Test
    fun notNowLeavesTheQuestionAndTheTasksGoInOnceOnline() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        // Not now isn't an answer to the question itself.
        s.move.notNow()
        assertEquals(LocalTasksAsk(made), s.asked)
        s.move.add()
        s.settle()
        s.move.done(AccountNote.Failed("unreachable"))
        assertEquals(LocalTasksAsk(made, error = "unreachable", retry = true), s.asked)
        assertTrue(s.asked!!.offline)
        s.move.notNow()
        assertNull(s.asked)
        assertEquals(made, s.waiting)
        assertTrue(s.sent.none { it.getString("event") == "signOut" })
        assertEquals(true, s.kept()?.join)
        assertEquals("account-1", s.kept()?.into)
        s.move.synced()
        s.settle()
        assertEquals("addLocal", s.last)
        s.move.done(LocalAdded(synced = true))
        s.settle()
        assertNull(s.waiting)
        assertFalse(s.file.exists())
        // After a failure that isn't the network's, no Not now: Keep and Delete.
        val other = Setup()
        other.started()
        other.move.opened(account, newAccount = false)
        other.move.add()
        other.settle()
        other.move.done(AccountNote.Failed("storage"))
        assertFalse(other.asked!!.offline)
        other.move.notNow()
        assertNotNull(other.asked)
        assertNull(other.waiting)
    }

    /** A step whose left() fails (its scope cancelled) still ends: nothing stays busy (round 5, L3). */
    // @feature:sync.start
    @Test
    fun aLeaveWhoseCoreDidntGoIsNotBusyForever() {
        val s = Setup()
        s.leftFails = true
        s.move.startSyncing()
        s.move.done(LocalPacked(bundle, made, "profile-1"))
        s.settle()
        runCatching { s.move.done(AccountNote.SignedOut) }
        s.settle()
        assertFalse(s.move.busy)
        // Keep's sign-out too.
        val k = Setup()
        k.started()
        k.move.opened(account, newAccount = false)
        k.leftFails = true
        k.move.keep()
        k.settle()
        runCatching { k.move.done(AccountNote.SignedOut) }
        k.settle()
        assertFalse(k.move.busy)
    }

    /**
     * Keep after an Add that put some of it in the account: what the Add gave back (the account,
     * its lists' ids) stays with the move, so an Add into it later merges, even after a sign-out
     * that was refused; the question then says some are in it already (round 5, L6).
     */
    // @feature:sync.local-tasks-choice
    @Test
    fun keepAfterAPartAddKeepsTheListsIds() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(LocalAdded(synced = false, skipped = 1, moved = "{\"into\":\"account-1\"}"))
        s.settle()
        val again = Setup()
        again.load()
        again.move.opened(account, newAccount = false)
        assertEquals(true, again.asked?.partly)
        again.move.keep()
        again.settle()
        assertEquals("signOut", again.last)
        // The sign-out is refused (changes not on the server yet): the question stays.
        again.move.done(AccountNote.Failed("unsynced", count = 1))
        assertNull(again.kept()?.join)
        assertEquals("account-1", again.kept()?.into)
        assertEquals("{\"into\":\"account-1\"}", again.kept()?.moved)
        // Add, after all: the lists' ids go with it.
        again.move.add()
        again.settle()
        assertEquals("addLocal", again.last)
        assertEquals("{\"into\":\"account-1\"}", again.sent.last().getString("moved"))
        // A log-in again asks, saying some are in that account already; another account doesn't.
        val third = Setup()
        third.load()
        third.move.opened(other, newAccount = false)
        assertEquals(false, third.asked?.partly)
    }

    /** ... and signed out by that Keep, the profile gets them back, for another Start syncing (NTAfPqfC). */
    // @feature:sync.local-tasks-choice
    @Test
    fun theProfileGetsTheListsIdsBackWithItsTasks() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(LocalAdded(synced = false, skipped = 1, moved = "{\"into\":\"account-1\"}"))
        s.settle()
        val again = Setup()
        again.load()
        again.move.opened(account, newAccount = false)
        again.move.keep()
        again.settle()
        again.move.done(AccountNote.SignedOut)
        again.settle()
        assertEquals("restoreLocal", again.last)
        assertEquals("{\"into\":\"account-1\"}", again.sent.last().getString("moved"))
    }

    /** A kept move that doesn't read isn't "no move": Start syncing writes nothing over it (review H2). */
    // @feature:sync.start
    @Test
    fun aMoveThatDoesntReadBlocksStartSyncing() {
        val s = Setup()
        s.file.parentFile?.mkdirs()
        s.file.writeText("sealed:not json")
        s.load()
        assertTrue(s.move.unreadable)
        assertNull(s.move.pending)
        assertFalse(s.move.resumes(Session("", "", "profile-1", "", local = true)))
        s.move.startSyncing()
        assertEquals("device", s.failed)
        assertTrue(s.sent.isEmpty())
        assertEquals("sealed:not json", s.file.readText())
    }

    /** One kept meanwhile (by another start) is never written over or deleted by a pack (review H2). */
    // @feature:sync.start
    @Test
    fun aPackNeverWritesOverAMoveThatsThere() {
        val s = Setup()
        s.move.startSyncing()
        s.file.parentFile?.mkdirs()
        s.file.writeText("sealed:not json")
        s.move.done(LocalPacked(bundle, made, "profile-1"))
        s.settle()
        assertEquals("device", s.failed)
        assertTrue(s.move.unreadable)
        assertEquals(listOf("packLocal"), s.sent.map { it.getString("event") })
        assertEquals("sealed:not json", s.file.readText())
    }

    /** A question of another account goes when an engine opens (review L2). */
    // @feature:sync.local-tasks-choice
    @Test
    fun anOpenedEngineClearsTheQuestion() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        assertNotNull(s.asked)
        s.move.opened(Session("", "", "profile-2", "", local = true), newAccount = false)
        assertNull(s.asked)
    }

    /** A step that waited for a core that closed: not busy any more (review L3). */
    // @feature:sync.local-tasks-choice
    @Test
    fun aQueuedStepThatWentIsNotBusy() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        assertTrue(s.move.busy)
        s.move.dropped(queued = true)
        assertFalse(s.move.busy)
        assertEquals(false, s.asked?.busy)
    }

    /**
     * Photos or scans taken here and not attached yet are only in the app's taken files, which the
     * leave deletes and the bundle can't carry: Start syncing is refused while any is there, with
     * the store left as it is (round 6, M-1).
     */
    // @feature:sync.start
    @Test
    fun photosNotAttachedYetKeepStartSyncingFromPacking() {
        val s = Setup()
        s.filesLeft = true
        s.move.startSyncing()
        s.move.done(LocalPacked(bundle, made, "profile-1"))
        s.settle()
        assertEquals("photos", s.failed)
        assertEquals(listOf("packLocal"), s.sent.map { it.getString("event") })
        assertFalse(s.move.busy)
        assertFalse(s.file.exists())
        assertNull(s.move.pending)
        // Nothing stays held: told it was moving, then that it isn't.
        assertEquals(listOf(true, false), s.moving)
        // Once they're attached or discarded, it goes.
        s.filesLeft = false
        s.move.startSyncing()
        s.move.done(LocalPacked(bundle, made, "profile-1"))
        s.settle()
        assertEquals("leaveLocal", s.last)
    }

    /**
     * A move added into an account whose store a log-out cleared since, its mark not unmarked on
     * disk (storeCleared's write lost): Get started back unmarks it on disk before the profile's
     * own Add, so a crash before that Add's end goes back to it at the next start instead of
     * leaving its records out for good under a new Inbox (round 6, M-2).
     */
    // @feature:sync.start
    @Test
    fun goingBackFromAnAddedMoveIsResumedAfterACrash() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(LocalAdded(synced = false, moved = "{\"into\":\"account-1\"}"))
        s.settle()
        assertEquals(true, s.kept()?.added)
        // A cold start after the log-out (whose unmarking never reached the disk): Get started.
        val back = Setup()
        back.load()
        assertEquals(true, back.move.pending?.added)
        back.move.restore()
        back.settle()
        assertEquals("restoreLocal", back.last)
        assertEquals(false, back.kept()?.added)
        back.move.done(LocalRestored("profile-1"))
        back.settle()
        assertEquals("openLocal", back.log.last())
        // The process dies before its own Add ends: the next start goes back to it again.
        val again = Setup()
        again.load()
        assertTrue(again.move.resumes(Session("", "", "profile-1", "", local = true)))
        // Its own Add that ends in part marks it added again.
        back.move.done(LocalAdded(synced = false, skipped = 1))
        back.settle()
        assertEquals(true, back.kept()?.added)
    }

    /**
     * An Add whose core went leaves the question with Keep and Delete: a sync that gets through
     * meanwhile doesn't start an Add under it, which would drop the answer given (the word typed
     * for Delete) (round 6, L-d).
     */
    // @feature:sync.local-tasks-choice
    @Test
    fun aSyncDoesntAddUnderAQuestionThatOffersDelete() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(AccountNote.Failed("unreachable"))
        assertTrue(s.asked!!.offline)
        // Try again, whose core goes before it ran: Keep and Delete are offered again.
        s.move.add()
        s.settle()
        s.move.dropped(queued = true)
        assertFalse(s.asked!!.offline)
        val sent = s.sent.size
        s.now += 60_000
        s.move.synced()
        s.settle()
        assertEquals(sent, s.sent.size)
        s.move.delete()
        s.settle()
        assertNull(s.move.pending)
        assertFalse(s.file.exists())
    }

    /**
     * An Add whose sync got through with the account not all here yet (`not_pulled`): asked as
     * what it is, not as offline, and not tried again at each sync (round 6, L-f).
     */
    // @feature:sync.local-tasks-choice
    @Test
    fun anAccountNotAllHereIsAskedNotRetriedAsOffline() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = true)
        s.settle()
        assertEquals("addLocal", s.last)
        s.move.done(AccountNote.Failed(NOT_PULLED))
        assertEquals(LocalTasksAsk(made, error = NOT_PULLED, retry = true), s.asked)
        assertFalse(s.asked!!.offline)
        assertNull(s.waiting)
        val sent = s.sent.size
        s.now += 60 * 60_000
        s.move.synced()
        s.settle()
        assertEquals(sent, s.sent.size)
        // Try again is the user's.
        s.move.add()
        s.settle()
        assertEquals(sent + 1, s.sent.size)
    }

    /** A move answered for one account, then a log-out and a sign-up of another: asked, not added. */
    // @feature:sync.local-tasks-choice
    @Test
    fun aMoveAnsweredForAnotherAccountAsksInANewOne() {
        val s = Setup()
        s.started()
        s.move.opened(account, newAccount = true)
        s.settle()
        assertEquals("addLocal", s.last)
        s.move.done(AccountNote.Failed("unreachable"))
        val sent = s.sent.size
        s.move.opened(other, newAccount = true)
        s.settle()
        assertEquals(sent, s.sent.size)
        assertEquals(made, s.asked?.counts)
        assertEquals("account-1", s.kept()?.into)
        // The answer is this account's then.
        s.move.add()
        s.settle()
        assertEquals("addLocal", s.last)
        assertEquals("account-2", s.kept()?.into)
        assertEquals(true, s.sent.last().getBoolean("join"))
    }

    /** The core couldn't clear the store: the profile is all there, so its copy goes and it says so. */
    // @feature:sync.start
    @Test
    fun aStoreThatCantBeClearedKeepsTheProfile() {
        val s = Setup()
        s.move.startSyncing()
        s.move.done(LocalPacked(bundle, made, "profile-1"))
        s.settle()
        s.move.done(AccountNote.Failed("not_cleared"))
        s.settle()
        assertEquals(0, s.left)
        assertEquals("not_cleared", s.failed)
        assertFalse(s.file.exists())
        assertFalse(s.move.busy)
        assertFalse(s.moving.last())
    }

    /** A write that fails leaves no half-written file, and one the app was killed in goes with the move. */
    // @feature:sync.start
    @Test
    fun noHalfWrittenMoveStays() {
        val s = Setup()
        val tmp = File(s.file.path + ".tmp")
        val failing = LocalMoves(s.file, seal = { it }, open = { null }, syncFile = { throw java.io.IOException("full") })
        disk.submit {
            assertTrue(runCatching { failing.write(PendingMove(bundle, made, "profile-1")) }.isFailure)
            assertFalse(tmp.exists())
            tmp.writeText("sealed")
            s.moves.delete()
            assertFalse(tmp.exists())
        }.get()
    }

    /** A profile with attachments added in full to [account]: [Setup.stored] go up next, as [Setup.lacks] says. */
    private fun addedWithFiles(lacks: Int?, s: Setup = Setup()): Setup {
        s.stored = listOf("a", "b")
        s.lacks = lacks
        s.started()
        s.move.opened(account, newAccount = false)
        s.move.add()
        s.settle()
        s.move.done(LocalAdded(synced = true, moved = "ids"))
        s.settle()
        return s
    }

    /** The bundle and the stored copies go only once the server has every file, the bundle first (step 3). */
    // @feature:sync.start
    @Test
    fun theAttachmentsGoUpBeforeTheKeptMoveGoes() {
        val s = Setup()
        var keptWhileSending: PendingMove? = null
        s.whileSending = { keptWhileSending = s.moves.read() }
        addedWithFiles(0, s)
        assertTrue(s.sent.first().getBoolean("files"))
        assertEquals(true, keptWhileSending?.arrived)
        assertEquals(listOf("send:a,b", "sent:a,b"), s.log.takeLast(2))
        assertNull(s.move.pending)
        assertFalse(s.file.exists())
        assertEquals(listOf(2, 0), s.filesWaiting)
        assertNull(s.asked)
        assertFalse(s.move.busy)
    }

    /** Some refused (over the quota): all kept, said quietly, tried again after a sync once the wait is over. */
    // @feature:sync.start
    @Test
    fun attachmentsTheServerDidntTakeAreTriedAgain() {
        val s = addedWithFiles(1)
        assertEquals(listOf(2, 1), s.filesWaiting)
        assertEquals("profile-1", s.kept()?.userId)
        assertEquals(listOf("a", "b"), s.stored)
        assertNull(s.asked)
        s.lacks = 0
        s.now = 10 * 60_000L - 1
        s.move.synced()
        s.settle()
        assertEquals(1, s.log.count { it.startsWith("send:") })
        s.now++
        s.move.synced()
        s.settle()
        assertEquals("sent:a,b", s.log.last())
        assertFalse(s.file.exists())
        // Nothing left to try.
        s.move.synced()
        s.settle()
        assertEquals(2, s.log.count { it.startsWith("send:") })
    }

    /** Offline: tried again soon. Copies that can't be listed aren't taken for none. */
    // @feature:sync.start
    @Test
    fun attachmentsThatCouldntGoUpKeepEverything() {
        val s = addedWithFiles(null)
        assertNotNull(s.kept())
        s.stored = null
        s.lacks = 0
        s.now = 15_000
        s.move.synced()
        s.settle()
        assertNotNull(s.kept())
        assertFalse(s.log.any { it.startsWith("sent:") })
        s.stored = listOf("a", "b")
        s.now = 45_000
        s.move.synced()
        s.settle()
        assertEquals("sent:a,b", s.log.last())
        assertFalse(s.file.exists())
    }

    /** The next start, and a log-in after a log-out, send the files and nothing else: no check, no Add, no question. */
    // @feature:sync.start
    @Test
    fun aStartWithOnlyAttachmentsLeftSendsThemAndAsksNothing() {
        val s = addedWithFiles(null)
        s.move.storeCleared()
        s.settle()
        assertEquals(true, s.kept()?.arrived)
        val again = Setup()
        again.stored = listOf("a", "b")
        again.load()
        again.move.opened(account, newAccount = false)
        again.settle()
        assertEquals(emptyList<JSONObject>(), again.sent)
        assertNull(again.asked)
        assertEquals("sent:a,b", again.log.last())
        assertFalse(again.file.exists())
    }

    /** Another account than the one that has the tasks asks, and an Add there is one of its own. */
    // @feature:sync.start
    @Test
    fun anotherAccountIsAskedAboutTheTasksNotGivenTheFiles() {
        addedWithFiles(null)
        val again = Setup()
        again.stored = listOf("a", "b")
        again.load()
        again.move.opened(other, newAccount = false)
        again.settle()
        assertNotNull(again.asked)
        assertFalse(again.log.any { it.startsWith("send:") })
        again.move.add()
        again.settle()
        assertEquals("addLocal", again.last)
        assertEquals(false, again.kept()?.arrived)
    }

    /** Records not on the server yet, or left out: the files wait, and stay. */
    // @feature:sync.start
    @Test
    fun attachmentsWaitForTheRecords() {
        for (end in listOf(LocalAdded(synced = false), LocalAdded(synced = false, skipped = 1), AccountNote.Failed("unreachable"))) {
            val s = Setup()
            s.stored = listOf("a")
            s.started()
            s.move.opened(account, newAccount = false)
            s.move.add()
            s.settle()
            s.move.done(end)
            s.settle()
            assertFalse(s.log.any { it.startsWith("send:") || it.startsWith("sent:") })
            assertEquals(listOf("a"), s.stored)
            assertNotNull(s.kept())
            s.file.delete()
        }
    }

    /** Back into the profile the files stay where they are; a Delete of the kept tasks takes them. */
    // @feature:sync.start
    @Test
    fun attachmentsStayWithTheProfileAndGoWithADelete() {
        val back = Setup()
        back.stored = listOf("a")
        back.started()
        back.move.restore()
        back.settle()
        back.move.done(LocalRestored("profile-1"))
        back.settle()
        back.move.done(LocalAdded(synced = true))
        back.settle()
        assertFalse(back.file.exists())
        assertEquals(listOf("a"), back.stored)
        assertFalse(back.log.any { it.startsWith("send:") || it == "deleteFiles" })

        val gone = Setup()
        gone.stored = listOf("a")
        gone.started()
        gone.move.opened(account, newAccount = false)
        gone.move.delete()
        gone.settle()
        assertEquals("deleteFiles", gone.log.last())
        assertFalse(gone.file.exists())
    }

    /** Logged out while they go up: nothing goes, whatever that round said. */
    // @feature:sync.start
    @Test
    fun aMoveThatChangedWhileItsFilesWentUpIsLeftAlone() {
        val s = Setup()
        s.whileSending = { s.move.restore() }
        addedWithFiles(0, s)
        assertNotNull(s.kept())
        assertFalse(s.log.any { it.startsWith("sent:") })
        assertEquals(listOf("a", "b"), s.stored)
    }

    /** A backup opened a moment ago, its attachments still going in: nothing is packed, or the rest would be lost (fYlVvK8D). */
    // @feature:backup.move-server
    @Test
    fun aBackupsAttachmentsStillGoingInKeepStartSyncingFromPacking() {
        val s = Setup()
        s.restoring = true
        s.move.startSyncing()
        assertEquals("restoring", s.failed)
        assertTrue(s.sent.isEmpty())
        assertFalse(s.move.busy)
        s.restoring = false
        s.move.startSyncing()
        assertEquals("packLocal", s.last)
    }
}
