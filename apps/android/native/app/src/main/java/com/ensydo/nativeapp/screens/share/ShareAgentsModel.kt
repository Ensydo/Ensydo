package com.ensydo.nativeapp.screens.share

import androidx.compose.runtime.Immutable
import com.ensydo.nativeapp.screens.settings.AgentRow

/**
 * The share sheet's "Your agents" (ShareDialog.svelte `addable`, YodAdst8): the user's [agents]
 * as the core's access `agents` lists them (null until they came), [busy] while one is being
 * added (`sharing` `inviteAgent`), [failed] when the last one couldn't be.
 */
@Immutable
data class ShareAgentsState(val agents: List<AgentRow>? = null, val busy: Boolean = false, val failed: Boolean = false) {
    /** The end of an `inviteAgent` of [list] ([done]); another flow's leaves it as it is. */
    fun after(done: SharingDone, list: String): ShareAgentsState =
        if (done.call != "inviteAgent" || done.list != list) this else copy(busy = false, failed = done.outcome is SharingDone.Outcome.Failed)

    companion object {
        /**
         * The agents to offer (the web's `addable`): only to someone who may invite, once the
         * list's [people] came; those not in it or invited to it, in the core's order.
         */
        fun addable(agents: List<AgentRow>?, people: SharePeople, canInvite: Boolean): List<AgentRow> {
            if (!canInvite || people.loading || agents == null) return emptyList()
            val inList = people.people.map { it.id }.toSet()
            return agents.filterNot { it.id in inList }
        }
    }
}
