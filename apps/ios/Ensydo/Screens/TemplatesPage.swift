import EnsydoKit
import SwiftUI

/// Settings › Templates: each makes a new list, which opens. One is made in a list's own menu.
struct TemplatesPage: View {
  @State private var screen: ScreenModel<Templates>
  /// Shows the list made.
  let open: (Browse.Place) -> Void
  @Environment(Session.self) private var session
  @State private var renaming: Templates.Template?
  @State private var name = Typed()
  @State private var making = false

  init(hub: ScreenHub, open: @escaping (Browse.Place) -> Void) {
    _screen = State(initialValue: ScreenModel(.templates, hub))
    self.open = open
  }

  var body: some View {
    // @feature:settings.templates
    List {
      if let all = screen.shown.model?.templates {
        SettingsGroup {
          if all.isEmpty {
            Text("No templates yet. Save a list as a template from its ⋯ menu.")
              .type(Typography.body).foregroundStyle(Tone.mutedForeground)
          }
          ForEach(all) { row($0) }
        }
      }
    }
    .settingsList()
    .task { await screen.run() }
    .unsaved(renaming != nil)
    .alert(
      "Rename template", isPresented: .init { renaming != nil } set: { if !$0 { renaming = nil } },
      presenting: renaming
    ) { template in
      TextField("Name", text: $name.text)
      Button("Save") {
        if let new = name.take(cleaned: Typed.trimmed), !new.isEmpty {
          session.renameTemplate(template.id, to: new)
        }
      }
      Button("Cancel", role: .cancel) {}
    }
  }

  private func row(_ template: Templates.Template) -> some View {
    let title = template.name.isEmpty ? String(localized: "Untitled") : template.name
    return HStack(spacing: 12) {
      ListIconView(
        icon: template.icon, color: template.color.map { Tints.color($0) } ?? Tone.mutedForeground
      )
      .frame(minWidth: 22)
      VStack(alignment: .leading, spacing: 0) {
        Text(verbatim: title).foregroundStyle(Tone.foreground).lineLimit(2)
        Text("\(template.tasks) tasks").type(Typography.meta).foregroundStyle(Tone.mutedForeground)
      }
      .accessibilityElement(children: .combine)
      Spacer(minLength: 0)
      Button { use(template) } label: { tool(.add) }
        .disabled(making)
        .accessibilityLabel("New list from \(title)")
        .accessibilityIdentifier("use template")
      HeldMenu {
        Button {
          name = Typed(template.name)
          renaming = template
        } label: {
          Label { Text("Rename") } icon: { Icon.edit.image() }
        }
        Button(role: .destructive) { session.deleteTemplate(template.id) } label: {
          Label { Text("Delete") } icon: { Icon.trash.image() }
        }
      } label: {
        tool(.more)
      }
      .accessibilityLabel("More for \(title)")
      .accessibilityIdentifier("template menu")
    }
    // Two buttons in one row: each takes its own taps.
    .buttonStyle(.plain)
  }

  private func tool(_ icon: Icon) -> some View {
    Glyph(icon, 20).foregroundStyle(Tone.mutedForeground).frame(width: 44, height: 44)
      .contentShape(.rect)
  }

  // @feature:tasks.templates
  private func use(_ template: Templates.Template) {
    making = true
    Task {
      if let id = await session.createList(from: template),
        let list = session.browse.shown.model?.areas.flatMap(\.lists).first(where: { $0.id == id })
      {
        open(list)
      }
      making = false
    }
  }
}
