package com.ensydo.startspike

import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.ReportDrawnWhen
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * The first screen: the list's rows once the data path has them (an empty page until then, so
 * the first frame is TTID and the list on screen TTFD: reportFullyDrawn).
 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        Start.mark("activity")
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme {
                val rows = Start.rows.value
                ReportDrawnWhen { rows != null }
                if (rows != null) TaskList(rows)
            }
        }
    }

    override fun reportFullyDrawn() {
        super.reportFullyDrawn()
        // The report's own frame, or one asked for here (a start whose list was composed in its
        // first frame draws none of its own otherwise): Macrobenchmark's TTFD ends with it, and
        // bench/ records until it's out.
        val root = window.decorView
        if (Build.VERSION.SDK_INT >= 29) {
            root.viewTreeObserver.registerFrameCommitCallback { Start.frameOut() }
        } else {
            root.postDelayed({ Start.frameOut() }, 1000)
        }
        root.postInvalidate()
        Start.mark("drawn")
        Start.report()
    }
}

@Composable
private fun TaskList(rows: List<Row>) {
    LazyColumn(Modifier.fillMaxSize().background(Color.White)) {
        items(rows, key = { it.id }) { row ->
            Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp)) {
                Text(row.title, fontSize = 16.sp, maxLines = 1)
                row.due?.let { Text(it, fontSize = 13.sp, color = Color.Gray) }
            }
        }
    }
}
