package com.ensydo.nativeapp.lock

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.R
import com.ensydo.nativeapp.ui.Appearance
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.Ico
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LucidePaths
import com.ensydo.nativeapp.ui.PrimaryButton
import com.ensydo.nativeapp.ui.Txt
import com.ensydo.nativeapp.ui.Type
import com.ensydo.nativeapp.ui.isDark
import com.ensydo.nativeapp.ui.lucide.Lock
import kotlinx.coroutines.flow.StateFlow

/** The device's look for the cover, and the window's own colours that go with it. */
class CoverLook(val appearance: StateFlow<Appearance?>, val window: (dark: Boolean, page: Int) -> Unit)

/** Over the app while it's locked: nothing of the user's. */
@Composable
internal fun LockCover(look: CoverLook, onDrawn: () -> Unit, onUnlock: () -> Unit) {
    // (Its colours are read from the disk: a few ms, for which the window waits.)
    val appearance = look.appearance.collectAsState().value ?: return
    val dark = isDark(appearance.theme)
    EnsydoTheme(appearance) {
        val page = LocalColors.current.background.toArgb()
        LaunchedEffect(dark, page) { look.window(dark, page) }
        LockCoverPage(onUnlock)
    }
    SideEffect(onDrawn)
}

@Composable
internal fun LockCoverPage(onUnlock: () -> Unit) {
    val c = LocalColors.current
    // (A root of its own: the app's testTagsAsResourceId doesn't reach it.)
    Box(Modifier.fillMaxSize().background(c.background).semantics { testTagsAsResourceId = true }.testTag("app-lock"), contentAlignment = Alignment.Center) {
        // (Scrolls: the largest text on a phone on its side.)
        Column(
            Modifier.verticalScroll(rememberScrollState()).safeDrawingPadding().widthIn(max = 320.dp).fillMaxWidth().padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Ico(LucidePaths.Lock, c.mutedForeground, 32.dp)
            Txt(stringResource(R.string.app_lock_locked), Type.section, c.foreground, Modifier.semantics { heading() }, align = TextAlign.Center)
            PrimaryButton(stringResource(R.string.app_lock_unlock), "app-lock-unlock", modifier = Modifier.padding(top = 8.dp).fillMaxWidth(), onClick = onUnlock)
        }
    }
}
