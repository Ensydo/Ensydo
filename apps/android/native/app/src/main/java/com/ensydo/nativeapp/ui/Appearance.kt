package com.ensydo.nativeapp.ui

import android.animation.ValueAnimator
import android.content.Context
import android.content.SharedPreferences
import android.database.ContentObserver
import android.provider.Settings
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.pager.PagerState
import androidx.compose.animation.core.Easing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.TweenSpec
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import com.ensydo.nativeapp.ui.tokens.DarkPages
import com.ensydo.nativeapp.ui.tokens.LightPages
import com.ensydo.nativeapp.ui.tokens.RowDensity
import com.ensydo.nativeapp.ui.tokens.TextScale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.getAndUpdate
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.conflate
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Settings › Appearance: how the app looks on this device. Per device, as the web keeps them
 * (lib/prefs.svelte.ts, localStorage), not synced: they depend on the screen. The page colours
 * are synced (the core's Settings screen has them); these are this device's copies of them, as the
 * web's `ensydo:light-bg` / `ensydo:dark-bg`, so the first frame has them before the core is open.
 */
@Immutable
data class Appearance(
    /** [ThemeChoice]'s `light`, `dark` or `system`. */
    val theme: String = ThemeChoice.SYSTEM,
    val density: DensityChoice = DensityChoice.Normal,
    val textSize: TextSizeChoice = TextSizeChoice.Normal,
    val animations: AnimationsChoice = AnimationsChoice.Auto,
    val lightBackground: String = DEFAULT_LIGHT_BACKGROUND,
    val darkBackground: String = DEFAULT_DARK_BACKGROUND,
    /** The Notes view among the smart views (the web's `ensydo:notes-view`), on this device. */
    val notesView: Boolean = true,
)

/** The page colours' defaults (appearance.ts DEFAULT_BACKGROUND): the generated tables' first. */
val DEFAULT_LIGHT_BACKGROUND: String = LightPages.keys.first()
val DEFAULT_DARK_BACKGROUND: String = DarkPages.keys.first()

/** The web's `density`: a task row's padding above and below (`--task-row-pt`/`-pb` at a phone's width). */
enum class DensityChoice(val key: String, val top: Dp, val bottom: Dp) {
    Compact("compact", RowDensity.compactTop, RowDensity.compactBottom),
    Normal("normal", RowDensity.normalTop, RowDensity.normalBottom),
    Roomy("roomy", RowDensity.roomyTop, RowDensity.roomyBottom),
}

/** The web's `textSize`: the root font size over 16px, which every text size scales by. */
enum class TextSizeChoice(val key: String, val scale: Float) {
    XSmall("xsmall", TextScale.xsmall),
    Small("small", TextScale.small),
    Normal("normal", TextScale.normal),
    Large("large", TextScale.large),
    XLarge("xlarge", TextScale.xlarge),
}

/** The web's `animations`: as the system asks (Remove animations), or off on this device. */
enum class AnimationsChoice(val key: String) { Auto("system"), Off("off") }

private inline fun <reified E : Enum<E>> pick(key: String?, of: (E) -> String, default: E): E =
    enumValues<E>().firstOrNull { of(it) == key } ?: default

/**
 * This device's [Appearance], kept in the SharedPreferences "appearance" under the web's
 * localStorage names and values: the one place the theme is kept, for Settings › Appearance and the
 * account sheet's switch alike. Read and written off the main thread; [set] applies at once (the
 * theme follows [state]) and writes after, then hands a changed theme to [themed] (the system's
 * copy, [ThemeChoice.apply]). [state] is null until it has been read. A theme picked before this
 * store kept it ([legacy]: prefs "ensydo", key "theme") is taken over on the first read.
 */
class AppearanceStore(
    private val legacy: () -> SharedPreferences? = { null },
    private val themed: (String) -> Unit = {},
    private val prefs: () -> SharedPreferences,
) {
    private val _state = MutableStateFlow<Appearance?>(null)
    val state: StateFlow<Appearance?> = _state.asStateFlow()

    @OptIn(ExperimentalCoroutinesApi::class)
    private val disk = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))

    /** Reads it once (a later call does nothing); a choice made meanwhile wins. */
    fun load() {
        disk.launch {
            if (_state.value != null) return@launch
            val read = runCatching { read(prefs(), legacy()) }.getOrDefault(Appearance())
            _state.compareAndSet(null, read)
        }
    }

    fun set(next: Appearance) {
        val before = _state.getAndUpdate { next }
        disk.launch {
            prefs().edit()
                .putString(THEME, next.theme)
                .putString(DENSITY, next.density.key)
                .putString(TEXT_SIZE, next.textSize.key)
                .putString(ANIMATIONS, next.animations.key)
                .putString(LIGHT_BACKGROUND, next.lightBackground)
                .putString(DARK_BACKGROUND, next.darkBackground)
                .putBoolean(NOTES_VIEW, next.notesView)
                .commit()
            if (next.theme != before?.theme) runCatching { themed(next.theme) }
        }
    }

    fun update(change: (Appearance) -> Appearance) = set(change(_state.value ?: Appearance()))

    /**
     * The synced page colours as the core published them: applied (the theme follows [state])
     * and kept as this device's copies. After [load] (the same one thread), so it never stands in
     * for the device's own choices with the defaults.
     */
    fun followPages(light: String, dark: String) {
        disk.launch {
            val now = _state.value ?: runCatching { read(prefs()) }.getOrDefault(Appearance())
            if (now.lightBackground != light || now.darkBackground != dark) set(now.copy(lightBackground = light, darkBackground = dark))
        }
    }

    companion object {
        const val PREFS = "appearance"
        // The web's localStorage keys (lib/prefs.svelte.ts, theme.ts).
        const val THEME = "ensydo:theme"
        const val DENSITY = "ensydo:density"
        const val TEXT_SIZE = "ensydo:text-size"
        const val ANIMATIONS = "ensydo:animations"
        const val LIGHT_BACKGROUND = "ensydo:light-bg"
        const val DARK_BACKGROUND = "ensydo:dark-bg"
        const val NOTES_VIEW = "ensydo:notes-view"

        /** The account sheet's key before this store kept the theme (prefs "ensydo"). */
        const val LEGACY_PREFS = "ensydo"
        const val LEGACY_THEME = "theme"

        internal fun read(p: SharedPreferences, legacy: SharedPreferences? = null) = Appearance(
            (p.getString(THEME, null) ?: legacy?.getString(LEGACY_THEME, null))
                ?.takeIf { it in ThemeChoice.all } ?: ThemeChoice.SYSTEM,
            pick(p.getString(DENSITY, null), DensityChoice::key, DensityChoice.Normal),
            pick(p.getString(TEXT_SIZE, null), TextSizeChoice::key, TextSizeChoice.Normal),
            pick(p.getString(ANIMATIONS, null), AnimationsChoice::key, AnimationsChoice.Auto),
            p.getString(LIGHT_BACKGROUND, null) ?: DEFAULT_LIGHT_BACKGROUND,
            p.getString(DARK_BACKGROUND, null) ?: DEFAULT_DARK_BACKGROUND,
            p.getBoolean(NOTES_VIEW, true),
        )

        @Volatile
        private var app: AppearanceStore? = null

        /** The app's one store (the activity reads it at start; Settings changes it). */
        fun of(context: Context): AppearanceStore = app ?: synchronized(this) {
            app ?: context.applicationContext.let { c ->
                AppearanceStore(
                    legacy = { c.getSharedPreferences(LEGACY_PREFS, Context.MODE_PRIVATE) },
                    themed = { ThemeChoice.apply(c, it) },
                ) { c.getSharedPreferences(PREFS, Context.MODE_PRIVATE) }.also { app = it }
            }
        }
    }
}

/** Whether Browse lists the Notes view (Settings › Sidebar's switch, the web's `ensydo:notes-view`). */
val LocalNotesView = staticCompositionLocalOf { true }

/** The task rows' padding, from Settings › Density. */
val LocalRowDensity = staticCompositionLocalOf { DensityChoice.Normal }

/**
 * Whether this device animates (Settings › Animations, or the system's Remove animations). Off:
 * every duration through [ms] or [tween] is 0, so an animation jumps to its end. Compose's own
 * animations follow the system's animator scale already; Off here is what this adds.
 */
@Immutable
data class Motion(val reduced: Boolean = false) {
    fun ms(duration: Int): Int = if (reduced) 0 else duration

    /** Compose's `tween`, with its durations through [ms]. */
    fun <T> tween(durationMillis: Int, delayMillis: Int = 0, easing: Easing = FastOutSlowInEasing): TweenSpec<T> =
        TweenSpec(ms(durationMillis), ms(delayMillis), easing)
}

/** Scrolls there, at once with Animations off. (Compose's own scrolls follow only the phone's setting.) */
suspend fun LazyListState.scrollTo(index: Int, motion: Motion) = if (motion.reduced) scrollToItem(index) else animateScrollToItem(index)

/** Turns to [page], at once with Animations off. */
suspend fun PagerState.turnTo(page: Int, motion: Motion) = if (motion.reduced) scrollToPage(page) else animateScrollToPage(page)

val LocalMotion = staticCompositionLocalOf { Motion() }

/**
 * Whether the system animates (Remove animations is off), followed while it's on screen: Android's
 * reduced motion, as the web's `prefers-reduced-motion`. The setting is read off the main thread
 * at first and on each change; until then, what the animators know of it.
 */
@Composable
fun systemAnimates(): Boolean {
    val context = LocalContext.current
    var on by remember { mutableStateOf(ValueAnimator.areAnimatorsEnabled()) }
    LaunchedEffect(context) {
        val resolver = context.contentResolver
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
            on = withContext(Dispatchers.IO) {
                runCatching { Settings.Global.getFloat(resolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f }
                    .getOrDefault(on)
            }
        }
    }
    return on
}

/**
 * [base] with its text [scale]d (Settings › Text size): sp goes through the system's own font
 * scale (Android 14's non-linear one included), then times [scale].
 */
internal fun scaledText(base: Density, scale: Float): Density = if (scale == 1f) base else ScaledText(base, scale)

private class ScaledText(private val base: Density, private val scale: Float) : Density {
    override val density: Float get() = base.density
    override val fontScale: Float get() = base.fontScale * scale

    override fun TextUnit.toDp(): Dp {
        val v = this
        return with(base) { TextUnit(v.value * scale, v.type).toDp() }
    }

    override fun Dp.toSp(): TextUnit {
        val sp = with(base) { this@toSp.toSp() }
        return TextUnit(sp.value / scale, sp.type)
    }
}
