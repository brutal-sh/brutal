use super::{
    CAPTURE_GENERATION, NAVIGATION_GENERATION, capture, extract, page_url, picker, screenshot,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::io::Cursor;
use std::sync::atomic::Ordering;
use std::time::Duration;

const SCRIPT: &str = include_str!("raster.js");
const EDGE_EPSILON: f64 = 1.0 / 64.0;
const MAX_SOURCE_PIXELS: u64 = 16_000_000;
const MAX_IMAGE_PIXELS: u64 = 4_000_000;
const MAX_IMAGE_DIMENSION: u32 = 4096;
const MAX_IMAGE_BYTES: usize = 3 * 1024 * 1024;
const MAX_IMAGES_BYTES: usize = 10 * 1024 * 1024;
const MAX_PAYLOAD_BYTES: usize = 16 * 1024 * 1024;
const CHANGED: &str = "The preview changed during image capture. Import again.";
const INVALID: &str = "The browser returned invalid image region bounds.";
const TOO_LARGE: &str = "The captured region exceeds the editable image size limit.";

#[derive(Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
enum Kind {
    WorkbenchGrid,
    ImageComparison,
}

impl Kind {
    fn label(self) -> &'static str {
        match self {
            Self::WorkbenchGrid => "workbench-grid",
            Self::ImageComparison => "image-comparison",
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Region {
    node_id: String,
    kind: Kind,
}

struct Target {
    region: Region,
    node_index: usize,
    bounds: capture::CaptureRect,
}

fn plan(value: &Value, regions: Value) -> Result<Vec<Target>, String> {
    let regions: Vec<Region> = serde_json::from_value(regions).map_err(|_| INVALID)?;
    if regions.len() > 2 {
        return Err(INVALID.into());
    }
    if regions.len() == 2
        && (regions[0].kind == regions[1].kind || regions[0].node_id == regions[1].node_id)
    {
        return Err(INVALID.into());
    }
    let nodes = value
        .get("nodes")
        .and_then(Value::as_array)
        .ok_or(INVALID)?;
    if nodes.len() > 5000
        || nodes
            .iter()
            .filter(|node| node.get("rasterized").is_some())
            .count()
            != regions.len()
    {
        return Err(INVALID.into());
    }
    regions
        .into_iter()
        .map(|region| {
            let suffix = region.node_id.strip_prefix("node-").ok_or(INVALID)?;
            if suffix.is_empty() || suffix.len() > 4 || !suffix.bytes().all(|b| b.is_ascii_digit())
            {
                return Err(INVALID.into());
            }
            let mut matches = nodes.iter().enumerate().filter(|(_, node)| {
                node.get("id").and_then(Value::as_str) == Some(region.node_id.as_str())
            });
            let (node_index, node) = matches.next().ok_or(INVALID)?;
            if matches.next().is_some()
                || node.get("type").and_then(Value::as_str) != Some("element")
                || node.get("rasterized").and_then(Value::as_str) != Some(region.kind.label())
                || node.get("image").is_some()
            {
                return Err(INVALID.into());
            }
            let bounds: capture::CaptureRect =
                serde_json::from_value(node.get("box").ok_or(INVALID)?.clone())
                    .map_err(|_| INVALID)?;
            if ![bounds.x, bounds.y].iter().all(|value| value.is_finite())
                || ![bounds.width, bounds.height]
                    .iter()
                    .all(|value| (1.0..=32768.0).contains(value))
            {
                return Err(INVALID.into());
            }
            Ok(Target {
                region,
                node_index,
                bounds,
            })
        })
        .collect()
}

#[derive(Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Positioned {
    #[serde(rename = "box")]
    bounds: capture::CaptureRect,
    viewport_width: f64,
    viewport_height: f64,
    device_pixel_ratio: f64,
    part: u8,
    part_count: u8,
    offset_y: f64,
    region_height: f64,
    fingerprint: String,
    region_fingerprint: String,
}

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() <= EDGE_EPSILON
}

impl Positioned {
    fn validate(
        &self,
        target: &Target,
        part: u8,
        next_y: f64,
        first: Option<&Self>,
    ) -> Result<(), String> {
        let b = self.bounds;
        let last = part + 1 == self.part_count;
        if self.part != part
            || !(1..=2).contains(&self.part_count)
            || part >= self.part_count
            || (target.region.kind == Kind::WorkbenchGrid && self.part_count != 1)
            || self.offset_y != next_y
            || self.offset_y.fract() != 0.0
            || !close(self.region_height, target.bounds.height)
            || !close(b.width, target.bounds.width)
            || ![b.x, b.y].iter().all(|v| v.is_finite() && *v >= 0.0)
            || ![b.width, b.height, self.viewport_width, self.viewport_height]
                .iter()
                .all(|v| (1.0..=32768.0).contains(v))
            || !(0.1..=16.0).contains(&self.device_pixel_ratio)
            || b.x + b.width > self.viewport_width + EDGE_EPSILON
            || b.y + b.height > self.viewport_height + EDGE_EPSILON
            || self.fingerprint.is_empty()
            || self.fingerprint.len() > 128 * 1024
            || self.region_fingerprint.is_empty()
            || self.region_fingerprint.len() > 128 * 1024
        {
            return Err(INVALID.into());
        }
        let end = self.offset_y + b.height;
        if (last && end != self.region_height)
            || (!last && (end.fract() != 0.0 || end >= self.region_height))
        {
            return Err(INVALID.into());
        }
        if let Some(first) = first {
            if self.part_count != first.part_count
                || self.region_height != first.region_height
                || b.width != first.bounds.width
                || self.viewport_width != first.viewport_width
                || self.viewport_height != first.viewport_height
                || self.device_pixel_ratio != first.device_pixel_ratio
                || self.region_fingerprint != first.region_fingerprint
            {
                return Err(CHANGED.into());
            }
        }
        Ok(())
    }
}

#[derive(Clone, Copy, PartialEq)]
struct Scale {
    native_density: f64,
    css_density: f64,
}

impl Scale {
    async fn read(view: &tauri::Webview) -> Result<Self, String> {
        let native_density = view.window().scale_factor().map_err(|e| e.to_string())?;
        let css_density = capture::pixel_ratio(view).await?;
        if !(0.1..=16.0).contains(&native_density) || !(0.1..=16.0).contains(&css_density) {
            return Err(INVALID.into());
        }
        Ok(Self {
            native_density,
            css_density,
        })
    }

    fn matches_css_density(self, device_pixel_ratio: f64) -> bool {
        close(device_pixel_ratio, self.css_density)
    }

    fn pixels(self, css: f64) -> u32 {
        (css * self.css_density).round() as u32
    }

    fn native_box(
        self,
        at: &Positioned,
        width: u32,
        height: u32,
    ) -> Result<capture::CaptureRect, String> {
        let right = self
            .pixels(at.viewport_width)
            .checked_sub(width)
            .ok_or(INVALID)?;
        let bottom = self
            .pixels(at.viewport_height)
            .checked_sub(height)
            .ok_or(INVALID)?;
        let points = |pixels: u32| f64::from(pixels) / self.native_density;
        Ok(capture::CaptureRect {
            x: points(self.pixels(at.bounds.x).min(right)),
            y: points(self.pixels(at.bounds.y).min(bottom)),
            width: points(width),
            height: points(height),
        })
    }
}

struct Session<'a> {
    view: &'a tauri::Webview,
    request_id: &'a str,
    url: &'a url::Url,
    navigation: u64,
    cancellation: u64,
    caller: &'a tokio::sync::oneshot::Sender<Result<Value, String>>,
}

impl Session<'_> {
    async fn unchanged(&self) -> Result<(), String> {
        let location = page_url::read(self.view).await?;
        if self.caller.is_closed()
            || NAVIGATION_GENERATION.load(Ordering::SeqCst) != self.navigation
            || CAPTURE_GENERATION.load(Ordering::SeqCst) != self.cancellation
            || location.loading
            || location.url.as_ref() != Some(self.url)
        {
            return Err(CHANGED.into());
        }
        Ok(())
    }

    async fn command(
        &self,
        action: &str,
        region: Option<&Region>,
        part: Option<u8>,
    ) -> Result<Value, String> {
        let mut argument =
            json!({"requestId": self.request_id, "url": self.url.as_str(), "action": action});
        if let Some(region) = region {
            argument["nodeId"] = json!(region.node_id);
        }
        if let Some(part) = part {
            argument["part"] = json!(part);
        }
        let value = extract::evaluate(
            self.view,
            format!("({SCRIPT})({argument})"),
            self.request_id,
        )
        .await?;
        if value.get("url").and_then(Value::as_str) != Some(self.url.as_str()) {
            return Err(CHANGED.into());
        }
        Ok(value)
    }

    async fn verify(&self, region: &Region, part: u8) -> Result<Option<Positioned>, String> {
        let value = self.command("verify", Some(region), Some(part)).await?;
        if value.get("pending") == Some(&Value::Bool(true)) {
            return Ok(None);
        }
        serde_json::from_value(value)
            .map(Some)
            .map_err(|_| INVALID.into())
    }

    async fn position(&self, region: &Region, part: u8) -> Result<Positioned, String> {
        self.unchanged().await?;
        self.command("position", Some(region), Some(part)).await?;
        tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                self.unchanged().await?;
                if let Some(position) = self.verify(region, part).await? {
                    break Ok(position);
                }
                tokio::time::sleep(Duration::from_millis(33)).await;
            }
        })
        .await
        .map_err(|_| "The page did not settle before the image capture.")?
    }
}

fn assemble_tiles(
    mut tiles: Vec<image::RgbaImage>,
    width: u32,
    height: u32,
) -> Result<image::RgbaImage, String> {
    if tiles.is_empty()
        || tiles.len() > 2
        || tiles.iter().any(|tile| tile.width() != width)
        || tiles.iter().map(|tile| tile.height()).sum::<u32>() != height
    {
        return Err(INVALID.into());
    }
    if tiles.len() == 1 {
        return Ok(tiles.remove(0));
    }
    let mut combined = image::RgbaImage::new(width, height);
    let mut top = 0;
    for tile in tiles {
        image::imageops::replace(&mut combined, &tile, 0, i64::from(top));
        top += tile.height();
    }
    Ok(combined)
}

fn encode_png(image: image::RgbaImage) -> Result<String, String> {
    let (width, height) = image.dimensions();
    let area = u64::from(width) * u64::from(height);
    let fit = 1.0_f64
        .min(f64::from(MAX_IMAGE_DIMENSION) / f64::from(width))
        .min(f64::from(MAX_IMAGE_DIMENSION) / f64::from(height))
        .min((MAX_IMAGE_PIXELS as f64 / area as f64).sqrt());
    let image = if fit < 1.0 {
        image::imageops::resize(
            &image,
            (f64::from(width) * fit).floor().max(1.0) as u32,
            (f64::from(height) * fit).floor().max(1.0) as u32,
            image::imageops::FilterType::Lanczos3,
        )
    } else {
        image
    };
    let mut png = Cursor::new(Vec::new());
    image
        .write_to(&mut png, image::ImageFormat::Png)
        .map_err(|_| "The editable image could not be encoded as PNG.")?;
    let bytes = png.into_inner();
    const PREFIX: &str = "data:image/png;base64,";
    if PREFIX.len() + bytes.len().div_ceil(3) * 4 > MAX_IMAGE_BYTES {
        return Err(TOO_LARGE.into());
    }
    #[cfg(target_os = "macos")]
    {
        use objc2_foundation::{NSData, NSDataBase64EncodingOptions};
        let encoded = NSData::with_bytes(&bytes)
            .base64EncodedStringWithOptions(NSDataBase64EncodingOptions::empty());
        Ok(format!("{PREFIX}{encoded}"))
    }
    #[cfg(not(target_os = "macos"))]
    Err("Editable browser captures are currently available on macOS.".into())
}

fn enclosing_points(rect: capture::CaptureRect) -> capture::CaptureRect {
    let x = rect.x.floor();
    let y = rect.y.floor();
    capture::CaptureRect {
        x,
        y,
        width: (rect.x + rect.width).ceil() - x,
        height: (rect.y + rect.height).ceil() - y,
    }
}

fn crop_envelope(
    image: &image::RgbaImage,
    frame: capture::CaptureRect,
    tile: capture::CaptureRect,
    density: f64,
    width: u32,
    height: u32,
) -> Result<image::RgbaImage, String> {
    let pixels = |points: f64| (points * density).round() as u32;
    let x = pixels(tile.x - frame.x);
    let y = pixels(tile.y - frame.y);
    if image.dimensions() != (pixels(frame.width), pixels(frame.height))
        || x + width > image.width()
        || y + height > image.height()
    {
        return Err("The native browser capture changed dimensions. Import again.".into());
    }
    Ok(image::imageops::crop_imm(image, x, y, width, height).to_image())
}

async fn capture_region(
    session: &Session<'_>,
    target: &Target,
    scale: Scale,
) -> Result<String, String> {
    let mut tiles = Vec::with_capacity(2);
    let mut first: Option<Positioned> = None;
    let mut next_y = 0.0;
    let mut part = 0;
    let (width, height) = loop {
        let at = session.position(&target.region, part).await?;
        at.validate(target, part, next_y, first.as_ref())?;
        if !scale.matches_css_density(at.device_pixel_ratio) {
            return Err(CHANGED.into());
        }
        let width = scale.pixels(at.bounds.width);
        let full_height = scale.pixels(at.region_height);
        if width == 0
            || full_height == 0
            || u64::from(width) * u64::from(full_height) > MAX_SOURCE_PIXELS
        {
            return Err(TOO_LARGE.into());
        }
        let end_y = at.offset_y + at.bounds.height;
        let height = scale
            .pixels(end_y)
            .checked_sub(scale.pixels(at.offset_y))
            .filter(|height| *height > 0)
            .ok_or(INVALID)?;
        let rect = scale.native_box(&at, width, height)?;
        // WK snapshots allocate whole AppKit points before applying Retina density.
        let frame = enclosing_points(rect);
        session.unchanged().await?;
        let bytes = capture::region(session.view, frame).await?;
        session.unchanged().await?;
        if Scale::read(session.view).await? != scale
            || session.verify(&target.region, part).await?.as_ref() != Some(&at)
        {
            return Err(CHANGED.into());
        }
        let decoded = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png)
            .map_err(|_| "The browser returned an invalid captured PNG.")?
            .into_rgba8();
        tiles.push(crop_envelope(
            &decoded,
            frame,
            rect,
            scale.native_density,
            width,
            height,
        )?);
        let last = part + 1 == at.part_count;
        if last {
            break (width, full_height);
        }
        next_y = end_y;
        first = Some(at);
        part += 1;
    };
    encode_png(assemble_tiles(tiles, width, height)?)
}

async fn collect(
    session: &Session<'_>,
    targets: Vec<Target>,
    mut result: Value,
) -> Result<Value, String> {
    session.unchanged().await?;
    picker::stage(session.view, true).await?;
    session.unchanged().await?;
    session.command("prepare", None, None).await?;
    let scale = Scale::read(session.view).await?;
    let nodes = result["nodes"].as_array_mut().ok_or(INVALID)?;
    let mut image_bytes = nodes
        .iter()
        .filter_map(|node| node.get("image").and_then(Value::as_str))
        .map(str::len)
        .sum::<usize>();
    for target in targets {
        let image = capture_region(session, &target, scale).await?;
        image_bytes += image.len();
        if image_bytes > MAX_IMAGES_BYTES {
            return Err(TOO_LARGE.into());
        }
        nodes[target.node_index]["image"] = Value::String(image);
    }
    if result.to_string().len() > MAX_PAYLOAD_BYTES {
        return Err(TOO_LARGE.into());
    }
    Ok(result)
}

pub(super) async fn hydrate(
    view: &tauri::Webview,
    request_id: &str,
    url: &url::Url,
    mut result: Value,
) -> Result<Value, String> {
    let Some(regions) = result
        .as_object_mut()
        .and_then(|value| value.remove("rasterRegions"))
    else {
        return Ok(result);
    };
    if result.get("requestId").and_then(Value::as_str) != Some(request_id)
        || result.get("url").and_then(Value::as_str) != Some(url.as_str())
    {
        return Err(CHANGED.into());
    }
    let diagnostics = result
        .get("diagnostics")
        .and_then(Value::as_array)
        .ok_or(INVALID)?;
    if !diagnostics.is_empty() {
        return Ok(result);
    }
    let targets = plan(&result, regions)?;
    if targets.is_empty() {
        return Ok(result);
    }
    let lease = screenshot::acquire()?;
    let navigation = NAVIGATION_GENERATION.load(Ordering::SeqCst);
    let cancellation = CAPTURE_GENERATION.load(Ordering::SeqCst);
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let (view, request_id, url) = (view.clone(), request_id.to_owned(), url.clone());
    // This worker owns cleanup even if the command future is dropped while a native capture is pending.
    tauri::async_runtime::spawn(async move {
        let _lease = lease;
        let session = Session {
            view: &view,
            request_id: &request_id,
            url: &url,
            navigation,
            cancellation,
            caller: &sender,
        };
        let captured = collect(&session, targets, result).await;
        let restored = session.command("restore", None, None).await;
        let picker_restored = if NAVIGATION_GENERATION.load(Ordering::SeqCst) == navigation {
            picker::stage(&view, false).await.map(|_| ())
        } else {
            Ok(())
        };
        let result = async {
            let value = captured?;
            restored?;
            picker_restored?;
            session.unchanged().await?;
            Ok(value)
        }
        .await;
        let _ = sender.send(result);
    });
    receiver
        .await
        .map_err(|_| "The editable capture stopped before finishing.".to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target() -> Target {
        let node = json!({ "nodes": [{
            "id":"node-4","type":"element","rasterized":"image-comparison",
            "box":{"x":22.0,"y":5220.0,"width":1084.0,"height":919.1875}
        }]});
        plan(
            &node,
            json!([{"nodeId":"node-4","kind":"image-comparison"}]),
        )
        .unwrap()
        .remove(0)
    }

    fn position(part: u8, y: f64, height: f64, offset_y: f64) -> Positioned {
        serde_json::from_value(json!({
            "box":{"x":18.0,"y":y,"width":1084.0,"height":height},
            "viewportWidth":1180.0,"viewportHeight":820.0,"devicePixelRatio":2.0,
            "part":part,"partCount":2,"offsetY":offset_y,"regionHeight":919.1875,
            "fingerprint":"tile","regionFingerprint":"same"
        }))
        .unwrap()
    }

    #[test]
    fn crops_odd_retina_tiles_from_integral_point_envelopes() {
        let tile = capture::CaptureRect {
            x: 24.5,
            y: 88.5,
            width: 3.0,
            height: 1.5,
        };
        let frame = enclosing_points(tile);
        assert_eq!(
            (frame.x, frame.y, frame.width, frame.height),
            (24.0, 88.0, 4.0, 2.0)
        );
        let image = image::RgbaImage::from_fn(8, 4, |x, y| image::Rgba([x as u8, y as u8, 0, 255]));
        let cropped = crop_envelope(&image, frame, tile, 2.0, 6, 3).expect("exact crop");
        assert_eq!(cropped.dimensions(), (6, 3));
        assert_eq!(*cropped.get_pixel(0, 0), *image.get_pixel(1, 1));
        assert_eq!(*cropped.get_pixel(5, 2), *image.get_pixel(6, 3));
        assert!(crop_envelope(&image, frame, tile, 2.0, 8, 3).is_err());
    }

    #[test]
    fn validates_only_authorized_exact_placeholder_pairs() {
        let node = json!({ "nodes": [{
            "id":"node-4","type":"element","rasterized":"image-comparison",
            "box":{"x":0.0,"y":1.0,"width":200.0,"height":100.0}
        }]});
        assert!(
            plan(
                &node,
                json!([{"nodeId":"node-4","kind":"image-comparison"}])
            )
            .is_ok()
        );
        assert!(plan(&node, json!([{"nodeId":"node-4","kind":"workbench-grid"}])).is_err());
        assert!(plan(&node, json!([{"nodeId":"node-4","kind":"page"}])).is_err());
        assert!(
            plan(
                &node,
                json!([{"nodeId":"node-7","kind":"image-comparison"}])
            )
            .is_err()
        );
        assert!(
            plan(
                &node,
                json!([
                    {"nodeId":"node-4","kind":"image-comparison"},
                    {"nodeId":"node-4","kind":"image-comparison"}
                ])
            )
            .is_err()
        );
        assert!(plan(&node, json!([])).is_err());
        assert!(plan(&json!({"nodes":[]}), json!([])).unwrap().is_empty());
    }

    #[test]
    fn requires_visible_consecutive_tiles_with_an_invariant_region() {
        let target = target();
        let first = position(0, 100.0, 670.0, 0.0);
        let mut last = position(1, 200.0, 249.1875, 670.0);
        first.validate(&target, 0, 0.0, None).unwrap();
        last.validate(&target, 1, 670.0, Some(&first)).unwrap();
        assert!(last.validate(&target, 1, 669.0, Some(&first)).is_err());
        assert!(last.validate(&target, 1, 671.0, Some(&first)).is_err());
        last.region_fingerprint = "different".into();
        assert!(last.validate(&target, 1, 670.0, Some(&first)).is_err());
        last.region_fingerprint = first.region_fingerprint.clone();
        last.bounds.y = 700.0;
        assert!(last.validate(&target, 1, 670.0, Some(&first)).is_err());
    }

    #[test]
    fn checks_the_page_pixel_ratio_after_webkit_zoom() {
        let zoomed_in = Scale {
            native_density: 2.0,
            css_density: 2.5,
        };
        assert!(zoomed_in.matches_css_density(2.5));
        assert!(!zoomed_in.matches_css_density(2.0));
        let zoomed_out = Scale {
            native_density: 2.0,
            css_density: 1.6,
        };
        assert!(zoomed_out.matches_css_density(f64::from(1.6_f32)));
        assert!(!zoomed_out.matches_css_density(2.0));
    }

    #[test]
    fn maps_css_units_to_native_points_and_stitches_every_pixel_once() {
        let scale = Scale {
            native_density: 2.0,
            css_density: 2.5,
        };
        let at = position(0, 100.0, 670.0, 0.0);
        let rect = scale.native_box(&at, 2710, 1675).unwrap();
        assert_eq!(
            (rect.x, rect.y, rect.width, rect.height),
            (22.5, 125.0, 1355.0, 837.5)
        );
        let a = image::RgbaImage::from_pixel(2, 3, image::Rgba([100, 0, 0, 255]));
        let b = image::RgbaImage::from_pixel(2, 1, image::Rgba([0, 0, 100, 255]));
        let merged = assemble_tiles(vec![a.clone(), b.clone()], 2, 4).unwrap();
        assert_eq!(merged.get_pixel(1, 2).0, [100, 0, 0, 255]);
        assert_eq!(merged.get_pixel(1, 3).0, [0, 0, 100, 255]);
        assert!(assemble_tiles(vec![a, b], 2, 5).is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn puts_capped_png_bytes_in_the_existing_image_protocol() {
        use objc2::AnyThread;
        use objc2_foundation::{NSData, NSDataBase64DecodingOptions, NSString};
        let image = image::RgbaImage::from_pixel(4100, 2, image::Rgba([1, 2, 3, 255]));
        let encoded = encode_png(image).unwrap();
        let base = NSString::from_str(encoded.strip_prefix("data:image/png;base64,").unwrap());
        let bytes = NSData::initWithBase64EncodedString_options(
            NSData::alloc(),
            &base,
            NSDataBase64DecodingOptions::empty(),
        )
        .unwrap();
        let decoded =
            image::load_from_memory_with_format(&bytes.to_vec(), image::ImageFormat::Png).unwrap();
        assert_eq!(decoded.width(), MAX_IMAGE_DIMENSION);
        assert_eq!(decoded.into_rgba8().get_pixel(100, 0).0, [1, 2, 3, 255]);
    }
}
