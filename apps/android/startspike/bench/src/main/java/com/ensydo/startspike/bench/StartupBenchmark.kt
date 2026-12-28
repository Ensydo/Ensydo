package com.ensydo.startspike.bench

import android.os.SystemClock
import androidx.benchmark.macro.CompilationMode
import androidx.benchmark.macro.ExperimentalMetricApi
import androidx.benchmark.macro.StartupMode
import androidx.benchmark.macro.StartupTimingMetric
import androidx.benchmark.macro.TraceSectionMetric
import androidx.benchmark.macro.junit4.MacrobenchmarkRule
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.Parameterized
import java.util.Locale

/**
 * Cold starts of the spike's release build to its list on screen (TTFD: reportFullyDrawn), per
 * mode (Start.kt) and compilation: `None` (nothing compiled ahead: a fresh install without a
 * profile) and `Full` (everything compiled ahead: the most a baseline profile can give). Each
 * step of the data path is a trace section (`spike.*`). Instrumentation arguments:
 * `modes` (comma-separated, default every mode), `iterations` (default 10).
 */
@RunWith(Parameterized::class)
class StartupBenchmark(private val mode: String, private val compilation: String) {
    @get:Rule val rule = MacrobenchmarkRule()

    @OptIn(ExperimentalMetricApi::class)
    @Test
    fun start() = rule.measureRepeated(
        packageName = PKG,
        metrics = listOf(StartupTimingMetric()) +
            SECTIONS.map { TraceSectionMetric("spike.$it", TraceSectionMetric.Mode.First) },
        compilationMode = if (compilation == "full") CompilationMode.Full() else CompilationMode.None(),
        iterations = args.getString("iterations")?.toInt() ?: 10,
        startupMode = StartupMode.COLD,
        setupBlock = {
            // The account (once per install) and the mode; the seeding app is killed before the start.
            // (The log isn't cleared: run-bench.sh reads every start's times from it.)
            fun seeded() = Regex("\\bseeded\\b").findAll(device.executeShellCommand("logcat -d -s StartSpike:I")).count()
            val before = seeded()
            device.executeShellCommand("am start -W -n $PKG/.SeedActivity --es mode $mode")
            var done = false
            for (i in 0 until 600) {
                done = seeded() > before
                if (done) break
                Thread.sleep(500)
            }
            check(done) { "the account wasn't seeded (or seeding failed: logcat -s StartSpike)" }
            pressHome()
        },
    ) {
        // Epoch seconds: only this start's log is read, not all 16 MB of it
        val since = "%.3f".format(Locale.ROOT, System.currentTimeMillis() / 1000.0)
        startActivityAndWait()
        // That waits for the first frame only, and the recording ends with this block. A list that
        // came later was cut off: Macrobenchmark found no frame for its report and failed, or left
        // the start out of TTFD when the report was missing too.
        val end = SystemClock.elapsedRealtime() + 60_000
        while (!device.executeShellCommand("logcat -d -T $since -s StartSpike:I").contains("the list's frame is out")) {
            check(SystemClock.elapsedRealtime() < end) { "the list wasn't on screen 60 s after the start (logcat -s StartSpike)" }
            Thread.sleep(250)
        }
    }

    companion object {
        const val PKG = "com.ensydo.startspike"
        val SECTIONS = listOf("keystore", "libload", "jna", "dlopen", "uniffi", "seed", "open", "query", "decode")
        private val args get() = InstrumentationRegistry.getArguments()

        @JvmStatic
        @Parameterized.Parameters(name = "{0}-{1}")
        fun params(): List<Array<String>> {
            // Not `all` by default: the app never reads a whole account at its start (-e modes … all).
            val modes = args.getString("modes")?.split(",") ?: listOf("none", "load", "list500", "jni500", "snapshot")
            return modes.flatMap { listOf(arrayOf(it, "none"), arrayOf(it, "full")) }
        }
    }
}
