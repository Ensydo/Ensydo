package com.ensydo.nativeapp.guide

import androidx.compose.runtime.Immutable

/** What the bubble's main button does. */
enum class GuideButton { Ok, NotYet, Show, None }

/** What the bubble says (worded in GuideHost.kt). */
enum class GuideText { Welcome, Add, Typing, Save, OpenIt, When, WhenUndated, More, Finish, FinishRepeat, Routines, Calendar, Browse, Where, Lost }

/** One bubble: [key] tells a new one from the same with other words; no [anchor]: low in the middle. */
@Immutable
data class GuideBubble(
    val key: String,
    val anchor: String?,
    val text: GuideText,
    val button: GuideButton = GuideButton.None,
    /** Under what it points at when there's room (the card's buttons). */
    val below: Boolean = false,
    /** Offers date words for the text being typed. */
    val dates: Boolean = false,
) {
    /** The page around what it points at is dimmed until the first touch: not over a card being typed in. */
    val dims: Boolean get() = anchor != null && !key.startsWith("add-")

    /** Bubbles of one family take each other's place at once: the same moment, with other words. */
    val family: String get() = if (key.startsWith("add")) "add" else key
}

/** What's on screen, for [guideBubble]. */
@Immutable
data class GuideFacts(
    val welcomed: Boolean = true,
    val task: GuideTask? = null,
    /** The new task's card, while one is open. */
    val draft: GuideDraft? = null,
    /** The task whose card is open; empty: another card (a new note's). */
    val card: String? = null,
    /** Browse's card is open. */
    val browse: Boolean = false,
    /** Something is over the page: a sheet, a menu, Settings, another card of the bar. */
    val covered: Boolean = false,
    /** The place shown, as [GuideTask.place] names it; null: none of the lists. */
    val list: String? = null,
    /** What's in sight ([Guide] keys). */
    val inSight: Set<String> = emptySet(),
    /** How long what the step points at has been out of sight. */
    val missing: Missing = Missing.No,
)

/** [No]: just now, it may be on its way. */
enum class Missing { No, Away, Lost }

/** The bubble for step [s] with [f] on screen; null: none now (the user is in the middle of something, or it's still coming). */
fun guideBubble(s: GuideState, f: GuideFacts): GuideBubble? {
    if (f.covered) return null
    val plain = f.card == null && f.draft == null && !f.browse
    return when (s.beat) {
        Beat.Add -> when {
            f.draft != null -> typing(f.draft)
            !plain -> null
            Guide.PLUS in f.inSight -> GuideBubble("add", Guide.PLUS, if (f.welcomed) GuideText.Add else GuideText.Welcome)
            else -> null
        }
        Beat.Open -> if (plain) onRow(s, f, "open", Guide.ROW, GuideText.OpenIt) else null
        Beat.When -> when {
            // Closed before its date button was seen: open it again.
            plain -> onRow(s, f, "when-closed", Guide.ROW, GuideText.OpenIt)
            f.card != s.taskId -> null
            else -> onCard("when", Guide.WHEN, f, if (f.task?.dated == true) GuideText.When else GuideText.WhenUndated)
        }
        Beat.More -> if (f.card == s.taskId && f.card != null) onCard("more", Guide.MORE, f, GuideText.More) else null
        Beat.Finish -> if (plain) onRow(s, f, "finish", Guide.CHECK, if (f.task?.repeats == true) GuideText.FinishRepeat else GuideText.Finish, GuideButton.NotYet) else null
        Beat.Routines -> if (f.card == null && f.draft == null) inBrowse("routines", Guide.slot("habits"), Guide.ROUTINES, f, GuideText.Routines) else null
        Beat.Calendar -> if (f.card == null && f.draft == null) inBrowse("calendar", Guide.slot("calendar"), Guide.CALENDAR, f, GuideText.Calendar) else null
    }
}

private fun typing(d: GuideDraft): GuideBubble {
    val blank = d.text.isBlank()
    val dates = !blank && d.kind == GuideDraft.Typed.Undated
    return if (blank || !d.paused) {
        GuideBubble("add-typing", Guide.TITLE, GuideText.Typing, dates = dates)
    } else {
        GuideBubble("add-save", Guide.TITLE, GuideText.Save, dates = dates)
    }
}

/** At the task's row ([anchor]); out of sight: where it is, and the way there. */
private fun onRow(s: GuideState, f: GuideFacts, key: String, anchor: String, text: GuideText, button: GuideButton = GuideButton.None): GuideBubble? {
    if (anchor in f.inSight) return GuideBubble(key, anchor, text, button)
    val place = f.task?.place ?: return null
    if (f.missing == Missing.No) return null
    val here = f.list == place
    val slot = Guide.slot(place)
    return when {
        !here && slot in f.inSight -> GuideBubble("${s.beat.id}-where", slot, GuideText.Where)
        else -> GuideBubble("${s.beat.id}-" + if (here) "away" else "lost", null, GuideText.Lost, GuideButton.Show)
    }
}

/** At a button of the open card; one that never comes: the words alone. */
private fun onCard(key: String, anchor: String, f: GuideFacts, text: GuideText): GuideBubble? = when {
    anchor in f.inSight -> GuideBubble(key, anchor, text, GuideButton.Ok, below = true)
    f.missing == Missing.Lost -> GuideBubble(key, null, text, GuideButton.Ok)
    else -> null
}

/** At the bar's place for it, else in Browse, else at Browse's button. */
private fun inBrowse(key: String, slot: String, tile: String, f: GuideFacts, text: GuideText): GuideBubble? = when {
    f.browse && tile in f.inSight -> GuideBubble(key, tile, text, GuideButton.Ok)
    !f.browse && slot in f.inSight -> GuideBubble(key, slot, text, GuideButton.Ok)
    !f.browse && Guide.BROWSE in f.inSight -> GuideBubble("$key-closed", Guide.BROWSE, GuideText.Browse)
    f.missing == Missing.Lost -> GuideBubble(key, null, text, GuideButton.Ok)
    else -> null
}
