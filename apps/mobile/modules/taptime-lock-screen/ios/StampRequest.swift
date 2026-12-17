import UIKit

// perform() can precede the React listener. Keep one request in the app process,
// never on disk, and consume it once whether startup or the event gets there first.
@MainActor public enum StampRequest {
  static var onRequest: (() -> Void)?
  private static var pending: String?
  private static var background: NSObjectProtocol?

  public static func post() {
    guard let scheme = Bundle.main.object(forInfoDictionaryKey: "TapTimeLockScreenScheme") as? String else { return }
    pending = "\(scheme)://lock-screen/stempeln"
    if background == nil {
      background = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification,
        object: nil, queue: .main) { _ in
        MainActor.assumeIsolated { _ = take() }
      }
    }
    onRequest?()
  }

  static func take() -> String? {
    defer {
      pending = nil
      if let background { NotificationCenter.default.removeObserver(background) }
      background = nil
    }
    return pending
  }
}
