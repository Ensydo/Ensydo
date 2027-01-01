import EnsydoKit
import SwiftUI

/// A drawing, full screen: its page under a bar. Closing saves it.
// @feature:attachments.drawing
struct DrawingEditor: View {
  let drawing: Drawing
  let done: () -> Void
  @Environment(\.colorScheme) private var scheme
  @State private var unsaved = false
  /// TRIAL: the cover stays 10 s longer than it's needed.
  @State private var held = UserDefaults.standard.bool(forKey: "slowcover")
  private var covered: Bool { drawing.stage == .loading || held }

  var body: some View {
    NavigationStack {
      ZStack {
        Tone.background.ignoresSafeArea()
        switch drawing.stage {
        case .failed:
          Text("This drawing couldn’t be opened.").type(Typography.body)
            .foregroundStyle(Tone.mutedForeground)
        case .loading, .open:
          DrawingPage(drawing: drawing, page: drawing.page).id(drawing.page)
            .ignoresSafeArea(.container, edges: .horizontal)
            .accessibilityIdentifier("drawing page")
            // Under the cover it can't be used yet, so it isn't read out either.
            .accessibilityHidden(covered && !UserDefaults.standard.bool(forKey: "plaincover"))
          if covered {
            Tone.background.ignoresSafeArea()
            ProgressView().accessibilityLabel("Loading the drawing")
          }
        }
      }
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .topBarLeading) { closing }
        ToolbarItem(placement: .principal) { title }
        ToolbarItem(placement: .topBarTrailing) {
          // As it was opened: what's drawn since is saved first.
          if let opened = drawing.opened, !drawing.changed { ShareLink(item: opened.url) }
        }
      }
    }
    .tint(Tone.primaryText)
    .unsaved(drawing.changed)
    .alert("Couldn’t save the drawing.", isPresented: $unsaved) {
      Button("Keep drawing", role: .cancel) {}
      Button("Close without my changes", role: .destructive) {
        drawing.discard()
        done()
      }
    }
    .onAppear {
      drawing.start(
        dark: scheme == .dark, german: Formats.shared.locale.language.languageCode == .german)
    }
    .onChange(of: covered) { _, up in
      DrawLog.cover(up)
      Task {
        try? await Task.sleep(for: .milliseconds(300))
        DrawLog.cover(up)
      }
    }
    .task {
      try? await Task.sleep(for: .seconds(1))
      DrawLog.cover(covered)
    }
    .onChange(of: drawing.stage) {
      DrawLog.say("stage \(drawing.stage)")
      Task {
        try? await Task.sleep(for: .seconds(10))
        held = false
      }
    }
    .onChange(of: scheme) { drawing.look(dark: scheme == .dark) }
    .onChange(of: drawing.leaving) { leave() }
    // Locked, or its card went: what's drawn stays.
    .onDisappear { drawing.left() }
  }

  private var closing: some View {
    Button(action: leave) {
      if drawing.closing { ProgressView() } else { Text(drawing.changed ? "Save and close" : "Close") }
    }
    .disabled(drawing.closing)
    .accessibilityIdentifier("drawing close")
  }

  private var title: some View {
    VStack(spacing: 0) {
      Text(verbatim: drawing.name).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
        .lineLimit(1).truncationMode(.middle)
      if drawing.readOnly {
        Text("View only").type(Typography.xs).foregroundStyle(Tone.mutedForeground)
      }
    }
  }

  private func leave() {
    Task { if await drawing.close() { done() } else { unsaved = true } }
  }
}
