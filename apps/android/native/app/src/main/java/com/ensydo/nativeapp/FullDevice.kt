package com.ensydo.nativeapp

/** The core's calls that are an edit of the person's; a new task speaks for itself ([NotAdded]). */
private val EDITS = setOf("write", "batch", "lists", "reminder", "comment")

/**
 * Whether [error] ended an edit because the device is full (SQLite's words for it), so the person
 * hears that it wasn't saved (the web's `change_not_saved`): a tick would jump back without a
 * word. A sync that didn't fit tries again by itself.
 */
internal fun editDidNotFit(call: String, error: String): Boolean =
    call in EDITS && "database or disk is full" in error
