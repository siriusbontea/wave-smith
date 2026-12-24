// macos/Wavesmith/main.swift — Wavesmith.app: the app in its own window.
//
// A small native shell around the installed copy of Wavesmith. It does three
// things and nothing else:
//
//   1. starts Wavesmith (scripts/start.sh — the music engine and the app),
//      unless it is already running, e.g. from a terminal;
//   2. shows it in a window once it answers, with a plain progress line while
//      it starts;
//   3. stops what it started when you quit.
//
// It contains no copy of the app, the engine or the models: those stay in the
// Wavesmith folder (its location is written into Info.plist when the app is
// built, by scripts/build-mac-app.sh), so `wavesmith update` updates this too.
// Everything stays on this computer — the window only ever loads 127.0.0.1,
// and links to other sites open in your browser instead.

import Cocoa
import WebKit

// MARK: - Where Wavesmith lives

struct Install {
    let home: URL
    let port: Int

    static func find() -> Install? {
        let fm = FileManager.default
        var candidates: [String] = []
        if let fromEnv = ProcessInfo.processInfo.environment["WAVESMITH_HOME"] { candidates.append(fromEnv) }
        if let built = Bundle.main.object(forInfoDictionaryKey: "WavesmithHome") as? String { candidates.append(built) }
        candidates.append(NSHomeDirectory() + "/Wavesmith")
        for path in candidates where fm.isExecutableFile(atPath: path + "/scripts/start.sh") {
            let home = URL(fileURLWithPath: path)
            return Install(home: home, port: readPort(home))
        }
        return nil
    }

    /// PORT from the folder's .env, as scripts/start.sh reads it (default 3000).
    private static func readPort(_ home: URL) -> Int {
        guard let text = try? String(contentsOf: home.appendingPathComponent(".env"), encoding: .utf8) else { return 3000 }
        for line in text.split(separator: "\n") {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            guard trimmed.hasPrefix("PORT=") else { continue }
            let value = trimmed.dropFirst(5).trimmingCharacters(in: CharacterSet(charactersIn: "\"' "))
            if let port = Int(value), port > 0, port < 65536 { return port }
        }
        return 3000
    }

    var baseURL: URL { URL(string: "http://127.0.0.1:\(port)")! }
    var healthURL: URL { baseURL.appendingPathComponent("api/health") }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var statusLabel: NSTextField!
    private var detailLabel: NSTextField!
    private var spinner: NSProgressIndicator!
    private var startingView: NSView!

    private var install: Install?
    private var server: Process?
    private var pollTimer: Timer?
    private var startedAt = Date()
    private var lastLogLine = ""

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        buildWindow()

        guard let install = Install.find() else {
            fail(
                title: "Wavesmith is not installed yet",
                text: "This app opens the copy of Wavesmith in your home folder, and there isn't one.\n\nInstall it by pasting this into Terminal:\n\ncurl -fsSL https://raw.githubusercontent.com/siriusbontea/wave-smith/main/install.sh | bash"
            )
            return
        }
        self.install = install

        // Already running (started from a terminal)? Then just show it.
        checkHealth { [weak self] up in
            guard let self else { return }
            if up {
                self.showApp()
            } else {
                self.startServer()
                self.pollUntilReady()
            }
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationWillTerminate(_ notification: Notification) {
        stopServer()
    }

    // MARK: Starting and stopping Wavesmith

    private func startServer() {
        guard let install else { return }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/bash")
        process.arguments = [install.home.appendingPathComponent("scripts/start.sh").path]
        process.currentDirectoryURL = install.home

        // Apps opened from Finder get a bare PATH; add where Node, pnpm and uv
        // usually live. scripts/env.sh adds Wavesmith's own tools itself.
        var env = ProcessInfo.processInfo.environment
        let extra = ["/opt/homebrew/bin", "/usr/local/bin", NSHomeDirectory() + "/.local/bin"]
        env["PATH"] = (extra + [env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin"]).joined(separator: ":")
        env["WAVESMITH_NO_OPEN"] = "1" // this window is the browser
        process.environment = env

        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            guard let text = String(data: handle.availableData, encoding: .utf8), !text.isEmpty else { return }
            let line = text.split(separator: "\n").last.map(String.init) ?? ""
            DispatchQueue.main.async { self?.lastLogLine = line }
        }
        process.terminationHandler = { [weak self] finished in
            DispatchQueue.main.async {
                guard let self, self.server === finished else { return }
                self.server = nil
                self.pollTimer?.invalidate()
                if !self.isQuitting {
                    self.fail(
                        title: "Wavesmith stopped",
                        text: "It ended unexpectedly. The last thing it said was:\n\n\(self.lastLogLine.isEmpty ? "(nothing)" : self.lastLogLine)\n\nOpening Wavesmith again usually fixes this. If it keeps happening, run “wavesmith” in Terminal to see the full messages."
                    )
                }
            }
        }
        do {
            try process.run()
            server = process
            startedAt = Date()
        } catch {
            fail(title: "Wavesmith could not start", text: error.localizedDescription)
        }
    }

    private var isQuitting = false

    private func stopServer() {
        isQuitting = true
        pollTimer?.invalidate()
        guard let server, server.isRunning else { return }
        // start.sh traps this and shuts down the engine and the app with it.
        server.terminate()
        let deadline = Date().addingTimeInterval(8)
        while server.isRunning && Date() < deadline { usleep(100_000) }
        if server.isRunning { kill(server.processIdentifier, SIGKILL) }
    }

    private func checkHealth(_ done: @escaping (Bool) -> Void) {
        guard let install else { return done(false) }
        var request = URLRequest(url: install.healthURL)
        request.timeoutInterval = 2
        request.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: request) { _, response, _ in
            let ok = (response as? HTTPURLResponse)?.statusCode == 200
            DispatchQueue.main.async { done(ok) }
        }.resume()
    }

    private func pollUntilReady() {
        pollTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] timer in
            guard let self else { return timer.invalidate() }
            let seconds = Int(Date().timeIntervalSince(self.startedAt))
            self.detailLabel.stringValue = seconds < 20
                ? "This takes a few seconds."
                : "Still starting (\(seconds) s). The first start after an install or update takes about a minute."
            self.checkHealth { up in
                if up {
                    timer.invalidate()
                    self.showApp()
                }
            }
        }
    }

    private func showApp() {
        guard let install else { return }
        startingView.isHidden = true
        webView.isHidden = false
        webView.load(URLRequest(url: install.baseURL))
        window.makeFirstResponder(webView)
    }

    private func fail(title: String, text: String) {
        spinner?.stopAnimation(nil)
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        alert.addButton(withTitle: "Quit")
        alert.runModal()
        NSApp.terminate(nil)
    }

    // MARK: Window

    private func buildWindow() {
        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "Wavesmith"
        window.minSize = NSSize(width: 480, height: 480)
        window.center()
        window.setFrameAutosaveName("WavesmithMainWindow")

        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = [] // Space plays without a click first
        config.websiteDataStore = .default() // keeps the Create draft and look between launches
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isHidden = true
        webView.autoresizingMask = [.width, .height]

        statusLabel = NSTextField(labelWithString: "Starting Wavesmith…")
        statusLabel.font = .systemFont(ofSize: 20, weight: .semibold)
        detailLabel = NSTextField(labelWithString: "This takes a few seconds.")
        detailLabel.textColor = .secondaryLabelColor
        spinner = NSProgressIndicator()
        spinner.style = .spinning
        spinner.startAnimation(nil)

        let stack = NSStackView(views: [spinner, statusLabel, detailLabel])
        stack.orientation = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        startingView = NSView()
        startingView.autoresizingMask = [.width, .height]
        startingView.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: startingView.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: startingView.centerYAnchor),
        ])

        let content = NSView(frame: window.contentLayoutRect)
        webView.frame = content.bounds
        startingView.frame = content.bounds
        content.addSubview(webView)
        content.addSubview(startingView)
        window.contentView = content
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    private func buildMenu() {
        let main = NSMenu()

        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About Wavesmith", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide Wavesmith", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: "Quit Wavesmith", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        main.addItem(appItem)

        // Without an Edit menu, ⌘C/⌘V/⌘A do nothing in the app's text boxes.
        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu
        main.addItem(editItem)

        let viewItem = NSMenuItem()
        let viewMenu = NSMenu(title: "View")
        viewMenu.addItem(withTitle: "Reload", action: #selector(reloadPage), keyEquivalent: "r")
        viewMenu.addItem(withTitle: "Back", action: #selector(goBack), keyEquivalent: "[")
        viewMenu.addItem(withTitle: "Forward", action: #selector(goForward), keyEquivalent: "]")
        viewItem.submenu = viewMenu
        main.addItem(viewItem)

        let windowItem = NSMenuItem()
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowItem.submenu = windowMenu
        main.addItem(windowItem)
        NSApp.windowsMenu = windowMenu

        NSApp.mainMenu = main
    }

    @objc private func reloadPage() { webView.reload() }
    @objc private func goBack() { webView.goBack() }
    @objc private func goForward() { webView.goForward() }

    // MARK: Navigation — only this computer loads in the window

    private func isLocal(_ url: URL?) -> Bool {
        guard let url, let install else { return false }
        return url.host == "127.0.0.1" && url.port == install.port
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.shouldPerformDownload {
            decisionHandler(.download)
        } else if isLocal(action.request.url) || action.request.url?.scheme == "about" || action.request.url?.scheme == "blob" {
            decisionHandler(.allow)
        } else {
            // Any other site (a service's rules page, ollama.com…) opens in the browser.
            if let url = action.request.url { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        // Files the page cannot show (WAV, MP3, ZIP, MIDI, the song list) are saved.
        let disposition = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
        if disposition.lowercased().hasPrefix("attachment") || !response.canShowMIMEType {
            decisionHandler(.download)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    /// Links that ask for a new window (target="_blank") open in the browser.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if isLocal(url) { webView.load(action.request) } else { NSWorkspace.shared.open(url) }
        }
        return nil
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.reload()
    }

    /// Self-check hook for scripts: with WAVESMITH_SNAPSHOT=<file.png> set, the
    /// first page that finishes loading is saved as a picture, with its title
    /// logged. Lets a build be verified without anyone looking at the screen.
    private var snapshotTaken = false

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard !snapshotTaken, let path = ProcessInfo.processInfo.environment["WAVESMITH_SNAPSHOT"] else { return }
        snapshotTaken = true
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
            webView.evaluateJavaScript("document.title + ' | ' + document.body.innerText.length + ' characters'") { result, _ in
                NSLog("Wavesmith: page loaded: %@", String(describing: result ?? "?"))
            }
            webView.takeSnapshot(with: nil) { image, error in
                guard let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
                      let png = rep.representation(using: .png, properties: [:]) else {
                    NSLog("Wavesmith: snapshot failed: %@", String(describing: error))
                    return
                }
                try? png.write(to: URL(fileURLWithPath: path))
                NSLog("Wavesmith: snapshot saved")
            }
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        pageFailed(error)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        pageFailed(error)
    }

    /// The page could not be shown: say so in the window and try again shortly
    /// (the usual cause is the app still settling right after it starts).
    private func pageFailed(_ error: Error) {
        let ns = error as NSError
        // A link that turned into a download, or a cancelled load, is not a failure.
        if ns.code == NSURLErrorCancelled || ns.code == 102 { return }
        NSLog("Wavesmith: page failed to load: %@", ns)
        webView.isHidden = true
        startingView.isHidden = false
        statusLabel.stringValue = "Wavesmith is not answering yet"
        detailLabel.stringValue = "\(ns.localizedDescription) Trying again…"
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            guard let self, !self.isQuitting else { return }
            self.checkHealth { up in
                if up { self.showApp() } else { self.pageFailed(error) }
            }
        }
    }

    // MARK: Downloads — into the Downloads folder, never overwriting

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
            ?? URL(fileURLWithPath: NSHomeDirectory() + "/Downloads")
        let name = suggestedFilename.isEmpty ? "Wavesmith download" : suggestedFilename
        let ext = (name as NSString).pathExtension
        let stem = (name as NSString).deletingPathExtension
        var target = folder.appendingPathComponent(name)
        var n = 2
        while FileManager.default.fileExists(atPath: target.path) {
            target = folder.appendingPathComponent(ext.isEmpty ? "\(stem) \(n)" : "\(stem) \(n).\(ext)")
            n += 1
        }
        lastDownload = target
        completionHandler(target)
    }

    private var lastDownload: URL?

    func downloadDidFinish(_ download: WKDownload) {
        // Show the file in Finder, as a browser's Downloads list would.
        if let lastDownload { NSWorkspace.shared.activateFileViewerSelecting([lastDownload]) }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        let alert = NSAlert()
        alert.messageText = "The download did not finish"
        alert.informativeText = error.localizedDescription
        alert.runModal()
    }

    // MARK: Page dialogs — confirm(), alert() and file pickers

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.runModal()
        completionHandler()
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = false
        panel.begin { result in completionHandler(result == .OK ? panel.urls : nil) }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate

// Being told to stop from outside (logout, `kill`, a script) must stop the
// engine and the app too, the same as choosing Quit.
var signalSources: [DispatchSourceSignal] = []
for sig in [SIGTERM, SIGINT, SIGHUP] {
    signal(sig, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: sig, queue: .main)
    source.setEventHandler { NSApp.terminate(nil) }
    source.resume()
    signalSources.append(source)
}
app.setActivationPolicy(.regular)
app.run()
