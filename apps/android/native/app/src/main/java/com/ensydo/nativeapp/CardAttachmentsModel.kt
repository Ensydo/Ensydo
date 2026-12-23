package com.ensydo.nativeapp

import androidx.compose.runtime.Immutable
import org.json.JSONObject

/**
 * A file on a task's card, as the core's task card has it (crates/ensydo-core/src/screens/task.rs
 * `Attachment`, attachment.rs): what it is, its badge and its size are the core's.
 */
@Immutable
data class CardAttachment(
    val id: String,
    val name: String,
    /** `attachment-kind.ts` `Kind`: `image`, `drawing`, `video`, `pdf`, `audio`, `text`, `doc`, `sheet`, `slides`, `zip`, `other`. */
    val kind: String,
    /** `media`, `page`, `audio` or `row`. */
    val group: String,
    /** The type badge (`PDF`, `JPG`, `FILE`). */
    val label: String,
    /** `formatSize`'s message (`bytes`, `kb`, `mb`, `gb`) and number; null without a size. */
    val sizeUnit: String?,
    val sizeN: String?,
    /** When it was attached (ISO, the core's `addedAt`, the card's order); null when stored without. An edited picture takes it over. */
    val addedAt: String? = null,
    /** In bytes; null when stored without. */
    val size: Long? = null,
    // @feature:attachments.text-search
    /** What this device may still read of it for search: its own `text`, or only `ocr` helps; null: nothing. */
    val unread: String? = null,
) {
    // A file's name is content: never in a log.
    override fun toString() = "CardAttachment($id, $kind)"

    companion object {
        /** The card's `attachments`, oldest first as the core has them. */
        fun parseAll(card: JSONObject): List<CardAttachment> = parseList(card.optJSONArray("attachments"))

        /** A list of the core's `Attachment`s (a task's `attachments`, a comment's `files`). */
        fun parseList(a: org.json.JSONArray?): List<CardAttachment> {
            if (a == null) return emptyList()
            return List(a.length()) { i ->
                val o = a.getJSONObject(i)
                val size = o.optJSONObject("sizeWord")
                CardAttachment(
                    id = o.getString("id"),
                    name = o.optString("name"),
                    kind = o.optString("kind", "other"),
                    group = o.optString("group", "row"),
                    label = o.optString("label", "FILE"),
                    sizeUnit = size?.optString("unit"),
                    sizeN = size?.optString("n"),
                    addedAt = if (o.isNull("addedAt")) null else o.optString("addedAt"),
                    size = if (o.isNull("size")) null else o.optLong("size"),
                    unread = if (o.isNull("unread")) null else o.optString("unread"),
                )
            }
        }
    }
}
