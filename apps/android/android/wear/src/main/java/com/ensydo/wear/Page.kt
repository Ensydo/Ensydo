package com.ensydo.wear

import java.time.LocalDate

/** The watch app's pages, in the pager's order (the dots); it opens on Today. */
enum class Page {
    INBOX,
    TODAY,
    UPCOMING;

    /**
     * The date a task added on this page gets, unless its title names one (the phone reads it as
     * quick add): Today's is today, Upcoming's tomorrow; the Inbox's none. All go into the Inbox.
     */
    fun start(today: LocalDate = LocalDate.now()): String? = when (this) {
        TODAY -> today.toString()
        UPCOMING -> today.plusDays(1).toString()
        INBOX -> null
    }
}
