package com.ensydo.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test

/** The core's reset steps (`key`, `password`, `code`) as the sheet's. */
class ResetStepTest {
    private val reset = Reset("https://s", "tok", "a@b.c", step = ResetStep.Checking)

    // @feature:account.forgot-password
    @Test
    fun theCoresStepIsTheSheets() {
        assertEquals(ResetStep.Key, reset.at("key").step)
        assertEquals(ResetStep.Password, reset.at("password").step)
        val code = reset.at("code")
        assertEquals(ResetStep.Password to true, code.step to code.twoStep)
        // Starting over, the code shows on the same page.
        val over = reset.copy(step = ResetStep.StartOver).at("code")
        assertEquals(ResetStep.StartOver to true, over.step to over.twoStep)
        // Back to the key: it opens the data again.
        assertEquals(false, reset.copy(step = ResetStep.Password, keyKept = true).at("key").keyKept)
    }
}
