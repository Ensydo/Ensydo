package com.ensydo.spike

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import uniffi.ensydo_core.AccountInfo
import uniffi.ensydo_core.Core
import uniffi.ensydo_core.ListView
import uniffi.ensydo_core.TaskView

data class UiState(
    val account: AccountInfo? = null,
    val lists: List<ListView> = emptyList(),
    val currentList: ListView? = null,
    val tasks: List<TaskView> = emptyList(),
    val status: String = "",
    val busy: Boolean = false,
)

/** The app's state over the Rust core. Every core call runs on Dispatchers.IO (they block). */
class AppViewModel(app: Application) : AndroidViewModel(app) {
    private val core = Core(app.filesDir.resolve("ensydo.db").absolutePath)
    var state by mutableStateOf(UiState())
        private set

    init {
        refresh()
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

    private suspend fun reload() {
        val s = withContext(Dispatchers.IO) {
            val lists = core.lists().filter { !it.isArea }
            val current = lists.firstOrNull { it.id == state.currentList?.id } ?: lists.firstOrNull()
            val tasks = current?.let { core.tasks(it.id) } ?: emptyList()
            state.copy(account = core.account(), lists = lists, currentList = current, tasks = tasks)
        }
        state = s
    }

    private fun refresh() = viewModelScope.launch { reload() }

    fun signIn(server: String, email: String, password: String, create: Boolean = false) =
        run("Signing in…") {
            core.signIn(server, email, password, create)
            "Signed in"
        }

    fun sync(quiet: Boolean = false) = run("Syncing…", quiet) {
        val r = core.sync()
        "Synced: ${r.pulled} in, ${r.pushed} out" + if (r.pending > 0u) ", ${r.pending} waiting" else ""
    }

    fun selectList(id: String) {
        state = state.copy(currentList = state.lists.firstOrNull { it.id == id })
        refresh()
    }

    private fun edit(block: () -> Unit) = run {
        block()
        // Push right away; the change is already stored locally if this fails.
        runCatching { core.sync() }.fold({ "Saved and synced" }, { "Saved here, not synced: ${it.message}" })
    }

    fun addTask(title: String) {
        val list = state.currentList ?: return
        edit { core.addTask(list.id, title, null) }
    }

    fun setDone(id: String, done: Boolean) = edit { core.setDone(id, done) }
    fun deleteTask(id: String) = edit { core.deleteTask(id) }
}
