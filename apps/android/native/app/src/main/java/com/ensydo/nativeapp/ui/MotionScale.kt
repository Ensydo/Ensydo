package com.ensydo.nativeapp.ui

import android.content.Context
import android.database.ContentObserver
import android.provider.Settings
import android.view.View
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.MotionDurationScale
import androidx.compose.ui.platform.compositionContext
import androidx.compose.ui.platform.createLifecycleAwareWindowRecomposer
import androidx.lifecycle.Lifecycle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * How long Compose's own animations take (the stock Material 3 ones: a sheet sliding up, a menu
 * opening, a switch's thumb, ripples), as the window's recomposer gives every effect: the
 * system's animator duration scale (Developer options, and Remove animations' 0), as Compose
 * does by itself, and 0 while Settings › Animations is Off on this device, so the switch stops
 * those too, not only ours ([Motion]). Both are snapshot state: a running animation follows.
 */
class AppMotionScale : MotionDurationScale {
    /** The system's animator duration scale. */
    var system by mutableFloatStateOf(1f)

    /** Settings › Animations is Off. */
    var off by mutableStateOf(false)

    override val scaleFactor: Float get() = if (off) 0f else system

    /** Animations' choice: Off makes them jump to their end. */
    fun follow(choice: AnimationsChoice?) {
        off = choice == AnimationsChoice.Off
    }

    companion object {
        /**
         * Gives [decor]'s window a recomposer whose animations take [scale] (Compose's own
         * window recomposer, with this scale in place of its system-only one), and keeps the
         * system's part of it current in [scope], read off the main thread.
         */
        fun install(decor: View, lifecycle: Lifecycle, scope: CoroutineScope, scale: AppMotionScale) {
            decor.compositionContext = decor.createLifecycleAwareWindowRecomposer(scale, lifecycle)
            val resolver = decor.context.applicationContext.contentResolver
            scope.launch {
                callbackFlow {
                    val observer = object : ContentObserver(null) {
                        override fun onChange(selfChange: Boolean) {
                            trySend(Unit)
                        }
                    }
                    runCatching {
                        resolver.registerContentObserver(Settings.Global.getUriFor(Settings.Global.ANIMATOR_DURATION_SCALE), false, observer)
                    }
                    trySend(Unit)
                    awaitClose { resolver.unregisterContentObserver(observer) }
                }.conflate().collect {
                    scale.system = withContext(Dispatchers.IO) { animatorScale(decor.context) ?: scale.system }
                }
            }
        }

        private fun animatorScale(context: Context): Float? =
            runCatching { Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) }.getOrNull()
    }
}
