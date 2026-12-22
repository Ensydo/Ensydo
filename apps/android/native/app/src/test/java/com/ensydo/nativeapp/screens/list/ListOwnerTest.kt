package com.ensydo.nativeapp.screens.list

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.ViewModelStore
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** A route keeps its list's view model while it's on the stack, one list at a time (8Etc6fBo). */
class ListOwnerTest {
    private class Page : ViewModel() {
        var cleared = false
        override fun onCleared() {
            cleared = true
        }
    }

    private val route = ViewModelStore()
    private val owner = ViewModelProvider.create(route, viewModelFactory { initializer { ListOwner() } })[ListOwner::class]
    private fun page(list: String) = ViewModelProvider.create(owner.of(list), viewModelFactory { initializer { Page() } })[Page::class]

    @Test
    fun theListsPageIsKeptUntilTheListChangesOrTheRouteGoes() {
        val a = page("a")
        assertSame("the page came back", a, page("a"))
        val b = page("b")
        assertNotSame(a, b)
        assertTrue("another account's Inbox", a.cleared)
        assertFalse(b.cleared)
        route.clear()
        assertTrue("off the stack", b.cleared)
    }
}
