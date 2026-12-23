package com.ensydo.nativeapp.screens.tags

import com.ensydo.nativeapp.core.UndoToast
import com.ensydo.nativeapp.nav.Nav
import com.ensydo.nativeapp.nav.Route

/**
 * Where a tag's page goes after its own Rename, Remove and their Undo (the web's `renameTag` and
 * `removeTag` in list-actions.svelte.ts): the page follows the tag to its new name, an Undo of
 * that rename brings the old one back, and a Remove leaves the page. The app's view model hands it
 * the core's ends of the batch calls; nothing here is sent to the core.
 */
// @feature:tags.view
class TagPageNav(private val nav: Nav) {
    /** The tag a Rename was sent for from its page, until the core's answer. */
    private var renaming: String? = null

    /** The last rename from the page that went through: its Undo's number, the old and the new name. */
    private var renamed: Triple<Long, String, String>? = null

    /** Rename sent from tag [from]'s page. */
    fun renaming(from: String) {
        renaming = from
    }

    /** Remove from all tasks sent from tag [tag]'s page: the page leaves (the web shows the Inbox; here the view before). */
    fun removing(tag: String) = nav.leave(Route.Tag(tag))

    /**
     * A batch call's toast: a tag's rename. The core says the name it cleaned [toast]'s `name`; the
     * page shows that one if it's still the page the rename was sent from (a rename from Settings
     * never moves a page).
     */
    fun toast(toast: UndoToast) {
        if (toast.kind != "tagRenamed") return
        val from = renaming ?: return
        renaming = null
        if (nav.current != Route.Tag(from)) return
        nav.leave(Route.Tag(from))
        nav.go(Route.Tag(toast.name))
        renamed = Triple(toast.undo, from, toast.name)
    }

    /**
     * A batch call ended without a toast ([undid]: the Undo it answers, else null). An Undo of the
     * page's rename brings the old name's page back, in place of the new one, while that's shown.
     * (A rename that changed nothing ends without a toast too: the page stays.)
     */
    fun ended(undid: Long?) {
        val (_, from, to) = renamed?.takeIf { undid != null && it.first == undid } ?: return
        renamed = null
        if (nav.current != Route.Tag(to)) return
        nav.leave(Route.Tag(to))
        nav.go(Route.Tag(from))
    }

    /**
     * A batch call failed. The core's ends carry no number for a call that isn't an Undo, so a
     * failed rename can't be told from another batch call's failure: any one forgets the rename
     * waited for (its page stays where it is, as for a rename that failed).
     */
    fun failed(undid: Long?) {
        if (undid == null) renaming = null
    }
}
