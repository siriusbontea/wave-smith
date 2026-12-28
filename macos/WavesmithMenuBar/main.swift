import Cocoa

/// Menu bar wrapper. Every action is the `wavesmith` command. This file does not
/// start the server, read .env, or keep a copy of the phone-door rules.
/// The command can take seconds, and a start minutes, so it never runs on the main
/// thread. The menu opens at once, and its first line fills in when the answer is there.
final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate, NSMenuItemValidation {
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
        menu.addItem(item("Check for Updates…", action: #selector(checkForUpdates)))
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
        statusLine.title = updating ? "Updating Wavesmith…" : "Checking…"
        if !updating {
            run(["status"]) { result in
                guard asked == self.opening, !self.updating else { return }
                self.statusLine.title = result.text.split(separator: "\n").first.map(String.init) ?? "Wavesmith"
            }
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

    // MARK: Updates

    /// Asking for a newer version, or the question about it is open.
    var asking = false
    /// `wavesmith update` is running. That takes minutes.
    var updating = false

    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        menuItem.action == #selector(checkForUpdates) ? !asking && !updating : true
    }

    /// What `wavesmith update` prints with `--json`, on its last line. `menu` is what it means, in words for
    /// this menu (cli/update-names.ts), so nothing here reads the lines that are for Terminal.
    struct UpdateAnswer: Decodable {
        let status: String
        let menu: String

        static func last(in text: String) -> UpdateAnswer? {
            guard let line = text.split(separator: "\n").last(where: { $0.hasPrefix("{") }) else { return nil }
            return try? JSONDecoder().decode(UpdateAnswer.self, from: Data(line.utf8))
        }
    }

    @objc func checkForUpdates() {
        asking = true
        run(["update", "--check", "--json"]) { result in
            guard let answer = UpdateAnswer.last(in: result.text) else {
                self.asking = false
                self.show(result.text.isEmpty ? "That did not work." : result.text)
                return
            }
            guard answer.status == "newer" || answer.status == "unfinished" else {
                self.asking = false
                self.show(answer.menu)
                return
            }
            self.ask("\(answer.menu)\nWavesmith stops for a few minutes, and starts again if it was running. Your songs and settings stay.",
                     yes: "Update", no: "Later") { update in
                self.asking = false
                if update { self.updateNow() }
            }
        }
    }

    /// In the background like every command (`run`), so the menu can be used meanwhile.
    func updateNow() {
        updating = true
        statusLine.title = "Updating Wavesmith…"
        let before = Self.ownProgram()
        run(["update", "--no-open", "--json"]) { result in
            self.updating = false
            // Without that line the command could not begin, and its few words say why. Or it was ended.
            let outcome = UpdateAnswer.last(in: result.text)?.menu
                ?? (result.text.contains("\n$ ") ? "The update ended before it was done. Your songs are safe. Choose Start in this menu: that finishes it, or puts the version from before back." : result.text)
            let rebuilt = Self.ownProgram() != before
            self.show(outcome.isEmpty ? "The update ended without saying how. Choose Status in this menu to see how Wavesmith is." : outcome) {
                if rebuilt { self.openNewOne() }
            }
        }
    }

    /// Which file is at this app's place. A build puts another one there, and this process goes on with the old one.
    static func ownProgram() -> UInt64? {
        guard let path = Bundle.main.executablePath else { return nil }
        return (try? FileManager.default.attributesOfItem(atPath: path)[.systemFileNumber]) as? UInt64
    }

    /// Opens the program that was built, beside this one, and ends this one when that worked.
    func openNewOne() {
        let how = NSWorkspace.OpenConfiguration()
        how.createsNewApplicationInstance = true
        how.activates = false
        NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: how) { _, error in
            DispatchQueue.main.async {
                if error == nil {
                    NSApp.terminate(nil)
                } else {
                    self.show("This menu is still the old one. Choose Quit, then open Wavesmith again.")
                }
            }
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

    func show(_ text: String, then closed: @escaping () -> Void = {}) {
        alert(text, buttons: ["OK"]) { _ in closed() }
    }

    func ask(_ text: String, yes: String, no: String, then answer: @escaping (Bool) -> Void) {
        alert(text, buttons: [yes, no]) { answer($0 == .alertFirstButtonReturn) }
    }

    func alert(_ text: String, buttons: [String], then done: @escaping (NSApplication.ModalResponse) -> Void) {
        // In the default mode only: it waits until an open menu or an earlier alert is closed.
        RunLoop.main.perform(inModes: [.default]) {
            let alert = NSAlert()
            alert.messageText = "Wavesmith"
            alert.informativeText = text
            for title in buttons { alert.addButton(withTitle: title) }
            // The answer can come after another program was brought to the front.
            NSApp.activate(ignoringOtherApps: true)
            done(alert.runModal())
        }
        CFRunLoopWakeUp(CFRunLoopGetMain())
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
        // The command then names the items of this menu in place of what there is to type (cli/menu-words.ts).
        process.environment = ProcessInfo.processInfo.environment.merging(["WAVESMITH_FROM_MENU": "1"]) { $1 }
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
