package com.ensydo.nativeapp.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.ensydo.nativeapp.screens.search.Ago
import com.ensydo.nativeapp.ui.EnsydoTheme
import com.ensydo.nativeapp.ui.LocalColors
import com.ensydo.nativeapp.ui.LocalRipples
import com.ensydo.nativeapp.ui.SettingsFrame
import com.ensydo.nativeapp.ui.account.DeviceName
import com.github.takahirom.roborazzi.captureRoboImage
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * Settings › API keys & agents at the phone's 412 dp: two agents (one on two machines, with a code
 * on screen) and the user's keys (light); an agent's keys open (dark); a new key shown once (dark)
 * and the fresh sign-in with a wrong password (light), as their sheets draw them.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AccessScreenshotTest {
    private fun capture(name: String, sheet: Boolean, body: @Composable ColumnScope.() -> Unit) = captureRoboImage("screenshots/$name.png") {
        EnsydoTheme {
            // The page itself, or a sheet of it.
            if (!sheet) SettingsFrame { Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), content = body) }
            else CompositionLocalProvider(LocalRipples provides true) {
                Column(Modifier.fillMaxWidth().background(LocalColors.current.popover).padding(vertical = 8.dp), content = body)
            }
        }
    }

    private val agents = listOf(
        AgentRow(
            "a1",
            "Claude",
            listOf(
                AgentSession("s1", DeviceName.Cli, Ago(5, Ago.Unit.Minute)),
                AgentSession("s2", DeviceName.Browser("Firefox", "Linux"), Ago(2, Ago.Unit.Day)),
            ),
            null,
        ),
        AgentRow("a2", "Build bot", emptyList(), "2026-12-22T12:10:00Z"),
    )

    private val keys = listOf(
        KeyRow("k1", "Backup script", Ago(3, Ago.Unit.Day), true, Ago(1, Ago.Unit.Hour)),
        KeyRow("k2", null, Ago(20, Ago.Unit.Day), false, null),
    )

    private val none = object : AccessActions {
        override fun addApiKey(name: String) = Unit
        override fun revokeApiKey(id: String) = Unit
        override fun addAgent(name: String) = Unit
        override fun renameAgent(agent: String, name: String) = Unit
        override fun connect(agent: String) = Unit
        override fun signOut(agent: String, session: String?) = Unit
        override fun remove(agent: String) = Unit
        override fun toggleKeys(agent: String) = Unit
        override fun addAgentKey(agent: String, name: String) = Unit
        override fun revokeAgentKey(agent: String, id: String) = Unit
        override fun stopPairing() = Unit
        override fun hideKey() = Unit
        override fun reauth(password: String) = Unit
        override fun cancelReauth() = Unit
    }

    // @feature:settings.agents
    // @feature:settings.api-keys
    @Test
    @Config(qualifiers = "w412dp-h1600dp-xxhdpi")
    fun agentsAndKeys() = capture("access-light", sheet = false) {
        val pairing = Pairing("a2", "ensydo login https://ensydo.example --agent 7KQ2-M9XD-4TPA", "2026-12-22T12:10:00Z", 0)
        AccessSettingsSection(AccessState(agents = agents, keys = keys, pairing = pairing), none)
    }

    // @feature:settings.agent-keys
    @Test
    @Config(qualifiers = "w412dp-h1600dp-night-xxhdpi")
    fun agentKeys() = capture("access-agent-keys-dark", sheet = false) {
        AccessSettingsSection(
            AccessState(agents = agents, keys = emptyList(), keysFor = "a1", agentKeys = keys.take(1), error = AccessPart.Keys to "too_many_api_keys"),
            none,
        )
    }

    // @feature:settings.agent-keys
    @Test
    @Config(qualifiers = "w412dp-h915dp-night-xxhdpi")
    fun keyShownOnce() = capture("access-key-shown-dark", sheet = true) {
        ShownKeyBody(AccessPart.AgentKeys, ShownKey("ensydo_key_Zm9vYmFyYmF6cXV4", "ensydo login https://ensydo.example --key -"), "Claude", {})
    }

    // @feature:settings.api-keys
    @Test
    @Config(qualifiers = "w412dp-h915dp-xxhdpi")
    fun reauth() = capture("access-reauth-light", sheet = true) {
        ReauthBody(AccessState(reauth = true, reauthError = "invalid_credentials"), none)
    }
}
