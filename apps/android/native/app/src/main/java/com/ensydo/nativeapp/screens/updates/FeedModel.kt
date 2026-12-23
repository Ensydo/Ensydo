package com.ensydo.nativeapp.screens.updates

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.CardAssignee
import com.ensydo.nativeapp.DateFact
import com.ensydo.nativeapp.TaskRow
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.screens.search.HitMark
import com.ensydo.nativeapp.ui.listGlyph
import org.json.JSONArray
import org.json.JSONObject

/**
 * What a change was (the core's feed.rs `Said`): [said] is its code (`created`, `movedTo`,
 * `listRenamed`, …), the rest the values some codes carry. The screen words it ([FeedWords]).
 */
@Immutable
data class Said(
    val said: String,
    /** How often in the line's run (`×n` above 1). */
    val count: Int = 1,
    /** `movedTo`/`movedFrom`: the list's name ("" for the Inbox), null: "another list". */
    val list: String? = null,
    val inbox: Boolean = false,
    /** `assigned`: their name ("": "Someone"). */
    val name: String? = null,
    /** `sectionMoved`: from and to (null: none; "": gone; else its name). */
    val from: SectionSaid? = null,
    val to: SectionSaid? = null,
    /** A list's change is an area's. */
    val area: Boolean = false,
)

/** A section as a section move names it (the core's `SectionSaid`). */
@Immutable
sealed interface SectionSaid {
    data object None : SectionSaid

    data object Gone : SectionSaid

    data class Named(val name: String) : SectionSaid
}

/** The values a change set (the core's `Detail`): old → new. */
@Immutable
sealed interface Detail {
    /** Two names (a task's title, a list's), quoted; empty: "Untitled". */
    data class Names(val old: String, val new: String) : Detail

    /** Two dates; null: "none". */
    data class Dates(val old: DateFact?, val new: DateFact?) : Detail

    /** Two priorities (0 none … 3 high). */
    data class Priorities(val old: Int, val new: Int) : Detail

    /** Tags added and taken off, as one text. */
    data class Tags(val text: String) : Detail

    /** The repeat taken off. */
    data object NoRepeat : Detail
}

/** When a line happened (the core's `LineWhen`): today's how long ago ([ago] null: just now), else its clock time. */
@Immutable
data class LineWhen(val ago: Ago?, val today: Boolean, val time: String)

/** A card's line (the core's `FeedLine`): one person's changes right after each other. */
@Immutable
data class FeedLine(
    val key: String,
    val kind: String,
    /** Who; null: not known ("Someone", the person glyph). */
    val by: CardAssignee?,
    /** New to the user: a dot. */
    val fresh: Boolean,
    /** What it did, oldest first. */
    val says: List<Said>,
    val detail: Detail?,
    val viaAi: Boolean,
    /** A comment's first lines. */
    val quote: String?,
    val `when`: LineWhen,
    val entries: Int,
)

/** The list a list's card is about (the core's `FeedList`). */
@Immutable
data class FeedList(val id: String, val name: String, val mark: HitMark?, val trashed: Boolean)

/** A card: one task's (or list's) changes on one day (the core's `FeedCard`). */
@Immutable
data class FeedCard(
    val key: String,
    val item: String,
    /** Its day, for the heading ([firstOfDay]). */
    val day: DateFact,
    val firstOfDay: Boolean,
    /** The task's row as its list shows it; null: not in the view. */
    val task: TaskRow?,
    /** A list's card's list, when the user can see it. */
    val list: FeedList?,
    /** Else its title back then; null: "A deleted task" / "A deleted list". */
    val title: String?,
    val onList: Boolean,
    /** Newest first. */
    val lines: List<FeedLine>,
    /** How many lines "N more changes" folds away (0: none). */
    val folded: Int,
    /** How many of its changes are new. */
    val fresh: Int,
)

/** Parses the core's feed cards (feed.rs), off the main thread; shared by For you and the Activity page. */
object FeedParse {
    fun cards(a: JSONArray?): List<FeedCard> = a.objects().map(::card)

    /** A list as a card names it (the core's `FeedList`). */
    fun list(l: JSONObject) = FeedList(
        id = l.getString("id"),
        name = l.optString("name"),
        mark = l.optJSONObject("mark")?.let { m ->
            m.optJSONObject("icon")?.let { HitMark(listGlyph(it), m.text("color"), m.optBoolean("inbox")) }
        },
        trashed = l.optBoolean("trashed"),
    )

    private fun card(j: JSONObject) = FeedCard(
        key = j.getString("key"),
        item = j.getString("item"),
        day = TaskRow.date(j.getJSONObject("day")),
        firstOfDay = j.optBoolean("firstOfDay"),
        task = j.optJSONObject("task")?.let { TaskRow.parse(it) },
        list = j.optJSONObject("list")?.let(::list),
        title = j.text("title"),
        onList = j.optBoolean("onList"),
        lines = j.optJSONArray("lines").objects().map(::line),
        folded = j.optInt("folded"),
        fresh = j.optInt("fresh"),
    )

    private fun line(j: JSONObject) = FeedLine(
        key = j.getString("key"),
        kind = j.optString("kind"),
        by = j.optJSONObject("by")?.let { CardAssignee.of(it.getString("id"), it.optString("name"), it.optBoolean("you"), it.getJSONObject("avatar")) },
        fresh = j.optBoolean("fresh"),
        says = j.optJSONArray("says").objects().map(::said),
        detail = j.optJSONObject("detail")?.let(::detail),
        viaAi = j.optBoolean("viaAi"),
        quote = j.text("quote"),
        `when` = j.getJSONObject("when").let { w ->
            LineWhen(w.optJSONObject("ago")?.let(Ago::parse), w.optBoolean("today"), w.optString("time"))
        },
        entries = j.optInt("entries", 1),
    )

    internal fun said(j: JSONObject) = Said(
        said = j.getString("said"),
        count = j.optInt("count", 1),
        list = j.text("list", empty = true),
        inbox = j.optBoolean("inbox"),
        name = j.text("name", empty = true),
        from = j.optJSONObject("from")?.let(::section),
        to = j.optJSONObject("to")?.let(::section),
        area = j.optBoolean("area"),
    )

    private fun section(j: JSONObject): SectionSaid = when (j.optString("is")) {
        "named" -> SectionSaid.Named(j.optString("name"))
        "gone" -> SectionSaid.Gone
        else -> SectionSaid.None
    }

    internal fun detail(j: JSONObject): Detail? = when (j.optString("detail")) {
        "names" -> Detail.Names(j.optString("old"), j.optString("new"))
        "dates" -> Detail.Dates(j.optJSONObject("old")?.let { TaskRow.date(it) }, j.optJSONObject("new")?.let { TaskRow.date(it) })
        "priorities" -> Detail.Priorities(j.optInt("old"), j.optInt("new"))
        "tags" -> Detail.Tags(j.optString("text"))
        "noRepeat" -> Detail.NoRepeat
        else -> null
    }

    private fun JSONArray?.objects(): List<JSONObject> =
        this?.let { a -> (0 until a.length()).mapNotNull { a.optJSONObject(it) } }.orEmpty()

    /** A string field; null when missing or null, and when empty unless [empty] keeps it. */
    private fun JSONObject.text(key: String, empty: Boolean = false): String? =
        if (!has(key) || isNull(key)) null else optString(key).takeIf { empty || it.isNotEmpty() }
}
