import Cocoa

/// Menu bar wrapper. Every action is the `wavesmith` command. This file does not
/// start the server, read .env, or keep a copy of the phone-door rules.
/// The command can take seconds, and a start minutes, so it never runs on the main
/// thread. The menu opens at once, and its first line fills in when the answer is there.
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    let statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    let loginItem = NSMenuItem(title: "Launch at Login", action: #selector(toggleLogin), keyEquivalent: "")
    let statusLine = NSMenuItem(title: "Checking…", action: nil, keyEquivalent: "")

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusLine.isEnabled = false
        let menu = NSMenu()
        menu.delegate = self
        menu.addItem(statusLine)
        menu.addItem(.separator())
        menu.addItem(item("Start", action: #selector(startServer)))
        menu.addItem(item("Stop", action: #selector(stopServer)))
        menu.addItem(item("Open Wavesmith", action: #selector(openApp)))
        menu.addItem(item("Status", action: #selector(showStatus)))
        menu.addItem(.separator())
        loginItem.target = self
        menu.addItem(loginItem)
        menu.addItem(.separator())
        menu.addItem(item("Quit", action: #selector(quit)))
        statusItem.menu = menu
        if let button = statusItem.button {
            if let image = NSImage(systemSymbolName: "music.note", accessibilityDescription: "Wavesmith") {
                image.isTemplate = true
                button.image = image
            } else {
                button.title = "W"
            }
        }
    }

    /// Counts how often the menu was opened. An answer to an earlier opening is not shown.
    var opening = 0

    func menuWillOpen(_ menu: NSMenu) {
        opening += 1
        let asked = opening
        statusLine.title = "Checking…"
        run(["status"]) { result in
            guard asked == self.opening else { return }
            self.statusLine.title = result.text.split(separator: "\n").first.map(String.init) ?? "Wavesmith"
        }
        run(["login", "status"]) { result in
            guard asked == self.opening else { return }
            self.loginItem.state = result.text == "on" ? .on : .off
        }
    }

    @objc func startServer() { runOrExplain(["start"]) }
    @objc func stopServer() { runOrExplain(["stop"]) }
    @objc func openApp() { runOrExplain(["open"]) }
    @objc func showStatus() {
        run(["status"]) { result in
            self.show(result.text.isEmpty ? "No status." : result.text)
        }
    }
    @objc func toggleLogin() {
        run(["login", "status"]) { result in
            self.runOrExplain(["login", result.text == "on" ? "off" : "on"])
        }
    }
    @objc func quit() {
        NSApp.terminate(nil)
    }

    func item(_ title: String, action: Selector) -> NSMenuItem {
        let entry = NSMenuItem(title: title, action: action, keyEquivalent: "")
        entry.target = self
        return entry
    }

    func wavesmithPath() -> String {
        let home = NSHomeDirectory()
        return "\(home)/.local/bin/wavesmith"
    }

    /// The command says why it refused and what to do. Without this, a click would do nothing that can be seen.
    func runOrExplain(_ args: [String]) {
        run(args) { result in
            if result.failed { self.show(result.text.isEmpty ? "That did not work." : result.text) }
        }
    }

    func show(_ text: String) {
        // In the default mode only: it waits until an open menu or an earlier alert is closed.
        RunLoop.main.perform(inModes: [.default]) {
            let alert = NSAlert()
            alert.messageText = "Wavesmith"
            alert.informativeText = text
            // The answer can come after another program was brought to the front.
            NSApp.activate(ignoringOtherApps: true)
            alert.runModal()
        }
    }

    /// Runs the command in the background, and hands over its answer on the main thread, also while the menu is open.
    func run(_ args: [String], then done: @escaping (_ result: (text: String, failed: Bool)) -> Void) {
        let path = wavesmithPath()
        DispatchQueue.global(qos: .userInitiated).async {
            let result = Self.output(of: path, args)
            RunLoop.main.perform(inModes: [.common]) { done(result) }
            CFRunLoopWakeUp(CFRunLoopGetMain())
        }
    }

    static func output(of path: String, _ args: [String]) -> (text: String, failed: Bool) {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = args
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        do {
            try process.run()
        } catch {
            return ("Couldn't run wavesmith.\nFix: run the installer again.", true)
        }
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        let text = String(data: data, encoding: .utf8) ?? ""
        return (text.trimmingCharacters(in: .whitespacesAndNewlines), process.terminationStatus != 0)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
