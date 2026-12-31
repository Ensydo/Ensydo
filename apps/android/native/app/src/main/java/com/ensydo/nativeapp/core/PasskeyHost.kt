package com.ensydo.nativeapp.core

import android.app.Activity
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import com.ensydo.shared.Passkeys
import java.lang.ref.WeakReference
import java.util.concurrent.Executor
import java.util.concurrent.Executors
import org.json.JSONObject

/**
 * Carries out the core's `passkey` effect (`{"effect":"passkey","op":"create"|"get","request":…}`,
 * crates/docs/core-pattern.md, "Passkeys"): a WebAuthn ceremony, whose credential (or failure
 * code) goes back as the core's answer. Called on the core's thread; [answer] is called once, on
 * any thread, with the answer's JSON.
 */
fun interface PasskeyCeremony {
    fun run(op: JSONObject, answer: (String) -> Unit)
}

/** `Answer::Passkey` with the credential's JSON (PRF results included: never logged), or `Answer::PasskeyFailed`. */
internal fun passkeyAnswer(result: Passkeys.Result): String = when (result) {
    is Passkeys.Result.Done -> JSONObject().put("answer", "passkey").put("response", result.response).toString()
    is Passkeys.Result.Failed -> passkeyFailed(result.code)
}

/**
 * [op] with its `get` request's `rpId`: the core leaves it out when the server named none, and
 * then it's the server's [host], as the web's `passkeyHost()`. A `create`'s comes from the server.
 */
internal fun withRpId(op: JSONObject, host: String): JSONObject {
    if (op.optString("op") != "get" || host.isEmpty()) return op
    val request = JSONObject(op.optString("request").ifEmpty { "{}" })
    if (request.has("rpId")) return op
    return JSONObject(op.toString()).put("request", request.put("rpId", host).toString())
}

internal fun passkeyFailed(code: String): String = JSONObject().put("answer", "passkeyFailed").put("code", code).toString()

/**
 * The activity a ceremony is shown over: the one in front ([attach]: MainActivity while started).
 * None in front (a provider's own UI stopped MainActivity between add()'s two taps, or the app
 * went to the background), a ceremony waits for the next [attach], up to [waitMs], then is [gone].
 * Every call but [attach]/[detach] runs on [main]'s thread.
 */
internal class FrontActivity(private val main: Handler, private val waitMs: Long) {
    @Volatile
    private var front: WeakReference<Activity>? = null

    /** Ceremonies waiting for an activity; only touched on the main thread. */
    private val waiting = ArrayList<(Activity) -> Unit>()

    fun attach(activity: Activity) {
        front = WeakReference(activity)
        // After onStart returns: the system's sheet is shown over a started activity.
        main.post {
            val now = usable() ?: return@post
            val ready = waiting.toList()
            waiting.clear()
            ready.forEach { it(now) }
        }
    }

    fun detach(activity: Activity) {
        if (front?.get() === activity) front = null
    }

    /** [start] on the activity in front, now or once one is attached; else [gone] after [waitMs]. On the main thread. */
    fun withActivity(start: (Activity) -> Unit, gone: () -> Unit) {
        usable()?.let { return start(it) }
        waiting += start
        main.postDelayed({ if (waiting.remove(start)) gone() }, waitMs)
    }

    private fun usable(): Activity? = front?.get()?.takeUnless { it.isFinishing }
}

/**
 * The ceremonies through Android's Credential Manager (:shared's [Passkeys]), shown over the
 * activity in front ([FrontActivity]). The main thread only starts the system's sheet; its answer
 * comes on a thread of its own. No activity in front within [WAIT_MS]: `failed`.
 */
object PasskeyHost : PasskeyCeremony {
    /** How long a ceremony waits for MainActivity to come back to the front. */
    private const val WAIT_MS = 10_000L

    private val main = Handler(Looper.getMainLooper())
    private val front = FrontActivity(main, WAIT_MS)

    /** Where the system's answer comes: off the main thread, it only hands it to the core's. */
    private val answers: Executor = Executors.newSingleThreadExecutor { Thread(it, "ensydo-passkey").apply { isDaemon = true } }

    fun attach(activity: Activity) = front.attach(activity)

    fun detach(activity: Activity) = front.detach(activity)

    /** Takes back the sheet of the passkey offered last (`immediate`), if it hasn't come up or been answered yet. */
    fun takeBackOffer() {
        offered?.cancel()
        offered = null
    }

    @Volatile
    private var offered: CancellationSignal? = null

    override fun run(op: JSONObject, answer: (String) -> Unit) {
        if (!Passkeys.available()) return answer(passkeyFailed("none"))
        val kind = op.optString("op")
        val request = op.optString("request")
        val immediate = op.optBoolean("immediate")
        val signal = if (immediate) CancellationSignal().also { offered = it } else null
        val done = { r: Passkeys.Result -> answer(passkeyAnswer(r)) }
        val failed = { answers.execute { answer(passkeyFailed("failed")) } }
        main.post {
            front.withActivity(
                start = { activity ->
                    if (signal?.isCanceled == true) return@withActivity answers.execute { answer(passkeyFailed("cancelled")) }
                    when (kind) {
                        "create" -> Passkeys.create(activity, request, answers, done)
                        "get" -> Passkeys.get(activity, request, immediate, answers, signal, done)
                        else -> failed()
                    }
                },
                gone = failed,
            )
        }
    }
}
