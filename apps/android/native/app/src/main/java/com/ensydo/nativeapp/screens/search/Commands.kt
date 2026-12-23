package com.ensydo.nativeapp.screens.search

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.res.stringResource
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.rust
import com.ensydo.nativeapp.screens.bar.BarChoice
import com.ensydo.nativeapp.screens.bar.ChoiceKind
import com.ensydo.nativeapp.ui.ListGlyph
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.Plus
import com.ensydo.nativeapp.ui.lucide.Settings
import com.ensydo.nativeapp.ui.placeGlyph
import com.ensydo.nativeapp.ui.placeLabel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import uniffi.ensydo_core_uniffi.fuzzyMatches

/** Whether typed words match a text (the core's `fuzzy_matches`, the web's `fuzzyMatches`); a test passes a fake. */
fun interface TextMatch {
    fun matches(query: String, title: String, words: List<String>): Boolean
}

/** The core's matcher. */
object CoreTextMatch : TextMatch {
    override fun matches(query: String, title: String, words: List<String>): Boolean = rust { fuzzyMatches(query, title, words) }
}

/** The matcher search's commands go by: none (no commands) until the app provides the core's. */
val LocalTextMatch = staticCompositionLocalOf<TextMatch?> { null }

/** What a search command does (the web's `appCommands`): go to a [Place], a new task, Settings. */
sealed interface CommandAction {
    data class Place(val place: BarChoice) : CommandAction
    data object NewTask : CommandAction
    data object Settings : CommandAction
}

/** A command search lists (feature `views.command-palette`), worded by the app. */
@Immutable
data class PaletteCommand(val id: String, val label: String, val icon: ListGlyph, val action: CommandAction)

/** The places search's commands go to, in the web's order: the Inbox, the smart views, the tools. */
val COMMAND_PLACES = listOf(
    BarChoice("inbox", ChoiceKind.Inbox),
    BarChoice("today", ChoiceKind.View),
    BarChoice("upcoming", ChoiceKind.View),
    BarChoice("anytime", ChoiceKind.View),
    BarChoice("someday", ChoiceKind.View),
    BarChoice("habits", ChoiceKind.Tool),
    BarChoice("calendar", ChoiceKind.Tool),
)

/** Search's commands, in the web's order: New task, Go to each place, Open Settings. */
@Composable
fun paletteCommands(): List<PaletteCommand> {
    val go = COMMAND_PLACES.map { p ->
        PaletteCommand("go-${p.value}", stringResource(R.string.cmd_go_to, placeLabel(p)), placeGlyph(p), CommandAction.Place(p))
    }
    return listOf(PaletteCommand("new-task", stringResource(R.string.new_task), ListGlyph.Lucide(LucidePaths.Plus), CommandAction.NewTask)) +
        go + PaletteCommand("settings", stringResource(R.string.shortcut_settings), ListGlyph.Lucide(LucidePaths.Settings), CommandAction.Settings)
}

/**
 * The commands [typed] asks for (the web's `foundCommands`): after a leading `>` only commands,
 * all of them with nothing more; else the few whose label matches (the core's `fuzzy_matches`,
 * the web's `matchCommands`), none with nothing typed. Off the main thread.
 */
suspend fun foundCommands(commands: List<PaletteCommand>, typed: String, match: TextMatch): List<PaletteCommand> = withContext(Dispatchers.Default) {
    val only = commandsOnly(typed)
    val query = if (only) typed.trimStart().drop(1) else typed
    when {
        query.isBlank() -> if (only) commands else emptyList()
        else -> commands.filter { match.matches(query, it.label, emptyList()) }.take(if (only) 50 else 6)
    }
}

/** A leading `>` asks for commands only (the web's `commandsOnly`). */
fun commandsOnly(typed: String): Boolean = typed.trimStart().startsWith(">")
