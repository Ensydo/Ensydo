package com.ensydo.spike

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MaterialTheme(colorScheme = if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()) {
                App()
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalComposeUiApi::class)
@Composable
private fun App(vm: AppViewModel = viewModel()) {
    val state = vm.state
    var showSignIn by remember { mutableStateOf(false) }
    Scaffold(
        // testTags show as resource ids to UI Automator (the smoke run finds what to tap by them).
        modifier = Modifier.semantics { testTagsAsResourceId = true }.imePadding(),
        topBar = {
            TopAppBar(
                title = { Text(state.currentList?.name ?: "Ensydo") },
                actions = {
                    if (state.account != null) {
                        IconButton(onClick = vm::sync, modifier = Modifier.testTag("sync")) {
                            Icon(Icons.Filled.Refresh, contentDescription = "Sync")
                        }
                    } else {
                        TextButton(onClick = { showSignIn = true }, modifier = Modifier.testTag("open-sign-in")) {
                            Text("Sign in")
                        }
                    }
                },
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            Text(
                state.status,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 16.dp).testTag("status"),
            )
            LazyRow(
                Modifier.fillMaxWidth().padding(vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                item { Spacer(Modifier.width(8.dp)) }
                items(state.lists, key = { it.id }) { list ->
                    FilterChip(
                        selected = list.id == state.currentList?.id,
                        onClick = { vm.selectList(list.id) },
                        label = { Text(list.name) },
                    )
                }
            }
            NewTaskField(enabled = state.currentList != null, onAdd = vm::addTask)
            LazyColumn(Modifier.fillMaxSize().testTag("tasks")) {
                items(state.tasks, key = { it.id }) { task ->
                    Row(
                        Modifier.fillMaxWidth().clickable { vm.setDone(task.id, !task.done) }
                            .padding(horizontal = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(checked = task.done, onCheckedChange = { vm.setDone(task.id, it) })
                        Text(
                            task.title,
                            modifier = Modifier.weight(1f),
                            textDecoration = if (task.done) TextDecoration.LineThrough else null,
                            color = if (task.done) MaterialTheme.colorScheme.onSurfaceVariant
                            else MaterialTheme.colorScheme.onSurface,
                        )
                        IconButton(onClick = { vm.deleteTask(task.id) }) {
                            Icon(Icons.Filled.Delete, contentDescription = "Delete ${task.title}")
                        }
                    }
                }
            }
        }
    }
    if (showSignIn) {
        SignInDialog(
            onDismiss = { showSignIn = false },
            onSignIn = { server, email, password ->
                showSignIn = false
                vm.signIn(server, email, password)
            },
        )
    }
}

@Composable
private fun NewTaskField(enabled: Boolean, onAdd: (String) -> Unit) {
    var text by remember { mutableStateOf("") }
    val submit = {
        if (text.isNotBlank()) onAdd(text.trim())
        text = ""
    }
    Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        OutlinedTextField(
            value = text,
            onValueChange = { text = it },
            enabled = enabled,
            singleLine = true,
            placeholder = { Text("New task") },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { submit() }),
            modifier = Modifier.weight(1f).testTag("new-task"),
        )
        Spacer(Modifier.width(8.dp))
        Button(onClick = submit, enabled = enabled, modifier = Modifier.testTag("add-task")) { Text("Add") }
    }
}

@Composable
private fun SignInDialog(onDismiss: () -> Unit, onSignIn: (String, String, String) -> Unit) {
    var server by remember { mutableStateOf("https://app.ensydo.com") }
    var email by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Sign in") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(server, { server = it }, label = { Text("Server") }, singleLine = true,
                    modifier = Modifier.testTag("server"))
                OutlinedTextField(email, { email = it }, label = { Text("Email") }, singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                    modifier = Modifier.testTag("email"))
                OutlinedTextField(password, { password = it }, label = { Text("Password") }, singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    modifier = Modifier.testTag("password"))
            }
        },
        confirmButton = {
            Button(onClick = { onSignIn(server.trim(), email.trim(), password) },
                modifier = Modifier.testTag("sign-in")) { Text("Sign in") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
