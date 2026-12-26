package com.ensydo.shared

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.os.SystemClock
import android.util.Base64
import java.security.KeyStore
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Binds the session token and the sealed master key to this phone (apps/web src/lib/native
 * vault.ts): they're kept wrapped with an AES-256-GCM key in the AndroidKeyStore, which never
 * leaves the phone's secure hardware, so a copy of the app's files (root, a forensic copy, a
 * device-to-device transfer) can't sign in or unlock elsewhere. No user authentication on the key:
 * the background runs (BackgroundRunner) open them while the phone is locked. The platform's
 * primitive, like the server's node:crypto: all other client crypto is in the Rust kernel
 * (docs/decisions.md).
 */
object Vault {

    private const val ALIAS = "ensydo-vault"
    private const val PREFIX = "ks1:"
    private const val TRANSFORM = "AES/GCM/NoPadding"

    /** Before a key that wasn't found is asked for again. */
    private const val AGAIN_MS = 250L

    /** The key's gone (another phone, the app's data restored): the value can't be opened. */
    class Gone : Exception()

    private fun store(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    /**
     * The key once found: loading the Keystore and looking the key up cost a Keystore round trip
     * each, on every call of the app's start (ZZTLDSVA). Nothing deletes the key while the app runs.
     */
    @Volatile
    private var cached: SecretKey? = null

    /**
     * The app's own Keystore calls (NativePlugin's vaultOpen/vaultSeal) run here, not on
     * Capacitor's one plugin thread: a start's opens (the token, the device copy, the local key)
     * neither wait behind the other plugin calls nor hold them up, and run side by side
     * (NyeOW4tD: a hardware Keystore, the S23's, takes ~100+ ms a call).
     */
    val calls: ExecutorService = Executors.newFixedThreadPool(3) { r ->
        Thread(r, "Vault").apply { isDaemon = true }
    }

    /** Whether [warm] ran in this process (reset by tests); public for MainActivity's check and the tests */
    val warming = java.util.concurrent.atomic.AtomicBoolean(false)

    /** Warm-ups that got as far as the throwaway operation (public for the tests) */
    @Volatile
    var warmOps = 0

    /** How long [warm] took (ms), -1 until it's done: content free, for the start's span. */
    @Volatile
    var warmMs = -1L
        private set

    /**
     * Looks the key up and runs one throwaway operation with it while the WebView and the page
     * load (MainActivity), so the start's first opens find the Keystore connected, the key found and
     * the secure hardware warm, instead of paying for that on the start's path (NyeOW4tD).
     * Makes no key: a phone without one has nothing sealed yet. Once per process; never throws.
     */
    fun warm() {
        if (!warming.compareAndSet(false, true)) return
        val t = SystemClock.elapsedRealtime()
        try {
            val key = key(false) ?: return
            Cipher.getInstance(TRANSFORM).apply { init(Cipher.ENCRYPT_MODE, key) }.doFinal(ByteArray(0))
            warmOps++
        } catch (e: Exception) {
            android.util.Log.w("Vault", "warm-up failed", e)
        } finally {
            warmMs = SystemClock.elapsedRealtime() - t
        }
    }

    /** Robolectric has no AndroidKeyStore: tests hand in a software key (AppTest). */
    @Volatile
    var testKey: SecretKey? = null

    /** Asks the Keystore for the key; null when it says there's none. Replaced by tests, like [make]. */
    @Volatile
    internal var find: () -> SecretKey? = ::found

    @Volatile
    internal var make: () -> SecretKey = ::made

    /** Whether a missing key was asked for a second time in this process already. */
    private var missed = false

    /** For the tests: nothing found or missed yet, and the real Keystore asked again. */
    @Synchronized
    internal fun forgetFound() {
        cached = null
        missed = false
        find = ::found
        make = ::made
    }

    private fun found() = store().getKey(ALIAS, null) as SecretKey?

    /**
     * Never a new key at the first "there's none": it would take the place of the old one, and all that one
     * sealed would be lost for good. A Keystore that only just started may say so once, so it's asked again.
     */
    @Synchronized
    private fun key(create: Boolean): SecretKey? {
        testKey?.let { return it }
        cached?.let { return it }
        find()?.let { cached = it; return it }
        if (create || !missed) {
            Thread.sleep(AGAIN_MS)
            find()?.let { cached = it; return it }
            missed = true
        }
        return if (create) make().also { cached = it } else null
    }

    private fun made(): SecretKey {
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    /**
     * "ks1:" + base64(IV ‖ ciphertext and tag); the Keystore picks the IV. [first] false: there's something sealed
     * on this phone already (someone is signed in), so without a key this throws and makes none.
     */
    fun seal(plain: String, first: Boolean = true): String {
        val key = key(first) ?: throw IllegalStateException("no key")
        val cipher = Cipher.getInstance(TRANSFORM)
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val out = cipher.iv + cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return PREFIX + Base64.encodeToString(out, Base64.NO_WRAP)
    }

    /** Whether a stored value was sealed here (values from before are plain). */
    fun isSealed(stored: String) = stored.startsWith(PREFIX)

    /** Whether something sealed here is anywhere in [text] (a preferences file's). */
    fun sealedIn(text: String) = PREFIX in text

    /**
     * A file's text as stored by [writeSealed]: opened when sealed, as it is when written before
     * (plain). Null when there's none, or when it's another phone's (Gone). A Keystore failure
     * throws, so a caller never takes a file it couldn't read for an empty one and writes over it.
     */
    fun readSealed(f: java.io.File): String? {
        if (!f.exists()) return null
        val text = f.readText()
        if (!isSealed(text)) return text
        return try {
            open(text)
        } catch (_: Gone) {
            null
        }
    }

    /**
     * Writes text sealed (P2OTtf8o: what native code keeps of the tasks is wrapped like the
     * session token), through a temporary file. Plain only when the Keystore can't seal at all.
     */
    fun writeSealed(f: java.io.File, text: String) {
        val stored = try {
            seal(text)
        } catch (e: Exception) {
            android.util.Log.e("Vault", "sealing ${f.name} failed, kept plain", e)
            text
        }
        val tmp = java.io.File(f.parentFile, "${f.name}.tmp")
        tmp.writeText(stored)
        if (!tmp.renameTo(f)) throw java.io.IOException("can't replace ${f.name}")
    }

    /** Throws Gone when this phone's key can't open it; other failures as they are. */
    fun open(sealed: String): String {
        if (!sealed.startsWith(PREFIX)) throw IllegalArgumentException("not sealed")
        val bytes = Base64.decode(sealed.substring(PREFIX.length), Base64.NO_WRAP)
        if (bytes.size < 12 + 16) throw Gone()
        val key = key(false) ?: throw Gone()
        val cipher = Cipher.getInstance(TRANSFORM)
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes, 0, 12))
        return try {
            String(cipher.doFinal(bytes, 12, bytes.size - 12), Charsets.UTF_8)
        } catch (_: AEADBadTagException) {
            throw Gone()
        }
    }
}
