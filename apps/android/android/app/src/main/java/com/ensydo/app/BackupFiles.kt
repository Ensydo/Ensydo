package com.ensydo.app

import android.content.Context
import android.net.Uri
import android.provider.DocumentsContract

/**
 * The backups this installation wrote into the picked folder (BackupFolderPlugin): their document
 * IDs, one list per account or local profile ([owner], its user ID). Only a run of the same owner
 * deletes them: the folder may hold others by the same name pattern, from another phone sharing
 * it, from before a reinstall or from whoever used the app before. A file on no list (as those
 * written before there were any) stays until the user deletes it.
 */
internal object BackupFiles {
    private const val MADE = "made:"

    fun prefs(c: Context) = c.getSharedPreferences("backup", Context.MODE_PRIVATE)

    fun made(c: Context, owner: String): Set<String> =
        prefs(c).getStringSet(MADE + owner, null)?.toSet() ?: emptySet()

    /** What was written so far is no longer this installation's to delete: another folder. */
    fun disown(c: Context) {
        val e = prefs(c).edit()
        for (k in prefs(c).all.keys) if (k.startsWith(MADE)) e.remove(k)
        e.commit()
    }

    /** A new file in the folder [tree], noted before anything is written: one cut off is deleted later. */
    fun create(c: Context, tree: Uri, owner: String, name: String): Uri? {
        val parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        val doc = DocumentsContract.createDocument(c.contentResolver, parent, MIME, name) ?: return null
        prefs(c).edit().putStringSet(MADE + owner, made(c, owner) + DocumentsContract.getDocumentId(doc)).commit()
        return doc
    }

    /** Deletes a file and takes it off the list; one that can't be deleted now stays on it, for the next [prune]. */
    fun delete(c: Context, owner: String, doc: Uri) {
        try {
            if (!DocumentsContract.deleteDocument(c.contentResolver, doc)) return
        } catch (_: Exception) {
            return
        }
        prefs(c).edit().putStringSet(MADE + owner, made(c, owner) - DocumentsContract.getDocumentId(doc)).apply()
    }

    /**
     * Deletes [owner]'s backups in the folder [tree] but the new one, [written], and the ones in
     * [keep] (document IDs). While none of [keep] is a backup of theirs that's still there (the one
     * before was another account's, say), nothing goes: the new one would be their only one left.
     */
    fun prune(c: Context, tree: Uri, owner: String, written: String, keep: Set<String>) {
        val made = made(c, owner)
        val old = made - keep - written
        if (old.isEmpty()) return
        var before = false
        val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
        val cols = arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME)
        val drop = mutableListOf<String>()
        try {
            c.contentResolver.query(children, cols, null, null, null)?.use { q ->
                while (q.moveToNext()) {
                    val id = q.getString(0)
                    val name = q.getString(1) ?: continue
                    if (id != written && id in keep && id in made) before = true
                    if (name.startsWith(PREFIX) && id in old) drop.add(id)
                }
            }
        } catch (_: Exception) {
            return
        }
        if (!before) return
        for (id in drop) delete(c, owner, DocumentsContract.buildDocumentUriUsingTree(tree, id))
    }

    const val PREFIX = "ensydo-backup-"
    private const val MIME = "application/zip"
}
