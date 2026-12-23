package com.ensydo.nativeapp.ui

import android.view.KeyEvent
import androidx.activity.compose.LocalOnBackPressedDispatcherOwner
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import com.ensydo.nativeapp.AppViewModel
import com.ensydo.nativeapp.nav.Route

/**
 * Where the activity hands over the keys nothing on screen took (MainActivity.onKeyDown): a
 * focused field types its letters, and a dialog, sheet or menu is a window of its own with its own
 * keys, so neither ever reaches here. [KeyShortcuts] sets [handle] while it's composed.
 */
class KeyRouter {
    var handle: ((Chord) -> Boolean)? = null

    /** True when [e] was a shortcut, done. */
    fun onKeyDown(e: KeyEvent): Boolean {
        val chord = KeyMap.chordOf(e) ?: return false
        return handle?.invoke(chord) == true
    }
}

/** The activity's [KeyRouter]. */
val LocalKeyRouter = staticCompositionLocalOf { KeyRouter() }

/** What the keys need from the app: [AppViewModel]'s, a fake in tests. */
interface KeyApp {
    fun settings()

    /** The last change that still shows its Undo; false: none. */
    fun undo(): Boolean

    /** M: the open card's Move to, or the bulk bar's while tasks are picked. */
    fun move()
}

/** The app's [KeyApp]. */
private class AppKeys(private val vm: AppViewModel) : KeyApp {
    override fun settings() = vm.nav.go(Route.Settings)
    override fun undo() = vm.undoLatest()
    override fun move() {
        vm.moveKey.tryEmit(Unit)
    }
}

/** The hardware keyboard's shortcuts on the app's screens ([KeyShortcuts]). */
@Composable
internal fun KeyShortcuts(vm: AppViewModel, ui: Chrome) = KeyShortcuts(ui, remember(vm) { AppKeys(vm) })

/**
 * What the hardware keyboard's shortcuts do ([KeyMap]), as the web's WindowShortcuts: each
 * [KeyAct] says whether it can be done now (`can`) and does it (`run`). Only UI state and the
 * events the app's buttons already send: the core decides what they do.
 */
// @feature:keys.global
@Composable
internal fun KeyShortcuts(ui: Chrome, app: KeyApp) {
    val router = LocalKeyRouter.current
    val back = LocalOnBackPressedDispatcherOwner.current?.onBackPressedDispatcher
    // @feature:keys.shortcuts-dialog
    var overview by remember { mutableStateOf(false) }

    fun can(act: KeyAct): Boolean = when (act) {
        KeyAct.Search, KeyAct.Palette, KeyAct.Settings, KeyAct.Undo, KeyAct.Close, KeyAct.Help, KeyAct.Move -> true
    }

    fun run(act: KeyAct): Boolean {
        when (act) {
            // @feature:keys.search-palette
            // Search with its commands (`>` for only those), over the card too.
            KeyAct.Search, KeyAct.Palette -> {
                ui.barCard = null
                ui.searchLifted = true
            }
            KeyAct.Settings -> {
                ui.barCard = null
                ui.searchLifted = false
                app.settings()
            }
            // None to undo: the key goes on.
            KeyAct.Undo -> return app.undo()
            // Esc closes what's open (the open card, search, a page over another), as Back does;
            // with nothing open it does nothing (it doesn't leave the app, as Back would).
            KeyAct.Close -> if (back?.hasEnabledCallbacks() == true) back.onBackPressed()
            KeyAct.Help -> overview = true
            KeyAct.Move -> app.move()
        }
        return true
    }

    val handle by rememberUpdatedState { chord: Chord ->
        val act = KeyMap.resolve(chord, taskOpen = ui.card?.task != null, calendar = false, can = ::can)
        act != null && run(act)
    }
    DisposableEffect(router) {
        val mine: (Chord) -> Boolean = { handle(it) }
        router.handle = mine
        onDispose { if (router.handle === mine) router.handle = null }
    }
    ShortcutsSheet(overview, onDismiss = { overview = false })
}
