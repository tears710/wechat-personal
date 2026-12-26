// 生成桌面图标：对话气泡 + 关系节点（中心蓝点＝我，两侧白点＝联系人）。
// 用法：appicon <out.png> [size]
import Foundation
import AppKit

let args = CommandLine.arguments
guard args.count > 1 else { exit(1) }
let out = args[1]
let size = args.count > 2 ? CGFloat(Int(args[2]) ?? 1024) : 1024
let k = size / 64.0   // 设计稿在 64 网格里画

let img = NSImage(size: NSSize(width: size, height: size))
img.lockFocus()
guard let ctx = NSGraphicsContext.current?.cgContext else { exit(2) }

// AppKit 坐标原点在左下，翻转成设计稿的左上原点
ctx.translateBy(x: 0, y: size)
ctx.scaleBy(x: 1, y: -1)

func rgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat) -> CGColor {
    CGColor(red: r / 255, green: g / 255, blue: b / 255, alpha: 1)
}
let ink = rgb(23, 23, 26)
let paper = rgb(255, 255, 255)
let brand = rgb(47, 107, 228)

func rect(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ r: CGFloat) -> CGPath {
    CGPath(roundedRect: CGRect(x: x * k, y: y * k, width: w * k, height: h * k),
           cornerWidth: r * k, cornerHeight: r * k, transform: nil)
}
func dot(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> CGPath {
    CGPath(ellipseIn: CGRect(x: (x - r) * k, y: (y - r) * k, width: r * 2 * k, height: r * 2 * k), transform: nil)
}

// 底：近黑圆角方
ctx.addPath(rect(0, 0, 64, 64, 14))
ctx.setFillColor(ink)
ctx.fillPath()

// 气泡主体 + 左下尾巴
ctx.addPath(rect(10, 13, 44, 32, 11))
ctx.setFillColor(paper)
ctx.fillPath()
let tail = CGMutablePath()
tail.move(to: CGPoint(x: 18 * k, y: 42 * k))
tail.addLine(to: CGPoint(x: 18 * k, y: 53 * k))
tail.addLine(to: CGPoint(x: 30 * k, y: 43 * k))
tail.closeSubpath()
ctx.addPath(tail)
ctx.fillPath()

// 关系连线
ctx.setStrokeColor(ink)
ctx.setLineWidth(2.6 * k)
ctx.setLineCap(.round)
ctx.beginPath()
ctx.move(to: CGPoint(x: 32 * k, y: 31 * k))
ctx.addLine(to: CGPoint(x: 22 * k, y: 26 * k))
ctx.move(to: CGPoint(x: 32 * k, y: 31 * k))
ctx.addLine(to: CGPoint(x: 43 * k, y: 25 * k))
ctx.strokePath()

// 两侧节点（联系人）
ctx.setFillColor(ink)
ctx.addPath(dot(22, 26, 3.6)); ctx.fillPath()
ctx.addPath(dot(43, 25, 3.6)); ctx.fillPath()

// 中心节点（我）
ctx.setFillColor(brand)
ctx.addPath(dot(32, 31, 5.6)); ctx.fillPath()

img.unlockFocus()

guard let tiff = img.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
      let png = rep.representation(using: .png, properties: [:]) else { exit(3) }
try? png.write(to: URL(fileURLWithPath: out))
