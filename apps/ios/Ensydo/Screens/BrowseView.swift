import EnsydoKit
import SwiftUI

struct BrowseView: View {
  @Environment(Session.self) private var session
  @State private var naming = false
  @State private var name = ""
  @State private var account = false
  @Binding var path: [Browse.Place]

  var body: some View {
    List {
      if let browse = session.browse.shown.model {
        if let inbox = browse.inbox { row(inbox, color: Tone.inbox) }
        ForEach(Array(browse.areas.enumerated()), id: \.offset) { _, area in
          if browse.headings || area.shared {
            Heading(title: area.name ?? String(localized: area.shared ? "Shared with you" : "Lists"))
              .pageRow()
          }
          ForEach(area.lists) { row($0, color: Tints.color($0.color)) }
        }
      }
    }
    .page()
    .animation(.snappy, value: session.browse.shown.model)
    .navigationTitle("Lists")
    .toolbar {
      ToolbarItem(placement: .topBarLeading) {
        Button("Account", systemImage: "person.crop.circle") { account = true }
      }
      ToolbarItem(placement: .topBarTrailing) {
        Button("New list", systemImage: "plus") {
          name = ""
          naming = true
        }
      }
    }
    .sheet(isPresented: $account) { AccountView() }
    .alert("New list", isPresented: $naming) {
      TextField("Name", text: $name)
      Button("Cancel", role: .cancel) {}
      Button("Create") {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        let color = session.browse.shown.model?.freshColor
        Task { await session.createList(name, color: color) }
      }
    }
  }

  private func row(_ place: Browse.Place, color: Color) -> some View {
    Button {
      path.append(place)
    } label: {
      HStack(spacing: 14) {
        ListIconView(icon: place.icon, color: color, size: 22)
        Text(place.name).font(.body).foregroundStyle(Tone.foreground).lineLimit(1)
        Spacer()
        if place.count.late > 0 {
          Text("\(place.count.late)").foregroundStyle(Tone.destructive)
            .accessibilityLabel("\(place.count.late) overdue")
        }
        if place.count.today > 0 {
          Text("\(place.count.today)").foregroundStyle(Tone.mutedForeground)
            .accessibilityLabel("\(place.count.today) today")
        }
      }
      .font(.subheadline.monospacedDigit())
      .padding(.vertical, 10)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("list \(place.name)")
    .pageRow()
  }
}
