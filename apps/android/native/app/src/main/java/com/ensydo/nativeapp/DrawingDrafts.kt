package com.ensydo.nativeapp

import java.io.File

/** A drawing open in the editor: attachment [id] of [item], called [name], and the file its changes are kept in. */
class DrawingDraft(val item: String, val id: String, val name: String) {
    /** The changes so far on disk; null while there are none. Only [DrawingDrafts]' own. */
    internal var file: File? = null

    /** Saved, left or dropped: nothing is kept for it any more. */
    @Volatile
    internal var over = false

    override fun toString() = "DrawingDraft"
}

/** Where a drawing's changes are kept while it's edited, and how they reach its task ([AttachActions.drawings]). */
// @feature:attachments.drawing
interface DrawingDrafts {
    /** The changed drawing kept on this device because its upload didn't succeed: it's edited on, in place of the attachment's; null when there's none. */
    suspend fun resume(d: DrawingDraft): File?

    /** Keeps [json], the drawing as it is now; false when it couldn't be written. */
    suspend fun keep(d: DrawingDraft, json: String): Boolean

    /** The editor closed: what was kept takes the attachment's place (nothing when nothing changed). */
    fun save(d: DrawingDraft, now: Long)

    /** The editor went without closing (the app was locked): what was kept is offered on the task's card. */
    fun leave(d: DrawingDraft)

    /** The attachment was removed: what was kept goes too. */
    fun drop(d: DrawingDraft)
}
