package com.ensydo.nativeapp.ui

import com.ensydo.nativeapp.CardLines
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers

/** The cards' lines for a test of the card alone: held, never on disk (CardLinesTest has that). */
internal fun memoryLines() = CardLines(null, CoroutineScope(Dispatchers.Default))
