// Okno rádce pro macOS. Server běží uvnitř aplikace, takže nezávisí na terminálu ani na prohlížeči.
import AppKit
import ServiceManagement
import UserNotifications
import WebKit

let address = URL(string: "http://127.0.0.1:4280/")!
let title = "Rádce pro Melvor"
/// Jak často se kontroluje, že server odpovídá.
let checkEvery: TimeInterval = 5
/// Po kolika kontrolách bez odpovědi se vlastní server restartuje. Start sám trvá pár vteřin.
let missLimit = 6

/// WebKit nemá systémová upozornění, proto je stránce nahradí aplikace.
let notificationBridge = """
(() => {
  const ask = (message) => window.webkit.messageHandlers.notify.postMessage(message);
  class AppNotification extends EventTarget {
    static permission = "PERMISSION";
    static async requestPermission() {
      return (AppNotification.permission = await ask({ type: "ask" }));
    }
    constructor(title, options = {}) {
      super();
      window.__notification = this;
      ask({ type: "show", title, body: options.body ?? "", tag: options.tag ?? "" });
    }
  }
  window.Notification = AppNotification;
})();
"""

/// Spouští server a hlídá ho. Když už na portu nějaký rádce běží, použije ho.
final class Server {
  private var process: Process?
  private var timer: Timer?
  private var misses = 0
  private var isStopping = false
  private var wasReady = false
  /// Zavolá se, když server začne odpovídat.
  var onReady: () -> Void = {}

  func start() {
    check()
    timer = Timer.scheduledTimer(withTimeInterval: checkEvery, repeats: true) { [weak self] _ in self?.check() }
  }

  /// Zeptá se na jednoduchou adresu. Jiný program na stejném portu by takhle neodpověděl.
  private func check() {
    ask("api/progress") { [weak self] answer in
      guard let self, !self.isStopping else { return }
      if answer?["ok"] as? Bool == true {
        self.misses = 0
        if !self.wasReady { self.onReady() }
        self.wasReady = true
        return
      }
      self.wasReady = false
      guard let process = self.process, process.isRunning else { return self.launch() }
      self.misses += 1
      if self.misses >= missLimit { process.terminate() }
    }
  }

  func ask(_ path: String, then: @escaping ([String: Any]?) -> Void) {
    var request = URLRequest(url: address.appendingPathComponent(path))
    request.timeoutInterval = 4
    request.cachePolicy = .reloadIgnoringLocalCacheData
    URLSession.shared.dataTask(with: request) { data, _, _ in
      let answer = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
      DispatchQueue.main.async { then(answer) }
    }.resume()
  }

  private func launch() {
    misses = 0
    let resources = Bundle.main.resourceURL!
    let next = Process()
    next.executableURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/node")
    next.arguments = [resources.appendingPathComponent("server/dist/server/main.js").path]
    next.currentDirectoryURL = resources
    let log = logFile()
    next.standardOutput = log
    next.standardError = log
    do {
      try next.run()
      process = next
      // První odpověď přijde brzy, nemusí se čekat na další kontrolu.
      for delay in [0.7, 1.5, 3] {
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in self?.recheck() }
      }
    } catch {
      NSLog("Server se nespustil: \(error.localizedDescription)")
    }
  }

  private func recheck() {
    if !wasReady && process?.isRunning == true { check() }
  }

  /// Záznam se s každým startem aplikace začíná znovu, aby nerostl.
  private lazy var log: FileHandle = {
    let file = FileManager.default.homeDirectoryForCurrentUser
      .appendingPathComponent("Library/Logs/melvor2-advisor.log")
    FileManager.default.createFile(atPath: file.path, contents: nil)
    return (try? FileHandle(forWritingTo: file)) ?? .nullDevice
  }()
  private func logFile() -> FileHandle { log }

  /// Ukončí jen server, který aplikace sama spustila.
  func stop() {
    isStopping = true
    timer?.invalidate()
    guard let process, process.isRunning else { return }
    process.terminate()
    let end = Date().addingTimeInterval(3)
    while process.isRunning && Date() < end { usleep(50_000) }
    if process.isRunning { kill(process.processIdentifier, SIGKILL) }
  }
}

final class App: NSObject, NSApplicationDelegate, NSMenuItemValidation, WKNavigationDelegate,
  WKUIDelegate, WKScriptMessageHandlerWithReply, UNUserNotificationCenterDelegate
{
  private let server = Server()
  private var window: NSWindow!
  private var web: WKWebView!
  private var activity: NSObjectProtocol?

  func applicationDidFinishLaunching(_: Notification) {
    // Bez toho by systém aplikaci na pozadí uspal a server by nikdo nehlídal.
    activity = ProcessInfo.processInfo.beginActivity(
      options: .userInitiatedAllowingIdleSystemSleep, reason: "Hlídá server rádce")
    let center = UNUserNotificationCenter.current()
    center.delegate = self
    center.getNotificationSettings { settings in
      let permission = Self.name(of: settings.authorizationStatus)
      DispatchQueue.main.async { self.openWindow(permission) }
    }
    NSApp.mainMenu = menu()
  }

  private func openWindow(_ permission: String) {
    let configuration = WKWebViewConfiguration()
    let script = notificationBridge.replacingOccurrences(of: "PERMISSION", with: permission)
    configuration.userContentController.addUserScript(
      WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "notify")
    web = WKWebView(frame: .zero, configuration: configuration)
    web.navigationDelegate = self
    web.uiDelegate = self
    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1240, height: 860),
      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = title
    window.contentView = web
    window.contentMinSize = NSSize(width: 380, height: 480)
    window.isReleasedWhenClosed = false
    window.center()
    window.setFrameAutosaveName("main")
    web.loadHTMLString(
      "<meta name=color-scheme content='light dark'><body style='font:17px system-ui;display:grid;place-items:center;height:90vh'>Spouštím rádce…",
      baseURL: nil)
    show()
    server.onReady = { [weak self] in self?.load() }
    server.start()
  }

  /// Po výpadku serveru se rozdělaná stránka sama vzpamatuje, načítá se proto jen poprvé.
  private func load() {
    if web.url?.host != address.host { web.load(URLRequest(url: address)) }
  }

  private func show() {
    window?.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  // MARK: Životní cyklus

  func applicationShouldHandleReopen(_: NSApplication, hasVisibleWindows: Bool) -> Bool {
    if !hasVisibleWindows { show() }
    return true
  }

  /// Zavřené okno server neukončí, automatika ho potřebuje.
  func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { false }

  func applicationShouldTerminate(_: NSApplication) -> NSApplication.TerminateReply {
    server.ask("api/automation") { [weak self] answer in
      let run = (answer?["data"] as? [String: Any])?["run"] as? [String: Any]
      let mayQuit = run == nil || self?.confirmQuit() == true
      NSApp.reply(toApplicationShouldTerminate: mayQuit)
    }
    return .terminateLater
  }

  private func confirmQuit() -> Bool {
    let alert = NSAlert()
    alert.messageText = "Automatika ještě hlídá hru"
    alert.informativeText =
      "Bez rádce nepustí další krok. Když jen zavřeš okno, poběží rádce dál."
    alert.addButton(withTitle: "Nechat běžet")
    alert.addButton(withTitle: "Přesto ukončit")
    NSApp.activate(ignoringOtherApps: true)
    return alert.runModal() == .alertSecondButtonReturn
  }

  func applicationWillTerminate(_: Notification) { server.stop() }

  // MARK: Stránka

  func webView(
    _: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = action.request.url, let host = url.host, host != address.host else {
      return decisionHandler(.allow)
    }
    // Cizí stránky patří do prohlížeče.
    if ["http", "https"].contains(url.scheme) { NSWorkspace.shared.open(url) }
    decisionHandler(.cancel)
  }

  func webView(_: WKWebView, didFailProvisionalNavigation _: WKNavigation!, withError _: Error) {
    DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.web.load(URLRequest(url: address)) }
  }

  func webViewWebContentProcessDidTerminate(_: WKWebView) { web.reload() }

  // MARK: Upozornění

  private static func name(of status: UNAuthorizationStatus) -> String {
    switch status {
    case .authorized, .provisional: return "granted"
    case .denied: return "denied"
    default: return "default"
    }
  }

  func userContentController(
    _: WKUserContentController, didReceive message: WKScriptMessage,
    replyHandler: @escaping (Any?, String?) -> Void
  ) {
    let center = UNUserNotificationCenter.current()
    guard message.frameInfo.securityOrigin.host == address.host,
      let body = message.body as? [String: String]
    else { return replyHandler(nil, "Neznámý požadavek.") }
    if body["type"] == "ask" {
      center.requestAuthorization(options: [.alert, .sound]) { isGranted, _ in
        DispatchQueue.main.async { replyHandler(isGranted ? "granted" : "denied", nil) }
      }
      return
    }
    let content = UNMutableNotificationContent()
    content.title = body["title"] ?? title
    content.body = body["body"] ?? ""
    center.add(UNNotificationRequest(identifier: body["tag"] ?? "", content: content, trigger: nil))
    replyHandler(nil, nil)
  }

  func userNotificationCenter(
    _: UNUserNotificationCenter, willPresent _: UNNotification,
    withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void
  ) { done([.banner, .list]) }

  func userNotificationCenter(
    _: UNUserNotificationCenter, didReceive _: UNNotificationResponse,
    withCompletionHandler done: @escaping () -> Void
  ) {
    DispatchQueue.main.async {
      self.show()
      self.web?.evaluateJavaScript("window.__notification?.onclick?.()")
      done()
    }
  }

  // MARK: Nabídka

  @objc private func reload() { web.load(URLRequest(url: web.url?.host == address.host ? web.url! : address)) }
  @objc private func showWindow() { show() }

  @objc private func toggleLogin() {
    let service = SMAppService.mainApp
    do {
      if service.status == .enabled { try service.unregister() } else { try service.register() }
    } catch {
      NSAlert(error: error).runModal()
    }
  }

  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    if item.action == #selector(toggleLogin) {
      item.state = SMAppService.mainApp.status == .enabled ? .on : .off
    }
    return true
  }

  private func menu() -> NSMenu {
    let bar = NSMenu()
    func add(_ name: String, _ items: [NSMenuItem]) {
      let menu = NSMenu(title: name)
      items.forEach(menu.addItem)
      let item = NSMenuItem(title: name, action: nil, keyEquivalent: "")
      item.submenu = menu
      bar.addItem(item)
    }
    func item(_ name: String, _ action: Selector, _ key: String = "") -> NSMenuItem {
      NSMenuItem(title: name, action: action, keyEquivalent: key)
    }
    let others = item("Skrýt ostatní", #selector(NSApplication.hideOtherApplications(_:)), "h")
    others.keyEquivalentModifierMask = [.command, .option]
    let redo = item("Znovu", Selector(("redo:")), "z")
    redo.keyEquivalentModifierMask = [.command, .shift]
    add(title, [
      item("O aplikaci", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(),
      item("Spouštět po přihlášení", #selector(toggleLogin)), .separator(),
      item("Skrýt", #selector(NSApplication.hide(_:)), "h"), others, .separator(),
      item("Ukončit", #selector(NSApplication.terminate(_:)), "q"),
    ])
    add("Úpravy", [
      item("Zpět", Selector(("undo:")), "z"), redo, .separator(),
      item("Vyjmout", #selector(NSText.cut(_:)), "x"),
      item("Kopírovat", #selector(NSText.copy(_:)), "c"),
      item("Vložit", #selector(NSText.paste(_:)), "v"),
      item("Vybrat vše", #selector(NSText.selectAll(_:)), "a"),
    ])
    add("Okno", [
      item("Obnovit stránku", #selector(reload), "r"),
      item("Ukázat rádce", #selector(showWindow), "1"), .separator(),
      item("Minimalizovat", #selector(NSWindow.performMiniaturize(_:)), "m"),
      item("Zavřít okno", #selector(NSWindow.performClose(_:)), "w"),
    ])
    return bar
  }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
