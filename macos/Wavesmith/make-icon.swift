// macos/Wavesmith/make-icon.swift — draw the app icon at one size.
//
//   swift make-icon.swift <pixels> <out.png>
//
// The same mark as components/brand-mark.tsx (a waveform rising off an
// anvil-flat baseline), drawn with the default Classic look's neutral colours:
// a near-black tile with off-white bars. Re-run scripts/build-mac-app.sh after
// changing it. Proportions follow Apple's icon grid: the tile fills 824 of
// 1024 points, with rounded corners.
import AppKit

let args = CommandLine.arguments
guard args.count == 3, let size = Int(args[1]), size > 0 else {
    FileHandle.standardError.write("usage: make-icon.swift <pixels> <out.png>\n".data(using: .utf8)!)
    exit(2)
}

let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
    hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
)!
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

let s = CGFloat(size)
let tileSide = s * 824 / 1024
let inset = (s - tileSide) / 2
let tile = NSRect(x: inset, y: inset, width: tileSide, height: tileSide)
let tilePath = NSBezierPath(roundedRect: tile, xRadius: tileSide * 0.225, yRadius: tileSide * 0.225)
NSGradient(
    starting: NSColor(calibratedRed: 0.16, green: 0.16, blue: 0.17, alpha: 1),
    ending: NSColor(calibratedRed: 0.04, green: 0.04, blue: 0.05, alpha: 1)
)!.draw(in: tilePath, angle: -90)

// The mark's own 32-unit grid (y grows downward there; flipped here).
let u = tileSide / 32
func bar(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat) {
    let rect = NSRect(x: inset + x * u, y: inset + (32 - y - h) * u, width: w * u, height: h * u)
    NSBezierPath(roundedRect: rect, xRadius: r * u, yRadius: r * u).fill()
}
NSColor(calibratedWhite: 0.96, alpha: 1).setFill()
bar(6, 13, 3, 8, 1.5)
bar(11, 8, 3, 13, 1.5)
bar(16, 11, 3, 10, 1.5)
bar(21, 6, 3, 15, 1.5)
bar(5, 23, 22, 2.5, 1.25)

NSGraphicsContext.current?.flushGraphics()
try rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: args[2]))
