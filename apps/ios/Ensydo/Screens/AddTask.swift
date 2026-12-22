import EnsydoKit
import SwiftUI

extension View {
  /// The round plus at the bottom of a page: a task added with it lands on that page.
  func addButton(from: AddedFrom) -> some View { modifier(AddButton(from: from)) }
}

private struct AddButton: ViewModifier {
  let from: AddedFrom
  @State private var adding = false

  func body(content: Content) -> some View {
    content
      .safeAreaInset(edge: .bottom, alignment: .trailing) {
        Button {
          adding = true
        } label: {
          Image(systemName: "plus")
            .font(.title2.weight(.semibold))
            .foregroundStyle(Tone.brandOn)
            .frame(width: 56, height: 56)
            .background(Tone.primary, in: .circle)
            .shadow(color: .black.opacity(0.22), radius: 10, y: 5)
        }
        .buttonStyle(Press())
        .accessibilityLabel("Add task")
        .accessibilityIdentifier("add")
        .padding(.trailing, 20)
        .padding(.bottom, 12)
      }
      .sensoryFeedback(.impact(weight: .light), trigger: adding) { _, now in now }
      .sheet(isPresented: $adding) { AddSheet(from: from) }
  }

  private struct Press: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
      configuration.label.scaleEffect(configuration.isPressed ? 0.93 : 1)
        .animation(.snappy(duration: 0.15), value: configuration.isPressed)
    }
  }
}

/// Quick add: type a task, dates and tags in it are read as you go. Stays open for the next one.
struct AddSheet: View {
  let from: AddedFrom
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var text = ""
  @State private var read: QuickAdd?
  @State private var added = 0
  @State private var failed = false
  /// Grows with the text size.
  @ScaledMetric(relativeTo: .title3) private var height = 136.0
  @FocusState private var typing: Bool

  private var blank: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      TextField("New task", text: $text)
        .font(.title3)
        .focused($typing)
        .submitLabel(.done)
        .onSubmit(add)
        .accessibilityIdentifier("new task")
      HStack(spacing: 8) {
        if failed {
          Text("That wasn’t added. Try again.").foregroundStyle(Tone.destructive)
        } else if blank {
          Text("Try “tomorrow 9:00 #tag !high”").foregroundStyle(Tone.mutedForeground)
        } else {
          chips
        }
        Spacer(minLength: 0)
        Button(action: add) {
          Image(systemName: "arrow.up")
            .font(.body.weight(.bold))
            .foregroundStyle(Tone.primaryForeground)
            .frame(width: 38, height: 38)
            .background(blank ? Tone.neutralSolid.opacity(0.35) : Tone.primary, in: .circle)
        }
        .buttonStyle(.plain)
        .disabled(blank)
        .accessibilityLabel("Add")
        .accessibilityIdentifier("add it")
      }
      .font(.subheadline)
    }
    .padding(.horizontal, 20)
    .padding(.top, 24)
    .padding(.bottom, 12)
    .frame(maxHeight: .infinity, alignment: .top)
    .presentationDetents([.height(height)])
    .presentationBackground(Tone.card)
    .sensoryFeedback(.success, trigger: added)
    .onAppear { typing = true }
    .onChange(of: text) { if !blank { failed = false } }
    .task(id: text) {
      let next = blank ? nil : await session.preview(text)
      if !Task.isCancelled { withAnimation(.snappy) { read = next } }
    }
  }

  @ViewBuilder private var chips: some View {
    if let read {
      if let start = read.start {
        Chip(icon: read.evening ? "moon" : "calendar", text: Words.due(start, evening: read.evening), color: Tone.info)
      }
      if let deadline = read.deadline {
        Chip(icon: "hourglass", text: Words.due(deadline), color: Tone.foreground)
      }
      if let color = Tone.priority(read.priority) { Chip(icon: "flag.fill", text: "", color: color) }
      ForEach(read.tags, id: \.self) { Chip(icon: "number", text: $0, color: Tone.mutedForeground) }
    }
  }

  private func add() {
    guard !blank else { return dismiss() }
    let title = text.trimmingCharacters(in: .whitespacesAndNewlines)
    text = ""
    typing = true
    Task {
      if await session.add(title, from: from) != nil {
        added += 1
        return
      }
      // Said here, over the page; what was typed comes back unless there's something new.
      session.problem = nil
      if blank { text = title }
      await Task.yield()
      failed = true
    }
  }
}

private struct Chip: View {
  let icon: String
  let text: String
  let color: Color
  var body: some View {
    HStack(spacing: 5) {
      Image(systemName: icon).imageScale(.small)
      if !text.isEmpty { Text(text).lineLimit(1) }
    }
    .font(.subheadline.weight(.medium))
    .foregroundStyle(color)
    .padding(.horizontal, 10)
    .padding(.vertical, 6)
    .background(Tone.muted, in: .capsule)
    .transition(.scale(scale: 0.9).combined(with: .opacity))
  }
}
