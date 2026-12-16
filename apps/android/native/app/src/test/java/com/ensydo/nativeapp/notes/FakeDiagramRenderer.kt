package com.ensydo.nativeapp.notes

import androidx.compose.ui.graphics.ImageBitmap
import java.util.Collections

/** A renderer that draws nothing real (no WebView on the JVM): a 4 × 2 picture of the size [size] dp, or what [answer] says. */
class FakeDiagramRenderer(
    private val size: Pair<Float, Float> = 200f to 100f,
    private val answer: (String, DiagramTheme) -> DiagramResult? = { _, _ -> null },
    private val image: (DiagramTheme) -> ImageBitmap = { ImageBitmap(4, 2) },
) : DiagramRenderer {
    val calls: MutableList<Pair<String, Boolean>> = Collections.synchronizedList(mutableListOf())

    @Volatile var gate: kotlinx.coroutines.CompletableDeferred<Unit>? = null

    override suspend fun render(source: String, theme: DiagramTheme, density: Float): DiagramResult {
        calls += source to theme.dark
        gate?.await()
        return answer(source, theme) ?: DiagramResult.Drawn(image(theme), size.first, size.second)
    }
}
