import EnsydoKit
import SwiftUI

/// What a server can see and what it can't, before there's an account there.
// @feature:account.privacy-note
struct PrivacySheet: View {
  let server: URL?
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      PrivacyNote(server: server)
        .toolbar { Button("Done") { dismiss() } }
    }
  }
}

/// What opens it, under a form.
struct PrivacyLink: View {
  let server: URL?
  @State private var open = false

  var body: some View {
    Button { open = true } label: {
      HStack(spacing: 6) {
        Glyph(.lock, 14)
        (Text("Encrypted on your device.") + Text(verbatim: " ")
          + Text("Privacy").foregroundStyle(Tone.primaryText))
          .type(Typography.xs)
      }
      .foregroundStyle(Tone.mutedForeground)
      .frame(minHeight: ControlSize.control)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .sheet(isPresented: $open) { PrivacySheet(server: server) }
  }
}

struct PrivacyNote: View {
  let server: URL?
  @State private var note: ServerNote?

  var body: some View {
    List {
      SettingsGroup {
        words(
          "Without an account, your tasks stay on your device. With one, this is what the server holds. Feedback you send goes to the Ensydo team, who can read it."
        )
        if server != nil { whose }
      }
      SettingsGroup {
        head("Only you can read", .lock, Tone.success)
        words(
          "Encrypted on your device before it’s uploaded. Only you and the people you share a list with have the keys; the server and its operator can’t read it."
        )
        points([
          "Tasks and notes: titles, descriptions, checklists",
          "Dates, durations, repeats and reminders",
          "Tags, priorities, subtasks and comments",
          "Who created, finished or was given a task, and the history of changes",
          "Lists: their names, sections and order",
          "Attachments and their file names",
          "Routines and their check-ins",
          "Your settings, saved filters, templates and calendar links",
          "Your name and picture, shown only to people you share a list with",
        ])
        words(
          "Lose every way to unlock (password or passphrase, recovery key, a signed-in device) and nobody can get your data back."
        )
      }
      SettingsGroup {
        head("The server sees", .server, Tone.warning)
        words("In short, what it needs to sync, send reminders and protect accounts:")
        points([
          "Your account: email address, language, how you sign in, your devices, your IP address",
          "Who is in which list and group now, and their roles",
          "How much you store, and when your devices sync",
          "Roughly how much text your attached files have: a task with them takes more room, encrypted",
          "When reminders fire, never for which task",
        ])
      }
      SettingsGroup("In detail") { details }
      SettingsGroup {
        if let page = URL(string: "https://ensydo.com/docs/encryption/") {
          SettingsOut("How Ensydo protects your data", to: page)
        }
      }
    }
    .settingsList()
    .navigationTitle("Privacy")
    .navigationBarTitleDisplayMode(.inline)
    .task(id: server) { [server] in
      note = nil
      guard let server else { return }
      let said = await ServerNote.ask(server)
      if !Task.isCancelled { note = said }
    }
  }

  @ViewBuilder private var whose: some View {
    if let name = note?.operatorName {
      words("This server is run by \(name).")
      if let email = note?.operatorEmail, let mail = URL(string: "mailto:\(email)") {
        VStack(alignment: .leading, spacing: 0) {
          Text("Questions and requests:").type(Typography.body).foregroundStyle(Tone.mutedForeground)
          Link(destination: mail) {
            Text(verbatim: email).type(Typography.body).foregroundStyle(Tone.primaryText)
          }
          .buttonStyle(.plain)
        }
      }
    } else {
      words("Questions and requests go to whoever runs this server.")
    }
  }

  @ViewBuilder private var details: some View {
    detail(
      "Account and devices",
      "Your email address and how you sign in: a hash of your password, your passkeys, the secret of your two-factor authentication. Your language, and which API keys and agents you have. Each sign-in’s browser and system (like Firefox on Android) or app, and when it was last used. Your IP address, against password guessing and abuse: the server keeps it for at most a day, as a keyed hash (its backups may keep that longer)."
    )
    detail(
      "Lists and sharing",
      "To the server a list is a random ID: it never sees its name or contents. It knows who is a member now and with which role, who invited whom (also the email address of someone without an account) until the invitation is answered or expires, who is in which group and which lists a group shares, how many encrypted entries and files the list has, how big they are, which entries are in the trash and since when (so it can delete them after 30 days), and when each file was added. Of former members it keeps only who left a list their group still shares, and who left by deleting their account, until the list has a new key. For a list’s read-only link it keeps a hash of the link, its expiry and how often it was opened, never the part after the # that opens it."
    )
    if server != nil { detail("Diagnostics", diagnostics) }
    if note?.usageStats == true {
      detail(
        "Usage statistics",
        "Anonymous usage statistics only if you say yes on a device: which features it uses, under a random ID, never what you write, not tied to your account, kept 30 days."
      )
    }
    detail(
      "Notifications",
      "The iPhone sets your reminders itself, without a push service. The server learns when one is due, never for which task. In the browser, reminders come through your browser maker’s push service (Google, Mozilla, Apple), encrypted, with only your account ID, a time and a code that only your devices can match to the task."
    )
    if note?.sendsEmail != false {
      detail(
        "Emails",
        "Sent through the server’s email provider: address confirmation, password resets, notices about your account’s security, sharing and your plan, replies to feedback, and reminders if you turn them on. An invitation shows your email address to the person you invite. A reminder email says that something is due, not what."
      )
    }
    detail(
      "Calendar links",
      "On the web, calendars you add by link are fetched by the server, unencrypted, and passed to your device without being stored or logged. In this app the iPhone fetches them itself, without the server. Which calendars you have stays encrypted."
    )
    detail(
      "Imports",
      "Importing from another app (Settings › Import) happens on your device. For Todoist, your device fetches your account straight from Todoist with the API token you paste; this server never sees the token or what’s read, and the token isn’t saved."
    )
    detail(
      "Titles for links",
      "On the web only if you turn on Titles for links there: links you type are fetched by the server, unencrypted, and only the page’s title is passed to your device, without being stored or logged. In this app Titles for links is on by default: the iPhone itself opens each link’s page to read its title, without the server. The switch in Settings › Privacy & security turns it off."
    )
    detail(
      "On your devices",
      "Your devices keep an encrypted copy of your data, so the app works offline. The app opens it without asking, so the device’s own encryption and screen lock matter. Logging out deletes it from that device."
    )
    detail(
      "Browser extension",
      "The extension reads a page only when you save it: its title, address and the selected text or article. It sends them only end-to-end encrypted, to this server, like any task. It keeps today’s tasks in the browser’s extension storage for its popup until you sign out, and sends no diagnostics."
    )
    detail("Backups", "The operator backs up what the server holds, usually daily for 30 days.")
    detail(
      "Deleting your account",
      "Settings › Privacy & security › Delete account removes your account and everything only you have. Shared lists go to another member or are deleted. Your comments in others’ lists stay, as a deleted user’s. Server backups keep your encrypted data until they rotate. Can’t sign in? Ask the operator."
    )
  }

  private var diagnostics: LocalizedStringKey {
    switch note?.diagnostics {
    case .some(.none): "This server collects none."
    case .on:
      "On until you turn off Send diagnostics (Settings › Privacy & security). They hold timings, errors, screens and the app version, with your account ID, never task details."
    case .off, nil:
      "Off unless you turn on Send diagnostics (Settings › Privacy & security). They hold timings, errors, screens and the app version, with your account ID, never task details."
    }
  }

  private func head(_ name: LocalizedStringKey, _ icon: Icon, _ tone: Color) -> some View {
    HStack(spacing: 12) {
      Glyph(icon, 18).foregroundStyle(tone).frame(width: 22)
      Text(name).type(Typography.rowSemibold).foregroundStyle(Tone.foreground)
    }
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
  }

  private func words(_ words: LocalizedStringKey) -> some View {
    Text(words).type(Typography.body).foregroundStyle(Tone.mutedForeground)
      .padding(.vertical, 4)
  }

  private func points(_ all: [LocalizedStringKey]) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      ForEach(all.indices, id: \.self) { at in
        HStack(alignment: .firstTextBaseline, spacing: 10) {
          Text(verbatim: "•").foregroundStyle(Tone.mutedForeground).accessibilityHidden(true)
          Text(all[at]).foregroundStyle(Tone.foreground)
        }
      }
    }
    .type(Typography.body)
    .padding(.vertical, 4)
  }

  private func detail(_ name: LocalizedStringKey, _ about: LocalizedStringKey) -> some View {
    DisclosureGroup {
      Text(about).type(Typography.body).foregroundStyle(Tone.mutedForeground)
        .listRowSeparator(.hidden)
        .listRowBackground(Tone.cardsCard)
    } label: {
      Text(name).foregroundStyle(Tone.foreground)
    }
    .tint(Tone.mutedForeground)
  }
}

/// A row that opens a page in the browser.
struct SettingsOut: View {
  let name: LocalizedStringKey
  let page: URL

  init(_ name: LocalizedStringKey, to page: URL) {
    self.name = name
    self.page = page
  }

  var body: some View {
    Link(destination: page) {
      HStack(spacing: 12) {
        Text(name).foregroundStyle(Tone.foreground)
        Spacer(minLength: 0)
        Glyph(.leaves, 16).foregroundStyle(Tone.mutedForeground)
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }
}
