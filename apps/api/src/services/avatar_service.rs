//! Profile pictures. Pure image processing (`process`, `preset_png`, `token`) plus the
//! service that stores avatars and announces profile changes.
//!
//! Processing is deliberately lossy and boring: decode (with size limits, EXIF orientation applied),
//! centre-crop to a square, shrink with an averaging filter, posterise to a 216-colour palette,
//! scale to 64x64 with nearest-neighbour and re-encode as a plain PNG. The output contains no
//! metadata (EXIF/ICC/text chunks cannot survive a re-encode from raw pixels) and the original upload is
//! never stored.

use std::{io::Cursor, sync::Arc};

use image::{
    ImageDecoder, ImageFormat, ImageReader, Limits, Rgb, RgbImage,
    imageops::{self, FilterType},
};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use tokio::sync::Semaphore;
use uuid::Uuid;

use crate::{
    events::{AppEvent, EventBus},
    exceptions::{AppError, AppResult},
    models::Profile,
    repositories::{avatars, profiles},
    validators::ImageKind,
};

pub const AVATAR_PX: u32 = 64;
pub const PRESET_COUNT: u8 = 8;
/// Decoded dimensions above this are refused before any pixel buffer is allocated.
const MAX_DIMENSION: u32 = 2048;
/// Decoder allocation cap. A 2048x2048 RGBA frame is 16 MiB; this leaves headroom for decoder scratch only.
const MAX_ALLOC: u64 = 40 * 1024 * 1024;
/// Uploads decoded at the same time. Others get a 503 instead of queueing (bounds peak memory).
const MAX_CONCURRENT_DECODES: usize = 2;

fn bad_image(msg: &str) -> AppError {
    AppError::new(
        axum::http::StatusCode::UNPROCESSABLE_ENTITY,
        "avatar_unreadable",
        msg.to_string(),
    )
}

/// Decode, centre-crop, downscale and re-encode an upload (already magic-byte validated).
pub fn process(bytes: &[u8], kind: ImageKind) -> AppResult<Vec<u8>> {
    let fmt = match kind {
        ImageKind::Png => ImageFormat::Png,
        ImageKind::Jpeg => ImageFormat::Jpeg,
        ImageKind::Webp => ImageFormat::WebP,
    };
    let mut reader = ImageReader::with_format(Cursor::new(bytes), fmt);
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_DIMENSION);
    limits.max_image_height = Some(MAX_DIMENSION);
    limits.max_alloc = Some(MAX_ALLOC);
    reader.limits(limits);
    let mut decoder = reader
        .into_decoder()
        .map_err(|_| bad_image("The image could not be read (corrupt or too large)"))?;
    let orientation = decoder.orientation().ok();
    let mut img = image::DynamicImage::from_decoder(decoder)
        .map_err(|_| bad_image("The image could not be read (corrupt or too large)"))?;
    if let Some(o) = orientation {
        img.apply_orientation(o);
    }
    // Crop and shrink on the decoded (native-format) image so no full-size RGBA copy is ever made.
    let (w, h) = (img.width(), img.height());
    let side = w.min(h).max(1);
    let square = img.crop_imm((w - side) / 2, (h - side) / 2, side, side);
    let small = if side > AVATAR_PX {
        square.resize_exact(AVATAR_PX / 2, AVATAR_PX / 2, FilterType::Triangle)
    } else {
        square
    };
    Ok(encode_png(&pixelate(&small.to_rgba8())))
}

fn flatten(p: &image::Rgba<u8>) -> Rgb<u8> {
    // Composite onto a dark card colour so transparent areas look intentional.
    let bg = [0x1c_u32, 0x19, 0x30];
    let a = u32::from(p[3]);
    let mix = |c: u8, b: u32| ((u32::from(c) * a + b * (255 - a) + 127) / 255) as u8;
    let q = |v: u8| ((u32::from(v) * 5 + 127) / 255 * 51) as u8; // 6 levels per channel
    Rgb([
        q(mix(p[0], bg[0])),
        q(mix(p[1], bg[1])),
        q(mix(p[2], bg[2])),
    ])
}

/// Crop to a centred square, shrink, posterise, nearest-neighbour up to 64x64.
pub fn pixelate(src: &image::RgbaImage) -> RgbImage {
    let (w, h) = src.dimensions();
    let side = w.min(h).max(1);
    let cropped = imageops::crop_imm(src, (w - side) / 2, (h - side) / 2, side, side).to_image();
    let small = if side <= AVATAR_PX {
        cropped
    } else {
        // average first (nearest-neighbour straight from a photo is just noise), then block it up
        imageops::resize(&cropped, AVATAR_PX / 2, AVATAR_PX / 2, FilterType::Triangle)
    };
    let flat = RgbImage::from_fn(small.width(), small.height(), |x, y| {
        flatten(small.get_pixel(x, y))
    });
    imageops::resize(&flat, AVATAR_PX, AVATAR_PX, FilterType::Nearest)
}

fn encode_png(img: &RgbImage) -> Vec<u8> {
    let mut out = Cursor::new(Vec::new());
    img.write_to(&mut out, ImageFormat::Png)
        .expect("encoding to memory cannot fail");
    out.into_inner()
}

const PRESET_COLORS: [[u8; 3]; 8] = [
    [0x4d, 0xa3, 0xff],
    [0x5d, 0xd3, 0x7a],
    [0xff, 0x6b, 0x6b],
    [0xb0, 0x7c, 0xff],
    [0xff, 0xc8, 0x57],
    [0x4d, 0xe0, 0xd0],
    [0xff, 0x8f, 0xd0],
    [0xe8, 0xe8, 0xf0],
];

/// Deterministic mirrored 8x8 sprite (1..=PRESET_COUNT), scaled 8x to 64x64.
pub fn preset_png(n: u8) -> Vec<u8> {
    let color = PRESET_COLORS[usize::from(n.saturating_sub(1)) % PRESET_COLORS.len()];
    let mut state = 0x9e37_79b9_u32 ^ u32::from(n).wrapping_mul(0x85eb_ca6b);
    let mut next = || {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        state
    };
    let mut cells = [[false; 8]; 8];
    for row in cells.iter_mut() {
        for x in 0..4 {
            let on = next() % 100 < 55;
            row[x] = on;
            row[7 - x] = on;
        }
    }
    let bg = Rgb([0x1c, 0x19, 0x30]);
    let fg = Rgb(color);
    let small = RgbImage::from_fn(8, 8, |x, y| {
        if cells[y as usize][x as usize] {
            fg
        } else {
            bg
        }
    });
    encode_png(&imageops::resize(
        &small,
        AVATAR_PX,
        AVATAR_PX,
        FilterType::Nearest,
    ))
}

pub fn etag_of(png: &[u8]) -> String {
    let d = Sha256::digest(png);
    d.iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// Capability token for `<img src>` URLs. Browsers cannot attach `X-Api-Key` to image requests, so
/// avatar GETs are authorised by this value (derived from, but not revealing, the API key) which
/// authenticated clients receive from `GET /api/me`. It grants read access to avatars only.
pub fn token(api_key: &str) -> String {
    let d = Sha256::digest(format!("casper-avatar-v1:{api_key}").as_bytes());
    d.iter().take(16).map(|b| format!("{b:02x}")).collect()
}

pub struct StoredAvatar {
    pub png: Vec<u8>,
    pub etag: String,
    pub version: i64,
}

pub struct AvatarService {
    pool: PgPool,
    bus: EventBus,
    decodes: Arc<Semaphore>,
}

impl AvatarService {
    pub fn new(pool: PgPool, bus: EventBus) -> Self {
        Self {
            pool,
            bus,
            decodes: Arc::new(Semaphore::new(MAX_CONCURRENT_DECODES)),
        }
    }

    async fn store(&self, id: Uuid, png: &[u8], kind: &str, preset: i16) -> AppResult<Profile> {
        let mut tx = self.pool.begin().await?;
        let p = avatars::set(&mut tx, id, png, &etag_of(png), kind, preset).await?;
        tx.commit().await?;
        self.bus.publish(AppEvent::ProfileChanged { user_id: id });
        Ok(p)
    }

    pub async fn set_upload(&self, id: Uuid, bytes: &[u8], kind: ImageKind) -> AppResult<Profile> {
        let permit = self.decodes.clone().try_acquire_owned().map_err(|_| {
            AppError::unavailable(
                "avatar_busy",
                "Too many pictures are being processed; try again in a moment",
            )
        })?;
        let bytes = bytes.to_vec();
        // decoding is CPU work: keep it off the async workers (the permit lives as long as the work)
        let png = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            process(&bytes, kind)
        })
        .await
        .map_err(AppError::internal)??;
        self.store(id, &png, "upload", 0).await
    }

    pub async fn set_preset(&self, id: Uuid, n: u8) -> AppResult<Profile> {
        self.store(id, &preset_png(n), "preset", i16::from(n)).await
    }

    pub async fn remove(&self, id: Uuid) -> AppResult<Profile> {
        let mut tx = self.pool.begin().await?;
        avatars::clear(&mut tx, id).await?;
        let p = profiles::find(&mut tx, id)
            .await?
            .ok_or_else(|| AppError::not_found("profile_not_found", "No such profile"))?;
        tx.commit().await?;
        self.bus.publish(AppEvent::ProfileChanged { user_id: id });
        Ok(p)
    }

    pub async fn get(&self, id: Uuid) -> AppResult<Option<StoredAvatar>> {
        let mut c = self.pool.acquire().await?;
        Ok(avatars::get(&mut c, id).await?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::RgbaImage;

    fn png_of(img: &RgbaImage) -> Vec<u8> {
        let mut out = Cursor::new(Vec::new());
        img.write_to(&mut out, ImageFormat::Png).unwrap();
        out.into_inner()
    }

    fn decode(png: &[u8]) -> RgbImage {
        image::load_from_memory_with_format(png, ImageFormat::Png)
            .unwrap()
            .to_rgb8()
    }

    #[test]
    fn output_is_64x64_png_for_any_aspect() {
        for (w, h) in [
            (300, 100),
            (100, 300),
            (64, 64),
            (10, 10),
            (1, 1),
            (800, 600),
        ] {
            let img = RgbaImage::from_fn(w, h, |x, y| {
                image::Rgba([(x % 256) as u8, (y % 256) as u8, 90, 255])
            });
            let out = process(&png_of(&img), ImageKind::Png).unwrap();
            assert_eq!(&out[..8], b"\x89PNG\r\n\x1a\n");
            assert_eq!(decode(&out).dimensions(), (64, 64), "{w}x{h}");
        }
    }

    #[test]
    fn centre_crop_keeps_the_middle() {
        // 300x100: left third red, middle blue, right third green. The crop is the blue middle.
        let img = RgbaImage::from_fn(300, 100, |x, _| {
            if x < 100 {
                image::Rgba([255, 0, 0, 255])
            } else if x < 200 {
                image::Rgba([0, 0, 255, 255])
            } else {
                image::Rgba([0, 255, 0, 255])
            }
        });
        let out = decode(&process(&png_of(&img), ImageKind::Png).unwrap());
        assert!(out.pixels().all(|p| *p == Rgb([0, 0, 255])));
    }

    #[test]
    fn output_is_posterised_and_blocky() {
        let img = RgbaImage::from_fn(200, 200, |x, y| {
            image::Rgba([(x as u8).wrapping_mul(3), y as u8, (x ^ y) as u8, 255])
        });
        let out = decode(&process(&png_of(&img), ImageKind::Png).unwrap());
        assert!(out.pixels().all(|p| p.0.iter().all(|c| c % 51 == 0)));
        // 2x2 blocks (32px grid scaled by nearest neighbour)
        for y in (0..64).step_by(2) {
            for x in (0..64).step_by(2) {
                assert_eq!(out.get_pixel(x, y), out.get_pixel(x + 1, y + 1));
            }
        }
    }

    #[test]
    fn transparency_is_flattened_and_metadata_is_gone() {
        let img = RgbaImage::from_pixel(80, 80, image::Rgba([255, 255, 255, 0]));
        let out = process(&png_of(&img), ImageKind::Png).unwrap();
        let rgb = decode(&out);
        assert!(
            rgb.pixels().all(|p| p.0[0] < 60),
            "transparent area must not stay white"
        );
        // no ancillary chunks: a plain re-encode only has IHDR/IDAT/IEND (+ nothing textual)
        for tag in [&b"tEXt"[..], b"iTXt", b"zTXt", b"eXIf", b"iCCP"] {
            assert!(
                !out.windows(4).any(|w| w == tag),
                "{:?}",
                String::from_utf8_lossy(tag)
            );
        }
    }

    #[test]
    fn upload_metadata_chunk_is_dropped() {
        let img = RgbaImage::from_pixel(100, 100, image::Rgba([10, 200, 30, 255]));
        let mut png = png_of(&img);
        // splice a tEXt chunk (with a bogus CRC; the decoder ignores ancillary CRC errors) before IEND
        let iend = png.len() - 12;
        let mut chunk = Vec::new();
        let data = b"Comment\0GPS 14.5995N secret";
        chunk.extend((data.len() as u32).to_be_bytes());
        chunk.extend(b"tEXt");
        chunk.extend(data);
        chunk.extend([0, 0, 0, 0]);
        png.splice(iend..iend, chunk);
        let out = process(&png, ImageKind::Png).unwrap();
        assert!(!out.windows(4).any(|w| w == b"tEXt"));
        assert!(!out.windows(3).any(|w| w == b"GPS"));
    }

    #[test]
    fn corrupt_and_oversized_images_are_refused() {
        assert_eq!(
            process(b"\x89PNG\r\n\x1a\n garbage", ImageKind::Png)
                .unwrap_err()
                .code,
            "avatar_unreadable"
        );
        let huge = RgbaImage::from_pixel(4200, 8, image::Rgba([1, 2, 3, 255]));
        assert_eq!(
            process(&png_of(&huge), ImageKind::Png).unwrap_err().code,
            "avatar_unreadable"
        );
    }

    #[test]
    fn max_dimension_solid_png_is_processed_within_the_alloc_cap() {
        // 2048x2048 solid: tiny file, 16 MiB decoded. Must succeed under MAX_ALLOC without full-size copies.
        let img =
            RgbaImage::from_pixel(MAX_DIMENSION, MAX_DIMENSION, image::Rgba([9, 99, 199, 255]));
        let png = png_of(&img);
        assert!(png.len() < 100 * 1024, "{}", png.len());
        let out = decode(&process(&png, ImageKind::Png).unwrap());
        assert_eq!(out.dimensions(), (64, 64));
    }

    #[test]
    fn four_k_png_is_refused_before_decoding() {
        let img = RgbaImage::from_pixel(4096, 4096, image::Rgba([1, 2, 3, 255]));
        assert_eq!(
            process(&png_of(&img), ImageKind::Png).unwrap_err().code,
            "avatar_unreadable"
        );
    }

    #[test]
    fn jpeg_roundtrip() {
        let img = image::RgbImage::from_pixel(120, 90, Rgb([200, 40, 40]));
        let mut out = Cursor::new(Vec::new());
        img.write_to(&mut out, ImageFormat::Jpeg).unwrap();
        let o = decode(&process(&out.into_inner(), ImageKind::Jpeg).unwrap());
        assert_eq!(o.dimensions(), (64, 64));
    }

    #[test]
    fn presets_are_deterministic_distinct_pngs() {
        let all: Vec<_> = (1..=PRESET_COUNT).map(preset_png).collect();
        for (i, p) in all.iter().enumerate() {
            assert_eq!(decode(p).dimensions(), (64, 64));
            assert_eq!(p, &preset_png(i as u8 + 1));
        }
        let uniq: std::collections::HashSet<_> = all.iter().collect();
        assert_eq!(uniq.len(), all.len());
    }

    #[test]
    fn token_and_etag_are_stable_and_key_dependent() {
        assert_eq!(token("k1-0123456789abcdef"), token("k1-0123456789abcdef"));
        assert_ne!(token("k1-0123456789abcdef"), token("k2-0123456789abcdef"));
        assert!(!token("k1-0123456789abcdef").contains("k1-0123"));
        assert_eq!(etag_of(b"x").len(), 16);
    }
}
