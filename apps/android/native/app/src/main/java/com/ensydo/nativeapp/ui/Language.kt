package com.ensydo.nativeapp.ui

import android.app.Activity
import android.app.LocaleManager
import android.content.Context
import android.content.res.Configuration
import android.content.res.Resources
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.LocaleList
import android.os.StrictMode
import com.ensydo.app.TodayWidget
import java.lang.ref.WeakReference
import java.util.Locale
import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/** Settings › Language (the web's General, `LanguageChoice`): the system's, or one the app speaks. */
enum class LanguageChoice(val key: String, val tag: String?) {
    System("system", null),
    English("en", "en"),
    Deutsch("de", "de"),
}

/**
 * The app's language on this device: Android's per-app language ([LocaleManager], Android 13 on; before, [LegacyLanguage]),
 * which the system keeps (the system's App languages page shows the same) and applies at once:
 * the activity starts again in it, and with it the core's screens ([com.ensydo.nativeapp.AppViewModel.languageShown]).
 * Read and set off the main thread (a call into the system). [locales] is the system's, or a
 * test's stand-in.
 */
class LanguageStore(private val locales: Locales, private val applied: () -> Unit = {}) {
    /** The system's per-app language, as [LocaleManager] has it. */
    interface Locales {
        fun get(): LocaleList
        fun set(list: LocaleList)
    }

    private val _state = MutableStateFlow<LanguageChoice?>(null)

    /** The choice; `null` until read. */
    val state: StateFlow<LanguageChoice?> = _state.asStateFlow()

    @OptIn(ExperimentalCoroutinesApi::class)
    private val system = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))

    /** Choices made ([set]), so a read started before one never stands in for it. */
    private val sets = AtomicInteger()

    /**
     * Reads it (again: the system's App languages page may have changed it while the process
     * lived); a choice made meanwhile wins.
     */
    fun load() {
        val before = sets.get()
        system.launch {
            val read = runCatching { choiceOf(locales.get()) }.getOrNull() ?: return@launch
            if (sets.get() == before) _state.value = read
        }
    }

    fun set(next: LanguageChoice) {
        sets.incrementAndGet()
        _state.value = next
        system.launch {
            locales.set(next.tag?.let(LocaleList::forLanguageTags) ?: LocaleList.getEmptyLocaleList())
            applied()
        }
    }

    companion object {
        /** The choice the system's list says: its first language the app speaks, else the system's. */
        fun choiceOf(list: LocaleList): LanguageChoice {
            if (list.isEmpty) return LanguageChoice.System
            val language = list[0].language
            return LanguageChoice.entries.firstOrNull { it.tag == language } ?: LanguageChoice.System
        }

        @Volatile
        private var app: LanguageStore? = null

        /**
         * The app's one store: the system's per-app language from Android 13, before it the app's
         * own ([LegacyLanguage], which starts the activity again in the choice as the system does).
         */
        fun of(context: Context): LanguageStore {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
                return app ?: synchronized(this) {
                    app ?: context.applicationContext.let { c ->
                        LanguageStore(
                            object : Locales {
                                override fun get(): LocaleList = LegacyLanguage.read(c)
                                override fun set(list: LocaleList) {
                                    LegacyLanguage.write(c, list)
                                    TodayWidget.redraw(c)
                                }
                            },
                            applied = LegacyLanguage::restart,
                        ).also { app = it }
                    }
                }
            }
            return app ?: synchronized(this) {
                app ?: context.applicationContext.getSystemService(LocaleManager::class.java).let { m ->
                    LanguageStore(
                        object : Locales {
                            override fun get(): LocaleList = m.applicationLocales
                            override fun set(list: LocaleList) {
                                m.applicationLocales = list
                                TodayWidget.redraw(context)
                            }
                        },
                    ).also { app = it }
                }
            }
        }
    }
}

/**
 * The per-app language before Android 13, which has none (the AppCompat way, without AppCompat):
 * the choice is kept in the app's preferences, the activity's context is made in it
 * ([wrap], from `attachBaseContext`) and a choice starts the activity again ([restart]), as
 * Android 13's system does.
 */
object LegacyLanguage {
    private const val PREFS = "language"
    private const val KEY = "tags"

    /** The choice's language tags ("" the system's), once read. */
    @Volatile
    private var tags: String? = null

    @Volatile
    private var activity: WeakReference<Activity>? = null

    private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun read(c: Context): LocaleList = LocaleList.forLanguageTags(tags ?: prefs(c).getString(KEY, "").orEmpty().also { tags = it })

    /** Off the main thread (the store's). */
    fun write(c: Context, list: LocaleList) {
        val next = list.toLanguageTags()
        tags = next
        prefs(c).edit().putString(KEY, next).commit()
    }

    /** The activity a choice starts again. */
    fun shown(a: Activity) {
        activity = WeakReference(a)
    }

    fun restart() {
        Handler(Looper.getMainLooper()).post { activity?.get()?.takeUnless { it.isFinishing }?.recreate() }
    }

    /**
     * [base] in the chosen language (before Android 13; from 13 the system does it). Read on the
     * main thread once per process, before the activity's first frame: the language its views are
     * made in can't wait (a few hundred bytes of preferences); later from memory.
     */
    fun wrap(base: Context): Context {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return base
        val chosen = tags ?: run {
            val policy = StrictMode.allowThreadDiskReads()
            try {
                prefs(base).getString(KEY, "").orEmpty().also { tags = it }
            } finally {
                StrictMode.setThreadPolicy(policy)
            }
        }
        val locale = LocaleList.forLanguageTags(chosen).takeUnless { it.isEmpty }?.get(0)
        // System: back to the system's own (Resources.getSystem() isn't wrapped).
        Locale.setDefault(locale ?: Resources.getSystem().configuration.locales[0] ?: Locale.getDefault())
        if (locale == null) return base
        // Only the language: the size, the direction and the theme go on following the activity's window.
        val config = Configuration().apply { setLocales(LocaleList(locale)) }
        return base.createConfigurationContext(config)
    }

    /** The window changed around the activity: Android set the process's language back to the system's. */
    fun turned() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return
        LocaleList.forLanguageTags(tags.orEmpty()).takeUnless { it.isEmpty }?.let { Locale.setDefault(it[0]) }
    }
}
