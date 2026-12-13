package com.ensydo.spike

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import java.time.LocalDate
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.ensydo_core.AccountInfo
import uniffi.ensydo_core.Core
import uniffi.ensydo_core.ListView
import uniffi.ensydo_core.TaskView

/** What the main screen shows. */
sealed interface Place {
    data object Inbox : Place
    data object Today : Place
    data object Upcoming : Place
    data object Routines : Place
    data class Lst(val id: String) : Place
}

data class UiState(
    val account: AccountInfo? = null,
    /** Every list and area, inbox first, in their order. */
    val lists: List<ListView> = emptyList(),
    val place: Place = Place.Inbox,
    val tasks: List<TaskView> = emptyList(),
    val status: String = "",
    val busy: Boolean = false,
    val recentTasks: List<TaskView> = emptyList(),
    val recentPlaces: List<Place> = emptyList(),
    val todayCount: Int = 0,
) {
    val inbox: ListView? get() = lists.firstOrNull { it.inbox }

    /** The list a new task goes to from here (Today and the others add to the inbox). */
    val currentList: ListView?
        get() = when (val p = place) {
            is Place.Lst -> lists.firstOrNull { it.id == p.id } ?: inbox
            else -> inbox
        }

    fun list(id: String?): ListView? = lists.firstOrNull { it.id == id }
}

/** The app's state over the Rust core. Every core call runs on Dispatchers.IO (they block). */
class AppViewModel(app: Application) : AndroidViewModel(app) {
    private val core = Core(app.filesDir.resolve("ensydo.db").absolutePath)
    var state by mutableStateOf(UiState())
        private set

    init {
        viewModelScope.launch { reload() }
        if (core.account() != null) sync()
        // Spike: a periodic pull instead of the server's event stream.
        viewModelScope.launch {
            while (true) {
                delay(30_000)
                if (state.account != null && !state.busy) sync(quiet = true)
            }
        }
    }

    private fun run(label: String? = null, quiet: Boolean = false, block: suspend () -> String?) {
        viewModelScope.launch {
            if (!quiet) state = state.copy(busy = true, status = label ?: state.status)
            val msg = try {
                withContext(Dispatchers.IO) { block() }
            } catch (e: Exception) {
                "Error: ${e.message}"
            }
            reload()
            state = state.copy(busy = false, status = msg ?: state.status)
        }
    }

    private fun load(place: Place, lists: List<ListView>): List<TaskView> {
        val today = LocalDate.now().toString()
        return when (place) {
            Place.Inbox -> lists.firstOrNull { it.inbox }?.let { core.tasks(it.id) } ?: emptyList()
            is Place.Lst -> core.tasks(place.id)
            Place.Today -> core.today(today)
            // Open dated tasks after today: the core's Today query up to the far future, minus today.
            Place.Upcoming -> core.today("9999-12-31").filter { (it.date ?: "") > today }
            Place.Routines -> emptyList()
        }
    }

    private suspend fun reload() {
        val place = state.place
        val recentIds = state.recentTasks.map { it.id }
        val s = withContext(Dispatchers.IO) {
            runCatching {
                val lists = core.lists()
                val p = if (place is Place.Lst && lists.none { it.id == place.id }) Place.Inbox else place
                val tasks = load(p, lists)
                val todayCount = core.today(LocalDate.now().toString()).size
                val recent = recentIds.mapNotNull { core.task(it) }
                Triple(lists, p, Triple(tasks, todayCount, recent))
            }.getOrNull()
        } ?: return
        val account = withContext(Dispatchers.IO) { core.account() }
        // A switch that happened meanwhile wins; its own load brings its tasks.
        if (state.place != place) return
        state = state.copy(
            account = account,
            lists = s.first,
            place = s.second,
            tasks = s.third.first,
            todayCount = s.third.second,
            recentTasks = s.third.third,
        )
    }

    fun refresh() {
        viewModelScope.launch { reload() }
    }

    /** Switches the screen: the new place's tasks load first, then both change in one step. */
    fun open(place: Place) {
        viewModelScope.launch {
            val lists = state.lists
            val tasks = withContext(Dispatchers.IO) { runCatching { load(place, lists) }.getOrDefault(emptyList()) }
            val recents = (listOf(place) + state.recentPlaces.filter { it != place }).take(3)
            state = state.copy(place = place, tasks = tasks, recentPlaces = recents)
        }
    }

    fun signIn(server: String, email: String, password: String, create: Boolean = false) =
        run("Signing in…") {
            core.signIn(server, email, password, create)
            "Signed in"
        }

    fun signOut() = run("Signing out…") {
        core.signOut()
        "Signed out"
    }

    fun sync(quiet: Boolean = false) = run("Syncing…", quiet) {
        val r = core.sync()
        "Synced: ${r.pulled} in, ${r.pushed} out" + if (r.pending > 0u) ", ${r.pending} waiting" else ""
    }

    private fun edit(block: () -> Unit) = run {
        block()
        // Push right away; the change is already stored locally if this fails.
        runCatching { core.sync() }.fold({ "Saved and synced" }, { "Saved here, not synced: ${it.message}" })
    }

    /** Adds a task to [listId] (default: the current list, else the inbox). */
    fun addTask(title: String, notes: String = "", date: String? = null, listId: String? = null) {
        val list = listId ?: state.currentList?.id ?: return
        val due = date ?: if (state.place == Place.Today) LocalDate.now().toString() else null
        edit {
            val id = core.addTask(list, title, due)
            if (notes.isNotBlank()) core.editTask(id, title, notes, due)
        }
    }

    fun editTask(id: String, title: String, notes: String, date: String?) = edit { core.editTask(id, title, notes, date) }

    fun setDone(id: String, done: Boolean) {
        // Shown at once; the core write and the push follow.
        state = state.copy(tasks = state.tasks.map { if (it.id == id) it.copy(done = done) else it })
        edit { core.setDone(id, done) }
    }

    fun deleteTask(id: String) {
        state = state.copy(tasks = state.tasks.filter { it.id != id })
        edit { core.deleteTask(id) }
    }

    fun createList(name: String) = edit { core.createList(name) }

    /** Remembers a task opened in a card, for Search's "Recent tasks". */
    fun noteOpened(task: TaskView) {
        state = state.copy(recentTasks = (listOf(task) + state.recentTasks.filter { it.id != task.id }).take(3))
    }

    suspend fun search(query: String): List<TaskView> =
        withContext(Dispatchers.IO) { runCatching { core.search(query) }.getOrDefault(emptyList()) }

    suspend fun task(id: String): TaskView? = withContext(Dispatchers.IO) { runCatching { core.task(id) }.getOrNull() }
}
