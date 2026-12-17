import AppIntents
#if TAPTIME_WIDGET
import SwiftUI
import WidgetKit

@available(iOS 18.0, *)
struct StampControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: "de.taptura.stempeln") {
      ControlWidgetButton(action: StampIntent()) {
        Label("Stempeln", systemImage: "wave.3.right.circle")
      }
    }
    .displayName("Stempeln")
    .description("Öffnet Taptura zum Lesen deiner Karte.")
  }
}
#else
internal import TapTimeLockScreen
#endif

// Both targets advertise the same intent. Only the foreground app receives the request.
@available(iOS 18.0, *)
struct StampIntent: AppIntent {
  static var title: LocalizedStringResource = "Stempeln"
  static var openAppWhenRun = true
  @available(iOS 26.0, *)
  static var supportedModes: IntentModes { .foreground(.immediate) }
  static var authenticationPolicy: IntentAuthenticationPolicy = .requiresAuthentication

  @MainActor func perform() async throws -> some IntentResult {
    #if !TAPTIME_WIDGET
    StampRequest.post()
    #endif
    return .result()
  }
}
