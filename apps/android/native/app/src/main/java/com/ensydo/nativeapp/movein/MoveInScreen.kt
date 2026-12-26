package com.ensydo.nativeapp.movein

import android.app.Application
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.core.MoveGate
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.OutlinedButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The start after the update from the Capacitor app, while its data moves ([Mover]); a rotation keeps it. */
class MoveInViewModel(app: Application) : AndroidViewModel(app) {
    private val _ended = MutableStateFlow<Moved?>(null)

    /** How the last try ended; null while one runs. */
    val ended: StateFlow<Moved?> = _ended
    private var job: Job? = null

    init {
        tryAgain()
    }

    fun tryAgain() {
        if (job?.isActive == true) return
        _ended.value = null
        job = viewModelScope.launch { _ended.value = Mover(getApplication()).run() }
    }

    /** They know what was left behind: [then] the app starts. */
    fun goOn(then: () -> Unit) {
        viewModelScope.launch {
            withContext(Dispatchers.IO) { MoveGate.hear(getApplication()) }
            then()
        }
    }
}

/**
 * In the whole app's place until the data is here, in the look of Start syncing's move
 * (`LocalMovingScreen`): what's happening, or why not and Try again. [progress] is from 0 to 1;
 * [ended] null while it moves. A move that left something behind says so, with Continue.
 */
// @feature:app.move-in
@Composable
fun MoveInScreen(ended: Moved?, progress: () -> Float, onContinue: () -> Unit = {}, onTryAgain: () -> Unit) {
    val c = LocalColors.current
    // Done looks as it did a moment ago: the app takes its place at once.
    val left = (ended as? Moved.Done)?.unreadable?.coerceAtMost(Int.MAX_VALUE.toLong())?.toInt() ?: 0
    val stuck = left > 0 || ended != null && ended !is Moved.Done
    val (title, text) = when {
        left > 0 -> R.string.move_in_left_title to 0
        !stuck -> R.string.move_in_title to R.string.move_in_text
        ended == Moved.NoSpace -> R.string.move_in_space_title to R.string.move_in_space_text
        else -> R.string.move_in_failed_title to R.string.move_in_failed_text
    }
    Box(
        Modifier
            .fillMaxSize()
            .background(c.background)
            .safeDrawingPadding()
            .semantics { liveRegion = LiveRegionMode.Polite }
            .testTag("move-in"),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier.widthIn(max = 420.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Txt(stringResource(title), Type.title, c.foreground, Modifier.fillMaxWidth().testTag("move-in-title"), maxLines = Int.MAX_VALUE, align = TextAlign.Center)
            Spacer(Modifier.height(8.dp))
            Txt(if (left > 0) leftBehind(left) else stringResource(text), Type.body, c.mutedForeground, Modifier.fillMaxWidth(), maxLines = Int.MAX_VALUE, align = TextAlign.Center)
            Spacer(Modifier.height(48.dp))
            if (left > 0) {
                OutlinedButton(onContinue, Modifier.testTag("move-in-continue")) { Text(stringResource(R.string.action_continue)) }
            } else if (stuck) {
                OutlinedButton(onTryAgain, Modifier.testTag("move-in-retry")) { Text(stringResource(R.string.action_try_again)) }
            } else {
                CircularProgressIndicator(progress, Modifier.size(28.dp).testTag("move-in-progress"), color = c.primary, trackColor = c.border, strokeWidth = 3.dp)
            }
        }
    }
}

@Composable
private fun leftBehind(n: Int) = pluralStringResource(R.plurals.move_in_left_text, n, n)

@Preview(widthDp = 412, heightDp = 400)
@Composable
private fun MovingPreview() = EnsydoTheme { MoveInScreen(null, { 0.4f }) {} }

@Preview(widthDp = 412, heightDp = 400)
@Composable
private fun NoSpacePreview() = EnsydoTheme { MoveInScreen(Moved.NoSpace, { 0f }) {} }
