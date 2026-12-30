import Foundation
import AVFoundation
import CoreText
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
import Vision
import CoreML

// This helper receives only a mode and a private working directory. No URL,
// path, arbitrary caption, shell command or destination is accepted on input.
private enum Invalid: Error { case media }
private let rejected = Invalid.media
private let maxFrame = 96 * 1024
private let maxEdge = 640
private let stickerTitles = [
    "yay": "好耶！", "smug": "就这嘛", "shy": "才没有", "oops": "我错啦", "hug": "抱一下", "sleep": "困了喔",
    "suspects": "全员凶手", "clue": "找到线索", "challenge": "接招！", "bounce": "反弹！",
    "reversal": "被反杀", "faint": "装死中", "revive": "满血复活", "rematch": "再来一局",
    "pudding": "布丁护体", "melon": "吃瓜中", "laugh": "绷不住了", "puzzled": "啊？"
]

private struct Frames: Codable {
    var frames: [String]
    var seconds: [Double]
    var recognized: Int?
    var crop: String?
}

private func bitmap(_ width: Int, _ height: Int) throws -> CGContext {
    guard let space = CGColorSpace(name: CGColorSpace.sRGB),
          let ctx = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
            bytesPerRow: width * 4, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
          else { throw rejected }
    return ctx
}

private func encoded(_ image: CGImage, _ type: UTType, _ properties: [CFString: Any] = [:]) throws -> Data {
    let data = NSMutableData()
    guard let dest = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil) else { throw rejected }
    CGImageDestinationAddImage(dest, image, properties as CFDictionary)
    guard CGImageDestinationFinalize(dest), data.length > 0 else { throw rejected }
    return data as Data
}

// Always rasterize into a new context, stripping location, timestamps, source
// profiles and original metadata. Flatten transparency before JPEG encoding.
private func frame(_ source: CGImage) throws -> String {
    guard max(source.width, source.height) <= maxEdge else { throw rejected }
    let ctx = try bitmap(source.width, source.height)
    let rect = CGRect(x: 0, y: 0, width: source.width, height: source.height)
    ctx.setFillColor(CGColor(gray: 1, alpha: 1))
    ctx.fill(rect)
    ctx.draw(source, in: rect)
    guard let raster = ctx.makeImage() else { throw rejected }
    for quality in [0.78, 0.60, 0.40, 0.24] {
        let data = try encoded(raster, .jpeg, [kCGImageDestinationLossyCompressionQuality: quality])
        if data.count <= maxFrame { return data.base64EncodedString() }
    }
    throw rejected
}

// Coordinates in the already oriented bitmap, with the origin at top left.
// Only an enum crosses the sandbox boundary. Recognized text never does.
private let regions: [String: CGPoint] = [
    "左上": .zero, "上方": .init(x: 0.5, y: 0), "右上": .init(x: 1, y: 0),
    "左边": .init(x: 0, y: 0.5), "中间": .init(x: 0.5, y: 0.5), "右边": .init(x: 1, y: 0.5),
    "左下": .init(x: 0, y: 1), "下方": .init(x: 0.5, y: 1), "右下": .init(x: 1, y: 1)
]

private func textAreas(_ image: CGImage) -> [CGRect] {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = false
    do {
        for (stage, devices) in try request.supportedComputeStageDevices {
            guard let cpu = devices.first(where: { if case .cpu = $0 { return true }; return false }) else { continue }
            request.setComputeDevice(cpu, for: stage)
        }
        try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        return (request.results ?? []).prefix(256).compactMap {
            guard let match = $0.topCandidates(1).first, match.confidence > 0,
                  !match.string.isEmpty else { return nil }
            let box = $0.boundingBox
            return CGRect(x: box.minX, y: 1 - box.maxY, width: box.width, height: box.height)
        }
    } catch { return [] }
}

private func photo(_ url: URL, focus: String? = nil) throws -> Frames {
    let raw = try Data(contentsOf: url)
    let allowed: [UTType] = [.jpeg, .png, .gif, .webP]
    guard raw.count <= 6 * 1024 * 1024,
          let source = CGImageSourceCreateWithData(raw as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
          let type = CGImageSourceGetType(source), allowed.contains(where: { $0.identifier == type as String }),
          let props = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
          let w = props[kCGImagePropertyPixelWidth] as? Int, (1...12000).contains(w),
          let h = props[kCGImagePropertyPixelHeight] as? Int, (1...12000).contains(h),
          w * h <= 32_000_000 else { throw rejected }
    var options: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: maxEdge,
        kCGImageSourceShouldCacheImmediately: true
    ]
    guard let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { throw rejected }
    var result = try Frames(frames: [frame(thumb)], seconds: [0])
    guard let focus, max(w,h) > maxEdge,
          focus != "auto" || type as String == UTType.png.identifier || max(w,h) > min(w,h) * 2
          else { return result }
    // Keep a bounded working raster for Vision, independent of input size.
    options[kCGImageSourceThumbnailMaxPixelSize] = 1600
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return result }
    let areas = textAreas(image)
    result.recognized = areas.count
    let width = CGFloat(image.width), height = CGFloat(image.height)
    let dx = min(CGFloat(maxEdge), width), dy = min(CGFloat(maxEdge), height)
    let origin: CGPoint
    let label: String
    if let point = regions[focus] {
        origin = CGPoint(x: point.x * (width - dx), y: point.y * (height - dy))
        label = focus
    } else {
        // Pick the densest cluster of lines likely to be lost at thumbnail scale.
        let small = areas.filter { $0.height * CGFloat(thumb.height) < 20 }
        guard !small.isEmpty else { return result }
        let candidates = small.map { box -> (CGPoint, Int) in
            let x = min(max(0, box.midX * width - dx/2), width - dx)
            let y = min(max(0, box.midY * height - dy/2), height - dy)
            let rect = CGRect(x:x/width,y:y/height,width:dx/width,height:dy/height)
            return (CGPoint(x:x,y:y),small.filter { rect.contains(CGPoint(x:$0.midX,y:$0.midY)) }.count)
        }
        guard let best = candidates.max(by: { $0.1 < $1.1 }) else { return result }
        origin = best.0
        label = "小字"
    }
    let bounds = CGRect(x:floor(origin.x),y:floor(origin.y),width:dx,height:dy)
    if let detail = image.cropping(to:bounds), let jpeg = try? frame(detail) {
        result.frames.append(jpeg)
        result.seconds.append(0)
        result.crop = label
    }
    return result
}

private func clip(_ url: URL) async throws -> Frames {
    // No playlists, aliases or external tracks. Preflight the source dimensions
    // and duration before asking the video decoder to produce a single frame.
    let asset = AVURLAsset(url: url, options: [
        AVURLAssetReferenceRestrictionsKey: AVAssetReferenceRestrictions.forbidAll.rawValue,
        AVURLAssetAllowsCellularAccessKey: false
    ])
    let duration = try await asset.load(.duration).seconds
    guard duration.isFinite, duration > 0, duration <= 60 else { throw rejected }
    let tracks = try await asset.loadTracks(withMediaType: .video)
    guard tracks.count == 1, let track = tracks.first else { throw rejected }
    let size = try await track.load(.naturalSize)
    guard (1...4096).contains(size.width), (1...4096).contains(size.height),
          size.width * size.height <= 8_850_000 else { throw rejected }
    let desc = try await track.load(.formatDescriptions)
    guard desc.count == 1, let codec = desc.first,
          [kCMVideoCodecType_H264, kCMVideoCodecType_HEVC].contains(CMFormatDescriptionGetMediaSubType(codec))
          else { throw rejected }
    let coded = CMVideoFormatDescriptionGetDimensions(codec)
    guard (1...4096).contains(coded.width), (1...4096).contains(coded.height),
          Int64(coded.width) * Int64(coded.height) <= 8_850_000 else { throw rejected }
    let gen = AVAssetImageGenerator(asset: asset)
    gen.maximumSize = CGSize(width: maxEdge, height: maxEdge)
    gen.appliesPreferredTrackTransform = true
    gen.requestedTimeToleranceBefore = CMTime(seconds: 0.09, preferredTimescale: 600)
    gen.requestedTimeToleranceAfter = gen.requestedTimeToleranceBefore
    var images = [String](), times = [Double]()
    // Include quick setups and last-second punchlines even on a 60 s clip.
    // Preserve the same three-frame budget and expose actual decode times.
    let inset = min(0.2,duration * 0.1)
    for seconds in duration < 0.5 ? [0.0] : [inset,duration / 2,duration - inset] {
        let target = CMTime(seconds: seconds, preferredTimescale: 600)
        guard let sample = try? await gen.image(at: target) else { continue }
        let actual = sample.actualTime.seconds
        guard actual.isFinite, actual >= 0, actual <= duration else { continue }
        let stamp = (actual * 1000).rounded() / 1000
        guard stamp > (times.last ?? -1) else { continue }
        let jpeg = try frame(sample.image)
        times.append(stamp)
        images.append(jpeg)
    }
    guard !images.isEmpty else { throw rejected }
    return Frames(frames: images, seconds: times)
}

// The faces are drawn entirely from local vector primitives and a fixed
// caption catalog. A model can select a face, never supply pixels or text.
private func sticker(_ key: String) throws -> Data {
    guard let title = stickerTitles[key] else { throw rejected }
    let ctx = try bitmap(384, 384)
    ctx.translateBy(x: 0, y: 384)
    ctx.scaleBy(x: 1, y: -1)
    ctx.setLineJoin(.round)
    ctx.setLineCap(.round)
    func color(_ hex: UInt32) -> CGColor {
        CGColor(red: CGFloat(hex >> 16) / 255, green: CGFloat(hex >> 8 & 255) / 255,
                blue: CGFloat(hex & 255) / 255, alpha: 1)
    }
    let ink = color(0x29254e), white = color(0xffffff), aqua = color(0x63e5e0), pink = color(0xff9eaf)
    let peach = color(0xffe0de), blue = color(0x7ba5fc), lilac = color(0xe9e5ff)
    func oval(_ x: CGFloat, _ y: CGFloat, _ a: CGFloat, _ b: CGFloat, _ fill: CGColor, _ edge: CGFloat = 0) {
        let r = CGRect(x: x-a, y: y-b, width: 2*a, height: 2*b)
        ctx.setFillColor(fill)
        ctx.fillEllipse(in: r)
        if edge > 0 {
            ctx.setStrokeColor(ink)
            ctx.setLineWidth(edge)
            ctx.strokeEllipse(in: r)
        }
    }
    func arc(_ x: CGFloat, _ y: CGFloat, _ u: CGFloat, _ v: CGFloat, _ x2: CGFloat, _ y2: CGFloat,
             _ width: CGFloat, _ line: CGColor = ink) {
        ctx.beginPath()
        ctx.move(to: CGPoint(x: x, y: y))
        ctx.addQuadCurve(to: CGPoint(x: x2, y: y2), control: CGPoint(x: u, y: v))
        ctx.setStrokeColor(line)
        ctx.setLineWidth(width)
        ctx.strokePath()
    }
    let yellow = color(0xffda58), orange = color(0xff9352), mint = color(0xcff8f3)
    func shape(_ points: [(CGFloat,CGFloat)], _ fill: CGColor, _ edge: CGFloat = 5) {
        ctx.beginPath()
        for (i, point) in points.enumerated() {
            let p = CGPoint(x: point.0, y: point.1)
            if i == 0 { ctx.move(to: p) } else { ctx.addLine(to: p) }
        }
        ctx.closePath()
        ctx.setFillColor(fill)
        ctx.setStrokeColor(ink)
        ctx.setLineWidth(edge)
        ctx.drawPath(using: .fillStroke)
    }
    func sparkle(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat, _ fill: CGColor = yellow) {
        let a = r * 0.32
        shape([(x,y-r),(x+a,y-a),(x+r,y),(x+a,y+a),(x,y+r),(x-a,y+a),(x-r,y),(x-a,y-a)],fill,4)
    }
    func paw(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat = 28) {
        oval(x,y,r,r,white,7)
        oval(x,y+5,r*0.4,r*0.32,pink)
    }

    // Keep the halo and horns recognisable as the head turns. Props and
    // lettering outside this transform stay upright even in the pratfall.
    let bg: CGColor
    switch key {
    case "shy", "hug", "laugh", "revive": bg = peach
    case "sleep", "oops", "faint", "bounce": bg = lilac
    case "suspects", "challenge", "pudding", "rematch": bg = color(0xffedaa)
    case "reversal", "clue", "puzzled": bg = color(0xc7dcff)
    default: bg = mint
    }
    oval(192,190,169,169,white)
    oval(192,190,160,160,bg)
    ctx.saveGState()
    let tilt: CGFloat
    switch key {
    case "faint": tilt = -.pi/2
    case "laugh": tilt = -0.16
    case "puzzled": tilt = 0.23
    case "reversal": tilt = -0.27
    default: tilt = 0
    }
    ctx.translateBy(x:192,y:168)
    ctx.rotate(by:tilt)
    ctx.translateBy(x:-192,y:-168)
    for x: CGFloat in [74,310] {
        let mirror: CGFloat = x < 192 ? 1 : -1
        arc(x+mirror*53, 156, x-35*mirror, 108, x+mirror*3, 61, 27)
        arc(x+mirror*53, 155, x-35*mirror, 108, x+mirror*3, 61, 12, color(0x72709c))
        oval(x+mirror*8,225,39,52,aqua,7)
    }
    oval(192,178,126,114,white,8)
    oval(192,195,109,94,color(0xfff5ed),7)
    for x: CGFloat in [100,284] {
        arc(x,182,x,139,182,94,25,white)
        arc(x,180,x,139,186,94,6,aqua)
    }
    arc(211,77,172,74,171,139,20,white)
    arc(207,81,174,79,171,139,5,ink)
    ctx.setLineWidth(9)
    ctx.setStrokeColor(ink)
    let halo = CGRect(x: 115,y: 20,width: 154,height: 35)
    ctx.strokeEllipse(in: halo)
    ctx.setStrokeColor(aqua)
    ctx.setLineWidth(5)
    ctx.strokeEllipse(in: halo)
    for x: CGFloat in [146,238] {
        let flip: CGFloat = x < 192 ? 1 : -1
        oval(x-18*flip,224,key == "shy" ? 30 : 18,key == "shy" ? 15 : 9,pink)
        switch key {
        case "sleep", "shy": arc(x-16,192,x,207,x+16,192,9)
        case "yay", "hug", "revive": arc(x-16,196,x,169,x+16,196,9)
        case "smug": arc(x-16*flip,180,x,193,x+16*flip,190,10)
        case "reversal":
            arc(x-15,176,x,191,x+15,206,9)
            arc(x-15,206,x,191,x+15,176,9)
        case "faint":
            arc(x-17,194,x,194,x+17,194,8)
            arc(x-10,184,x,182,x+10,184,4)
        case "suspects", "rematch", "bounce":
            arc(x-20*flip,159,x,165,x+13*flip,172,7)
            if key != "suspects" && flip < 0 {
                arc(x-17,193,x,175,x+17,195,9)
            } else {
                oval(x,192,12,16,ink)
                oval(x+3,187,4,5,white)
            }
        case "challenge", "pudding":
            oval(x,191,22,25,ink)
            sparkle(x,191,18,key == "challenge" ? yellow : aqua)
        case "laugh":
            arc(x-16*flip,176,x,183,x+16*flip,191,8)
            arc(x-16*flip,202,x,197,x+16*flip,191,8)
            oval(x-34*flip,206,12,9,blue,4)
            oval(x-52*flip,218,6,6,blue)
        case "melon", "clue":
            let radius: CGFloat = key == "clue" && flip < 0 ? 29 : 20
            oval(x,192,radius,radius,white,6)
            oval(x+5,194,10,13,ink)
            oval(x+9,188,4,4,white)
        case "puzzled":
            let offset: CGFloat = flip < 0 ? -12 : 0
            arc(x-16,167+offset,x,154+offset,x+16,162+offset,5)
            oval(x,194+offset,9,13,ink)
        default:
            oval(x,188,13,20,ink)
            oval(x+3,181,5,6,white)
            oval(x+6,210,7,12,blue)
        }
    }
    switch key {
    case "yay", "hug", "challenge", "revive", "rematch": oval(192,226,19,18,pink,7)
    case "smug", "suspects", "bounce": arc(173,225,196,243,219,216,8)
    case "sleep", "puzzled": oval(192,226,9,7,ink)
    case "oops": arc(175,231,192,211,209,231,7)
    case "clue": arc(164,225,177,232,192,225,6)
    case "faint":
        oval(192,236,10,13,pink,5)
        arc(175,226,192,224,209,226,6)
    case "reversal": oval(192,234,18,21,ink)
    case "laugh":
        oval(192,233,30,24,ink)
        oval(192,243,19,9,pink)
    case "pudding":
        oval(204,222,10,10,pink,5)
        arc(172,223,192,240,216,221,7)
    default: arc(178,225,193,233,206,225,6)
    }
    switch key {
    case "suspects":
        for x: CGFloat in [103,281] {
            let side: CGFloat = x < 192 ? -1 : 1
            for (width, tone) in [(CGFloat(44),ink),(CGFloat(30),white)] {
                arc(x,235,x+78*side,255,x+6*side,267,width,tone)
            }
            paw(x+6*side,264,23)
        }
        sparkle(316,144,27)
    case "challenge":
        paw(96,242,45)
        paw(288,242,45)
        for x: CGFloat in [44,340] {
            let side: CGFloat = x < 192 ? -1 : 1
            arc(x,184,x+side*8,173,x+side*16,162,8)
            arc(x,201,x+side*12,197,x+side*24,193,8)
        }
    case "clue":
        // The eye inside the magnifying glass is larger than the other one.
        arc(273,229,296,250,319,271,25)
        arc(273,229,296,250,319,271,13,orange)
        let lens = CGRect(x:186,y:140,width:104,height:104)
        for (width,tone) in [(CGFloat(18),ink),(CGFloat(8),aqua)] {
            ctx.setStrokeColor(tone)
            ctx.setLineWidth(width)
            ctx.strokeEllipse(in:lens)
        }
        paw(305,264,23)
        sparkle(295,150,22)
    case "bounce":
        paw(278,228,36)
        for x: CGFloat in [-18,26] {
            shape([(94+x,143),(39+x,186),(94+x,229),(94+x,203),(72+x,186),(94+x,169)],aqua,6)
        }
    case "pudding":
        shape([(32,249),(52,176),(117,176),(137,249)],yellow,7)
        oval(85,176,33,12,orange,6)
        arc(60,182,62,214,74,185,9,orange)
        paw(76,265)
        sparkle(34,142,18)
        sparkle(134,142,12)
    case "melon":
        // A crescent of red fruit with a green rind, tucked into both paws.
        arc(108,226,192,314,276,226,23)
        arc(108,226,192,314,276,226,12,color(0x44ce95))
        ctx.beginPath()
        ctx.move(to:CGPoint(x:108,y:226))
        ctx.addQuadCurve(to:CGPoint(x:276,y:226),control:CGPoint(x:192,y:295))
        ctx.closePath()
        ctx.setFillColor(color(0xff707c))
        ctx.setStrokeColor(ink)
        ctx.setLineWidth(5)
        ctx.drawPath(using:.fillStroke)
        for x: CGFloat in [154,192,230] { oval(x,241,4,6,ink) }
        paw(112,254,25)
        paw(272,254,25)
    case "rematch":
        let pad = CGPath(roundedRect:CGRect(x:105,y:235,width:174,height:70),
                         cornerWidth:35,cornerHeight:35,transform:nil)
        ctx.addPath(pad)
        ctx.setFillColor(white)
        ctx.setStrokeColor(ink)
        ctx.setLineWidth(7)
        ctx.drawPath(using:.fillStroke)
        arc(140,259,155,259,170,259,9)
        arc(155,245,155,259,155,273,9)
        oval(223,263,8,8,pink,4)
        oval(244,251,8,8,aqua,4)
        paw(101,267,24)
        paw(283,267,24)
    case "revive":
        paw(80,137)
        paw(304,137)
        sparkle(61,208,22)
        sparkle(323,208,22)
    case "faint", "puzzled", "reversal": break
    default:
        let y: CGFloat = key == "yay" ? 157 : (key == "shy" ? 244 : 274)
        paw(89,y)
        paw(295,y)
    }
    ctx.restoreGState()
    switch key {
    case "faint":
        // A tiny, equally unimpressed ghost escaping from the sideways mouth.
        arc(268,169,315,180,302,124,15)
        arc(268,169,315,180,302,124,7,white)
        oval(304,95,35,40,white,6)
        arc(284,93,291,93,298,93,5)
        arc(310,93,317,93,324,93,5)
        oval(304,109,5,6,ink)
    case "reversal":
        shape([(282,17),(336,43),(302,68),(352,89),(268,121),(293,86),(253,76)],yellow,7)
    case "revive":
        for x: CGFloat in [146,192,238] {
            shape([(x,107),(x-18,90),(x-18,76),(x-7,73),(x,80),(x+7,73),(x+18,76),(x+18,90)],pink,5)
        }
    case "puzzled":
        for (width,tone) in [(CGFloat(27),ink),(CGFloat(14),yellow)] {
            arc(284,80,287,44,319,53,width,tone)
            arc(319,53,350,67,321,92,width,tone)
            arc(321,92,309,99,309,112,width,tone)
        }
        oval(309,142,11,11,yellow,6)
    default: break
    }
    let badge = CGPath(roundedRect:CGRect(x:66,y:280,width:252,height:86), cornerWidth:43,cornerHeight:43,transform:nil)
    ctx.addPath(badge)
    ctx.setStrokeColor(white)
    ctx.setLineWidth(11)
    ctx.setFillColor(ink)
    ctx.drawPath(using:.fillStroke)
    ctx.translateBy(x:0,y:384)
    ctx.scaleBy(x:1,y:-1)
    let font = CTFontCreateWithName("PingFangSC-Semibold" as CFString,52,nil)
    let attributes = [NSAttributedString.Key(kCTFontAttributeName as String):font as Any,
                      NSAttributedString.Key(kCTForegroundColorAttributeName as String):white as Any]
    let line = CTLineCreateWithAttributedString(NSAttributedString(string:title,attributes:attributes))
    let bounds = CTLineGetBoundsWithOptions(line,[.useGlyphPathBounds])
    ctx.textPosition = CGPoint(x:192-bounds.midX,y:61-bounds.midY)
    CTLineDraw(line,ctx)
    guard let result = ctx.makeImage() else { throw rejected }
    return try encoded(result,.png)
}

@main
struct Helper {
    static func main() async {
        do {
            let args = CommandLine.arguments
            guard args.count == 2 else { throw rejected }
            let output: Data
            let path = URL(fileURLWithPath: FileManager.default.currentDirectoryPath, isDirectory: true)
            switch args[1] {
            case "image": output = try JSONEncoder().encode(photo(path.appendingPathComponent("source.img")))
            case let mode where mode == "auto" || mode == "scan" || regions[mode] != nil:
                output = try JSONEncoder().encode(photo(path.appendingPathComponent("source.img"), focus:mode))
            case "video": output = try await JSONEncoder().encode(clip(path.appendingPathComponent("source.mp4")))
            default: output = try sticker(args[1])
            }
            try FileHandle.standardOutput.write(contentsOf: output)
        } catch { exit(1) }
    }
}
