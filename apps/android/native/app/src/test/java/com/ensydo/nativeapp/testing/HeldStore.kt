package com.ensydo.nativeapp.testing

import kotlinx.coroutines.CompletableDeferred

/** A store the test holds back: provide [written] as `LocalWritten`; nothing sent while it's [hold]ed is written before [answer]. */
class HeldStore {
    private var gate: CompletableDeferred<Unit>? = null

    fun hold() {
        gate = CompletableDeferred()
    }

    fun answer() {
        gate?.complete(Unit)
    }

    suspend fun written() {
        gate?.await()
    }
}
