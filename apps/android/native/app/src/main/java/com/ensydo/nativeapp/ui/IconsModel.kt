package com.ensydo.nativeapp.ui

import android.content.Context
import androidx.compose.runtime.Immutable
import java.text.Normalizer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject

/*
 * The icon picker's catalogues: every Lucide icon and every emoji, as the web's pickers have them
 * (`icons/lucide.ts`, `emoji.ts`), from the assets `pnpm icons:android` writes
 * (`native/tokens/icons.ts`). Static data that ships with the app, not the user's: the core has no
 * part in it. Read once, off the main thread, when a picker or a picked icon first needs it.
 */

/** Lowercase, accents and ß as their base letters: "Getränke" finds "getranke" and back (`lucide.ts` `fold`). */
internal fun fold(s: String): String =
    Normalizer.normalize(s.lowercase(), Normalizer.Form.NFD).replace(MARKS, "").replace("ß", "ss")

/** Compiled once: every search word of every icon goes through it. */
private val MARKS = Regex("\\p{M}")
private val SPACES = Regex("\\s+")

/** A group of icons the picker shows while browsing (`tokens/icon-groups.json`). */
@Immutable
data class IconGroup(val id: String, val icons: List<String>)

/** Lucide's icons: their paths, words and old names, and the everyday [groups] shown while browsing. */
@Immutable
class LucideSet(
    /** name → its paths (`LucidePaths`' form). */
    private val icons: Map<String, List<String>>,
    /** name → its tags, German keywords and old names, folded. Worked out at the first search: a start that only draws an icon doesn't pay for it. */
    words: Lazy<Map<String, List<String>>>,
    private val aliases: Map<String, String>,
    /** In the chip row's order; each icon in one, under its current name. */
    val groups: List<IconGroup>,
) {
    private val words by words

    val size: Int get() = icons.size

    /** An icon's name now (Lucide renames some; a stored old name still finds it). */
    fun current(name: String): String = aliases[name] ?: name

    /** The icon's paths, under its old name too; null for a name Lucide doesn't have. */
    fun paths(name: String): List<String>? = icons[current(name)]

    /** The group [name] (its current name) is in; null for one only the search finds. */
    fun groupOf(name: String): IconGroup? = groups.firstOrNull { name in it.icons }

    /**
     * The Recent icons (`recentIcons`): the [picked] ones, and an icon in no group that the picker
     * [opened] with or that is [selected], so it shows as picked and can be gone back to.
     */
    fun recent(picked: List<String>, opened: String?, selected: String?): List<String> {
        val own = { name: String? -> listOfNotNull(name?.let(::current)?.takeIf { groupOf(it) == null }) }
        return (own(opened) + picked.map(::current) + own(selected)).distinct().filter { paths(it) != null }
    }

    /**
     * The icons [query] finds (`searchIcons`): each word in the name, or in a tag, keyword or old
     * name; those it finds in the name first.
     */
    fun search(query: String, limit: Int = 200): List<String> {
        val wanted = fold(query).split(SPACES).filter(String::isNotEmpty)
        if (wanted.isEmpty()) return emptyList()
        val inName = ArrayList<String>()
        val inWords = ArrayList<String>()
        for ((name, its) in words) {
            if (wanted.all { name.contains(it) }) {
                inName += name
            } else if (wanted.all { w -> name.contains(w) || its.any { it.contains(w) } }) {
                inWords += name
            }
        }
        return (inName + inWords).take(limit)
    }

    companion object {
        fun parse(json: JSONObject): LucideSet {
            val icons = json.getJSONObject("icons")
            val words = json.getJSONObject("words")
            val aliases = json.getJSONObject("aliases")
            val paths = icons.keys().asSequence().associateWith { strings(icons.getJSONArray(it)) }
            val old = aliases.keys().asSequence().associateWith { aliases.getString(it) }
            val its = lazy {
                val all = paths.keys.associateWith { name ->
                    words.optString(name).split(' ').filter(String::isNotEmpty).map(::fold).toMutableList()
                }
                // An old name finds the icon it became.
                old.forEach { (was, now) -> all[now]?.add(was) }
                all
            }
            val groups = json.getJSONArray("groups")
            return LucideSet(
                icons = paths,
                words = its,
                aliases = old,
                groups = (0 until groups.length()).map(groups::getJSONObject).map { IconGroup(it.getString("id"), strings(it.getJSONArray("icons"))) },
            )
        }
    }
}

/** An emoji: its character, the words it's found by, its skin tones (none for most). */
@Immutable
class EmojiEntry(val native: String, private val words: List<String>, private val skins: List<String>) {
    /** With skin tone [tone] (0 = none, 1–5), when it has them. */
    fun tone(tone: Int): String = skins.getOrNull(tone - 1) ?: native

    /** Each word of [wanted] starts one of its words (`matchesEmoji`). */
    fun matches(wanted: List<String>): Boolean = wanted.all { w -> words.any { it.startsWith(w) } }
}

@Immutable
data class EmojiCategory(val id: String, val emojis: List<EmojiEntry>)

/** The emoji in the picker's categories and order; [searched] in emoji-mart's own order. */
@Immutable
class EmojiSet(val categories: List<EmojiCategory>, private val searched: List<EmojiEntry>) {
    /** Each emoji by its character, in any skin tone. */
    private val byNative: Map<String, EmojiEntry> = HashMap<String, EmojiEntry>().also { m ->
        for (c in categories) for (e in c.emojis) (0..5).forEach { m[e.tone(it)] = e }
    }

    /** The emoji [query] finds, in emoji-mart's order (`EmojiPicker`'s `found`); none for no query. */
    fun search(query: String): List<EmojiEntry> {
        val wanted = query.lowercase().split(Regex("\\s+")).filter(String::isNotEmpty)
        if (wanted.isEmpty()) return emptyList()
        return searched.filter { it.matches(wanted) }
    }

    /** The emoji whose character (with any tone) is [native]. */
    fun find(native: String): EmojiEntry? = byNative[native]

    companion object {
        fun parse(json: JSONObject): EmojiSet {
            val cats = json.getJSONArray("categories")
            val categories = (0 until cats.length()).map { i ->
                    val c = cats.getJSONObject(i)
                    val list = c.getJSONArray("emojis")
                    EmojiCategory(
                        c.getString("id"),
                        (0 until list.length()).map { j ->
                            val e = list.getJSONArray(j)
                            EmojiEntry(
                                e.getString(0),
                                e.getString(1).lowercase().split(Regex("[\\s_:-]+")).filter(String::isNotEmpty),
                                e.optJSONArray(2)?.let(::strings).orEmpty(),
                            )
                        },
                    )
                }
            val byNative = categories.flatMap { it.emojis }.associateBy { it.native }
            val order = json.getJSONArray("search")
            return EmojiSet(categories, (0 until order.length()).mapNotNull { byNative[order.getString(it)] })
        }
    }
}

private fun strings(a: JSONArray): List<String> = (0 until a.length()).map(a::getString)

/** The catalogues, read once from the assets (off the main thread), and the recently picked. */
object Icons {
    @Volatile private var lucide: LucideSet? = null

    @Volatile private var emoji: EmojiSet? = null
    private val lock = Mutex()

    /** Lucide's icons if they're read already (a picked icon draws at once then). */
    fun lucideNow(): LucideSet? = lucide

    suspend fun lucide(context: Context): LucideSet = lucide ?: withContext(Dispatchers.IO) {
        lock.withLock { lucide ?: LucideSet.parse(asset(context, "lucide.json")).also { lucide = it } }
    }

    suspend fun emoji(context: Context): EmojiSet = emoji ?: withContext(Dispatchers.IO) {
        lock.withLock { emoji ?: EmojiSet.parse(asset(context, "emoji.json")).also { emoji = it } }
    }

    private fun asset(context: Context, name: String) =
        JSONObject(context.assets.open(name).bufferedReader().use { it.readText() })

    /** The icons picked most (`ensydo:recent-icons`). */
    val recentIcons = Recent("recent-icons")

    /** The emoji picked most, without their skin tone (`ensydo:recent-emojis`). */
    val recentEmoji = Recent("recent-emojis")

    /** The emoji skin tone picked (0 = none). */
    private val _skin = MutableStateFlow(0)
    val skin: StateFlow<Int> = _skin.asStateFlow()

    /**
     * What this device keeps is read, changed and written here only, one at a time in the order
     * asked: a read can't land between a pick and its write, nor two picks' writes swap.
     */
    @OptIn(ExperimentalCoroutinesApi::class)
    private val disk = Dispatchers.IO.limitedParallelism(1)

    /** Reads what this device keeps (the recents, the skin tone), off the main thread. */
    suspend fun load(context: Context) = withContext(disk) {
        val prefs = prefs(context)
        recentIcons.read(prefs)
        recentEmoji.read(prefs)
        _skin.value = prefs.getInt("emoji-skin", 0)
    }

    suspend fun setSkin(context: Context, tone: Int) = withContext(disk) {
        _skin.value = tone
        prefs(context).edit().putInt("emoji-skin", tone).apply()
    }

    internal fun prefs(context: Context) = context.getSharedPreferences("icons", Context.MODE_PRIVATE)

    /** How often and when one was picked (`UseFrecency`'s item). */
    @Immutable
    data class Use(val uses: Int, val last: Long)

    /**
     * What was picked, kept on this device as the web's `UseFrecency` keeps it: [picked] is the
     * most used first, and of those used as often the one used longer ago first (as the web's
     * order has it), up to [MAX].
     */
    class Recent internal constructor(private val key: String) {
        private var uses: Map<String, Use> = emptyMap()
        private val _picked = MutableStateFlow<List<String>>(emptyList())
        val picked: StateFlow<List<String>> = _picked.asStateFlow()

        internal fun read(prefs: android.content.SharedPreferences) {
            uses = prefs.getString(key, null).orEmpty().lines().mapNotNull { line ->
                val (name, n, last) = line.split('\t').takeIf { it.size == 3 } ?: return@mapNotNull null
                name to Use(n.toIntOrNull() ?: return@mapNotNull null, last.toLongOrNull() ?: return@mapNotNull null)
            }.toMap()
            _picked.value = order(uses)
        }

        suspend fun use(context: Context, value: String, now: Long = System.currentTimeMillis()) {
            withContext(disk) {
                val next = uses + (value to Use((uses[value]?.uses ?: 0) + 1, now))
                uses = next
                _picked.value = order(next)
                val text = next.entries.joinToString("\n") { (k, u) -> "$k\t${u.uses}\t${u.last}" }
                prefs(context).edit().putString(key, text).apply()
            }
        }
    }

    /** `UseFrecency.items`: by uses, then the older first. */
    internal fun order(uses: Map<String, Use>): List<String> =
        uses.entries.sortedWith(compareByDescending<Map.Entry<String, Use>> { it.value.uses }.thenBy { it.value.last }).take(MAX).map { it.key }

    const val MAX = 16
}
