package com.ensydo.nativeapp.testing

import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.unit.toSize
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue

/** What takes a finger, whole: also where it reaches over the edge of what it's in. */
fun SemanticsNode.room(): Rect = Rect(positionInRoot, size.toSize())

/**
 * Each of [nodes] has a finger's 48 dp both ways ([wide] across, [tall] down: a checklist's lines are closer, 7LkRk0aN),
 * none of it cut off or another's (NpTdkIHp).
 */
fun assertTapRoom(nodes: List<SemanticsNode>, wide: Float = 48f, tall: Float = 48f) {
    assertTrue("nothing to measure", nodes.isNotEmpty())
    nodes.forEach { n ->
        val px = n.layoutInfo.density.density
        // What's left where something around it clips: a finger outside that doesn't reach it.
        val seen = n.boundsInRoot
        assertTrue("${n.config}: $seen, less than $wide x $tall dp ($px px each)", seen.width >= wide * px - 1 && seen.height >= tall * px - 1)
        assertTrue("$seen of ${n.room()}: cut off", seen.width >= n.size.width - 1 && seen.height >= n.size.height - 1)
    }
    nodes.forEachIndexed { i, a ->
        nodes.drop(i + 1).forEach { b ->
            // (A pixel of rounding is no overlap.)
            assertFalse("${a.room()} and ${b.room()} overlap", a.room().deflate(1f).overlaps(b.room().deflate(1f)))
        }
    }
}
