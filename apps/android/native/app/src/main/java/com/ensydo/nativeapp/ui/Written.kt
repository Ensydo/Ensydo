package com.ensydo.nativeapp.ui

import androidx.compose.runtime.staticCompositionLocalOf

/**
 * Waits until the store has answered all the core asked of it so far, the drop just sent included
 * (`ScreenSource.written`). What's dropped stays where it was let go until the core's new model
 * shows it there; only after this may it go back as refused: a phone's storage can take seconds.
 */
val LocalWritten = staticCompositionLocalOf<suspend () -> Unit> { {} }
