package com.ensydo.nativeapp.notes

import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner

/** The core's rows say which code blocks are diagrams (the Rust library on the JVM: `-PrustLib`, skipped without it). */
// @feature:tasks.description-diagrams
@RunWith(RobolectricTestRunner::class)
class DiagramRowsRealCoreTest {
    @Test
    fun onlyAMermaidCodeBlockIsADiagram() {
        assumeTrue("the Rust core is on the JVM only with -PrustLib", System.getProperty("jna.library.path") != null)
        val markdown = "```mermaid\ngraph TD\n  A --> B\n```\n\n```kotlin\nval x = 1\n```\n\ntext"
        val model = NotesModel.parseOpen(UniffiNotesCore("").open(markdown), markdown)
        assertEquals(listOf(true, false, false), model.rows.map { it.diagram })
        assertEquals("graph TD\n  A --> B", model.rows[0].text)
    }
}
