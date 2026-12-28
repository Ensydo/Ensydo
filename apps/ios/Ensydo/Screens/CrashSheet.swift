import EnsydoKit
import SwiftUI

/// After a crash: may its report go? With all that's in it.
// @feature:feedback.crash-report
struct CrashSheet: View {
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  let report: CrashReport
  @State private var details = false

  private var host: String { session.server?.host() ?? "app.ensydo.com" }

  var body: some View {
    if report.state == .sent { thanks } else { form }
  }

  private var form: some View {
    SheetForm("Send a report?") { dismiss() } content: {
      FormText(
        "Only this error goes to \(host), so it can be fixed: no tasks, nothing you wrote, not tied to you."
      )
      FormCard {
        Button {
          withAnimation(.snappy) { details.toggle() }
        } label: {
          HStack(spacing: 6) {
            Text("What’s in it").type(Typography.bodyMedium)
            Glyph(details ? .chevronUp : .chevronDown, 14)
          }
          .foregroundStyle(Tone.primaryText)
          .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("crash details")
        if details { sent }
      }
      Text(
        "To send them without asking: Settings › Privacy & security › Always send crash reports."
      )
      .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.horizontal, 4)
      FormError(
        words: report.state == .failed
          ? String(localized: "That didn’t work. Try again in a moment.") : nil)
      FormButton("Send report", busy: report.state == .sending) {
        Task { await session.send(report) }
      }
      .accessibilityIdentifier("send crash report")
      HStack {
        TextAction("Not now", quiet: true) { dismiss() }
        Spacer()
        TextAction("Don’t ask again", quiet: true) {
          session.set(["askReports": false])
          dismiss()
        }
        .accessibilityIdentifier("never ask for reports")
      }
      .padding(.horizontal, 4)
    }
    .onAppear { if Launch.crashSheet { details = true } }
  }

  private var thanks: some View {
    VStack(spacing: 12) {
      Glyph(.check, 28).foregroundStyle(Tone.primaryText)
      Text("Report sent. Thank you!").type(Typography.rowSemibold).foregroundStyle(Tone.foreground)
    }
    .frame(maxWidth: .infinity)
    .padding(.horizontal, 24)
    .padding(.vertical, 40)
    .accessibilityElement(children: .combine)
    .fitted(on: Tone.ground)
    .task {
      AccessibilityNotification.ScreenChanged().post()
      try? await Task.sleep(for: .seconds(1.8))
      if !Task.isCancelled { dismiss() }
    }
  }

  private var sent: some View {
    VStack(alignment: .leading, spacing: 4) {
      fact("Error", report.message)
      fact("Where", report.place)
      fact("Screen", report.screen)
      fact("Version", report.version)
      fact("When", report.at)
      fact("Open for", report.uptime)
      if !report.stack.isEmpty {
        Text("Code lines").padding(.top, 4)
        Text(verbatim: report.stack.joined(separator: "\n"))
          .font(.system(.caption, design: .monospaced)).foregroundStyle(Tone.foreground)
          .accessibilityIdentifier("crash lines")
      }
    }
    .type(Typography.meta)
    .foregroundStyle(Tone.mutedForeground)
    .fixedSize(horizontal: false, vertical: true)
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
  }

  private func fact(_ name: LocalizedStringKey, _ value: String) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 12) {
      Text(name).frame(width: 96, alignment: .leading)
      Text(verbatim: value).foregroundStyle(Tone.foreground)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .accessibilityElement(children: .combine)
  }
}
