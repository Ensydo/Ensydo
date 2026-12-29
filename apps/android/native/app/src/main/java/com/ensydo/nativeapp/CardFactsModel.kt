package com.ensydo.nativeapp

import androidx.compose.runtime.Immutable
import androidx.compose.ui.graphics.ImageBitmap
import com.ensydo.nativeapp.TaskRow.Companion.date
import com.ensydo.nativeapp.TaskRow.Companion.text
import com.ensydo.nativeapp.screens.routines.Pictures
import org.json.JSONObject

/**
 * What the When chip says (crates/ensydo-core/src/screens/task.rs `WhenChip`): the facts, which
 * [com.ensydo.nativeapp.ui.RowWords] words.
 */
@Immutable
data class WhenChip(
    /** The start, with a calendar; null: Someday or the deadline alone. */
    val start: DateFact? = null,
    /** A timed start with a length: when it ends ("HH:MM"). */
    val ends: String? = null,
    /** An all-day start over several days: its last day. */
    val lastDay: DateFact? = null,
    /** Someday with no start: a sofa and "Someday". */
    val someday: Boolean = false,
    /** The deadline, with an hourglass: after a "→" when there's a start or Someday. */
    val deadline: DateFact? = null,
    /** The deadline in its last week: the days left. */
    val left: Int? = null,
    /** The deadline alone, more than a week off: "Due by …". */
    val dueBy: Boolean = false,
    val repeat: Boolean = false,
    val bell: Boolean = false,
) {
    companion object {
        fun parse(j: JSONObject) = WhenChip(
            start = j.optJSONObject("start")?.let(::date),
            ends = j.text("ends"),
            lastDay = j.optJSONObject("lastDay")?.let(::date),
            someday = j.optBoolean("someday"),
            deadline = j.optJSONObject("deadline")?.let(::date),
            left = if (j.isNull("left")) null else j.optInt("left"),
            dueBy = j.optBoolean("dueBy"),
            repeat = j.optBoolean("repeat"),
            bell = j.optBoolean("bell"),
        )
    }
}

/**
 * What's set on a task, as its card's chips show it (`TaskDetailFooter.svelte` `chips`), from the
 * core's task card.
 */
@Immutable
data class CardFacts(
    /** Its title now, which the open card follows; null until the core's card arrives. */
    val title: String? = null,
    /** The When chip; null when nothing's set (or a note). */
    val whenChip: WhenChip? = null,
    /** "late" (red), "now" (blue) or null (grey). */
    val tone: String? = null,
    val pinned: Boolean = false,
    /** 0 to 3. */
    val priority: Int = 0,
    val tags: List<String> = emptyList(),
    /** Their colours as stored, by tag (the core's `tagColors`); only the first one's until the core's card arrives. */
    val tagColors: Map<String, String> = emptyMap(),
    val comments: Int = 0,
    /** Some comments are new: the chip is tinted. */
    val unread: Boolean = false,
    /** Who it's assigned to; null when nobody is. */
    val assignee: CardAssignee? = null,
    /** Won't do is on its ⋯ menu (the core's `wontDo`). */
    val wontDo: Boolean = false,
    /** Its Won't do asks first: just this one or the series (`wontDoAsks`). */
    val wontDoAsks: Boolean = false,
    /** Skip this one is on its ⋯ menu: an open repeating task with a next occurrence (`skip`). */
    val skip: Boolean = false,
    /** A subtask's parent, named above its title; null for none, or one that isn't here. */
    val parent: CardParent? = null,
    /** It's in the trash (`trashed`): a note above its title says so, with Restore. */
    val trashed: Boolean = false,
    /** Whether it's done now, and won't be done; null until the core's card arrives. */
    val done: Boolean? = null,
    val cancelled: Boolean = false,
) {
    val isEmpty: Boolean get() = whenChip == null && !pinned && priority == 0 && tags.isEmpty() && comments == 0 && assignee == null

    companion object {
        /** What the row already knows, until the core's card arrives (its When chip comes with it). */
        fun of(row: TaskRow) = CardFacts(
            pinned = row.pinned,
            priority = row.priority,
            tags = row.tags,
            tagColors = row.tagColor?.let { mapOf(row.tags.first() to it) }.orEmpty(),
            comments = row.comments,
            unread = row.unread > 0,
        )

        /** The core's task card (camelCase JSON). Call it off the main thread. */
        fun parse(card: JSONObject): CardFacts {
            val row = TaskRow.parse(card.getJSONObject("row"))
            val w = card.optJSONObject("when")
            return CardFacts(
                title = row.title,
                whenChip = w?.optJSONObject("chip")?.let(WhenChip::parse),
                tone = w?.text("tone"),
                pinned = row.pinned,
                priority = row.priority,
                tags = row.tags,
                tagColors = card.tagColors(),
                comments = row.comments,
                unread = row.unread > 0,
                assignee = card.optJSONObject("assignee")?.let(CardAssignee::parse),
                wontDo = card.optBoolean("wontDo"),
                wontDoAsks = card.optBoolean("wontDoAsks"),
                skip = card.optBoolean("skip"),
                // (An empty title is a parent too: "Untitled". None at all: this device doesn't have it.)
                parent = card.text("parent")?.takeUnless { card.isNull("parentTitle") }?.let { CardParent(it, card.getString("parentTitle"), card.optBoolean("parentDone"), card.text("parentList")) },
                trashed = card.optBoolean("trashed"),
                done = row.done,
                cancelled = row.cancelled,
            )
        }
    }
}

/** The core's `tagColors`: tags' colours as stored, by tag. */
internal fun JSONObject.tagColors(): Map<String, String> =
    optJSONObject("tagColors")?.let { m -> m.keys().asSequence().associateWith(m::getString) }.orEmpty()

/** The task a subtask is under: what its own card opens with. */
@Immutable
data class CardParent(val id: String, val title: String, val done: Boolean = false, val listId: String? = null)

/**
 * Who a task is assigned to (the core's `Assignee`): their name (empty without a shared profile),
 * whether it's the user, and the avatar (`MemberAvatar.svelte`): the picture, else the letters on
 * their colour, else the person glyph.
 */
@Immutable
data class CardAssignee(
    val id: String,
    val name: String,
    val you: Boolean,
    /** A palette colour's name. */
    val color: String,
    val letters: String,
    /** Their picture, decoded with the card (off the main thread). */
    val picture: ImageBitmap? = null,
) {
    companion object {
        fun parse(j: JSONObject): CardAssignee = of(j.getString("id"), j.optString("name"), j.optBoolean("you"), j.getJSONObject("avatar"))

        /** Someone with the core's `Avatar` [a]: its picture decoded here, off the main thread. */
        fun of(id: String, name: String, you: Boolean, a: JSONObject): CardAssignee {
            // (Shared between screens, so that a row read again equals the one before.)
            val picture = Pictures[Pictures.decode(a.text("picture"))]
            return CardAssignee(id, name, you, a.optString("color"), a.optString("letters"), picture)
        }
    }
}
