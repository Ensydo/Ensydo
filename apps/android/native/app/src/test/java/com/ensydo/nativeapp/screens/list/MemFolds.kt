package com.ensydo.nativeapp.screens.list

import kotlinx.coroutines.flow.MutableSharedFlow

/** A device's list settings in memory, for the folds' tests: only the folded keys are kept. */
internal class MemFolds(var keys: Set<String> = emptySet(), override val foldTaps: MutableSharedFlow<FoldTap>? = null) : ListStore {
    override fun look(listId: String) = ListLook()
    override fun saveLook(listId: String, look: ListLook) = Unit
    override fun defaultView(): ViewConfig? = null
    override val defaultViews = MutableSharedFlow<ViewConfig>(replay = 1)
    override fun saveDefaultView(view: ViewConfig) = Unit
    override fun folded() = keys
    override fun saveFolded(keys: Set<String>) { this.keys = keys }
}
