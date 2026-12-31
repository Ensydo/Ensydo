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
      .background { if playing { AnyTouch { back() } } }
      .scaleEffect(lifted ? 1.08 : 1)
      .modifier(Glide(way: way))
      // Who taps where it stood a moment ago means it, not the row that lies there now.
      .background { if left { Rest(tapped: tap) } }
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

/// The round place it stands at, for a tap. UIKit's: a shape of SwiftUI's counts as part of the
/// button, whose frame then reaches from here to where it is.
private struct Rest: UIViewRepresentable {
  let tapped: () -> Void

  func makeUIView(context _: Context) -> Place { Place() }
  func updateUIView(_ place: Place, context _: Context) { place.tapped = tapped }

  final class Place: UIView {
    var tapped: () -> Void = {}

    init() {
      super.init(frame: .zero)
      addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tap)))
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    @objc private func tap() { tapped() }

    override func point(inside point: CGPoint, with _: UIEvent?) -> Bool {
      UIBezierPath(ovalIn: bounds).contains(point)
    }
  }
}

/// Hears of any touch in the window and leaves it to what it's for.
private struct AnyTouch: UIViewRepresentable {
  let heard: () -> Void

  func makeUIView(context _: Context) -> Place { Place() }
  func updateUIView(_ place: Place, context _: Context) { place.watch.heard = heard }

  final class Place: UIView {
    let watch = Watch()

    override func willMove(toWindow window: UIWindow?) {
      super.willMove(toWindow: window)
      watch.view?.removeGestureRecognizer(watch)
      window?.addGestureRecognizer(watch)
    }
  }

  final class Watch: UIGestureRecognizer {
    var heard: () -> Void = {}

    init() {
      super.init(target: nil, action: nil)
      cancelsTouchesInView = false
      delaysTouchesEnded = false
    }

    override func touchesBegan(_: Set<UITouch>, with _: UIEvent) {
      state = .failed
      heard()
    }
  }
}
