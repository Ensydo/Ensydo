package com.ensydo.nativeapp.core

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/**
 * What the attachment flows tell the app (`{"effect":"files","op":…}`, the core's `FilesOp`), and
 * an upload's network progress, which is the shell's (`TransferOp::Upload`). Parsed on the core's
 * thread. A file's name is content: it's never logged (`toString` leaves it out).
 */
@Immutable
sealed interface FilesNote {
    /** How far the core is in sealing (attach) or opening (open) [transfer]: plaintext bytes. */
    data class Sealed(val transfer: String, val done: Long, val total: Long) : FilesNote

    /** How much of [transfer]'s sealed file went to the server. */
    data class Sent(val transfer: String, val done: Long, val total: Long) : FilesNote

    /**
     * An event's flow ended: [call] is the event (`attach`, `open`, `remove`, …), [outcome] how
     * (`attached`, `opened`, `cancelled`, `removed`, `restored`, `failed`, …).
     */
    class Done(
        val call: String,
        val item: String?,
        val transfer: String?,
        /** The attachment (the call's, or the new one's for `attached` and `replaced`). */
        val id: String?,
        val outcome: String,
        /** For `failed`: the core's code (`quota`, `too_large`, `unreachable`, `cancelled`, …). */
        val code: String?,
        /** For `opened`: the plaintext file in the transfers' directory, to show or move, then discard. */
        val file: String?,
        val name: String?,
        val kind: String?,
        val size: Long?,
        /** The picture an edited one took the place of (`replace`, `putBack`). */
        val old: String? = null,
    ) : FilesNote {
        override fun toString() = "Done($call, $outcome, $code)"
    }

    companion object {
        fun parse(op: JSONObject): FilesNote? = when (op.optString("op")) {
            "progress" -> Sealed(op.getString("transfer"), op.getLong("done"), op.getLong("total"))
            "done" -> {
                val call = op.getJSONObject("call")
                val result = op.getJSONObject("result")
                Done(
                    call = call.getString("call"),
                    item = call.optString("item").ifEmpty { null },
                    transfer = call.optString("transfer").ifEmpty { null },
                    id = result.optString("id").ifEmpty { null } ?: call.optString("id").ifEmpty { null },
                    outcome = result.getString("outcome"),
                    code = result.optString("code").ifEmpty { null },
                    file = result.optString("file").ifEmpty { null },
                    name = result.optString("name").ifEmpty { null },
                    kind = result.optString("kind").ifEmpty { null },
                    size = if (result.has("size")) result.getLong("size") else null,
                    old = if (call.getString("call") == "replace") call.optString("id").ifEmpty { null } else call.optString("old").ifEmpty { null },
                )
            }
            else -> null
        }
    }
}
