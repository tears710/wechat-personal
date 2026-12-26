// 本地 OCR：把截图里的文字行连同像素坐标输出成 JSON。
// 只读本机图片，不联网。用法：ocr <image.png>
import Foundation
import Vision
import AppKit

let args = CommandLine.arguments
guard args.count > 1 else {
    FileHandle.standardError.write("usage: ocr <image>\n".data(using: .utf8)!)
    exit(1)
}
let url = URL(fileURLWithPath: args[1])
guard let img = NSImage(contentsOf: url),
      let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
    FileHandle.standardError.write("cannot read image\n".data(using: .utf8)!)
    exit(2)
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.recognitionLanguages = ["zh-Hans", "en-US"]
request.usesLanguageCorrection = false

let handler = VNImageRequestHandler(cgImage: cg, options: [:])
do { try handler.perform([request]) } catch {
    FileHandle.standardError.write("ocr failed\n".data(using: .utf8)!)
    exit(3)
}

let W = CGFloat(cg.width), H = CGFloat(cg.height)
var rows: [[String: Any]] = []
for obs in (request.results ?? []) {
    guard let cand = obs.topCandidates(1).first else { continue }
    let bb = obs.boundingBox            // 归一化，原点在左下
    rows.append([
        "text": cand.string,
        "x": bb.minX * W,
        "y": (1 - bb.maxY) * H,
        "w": bb.width * W,
        "h": bb.height * H,
        "conf": cand.confidence,
    ])
}
rows.sort { ($0["y"] as! CGFloat) < ($1["y"] as! CGFloat) }
let data = try JSONSerialization.data(withJSONObject: rows, options: [])
FileHandle.standardOutput.write(data)
FileHandle.standardOutput.write("\n".data(using: .utf8)!)
