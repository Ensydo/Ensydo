package com.ensydo.nativeapp.core

import java.util.Collections
import java.util.IdentityHashMap
import uniffi.ensydo_core_uniffi.Fault
import uniffi.ensydo_core_uniffi.InternalException
import uniffi.ensydo_core_uniffi.lastFault

/**
 * A bug in the Rust core (a panic) as the app throws, notes and reports it: only the place in our
 * code, on top of the stack as a frame of its own (`rust.ensydo_core.src.lists.panic(lists.rs:12)`),
 * then the frames of [from] or of whoever makes it. **It has no message:** a panic's own may quote
 * a task, so neither that nor the exception that carried it here (UniFFI's `InternalException`,
 * whose message is the panic's) goes on to the crash's note, the log or the store.
 */
class CoreDied(from: Throwable? = null, at: Fault? = lastPlace()) : RuntimeException() {
    init {
        val frames = from?.stackTrace ?: stackTrace
        stackTrace = if (at == null) frames else arrayOf(frame(at), *frames)
    }

    companion object {
        private fun lastPlace(): Fault? = try {
            // (Not with [rust], which would come back here.)
            CoreLibrary.load()
            lastFault()
        } catch (_: Throwable) {
            // No core to ask: the frames say what they can.
            null
        }

        private fun frame(at: Fault): StackTraceElement {
            val file = at.file.substringAfterLast('/')
            val name = at.file.removeSuffix(".rs").replace('/', '.').replace(Regex("[^A-Za-z0-9_.]"), "_")
            return StackTraceElement("rust.$name", "panic", file, at.line.toInt())
        }

        /** [e], or in its place a [CoreDied] when it or what caused it carries a panic's message. */
        fun without(e: Throwable): Throwable =
            if (carries(e)) CoreDied(e) else e

        /** Whether [e], a cause or a suppressed one, at any depth (they may go round), is a panic's. */
        private fun carries(e: Throwable): Boolean {
            val met = Collections.newSetFromMap(IdentityHashMap<Throwable, Boolean>())
            val left = ArrayDeque(listOf(e))
            while (left.isNotEmpty()) {
                val at = left.removeLast()
                if (!met.add(at)) continue
                if (at is InternalException) return true
                at.cause?.let(left::add)
                left.addAll(at.suppressed)
            }
            return false
        }
    }
}
