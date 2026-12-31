import SwiftUI

/// A task's box: Ensydo's rounded square, its ring in the priority's colour, a tick that draws
/// itself when it's done.
struct TaskBox: View {
  let done: Bool
  let priority: Int
  @ScaledMetric(relativeTo: .body) private var side = 19.0

  var body: some View {
    let shape = RoundedRectangle(cornerRadius: side * 0.32, style: .continuous)
    ZStack {
      shape.strokeBorder(Tone.priority(priority) ?? Tone.foreground.opacity(0.3), lineWidth: 1.5)
        .opacity(done ? 0 : 1)
      shape.fill(Tone.mutedForeground.opacity(0.55)).opacity(done ? 1 : 0)
      Tick().trim(from: 0, to: done ? 1 : 0)
        .stroke(Tone.background, style: .init(lineWidth: 1.75, lineCap: .round, lineJoin: .round))
        .frame(width: side * 0.74, height: side * 0.74)
    }
    .frame(width: side, height: side)
  }

  private struct Tick: Shape {
    nonisolated func path(in r: CGRect) -> Path {
      Path { p in
        p.move(to: CGPoint(x: r.minX + r.width * 4 / 24, y: r.minY + r.height * 12 / 24))
        p.addLine(to: CGPoint(x: r.minX + r.width * 9 / 24, y: r.minY + r.height * 17 / 24))
        p.addLine(to: CGPoint(x: r.minX + r.width * 20 / 24, y: r.minY + r.height * 6 / 24))
      }
    }
  }
}
