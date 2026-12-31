import EnsydoKit
import SwiftUI
import UIKit

extension Session {
  /// The plus may still show that it can be dragged: tips are on, no device knows it yet, and the
  /// guide isn't in the middle of saying something else.
  var teachesPlus: Bool {
    settings.shown.model.map { $0.prefs.tips && !$0.prefs.knowsPlusDrag } == true && !guide.running
  }
}

extension View {
  /// The plus glides up into the list by itself, once, and back: it can be dragged there. `on`:
  /// it's one that can be. Any touch ends it. `tap`: its place at the page's end stays its own meanwhile.
  func showsItsDrag(_ on: Bool, tap: @escaping () -> Void) -> some View {
    modifier(PlusShows(on: on, tap: tap))
  }
}

// @feature:onboarding.plus-drag-demo
private struct PlusShows: ViewModifier {
  let on: Bool
  let tap: () -> Void
  @State private var playing = false
  /// It has left its place once here.
  @State private var left = false
  @State private var lifted = false
  /// How far along its way.
  @State private var way = 0.0
  @Environment(Session.self) private var session
  @Environment(\.accessibilityReduceMotion) private var still
  @Environment(\.accessibilityVoiceOverEnabled) private var spoken
  @Environment(\.scenePhase) private var phase

  private var due: Bool {
    on && session.tips.plus.due && session.teachesPlus && phase == .active
  }

  func body(content: Content) -> some View {
    content
      .overlay {
        // Touched where it is now, it only goes back.
        if playing { Circle().fill(.clear).contentShape(.circle).onTapGesture { back() } }
      }
      .background { if playing { AnyTouch { _, _ in back() } } }
      .scaleEffect(lifted ? 1.08 : 1)
      .modifier(Glide(way: way))
      // Who taps where it stood a moment ago means it, not the row that lies there now.
      .background {
        if left { Circle().fill(.clear).contentShape(.circle).onTapGesture(perform: tap) }
      }
      .task(id: due) {
        guard due else { return }
        repeat {
          try? await Task.sleep(for: .milliseconds(700))
          if Task.isCancelled { return }
        } while Sheets.up()
        session.tips.plus.finish()
        playing = !still && !spoken
        left = left || playing
      }
      .task(id: playing) {
        guard playing else { return }
        withAnimation(.easeOut(duration: 0.32)) { lifted = true }
        do {
          try await Task.sleep(for: .milliseconds(320))
          withAnimation(.timingCurve(0.22, 1, 0.36, 1, duration: 1)) { way = 1 }
          try await Task.sleep(for: .seconds(1) + Launch.plusStays)
        } catch {}
        back()
      }
  }

  private func back() {
    playing = false
    withAnimation(.snappy(duration: 0.35)) { (way, lifted) = (0, false) }
  }
}

/// Up, and a little to the left on the way, as a finger takes it.
private struct Glide: ViewModifier, Animatable {
  var way: Double
  nonisolated var animatableData: Double {
    get { way }
    set { way = newValue }
  }
  @Environment(\.verticalSizeClass) private var high

  func body(content: Content) -> some View {
    content.offset(x: -24 * sin(way * .pi), y: (high == .compact ? -110 : -260) * way)
  }
}

/// Hears of any touch in the window, and whether it's within its own bounds, and leaves it to what
/// it's for.
struct AnyTouch: UIViewRepresentable {
  /// `at`: every view that hears of one touch is told the same time.
  let heard: (_ inside: Bool, _ at: TimeInterval) -> Void

  func makeUIView(context _: Context) -> Place { Place() }
  func updateUIView(_ place: Place, context _: Context) { place.heard = heard }

  final class Place: UIView {
    var heard: (Bool, TimeInterval) -> Void = { _, _ in }
    private let watch = Watch()

    init() {
      super.init(frame: .zero)
      isUserInteractionEnabled = false
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    override func willMove(toWindow window: UIWindow?) {
      super.willMove(toWindow: window)
      watch.view?.removeGestureRecognizer(watch)
      watch.heard = { [weak self] touch in
        if let self { heard(bounds.contains(touch.location(in: self)), touch.timestamp) }
      }
      window?.addGestureRecognizer(watch)
    }
  }

  final class Watch: UIGestureRecognizer {
    var heard: (UITouch) -> Void = { _ in }

    init() {
      super.init(target: nil, action: nil)
      cancelsTouchesInView = false
      delaysTouchesEnded = false
    }

    override func touchesBegan(_ touches: Set<UITouch>, with _: UIEvent) {
      state = .failed
      if let touch = touches.first { heard(touch) }
    }
  }
}
