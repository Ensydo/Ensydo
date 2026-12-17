package com.ensydo.nativeapp.screens

import android.util.Log
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import com.ensydo.nativeapp.core.ScreenSource
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.withContext
import org.json.JSONException
import org.json.JSONObject

/**
 * One of the core's screens while a composable is on screen (a sheet's): it watches [key] while
 * composed and reads and parses the model off the main thread on each change. A new key keeps the
 * last model until its own comes, so typing never blanks the sheet. Null: no key, or nothing yet.
 * For a screen that lives with an open sheet; a page's goes in a [ScreenViewModel].
 */
@Composable
fun <T : Any> rememberCoreScreen(screens: ScreenSource, key: String?, name: String, parse: (JSONObject) -> T): State<T?> {
    val state = remember { mutableStateOf<T?>(null) }
    val changes = remember(key) { Channel<Unit>(Channel.CONFLATED) }
    DisposableEffect(key) {
        val watch = key?.let { screens.watch(it) { changes.trySend(Unit) } }
        onDispose { watch?.close() }
    }
    LaunchedEffect(key) {
        if (key == null) {
            state.value = null
            return@LaunchedEffect
        }
        for (ignored in changes) {
            val model = withContext(Dispatchers.Default) {
                try {
                    screens.read(key)?.let(::JSONObject)?.takeIf { it.optString("screen") == name }?.let(parse)
                } catch (e: JSONException) {
                    Log.w("EnsydoScreen", "the $name model didn't parse: ${e::class.simpleName}")
                    null
                }
            }
            if (model != null) state.value = model
        }
    }
    return state
}
