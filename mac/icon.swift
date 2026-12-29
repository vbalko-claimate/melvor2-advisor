// Vyrobí ikonu z obrázku tábora: icon.swift <camp.svg> <složka.iconset>
import AppKit

let arguments = CommandLine.arguments
guard let scene = NSImage(contentsOfFile: arguments[1]) else { fatalError("Obrázek nejde načíst.") }
for (size, name) in [16, 32, 128, 256, 512].flatMap({ [($0, "\($0)x\($0)"), ($0 * 2, "\($0)x\($0)@2x")] }) {
  let side = CGFloat(size)
  let bitmap = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
    hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
  // Okraj a zaoblení jako u ostatních ikon v Docku.
  let frame = NSRect(x: 0, y: 0, width: side, height: side).insetBy(dx: side * 0.1, dy: side * 0.1)
  NSBezierPath(roundedRect: frame, xRadius: side * 0.18, yRadius: side * 0.18).addClip()
  let width = frame.height * scene.size.width / scene.size.height
  // Stan a oheň jsou kousek vpravo od středu.
  scene.draw(in: NSRect(x: frame.midX - width * 0.5, y: frame.minY, width: width, height: frame.height))
  NSGraphicsContext.restoreGraphicsState()
  let file = URL(fileURLWithPath: arguments[2]).appendingPathComponent("icon_\(name).png")
  try! bitmap.representation(using: .png, properties: [:])!.write(to: file)
}
