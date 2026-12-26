import AppKit

// Draw directly at each icon resolution, using a 1024-point grid.
func color(_ rgb: Int) -> NSColor {
    NSColor(srgbRed: CGFloat(rgb >> 16) / 255, green: CGFloat((rgb >> 8) & 255) / 255,
            blue: CGFloat(rgb & 255) / 255, alpha: 1)
}
func box(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ radius: CGFloat,
         _ top: Int, _ bottom: Int? = nil) {
    let path = NSBezierPath(roundedRect: NSRect(x: x, y: y, width: w, height: h),
                            xRadius: radius, yRadius: radius)
    NSGradient(starting: color(top), ending: color(bottom ?? top))!.draw(in: path, angle: -90)
}
func drawIcon(_ pixels: Int) throws -> Data {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
        bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
        colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    let context = NSGraphicsContext(bitmapImageRep: bitmap)!
    NSGraphicsContext.current = context
    let scale = CGFloat(pixels) / 1024
    context.cgContext.scaleBy(x: scale, y: scale)
    box(100, 100, 824, 824, 188, 0x58636c, 0x171b21)
    box(104, 104, 816, 816, 184, 0x38434c, 0x14181d)
    box(212, 252, 600, 358, 86, 0x171e24, 0x090b0f)
    box(212, 284, 600, 340, 86, 0xffffff, 0x929fa9)
    box(218, 386, 588, 225, 78, 0xf3f6f9, 0xc1cbd4)
    box(284, 530, 456, 45, 22, 0x15191f, 0x3c484e)
    let paper = NSBezierPath()
    paper.move(to: NSPoint(x: 332, y: 552))
    for index in 0...14 {
        paper.line(to: NSPoint(x: 332 + CGFloat(index) * 360 / 14, y: index % 2 == 0 ? 807 : 789))
    }
    paper.line(to: NSPoint(x: 692, y: 552))
    paper.close()
    NSGradient(starting: color(0xe4fff4), ending: color(0x85dabb))!.draw(in: paper, angle: -90)
    for (y, width) in [(727, 144), (672, 250), (621, 207)] {
        box(386, CGFloat(y), CGFloat(width), 23, 10, 0x286251)
    }
    box(286, 422, 154, 24, 12, 0x596874)
    box(675, 410, 49, 49, 24.5, 0x284a44)
    box(682, 417, 35, 35, 17.5, 0x94ffca, 0x40dca0)
    NSGraphicsContext.restoreGraphicsState()
    return bitmap.representation(using: .png, properties: [:])!
}

let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let suffix = scale == 2 ? "@2x" : ""
        let name = "icon_\(size)x\(size)\(suffix).png"
        try drawIcon(size * scale).write(to: directory.appendingPathComponent(name))
    }
}
