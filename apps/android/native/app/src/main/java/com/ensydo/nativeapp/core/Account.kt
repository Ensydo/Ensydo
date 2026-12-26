package com.ensydo.nativeapp.core

import android.content.Context
import com.ensydo.shared.Vault
import java.io.File
import java.security.SecureRandom
import androidx.compose.runtime.Immutable
import org.json.JSONObject
import uniffi.ensydo_core_uniffi.newStorageKey

/**
 * Who is signed in on this device, and where. [local]: the profile of "Just this device" (the
 * web's local profile, `onboarding.local-mode`): no server, no email, no token, never synced.
 */
@Immutable
data class Session(val server: String, val email: String, val userId: String, val token: String, val local: Boolean = false) {
    // The token stays out of logs.
    override fun toString() = if (local) "Session(local, $userId)" else "Session($server, $userId)"

    fun toJson(): String = JSONObject().put("server", server).put("email", email).put("userId", userId).put("token", token)
        .apply { if (local) put("local", true) }.toString()

    companion object {
        fun fromJson(json: String): Session = JSONObject(json).let {
            Session(it.getString("server"), it.getString("email"), it.getString("userId"), it.getString("token"), it.optBoolean("local"))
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

    /** The storage key there is, never a new one: for the move itself. */
    internal fun keptKey(): String? = Vault.readSealed(storageFile)

    /**
     * The storage key as stored (base64), made on first use. A new key can't open a database sealed
     * with one that's gone (another phone's files, a lost Keystore key): what's there is put aside
     * first ([putAside]), never deleted, as a profile without an account has its tasks nowhere else.
     * Throws when the key can't be read for now, or the database can't be put aside.
     */
    fun storageKey(db: File): String {
        OffMain.check("DeviceKeys.storageKey")
        if (!MoveGate.settled(app)) throw MoveOpenException()
        return Vault.readSealed(storageFile) ?: rust { newStorageKey(random32()) }.also {
            putAside(db)
            writeStrict(storageFile, it)
        }
    }

    /**
     * [db], its journals and the key file that doesn't open go into a folder of their own under
     * `aside/` (1vUnh4mw). The journals first and the key last, all into `next` until everything is
     * there: a step cut short goes on at the next start, and no journal is parted from its database.
     */
    private fun putAside(db: File) {
        val aside = File(db.parentFile, "aside")
        val next = File(aside, "next")
        val here = listOf("-wal", "-shm", "-journal", "").map { File(db.path + it) }.plus(storageFile).filter { it.exists() }
        if (here.isEmpty() && !next.exists()) return
        if (!next.isDirectory && !next.mkdirs()) throw java.io.IOException("can't make a folder for the old store")
        for (f in here) if (!f.renameTo(File(next, f.name))) throw java.io.IOException("can't put ${f.name} aside")
        val to = generateSequence(1) { it + 1 }.map { File(aside, "$it") }.first { !it.exists() }
        if (!next.renameTo(to)) throw java.io.IOException("can't put the old store aside")
        android.util.Log.w("DeviceKeys", "the storage key is gone: its store is put aside")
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

    /** The move (movein/Move.kt): the storage key of the store it's about to put in place. */
    fun saveMovedKey(key: String) {
        OffMain.check("DeviceKeys.saveMovedKey")
        writeStrict(storageFile, key)
        MoveGate.sync(storageFile)
        MoveGate.syncDir(dir)
    }

    /** The move's last step: who is signed in. */
    fun saveMovedSession(session: Session) {
        save(session)
        MoveGate.sync(sessionFile)
        MoveGate.syncDir(dir)
    }

    fun save(session: Session) {
        OffMain.check("DeviceKeys.save")
        writeStrict(sessionFile, session.toJson())
    }

    /**
     * Writes a secret sealed, or throws: unlike [Vault.writeSealed], never in the clear when the
     * Keystore can't seal (then the device keeps nothing, and signing in fails).
     */
    private fun writeStrict(f: File, text: String) {
        val sealed = Vault.seal(text)
        val tmp = File(f.parentFile, "${f.name}.tmp")
        tmp.writeText(sealed)
        if (!tmp.renameTo(f)) throw java.io.IOException("can't replace ${f.name}")
    }

    /** Signs out of this device: the session goes, the local data stays sealed. */
    fun forget() {
        OffMain.check("DeviceKeys.forget")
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
    }

    companion object {
        /** 32 fresh bytes, for a seed or a key: never stored as they are. */
        fun random32(): ByteArray = ByteArray(32).also { SecureRandom().nextBytes(it) }
    }
}
