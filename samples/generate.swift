// Optional. Run with "swift samples/generate.swift" to rebuild the two ESC/POS jobs.
import Foundation
import CoreGraphics
import CoreText

let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
func save(_ job: Data, name: String, id: String) throws {
    var stream = Data([0x1b, 0x40]) // Initialize
    stream += job
    stream += Data([0x1d, 0x56, 0x42, 0]) // One cut
    stream += Data([0x1d, 0x28, 0x48, 6, 0, 0x30, 0]) // Request job ID echo
    stream += Data(id.utf8)
    try stream.write(to: folder.appendingPathComponent(name + ".bin"))
}

// Plain text, emphasis, character size and alignment on a 48-column roll.
var receipt = Data([0x10, 4, 1]) // Printer status
func line(_ text: String) { receipt += Data((text + "\n").utf8) }
func row(_ left: String, _ right: String) {
    line(left.padding(toLength: 48 - right.count, withPad: " ", startingAt: 0) + right)
}
let rule = String(repeating: "-", count: 48)
receipt += Data([0x1b, 0x61, 1, 0x1b, 0x45, 1, 0x1d, 0x21, 0x11])
line("NORTH PIER BAKERY")
receipt += Data([0x1d, 0x21, 0, 0x1b, 0x45, 0])
line("SAMPLE RECEIPT")
line("")
receipt += Data([0x1b, 0x61, 0])
row("ORDER 027", "TAKEAWAY")
line(rule)
row("1  Sourdough loaf", "12.00")
row("2  Olive roll @ 4.00", "8.00")
line(rule)
receipt += Data([0x1b, 0x45, 1])
row("TOTAL", "RM 20.00")
receipt += Data([0x1b, 0x45, 0, 0x1b, 0x61, 1])
line("")
line("Printer test only")
line("")
try save(receipt, name: "receipt", id: "1001")

// A 416-dot monochrome raster fits inside a 420-dot printable area.
let width = 416, height = 232
let canvas = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                       bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(),
                       bitmapInfo: CGImageAlphaInfo.none.rawValue)!
func box(_ x: Int, _ y: Int, _ w: Int, _ h: Int, white: Bool = false) {
    canvas.setFillColor(gray: white ? 1 : 0, alpha: 1)
    canvas.fill(CGRect(x: x, y: height - y - h, width: w, height: h))
}
func text(_ label: String, _ x: Int, _ baseline: Int, _ size: CGFloat,
          font: String = "HelveticaNeue-Bold", white: Bool = false) {
    let attrs = [kCTFontAttributeName: CTFontCreateWithName(font as CFString, size, nil),
                 kCTForegroundColorAttributeName: CGColor(gray: white ? 1 : 0, alpha: 1)] as CFDictionary
    let str = CFAttributedStringCreate(nil, label as CFString, attrs)!
    canvas.textPosition = CGPoint(x: x, y: height - baseline)
    CTLineDraw(CTLineCreateWithAttributedString(str), canvas)
}
box(0, 0, width, height, white: true)
box(8, 8, 400, 52)
text("NORTH PIER BAKERY", 20, 41, 21, white: true)
text("#027", 317, 44, 28, white: true)
text("Olive roll", 16, 122, 52)
text("x 2", 328, 119, 38)
text("Pack together", 18, 157, 23, font: "HelveticaNeue-Medium")
box(10, 178, 396, 3)
text("TAKEAWAY", 17, 213, 21)
text("TEST LABEL", 269, 213, 20, font: "Menlo-Bold")

let pixels = canvas.data!.assumingMemoryBound(to: UInt8.self)
var image = Data(repeating: 0, count: width * height / 8)
for i in 0..<(width * height) where pixels[i] < 140 { image[i / 8] |= 0x80 >> (i % 8) }
func le(_ n: Int) -> [UInt8] { [UInt8(n & 255), UInt8(n >> 8)] }
var label = Data([0x10, 0x14, 0x14, 0, 0, 1, 8]) // LFC status
label += Data([0x1d, 0x38, 0x4c] + le(image.count + 10) + [0, 0]) // Store raster
label += Data([0x30, 0x70, 0x30, 1, 1, 0x31] + le(width) + le(height))
label += image
label += Data([0x1d, 0x28, 0x4c, 2, 0, 0x30, 0x32]) // Print stored raster
try save(label, name: "label", id: "1002")
