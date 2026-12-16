package com.ensydo.nativeapp.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class SignInMessageTest {
    @Test
    fun theCoresCodesReadAsWordsAndAnUnknownOneKeepsItsCode() {
        assertEquals("The email or password is wrong.", signInMessage("invalid_credentials"))
        assertEquals("That code isn't right. Try again.", signInMessage("wrong_code"))
        assertEquals("Too many tries. Sign in again.", signInMessage("too_many_attempts"))
        assertEquals("Couldn't sign in (http_503).", signInMessage("http_503"))
    }
}
