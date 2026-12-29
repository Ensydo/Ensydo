package com.ensydo.nativeapp.screens.routines

import com.ensydo.nativeapp.ui.MenuLine
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.ScreenSource
import com.ensydo.nativeapp.screens.list.HeadingIconButton
import com.ensydo.nativeapp.ui.EnsydoMenu
import com.ensydo.nativeapp.ui.EnsydoMenuItem
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.lucide.ArrowDown
import com.ensydo.nativeapp.ui.lucide.ArrowUp
import com.ensydo.nativeapp.ui.lucide.Ellipsis
import com.ensydo.nativeapp.ui.lucide.Pencil
import com.ensydo.nativeapp.ui.lucide.Trash2
import org.json.JSONObject

/*
 * The user's routine categories, managed from their headings on the Routines page
 * (`HabitsPage.svelte` `addCategory`, `moveCategory`, `removeCategory` and the heading's name
 * field): each sends the core `{"feature":"routine","event":"category","act":…}`
 * (crates/docs/core-pattern.md), which works out the order and writes it; it ends with
 * `{"call":"routineCategory",…}` ([CheckinEnd.CategoryAdded], [CheckinEnd.CategoryDeleted]).
 */

/** What a category's write does (the core's `routine::CategoryAct`). */
@Immutable
sealed interface CategoryAct {
    /** A new category, after the last, named [name]. */
    data class Add(val name: String) : CategoryAct

    data class Rename(val id: String, val name: String) : CategoryAct

    /** Up past the category above it, or down past the one below. */
    data class Move(val id: String, val up: Boolean) : CategoryAct

    /** Delete (true), and its toast's Undo (false): its routines stay. */
    data class Deleted(val id: String, val deleted: Boolean) : CategoryAct

    companion object {
        /** The core's JSON (`{"act":"move","id":…,"up":true}`). */
        fun json(act: CategoryAct): JSONObject = when (act) {
            is Add -> JSONObject().put("act", "add").put("name", act.name)
            is Rename -> JSONObject().put("act", "rename").put("id", act.id).put("name", act.name)
            is Move -> JSONObject().put("act", "move").put("id", act.id).put("up", act.up)
            is Deleted -> JSONObject().put("act", "deleted").put("id", act.id).put("deleted", act.deleted)
        }

        /** Parsed from the core's JSON; null for one it doesn't know. */
        fun parse(o: JSONObject): CategoryAct? = when (o.optString("act")) {
            "add" -> Add(o.getString("name"))
            "rename" -> Rename(o.getString("id"), o.getString("name"))
            "move" -> Move(o.getString("id"), o.getBoolean("up"))
            "deleted" -> Deleted(o.getString("id"), o.getBoolean("deleted"))
            else -> null
        }
    }
}

/** Sends [act] to the core, timed now: it's written after the routine writes before it. */
fun ScreenSource.categoryAct(act: CategoryAct) {
    val now = System.currentTimeMillis()
    send { JSONObject().put("feature", "routine").put("event", "category").put("now", now).put("act", CategoryAct.json(act)) }
}

/** A category's choices in its ⋯ (`SectionHeader.svelte` `menuItems` on the Routines page). */
sealed interface CategoryPick {
    data object Rename : CategoryPick

    data class Move(val up: Boolean) : CategoryPick

    data object Delete : CategoryPick
}

/**
 * The page's category headings' state: which one's ⋯ is open, which one's name is being typed in
 * its heading (Rename, or a category just added), and what they send ([send]: to the core).
 */
@Stable
class CategoryMenus(private val send: (CategoryAct) -> Unit) {
    /** The category whose ⋯ is open. */
    var open by mutableStateOf<String?>(null)

    /** The category whose name is being typed. */
    var renaming by mutableStateOf<String?>(null)
        private set

    /** The name being typed: here, so the field keeps it as the list scrolls. */
    var draft by mutableStateOf(TextFieldValue())

    /** The name as its field opened. */
    private var from = ""

    /** The default name of the category being added, until the core says which one it made. */
    private var adding: String? = null

    /** The ⋯'s pick for category [id], named [name]. */
    fun pick(id: String, name: String, p: CategoryPick) {
        open = null
        when (p) {
            CategoryPick.Rename -> rename(id, name)
            is CategoryPick.Move -> send(CategoryAct.Move(id, p.up))
            CategoryPick.Delete -> send(CategoryAct.Deleted(id, true))
        }
    }

    /** Add category: a new one after the last, named [name], its name to type once it's made. */
    fun add(name: String) {
        adding = name
        send(CategoryAct.Add(name))
    }

    /** The core made category [id]: the one asked for here has its name to type, all of it selected (`addCategory`'s `renaming = id`). */
    fun added(id: String) {
        val name = adding ?: return
        adding = null
        rename(id, name)
    }

    private fun rename(id: String, name: String) {
        from = name
        draft = TextFieldValue(name, TextRange(0, name.length))
        renaming = id
    }

    /** Category [id]'s field is done: [name] to the core when it was changed (it trims it, and keeps an emptied one); null: dropped. */
    fun renamed(id: String, name: String?) {
        if (renaming != id) return
        renaming = null
        if (name != null && name.trim() != from.trim()) send(CategoryAct.Rename(id, name))
    }
}

/**
 * A category heading's ⋯ and its menu (a stock Material 3 dropdown under it): Rename, Move up
 * (not the first: [up]), Move down (not the last: [down]), a line, and Delete category.
 */
// @feature:habits.categories
@Composable
internal fun CategoryMenuButton(id: String, expanded: Boolean, up: Boolean, down: Boolean, onOpen: () -> Unit, onDismiss: () -> Unit, onPick: (CategoryPick) -> Unit) {
    val c = LocalColors.current
    Box {
        HeadingIconButton(LucidePaths.Ellipsis, stringResource(R.string.habit_category_menu), "category-menu-$id", onClick = onOpen)
        EnsydoMenu(expanded, onDismiss, Modifier.testTag("category-menu")) {
            EnsydoMenuItem(stringResource(R.string.rename_section), "category-rename", icon = LucidePaths.Pencil) { onPick(CategoryPick.Rename) }
            if (up) EnsydoMenuItem(stringResource(R.string.section_move_up), "category-move-up", icon = LucidePaths.ArrowUp) { onPick(CategoryPick.Move(up = true)) }
            if (down) EnsydoMenuItem(stringResource(R.string.section_move_down), "category-move-down", icon = LucidePaths.ArrowDown) { onPick(CategoryPick.Move(up = false)) }
            MenuLine()
            EnsydoMenuItem(stringResource(R.string.habit_delete_category), "category-delete", icon = LucidePaths.Trash2, destructive = true) { onPick(CategoryPick.Delete) }
        }
    }
}
