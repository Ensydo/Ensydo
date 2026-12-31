import EnsydoKit
import SwiftUI

extension View {
  /// A page whose tasks can be selected, to do something with all of them. Goes around
  /// `addButton`, whose plus makes room for the bar.
  func selecting(_ picking: Picking) -> some View { modifier(Selecting(picking: picking)) }
}

private struct Selecting: ViewModifier {
  let picking: Picking
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways

  func body(content: Content) -> some View {
    content
      .safeAreaInset(edge: .bottom, spacing: 0) {
        if picking.on {
          SelectionBar(picking: picking).transition(.move(edge: .bottom).combined(with: .opacity))
        }
      }
      .environment(picking)
      .toolbarVisibility(picking.on || ways.aside ? .hidden : .automatic, for: .tabBar)
      .onChange(of: picking.on) { ways.selecting = picking.on }
      .animation(.snappy, value: picking.on)
      .animation(.snappy(duration: 0.15), value: picking.ids)
      .sensoryFeedback(.selection, trigger: picking.ids)
      .task(id: picking.ids) { await picking.run(session.hub) }
      .onDisappear {
        if picking.on { ways.selecting = false }
        picking.end()
      }
  }
}

/// What can be done with the tasks selected, where the tabs were.
private struct SelectionBar: View {
  let picking: Picking
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var card
  @State private var dating = false
  @State private var tagging = false
  @State private var assigning = false
  /// Whom they can be given to, when they're all in one shared list.
  @State private var others: Assignees?

  private var ids: [String] { picking.ids }

  var body: some View {
    let model = picking.model
    HStack(spacing: 0) {
      Button { picking.end() } label: { icon(.close, Tone.foreground) }
        .accessibilityLabel("Stop selecting")
        .accessibilityIdentifier("selection end")
      ViewThatFits(in: .horizontal) {
        Text("\(ids.count) selected")
        Text(verbatim: "\(ids.count)")
      }
      .type(Typography.bodyMedium).monospacedDigit()
      .lineLimit(1)
      .foregroundStyle(Tone.foreground)
      .contentTransition(.numericText())
      .accessibilityElement(children: .ignore)
      .accessibilityLabel("\(ids.count) selected")
      .accessibilityAddTraits(.isStaticText)
      .accessibilityIdentifier("selection count")
      Spacer(minLength: 0)
      Group {
        Button { dating = true } label: { icon(.calendar) }
          .accessibilityLabel("When")
          .accessibilityIdentifier("selection when")
        Button { finish { session.complete($0) } } label: { icon(.completed) }
          .disabled(model?.open == 0)
          .accessibilityLabel("Complete")
          .accessibilityIdentifier("selection done")
        HeldMenu { places(model?.listId) } label: { icon(.move) }
          .accessibilityLabel("Move")
          .accessibilityIdentifier("selection move")
        Button { tagging = true } label: { icon(.tag) }
          .accessibilityLabel("Tags")
          .accessibilityIdentifier("selection tags")
        HeldMenu { more(model) } label: { icon(.more) }
          .accessibilityLabel("More")
          .accessibilityIdentifier("selection more")
      }
      .disabled(ids.isEmpty || model == nil)
    }
    .buttonStyle(.plain)
    .padding(.horizontal, 8)
    .floating()
    .padding(.horizontal, 12)
    .padding(.bottom, 4)
    .sheet(isPresented: $dating) {
      if let model = picking.model {
        WhenSheet(Dates(model)) { session.when(ids, $0) }.says()
      }
    }
    .sheet(isPresented: $tagging) { TagSheet(tasks: ids, many: true, hub: session.hub).says() }
    .sheet(isPresented: $assigning) {
      AssignSheet(people: others?.people ?? [], current: nil, many: true) {
        session.assign(ids, to: $0)
      }
    }
    .task(id: picking.model?.listId) {
      let others = others ?? Assignees(session.hub)
      self.others = others
      await others.run(picking.model?.listId)
    }
  }

  private func icon(_ icon: Icon, _ color: Color = Tone.mutedForeground) -> some View {
    Glyph(icon, 22).foregroundStyle(color)
      .frame(width: 44, height: 48).contentShape(.rect)
  }

  /// They leave the page, or are seen to change on it: nothing's left to select.
  private func finish(_ act: ([String]) -> Void) {
    act(ids)
    picking.end()
  }

  /// The lists they can go to; the one they're all in is ticked.
  @ViewBuilder private func places(_ own: String?) -> some View {
    ForEach(session.browse.shown.model?.places ?? []) { place in
      Button {
        finish { session.move($0, to: place.id) }
      } label: {
        if place.id == own { Label(place.name, systemImage: "checkmark") } else { Text(place.name) }
      }
    }
  }

  @ViewBuilder private func more(_ model: Selection?) -> some View {
    let pinned = model?.pinned == true
    Button { session.pin(ids) } label: { label(pinned ? "Unpin" : "Pin", pinned ? .unpin : .pin) }
    Section("Priority") {
      Priorities(on: -1) { session.prioritise(ids, $0) }
    }
    if model?.listId != nil, others?.people.isEmpty == false {
      Button { assigning = true } label: { label("Assign", .person) }
    }
    if model?.toNote == true {
      Button { session.convert(ids, toNote: true) } label: { label("Turn into a note", .note) }
    }
    if model?.toTask == true, card.notebook == nil {
      Button { session.convert(ids, toNote: false) } label: { label("Turn into a task", .task) }
    }
    Section {
      Button(role: .destructive) { finish { session.trash($0) } } label: { label("Delete", .trash) }
        .accessibilityIdentifier("selection delete")
    }
  }

  private func label(_ name: LocalizedStringKey, _ icon: Icon) -> some View {
    Label { Text(name) } icon: { icon.image() }
  }
}
