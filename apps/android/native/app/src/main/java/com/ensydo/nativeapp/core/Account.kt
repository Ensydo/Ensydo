package com.ensydo.nativeapp.core

import android.content.Context
import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.shared.Vault
import java.io.File
import java.security.SecureRandom
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.SqliteStore
import uniffi.ensydo_core_uniffi.newStorageKey

/**
 * Who is signed in on this device, and where. [local]: the profile of "Just this device" (the
 * web's local profile, `onboarding.local-mode`): no server, no email, no token, never synced.
 * [ended]: the server refused it, and the app hasn't let go of its keys yet ([DeviceKeys.ended]).
 */
@Immutable
data class Session(val server: String, val email: String, val userId: String, val token: String, val local: Boolean = false, val ended: Boolean = false) {
    // The token stays out of logs.
    override fun toString() = if (local) "Session(local, $userId)" else "Session($server, $userId)"

    fun toJson(): String = JSONObject().put("server", server).put("email", email).put("userId", userId).put("token", token)
        .apply { if (local) put("local", true) }.apply { if (ended) put("ended", true) }.toString()

    companion object {
        fun fromJson(json: String): Session = JSONObject(json).let {
            Session(it.getString("server"), it.getString("email"), it.getString("userId"), it.getString("token"), it.optBoolean("local"), it.optBoolean("ended"))
        }

        /** A new profile on this device only, under a random id that stays its own. */
        fun local(): Session = Session("", "", java.util.UUID.randomUUID().toString(), "", local = true)
    }
}

/**
 * What this device keeps: the session and the storage key, each in a file of its own sealed with
 * the Keystore key ([Vault], shared with the Capacitor app), so a copy of the app's files can't
 * sign in or unlock elsewhere. Nothing secret is ever kept in the clear. The master key isn't
 * here: the core keeps its device copy in the store (sealed with the storage key) and opens it on
 * `unlock`, as the web app does.
 */
class DeviceKeys(context: Context) {
    private val app = context.applicationContext ?: context

    // Lazy: the directory is made on first use, on a worker, never while the view model is built on the main thread.
    private val dir by lazy { File(app.noBackupFilesDir, "device").apply { mkdirs() } }
    private val sessionFile by lazy { File(dir, "session") }
    private val storageFile by lazy { File(dir, "storage-key") }
    private val wayBackFile by lazy { File(dir, "way-back") }
    /** Start syncing's kept move ([LocalMoves]): the profile's tasks while they're on their way into an account. */
    val localMoveFile: File by lazy { File(dir, "local-move") }

    /** The session, or null when signed out (or the Keystore key is gone), and until the Capacitor app's data is here ([MoveGate]). */
    fun session(): Session? {
        OffMain.check("DeviceKeys.session")
        if (!MoveGate.settled(app)) return null
        return kept()
    }

    /** [session], whether or not the Capacitor app's data is here: for the move itself. */
    internal fun kept(): Session? = Vault.readSealed(sessionFile)?.let { runCatching { Session.fromJson(it) }.getOrNull() }

    /**
     * The storage key there is, never a new one: for the move itself. A file that holds no key (a power cut left it
     * empty or in part) is none: it won't open the store on another try either.
     */
    internal fun keptKey(): String? = keptKey(storageFile)

    /** The one in [file], a store's set aside ([Aside]). */
    internal fun keptKey(file: File): String? {
        if (!file.exists()) return null
        val text = file.readText()
        if (Vault.isSealed(text) && !SEALED.matches(text)) return null
        return Vault.readSealed(file)?.takeIf(KEY::matches)
    }

    /**
     * The storage key as stored (base64), made on first use. Never a new one while a store is there: it can't
     * open that, whose tasks may be nowhere else. Throws [LostStoreException] then ([Aside] makes room), and
     * another when the key can't be read for now.
     */
    fun storageKey(db: File): String {
        OffMain.check("DeviceKeys.storageKey")
        if (!MoveGate.settled(app)) throw MoveOpenException()
        keptKey()?.let { return it }
        if (db.exists()) throw LostStoreException()
        return rust { newStorageKey(random32()) }.also { writeSealed(storageFile, it) }
    }

    /**
     * Keeps beside the store what opens it again once this phone has lost its [key] ([Aside]): with a log-in, or a local
     * profile's recovery key. No key is in it in the clear, and whose store it is always is. On the store's
     * thread ([Driver.onStore]) or over a store nobody else has; nothing once [session] was let go.
     */
    fun keepWayBack(store: SqliteStore, key: String, session: Session): Unit = synchronized(WAY_BACK) {
        OffMain.check("DeviceKeys.keepWayBack")
        if (!sessionFile.exists()) return
        writeWayBack(store, key, session.userId, session.server, session.local)
    }

    /** [keepWayBack] for the move's store, whose owner may have to log in first. */
    internal fun writeWayBack(store: SqliteStore, key: String, userId: String, server: String, local: Boolean): Unit = synchronized(WAY_BACK) {
        val kept = if (wayBackFile.exists()) wayBackFile.readText() else null
        rust { store.wayBack(key, userId, server, local, kept) }?.let { MoveGate.note(wayBackFile, it) }
    }

    /**
     * The profile Get started opens: the one this device keeps, when a start failed and led back
     * to the start screen, else a new one. Never a new one over it: the store's master key is bound
     * to the kept one's id, so its tasks, which exist nowhere else, would never open again. Throws
     * when the kept one can't be read for now.
     */
    fun localProfile(): Session = if (!MoveGate.settled(app)) throw MoveOpenException() else session() ?: Session.local().also(::save)

    /** Whether this app keeps a session or a storage key of its own. */
    fun inUse(): Boolean = sessionFile.exists() || storageFile.exists()

    /**
     * Whether nothing on this phone was ever sealed with the Keystore key, so a missing one may be made: with
     * something sealed it's only missing for now, and a new one would lose all of it. Read from the disk, not from
     * what the app shows: signed out may also mean that a session can't be opened. In doubt, no.
     */
    fun nothingSealed(): Boolean {
        OffMain.check("DeviceKeys.nothingSealed")
        return runCatching {
            MoveGate.settled(app) && !MoveGate.hasOldData(app) && !inUse() && !File(app.noBackupFilesDir, AppViewModel.DB).exists() &&
                File(app.dataDir, "shared_prefs").walk().filter { it.isFile }.none { Vault.sealedIn(it.readText()) } &&
                sequenceOf(app.noBackupFilesDir, app.filesDir).flatMap { it.walk() }.filter { it.isFile }.none(::startsSealed)
        }.getOrDefault(false)
    }

    private fun startsSealed(f: File) = Vault.isSealed(f.reader(Charsets.ISO_8859_1).use { r -> CharArray(HEAD).let { String(it, 0, r.read(it).coerceAtLeast(0)) } })

    /** The move (movein/Move.kt): the storage key of the store it's about to put in place. */
    fun saveMovedKey(key: String) {
        OffMain.check("DeviceKeys.saveMovedKey")
        writeSealed(storageFile, key)
    }

    /** The move's last step: who is signed in. */
    fun saveMovedSession(session: Session) = save(session)

    fun save(session: Session): Unit = synchronized(WAY_BACK) {
        OffMain.check("DeviceKeys.save")
        writeSealed(sessionFile, session.toJson())
    }

    /** The account of [session], if it's still the one kept here, signs in with [email] now (`changeEmail`). */
    fun readdress(session: Session, email: String): Unit = synchronized(WAY_BACK) {
        OffMain.check("DeviceKeys.readdress")
        val now = kept() ?: return
        if (now.local || now.userId != session.userId || now.token != session.token || now.email == email) return
        writeSealed(sessionFile, now.copy(email = email).toJson())
    }

    /** The session sealed in [from] ([writeSealed]) is the one signed in: a rename, so it needs no room. */
    internal fun becomeSession(from: File) {
        OffMain.check("DeviceKeys.becomeSession")
        if (!MoveGate.become(from, sessionFile)) throw java.io.IOException("can't replace ${sessionFile.name}")
        MoveGate.syncDir(from.parentFile!!)
    }

    /** What the way back says of whose store this is (no key in it); null when there's none. */
    internal fun wayBack(): String? = wayBackFile.takeIf { it.exists() }?.readText()

    /**
     * Notes with the session kept here that the server [ended] it (or that it works after all), if it's still
     * [session]: whatever stops the app before it let go of the account, its next start does that before anything
     * shows, also offline. Never a local profile's.
     */
    fun ended(session: Session, ended: Boolean = true): Unit = synchronized(WAY_BACK) {
        OffMain.check("DeviceKeys.ended")
        val now = kept() ?: return
        if (session.local || now.ended == ended || now.copy(ended = session.ended) != session) return
        writeSealed(sessionFile, now.copy(ended = ended).toJson())
    }

    /**
     * Writes a secret sealed, on the disk when this returns (a power cut leaves the old file or the new one), or throws: unlike [Vault.writeSealed], never in the clear when the
     * Keystore can't seal (then the device keeps nothing, and signing in fails).
     */
    internal fun writeSealed(f: File, text: String) {
        val sealed = Vault.seal(text)
        val tmp = File(f.parentFile, "${f.name}.tmp")
        tmp.writeText(sealed)
        MoveGate.sync(tmp)
        if (!tmp.renameTo(f)) throw java.io.IOException("can't replace ${f.name}")
        MoveGate.syncDir(f.parentFile!!)
    }

    /**
     * Signs out of this device: the session goes, the local data stays sealed. [data]: its data was deleted too, so
     * there's nothing to come back to. That goes first: left behind, it would speak for the next account's store.
     */
    fun forget(data: Boolean = false): Unit = synchronized(WAY_BACK) {
        OffMain.check("DeviceKeys.forget")
        if (data) wayBackFile.delete()
        sessionFile.delete()
    }

    /**
     * Local mode's Delete everything, once the store [db] is closed: the store's files, a kept
     * Start syncing's move of this profile ([move]: the profile's tasks too), the storage key and the profile go, in that
     * order (a step cut short leaves a profile that still opens, or nothing), so nothing of the
     * profile is left on this phone. The next Get started makes a new profile.
     */
    fun deleteLocal(db: File, move: Boolean, delete: (File) -> Boolean = File::delete) {
        OffMain.check("DeviceKeys.deleteLocal")
        for (f in listOf(db, File("${db.path}-wal"), File("${db.path}-shm"), File("${db.path}-journal"))) delete(f)
        // Only this profile's: another's (or one that can't be read) stays.
        if (move) delete(localMoveFile)
        // What a write cut short left is nobody's only copy: always.
        delete(File(localMoveFile.path + ".tmp"))
        delete(storageFile)
        delete(sessionFile)
        synchronized(WAY_BACK) { delete(wayBackFile) }
    }

    companion object {
        /** One writer or deleter of the session and the way back at a time. */
        private val WAY_BACK = Any()

        /** Enough of a file to see whether it's sealed. */
        private const val HEAD = 16

        /** What [Vault.seal] writes, whole or not. */
        private val SEALED = Regex("ks1:(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?")

        /** 32 bytes in base64. */
        private val KEY = Regex("[A-Za-z0-9+/]{43}=")

        /** 32 fresh bytes, for a seed or a key: never stored as they are. */
        fun random32(): ByteArray = ByteArray(32).also { SecureRandom().nextBytes(it) }
    }
}
