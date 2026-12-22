import EnsydoKit
import SwiftUI

struct ListPage: View {
  let place: Browse.Place
  @State private var model: ScreenModel<ListScreen>
  @State private var showDone = false

  init(place: Browse.Place, hub: ScreenHub) {
    self.place = place
    _model = State(initialValue: ScreenModel(.list(place.id), hub))
  }

  var body: some View {
    List {
      if let list = model.shown.model {
        if let about = list.description, !about.isEmpty {
          Text((try? AttributedString(markdown: about)) ?? AttributedString(about))
            .font(.subheadline).foregroundStyle(Tone.mutedForeground).pageRow()
        }
        ForEach(list.parts) { part in
          if part.head?.kind == "completed" {
            completed(part)
          } else {
            if let title = title(part) { Heading(title: title).pageRow() }
            ForEach(part.rows) { TaskRowView(task: $0.task, depth: $0.depth).pageRow() }
          }
        }
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
    .overlay { empty }
    .navigationTitle(model.shown.model?.name ?? place.name)
    .addButton(from: .list(place.id))
    .task { await model.run() }
  }

  /// Finished tasks, folded away.
  @ViewBuilder private func completed(_ part: ListScreen.Part) -> some View {
    if !part.rows.isEmpty {
      Button {
        withAnimation(.snappy) { showDone.toggle() }
      } label: {
        HStack(spacing: 6) {
          Text("Completed").font(.subheadline.weight(.semibold))
          Text("\(part.rows.count)").font(.subheadline.monospacedDigit())
          Image(systemName: "chevron.right").font(.footnote.weight(.semibold))
            .rotationEffect(.degrees(showDone ? 90 : 0))
        }
        .foregroundStyle(Tone.mutedForeground)
        .padding(.top, 18)
        .padding(.bottom, 2)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .pageRow()
      if showDone { ForEach(part.rows) { TaskRowView(task: $0.task).pageRow() } }
    }
  }

  private func title(_ part: ListScreen.Part) -> String? {
    switch part.head?.kind {
    case "pinned": String(localized: "Pinned")
    case "section": part.head?.name
    // The headings of a sorted list (days, priorities, …) come with View options.
    default: nil
    }
  }

  @ViewBuilder private var empty: some View {
    if case .missing = model.shown {
      ContentUnavailableView("This list is gone", systemImage: "questionmark.folder")
    } else if let list = model.shown.model, list.parts.allSatisfy(\.rows.isEmpty) {
      ContentUnavailableView {
        Label("No tasks yet", systemImage: "checklist")
      } description: {
        Text("Add the first one with the plus.")
      }
      .allowsHitTesting(false)
    }
  }
}
