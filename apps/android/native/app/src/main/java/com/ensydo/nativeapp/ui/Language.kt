package com.ensydo.nativeapp.ui

import android.app.LocaleManager
import android.content.Context
import android.os.Build
import android.os.LocaleList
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
 * The app's language on this device: Android's per-app language ([LocaleManager], Android 13 on),
 * which the system keeps (the system's App languages page shows the same) and applies at once:
 * the activity starts again in it, and with it the core's screens ([com.ensydo.nativeapp.AppViewModel.languageShown]).
 * Read and set off the main thread (a call into the system). [locales] is the system's, or a
 * test's stand-in.
 */
class LanguageStore(private val locales: Locales) {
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
         * The app's one store; `null` before Android 13, which has no per-app language (the app
         * follows the system's there).
         */
        fun of(context: Context): LanguageStore? {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return null
            return app ?: synchronized(this) {
                app ?: context.applicationContext.getSystemService(LocaleManager::class.java).let { m ->
                    LanguageStore(
                        object : Locales {
                            override fun get(): LocaleList = m.applicationLocales
                            override fun set(list: LocaleList) {
                                m.applicationLocales = list
                            }
                        },
                    ).also { app = it }
                }
            }
        }
    }
}
