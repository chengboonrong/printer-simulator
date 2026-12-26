//! Per-connection ESC/POS decoder. Frame once, then hand each whole command
//! to the query responder or the printable page. A read can end mid-command.
use super::protocol::{Identity, Replies, State};
use base64::{display::Base64Display, engine::general_purpose::STANDARD};
use bytes::Bytes;
use serde::Serialize;
use std::{io, mem};

const MAX_BYTES: usize = 16 * 1024 * 1024;

#[derive(Clone, Copy, Serialize)]
struct Style {
    bold: bool,
    underline: bool,
    reverse: bool,
    width: u8,
    height: u8,
    font: char,
}
impl Default for Style {
    fn default() -> Self {
        Self {
            bold: false,
            underline: false,
            reverse: false,
            width: 1,
            height: 1,
            font: 'A',
        }
    }
}
#[derive(Serialize)]
struct Run {
    text: String,
    #[serde(flatten)]
    style: Style,
}
#[derive(Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Block {
    Line {
        align: &'static str,
        runs: Vec<Run>,
    },
    Image {
        align: &'static str,
        width: usize,
        height: usize,
        #[serde(serialize_with = "raster")]
        data: Bytes,
    },
    Barcode {
        align: &'static str,
        symbology: String,
        data: String,
    },
    Qrcode {
        align: &'static str,
        data: String,
    },
    Cut,
    Pulse,
}

// Give large rasters their own anonymous pages so clearing history releases
// them immediately. Small labels and stripes stay on the ordinary heap.
fn packed(dots: &[u8]) -> Bytes {
    if dots.len() >= 128 * 1024
        && let Ok(mut pages) = memmap2::MmapMut::map_anon(dots.len())
    {
        pages.copy_from_slice(dots);
        return Bytes::from_owner(pages);
    }
    Bytes::copy_from_slice(dots)
}

// Keep packed printer bytes in history. Only the viewer needs base64.
fn raster<S: serde::Serializer>(dots: &[u8], output: S) -> Result<S::Ok, S::Error> {
    output.collect_str(&Base64Display::new(dots, &STANDARD))
}

#[derive(Serialize)]
pub struct Job {
    pub bytes: usize,
    pub lfc: bool,
    blocks: Vec<Block>,
    pub warnings: Vec<String>,
}

impl Job {
    pub fn block_count(&self) -> usize {
        self.blocks.len()
    }
}

#[derive(Default)]
struct Page {
    bytes: usize,
    stored: Option<Graphic>,
    image_bytes: usize,
    column_feed: bool,
    qr: String,
    style: Style,
    alignment: u8,
    text: String,
    runs: Vec<Run>,
    blocks: Vec<Block>,
    warnings: Vec<String>,
}

struct Graphic {
    width: usize,
    height: usize,
    data: Bytes,
}

#[derive(Default)]
pub struct Decoder {
    pending: Vec<u8>,
    label: bool,
    page: Page,
}

#[derive(Default)]
pub struct Batch {
    pub replies: Replies,
    pub jobs: Vec<Job>,
}

impl Decoder {
    pub fn has_content(&self) -> bool {
        !self.page.text.is_empty() || !self.page.runs.is_empty() || !self.page.blocks.is_empty()
    }

    pub fn finish(&mut self) -> Option<Job> {
        if !self.has_content() {
            return None;
        }
        let mut page = mem::take(&mut self.page);
        page.line(false);
        Some(Job {
            lfc: self.label,
            bytes: page.bytes,
            blocks: page.blocks,
            warnings: page.warnings,
        })
    }

    pub fn feed(&mut self, data: &[u8], id: &Identity, state: State) -> io::Result<Batch> {
        let mut batch = Batch::default();
        let mut bytes = mem::take(&mut self.pending);
        bytes.extend_from_slice(data);
        let mut buf = bytes.as_slice();
        let blocked = state.blocker().is_some();
        if blocked {
            self.page = Page::default();
        }
        while !buf.is_empty() {
            let Some(n) = command_size(buf) else { break };
            if n > MAX_BYTES || self.page.bytes + n > MAX_BYTES {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "Print job too large",
                ));
            }
            let Some((cmd, rest)) = buf.split_at_checked(n) else {
                break;
            };
            buf = rest;
            let replies = &mut batch.replies;
            replies.ended = false;
            if replies.query(cmd, id, state) {
                self.label |= replies.label;
                if replies.ended
                    && let Some(job) = self.finish()
                {
                    batch.jobs.push(job);
                }
            } else if !blocked {
                self.page.bytes += n;
                self.page.print(cmd)?;
            }
        }
        let consumed = bytes.len() - buf.len();
        if buf.len() > MAX_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Incomplete print command too large",
            ));
        }
        if !buf.is_empty() || bytes.capacity() <= 65536 {
            bytes.drain(..consumed);
            self.pending = bytes;
        }
        Ok(batch)
    }
}

// None means even the length field is split across reads.
fn command_size(b: &[u8]) -> Option<usize> {
    Some(match b[0] {
        0x10 => match *b.get(1)? {
            4 => 3,
            0x14 => match *b.get(2)? {
                0x14 => 7,
                7 => 4,
                8 => 10,
                6 => 12,
                1 => 5,
                _ => 3,
            },
            _ => 2,
        },
        0x1b => match *b.get(1)? {
            b'*' => 5 + word(b.get(3..5)?) * if b[2] >= 32 { 3 } else { 1 },
            b'(' => 5 + word(b.get(3..5)?),
            b'&' | b'D' => 4 + b.get(3..)?.iter().position(|n| *n == 0)?,
            0x20
            | 0x21
            | 0x25
            | 0x2b
            | 0x2d
            | 0x33
            | 0x3d
            | 0x3f
            | 0x45..=0x48
            | 0x4a
            | 0x4b
            | 0x4d
            | 0x52
            | 0x54..=0x56
            | 0x61
            | 0x64
            | 0x65
            | 0x6b
            | 0x72
            | 0x74
            | 0x75
            | 0x7b => 3,
            0x24 | 0x5c | 0x63 => 4,
            0x70 => 5,
            0x57 => 10,
            _ => 2,
        },
        0x1d => match *b.get(1)? {
            b'8' => 7 + u32::from_le_bytes(b.get(3..7)?.try_into().ok()?) as usize,
            b'v' => 8 + word(b.get(4..6)?) * word(b.get(6..8)?),
            b'k' => {
                if *b.get(2)? >= 65 {
                    4 + *b.get(3)? as usize
                } else {
                    4 + b.get(3..)?.iter().position(|n| *n == 0)?
                }
            }
            0x21 | 0x2f | 0x42 | 0x45 | 0x48 | 0x49 | 0x54 | 0x61 | 0x62 | 0x66 | 0x68 | 0x72
            | 0x77 => 3,
            0x24 | 0x4c | 0x50 | 0x57 | 0x5c => 4,
            0x5e => 5,
            b'V' => {
                if matches!(*b.get(2)?, 65 | 66 | 97 | 98 | 103 | 104) {
                    4
                } else {
                    3
                }
            }
            b'(' => 5 + word(b.get(3..5)?),
            _ => 2,
        },
        0x1c => match *b.get(1)? {
            b'(' => 5 + word(b.get(3..5)?),
            b'!' | b'-' | b'C' | b'W' => 3,
            b'S' | b'p' => 4,
            _ => 2,
        },
        _ => 1,
    })
}

fn word(b: &[u8]) -> usize {
    u16::from_le_bytes([b[0], b[1]]) as usize
}

fn symbology(code: u8) -> String {
    const CODES: [&str; 15] = [
        "UPC-A",
        "UPC-E",
        "EAN13",
        "EAN8",
        "CODE39",
        "ITF",
        "CODABAR",
        "CODE93",
        "CODE128",
        "GS1-128",
        "GS1 DataBar Omni",
        "GS1 DataBar Truncated",
        "GS1 DataBar Limited",
        "GS1 DataBar Expanded",
        "CODE128 auto",
    ];
    match code {
        0..=6 => CODES[code as usize].into(),
        65..=79 => CODES[(code - 65) as usize].into(),
        _ => format!("type {code}"),
    }
}

impl Page {
    fn align(&self) -> &'static str {
        ["left", "center", "right"][self.alignment as usize]
    }
    fn flush(&mut self) {
        if !self.text.is_empty() {
            self.runs.push(Run {
                text: mem::take(&mut self.text),
                style: self.style,
            });
        }
    }
    fn line(&mut self, force: bool) {
        self.flush();
        if force || !self.runs.is_empty() {
            self.blocks.push(Block::Line {
                align: self.align(),
                runs: mem::take(&mut self.runs),
            });
        }
    }
    fn image(&mut self, width: usize, height: usize, data: Bytes) -> io::Result<()> {
        // One stored image can be printed many times with a tiny command.
        self.image_bytes += data.len();
        if self.image_bytes > MAX_BYTES || width.div_ceil(8) * height > MAX_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Image data too large",
            ));
        }
        self.line(false);
        self.blocks.push(Block::Image {
            align: self.align(),
            width,
            height,
            data,
        });
        Ok(())
    }

    fn graphics(&mut self, data: &[u8]) -> io::Result<()> {
        match data {
            [0x30, 0x70, _, _, _, 0x31 | 0x34, _, _, _, _, dots @ ..] => {
                let width = word(&data[6..]).div_ceil(8) * 8;
                let height = word(&data[8..]);
                self.stored = Some(Graphic {
                    width,
                    height,
                    data: packed(&dots[..(width / 8 * height).min(dots.len())]),
                });
            }
            [0x30, 0x32 | 2, ..] => {
                if let Some(g) = &self.stored {
                    self.image(g.width, g.height, g.data.clone())?;
                }
            }
            _ => {}
        }
        Ok(())
    }
    // ESC * stores 8 or 24 dots vertically. The viewer takes MSB-first rows.
    fn stripe(&mut self, mode: u8, columns: usize, data: &[u8]) -> io::Result<()> {
        let stride = if mode >= 32 { 3 } else { 1 };
        let pitch = columns.div_ceil(8);
        let mut rows = vec![0; pitch * stride * 8];
        for (x, column) in data.chunks_exact(stride).enumerate() {
            for y in 0..stride * 8 {
                if column[y / 8] & (0x80 >> (y % 8)) != 0 {
                    rows[y * pitch + x / 8] |= 0x80 >> (x % 8);
                }
            }
        }
        if columns > 0 {
            self.image(pitch * 8, stride * 8, rows.into())?;
        }
        self.column_feed = true;
        Ok(())
    }
    fn warn(&mut self, prefix: &str, code: u8) {
        if self.warnings.len() < 50 {
            self.warnings.push(format!("{prefix} 0x{code:x}"));
        }
    }
    fn print(&mut self, cmd: &[u8]) -> io::Result<()> {
        if mem::take(&mut self.column_feed) && cmd == b"\n" {
            return Ok(());
        }
        match cmd {
            [b'\n'] => self.line(true),
            [b'\t'] => self.text.push_str("    "),
            [n] if *n >= 32 => self.text.push(char::from(*n)),
            [0x1b, b'@'] => {
                self.line(false);
                self.style = Style::default();
                self.alignment = 0;
            }
            [0x1b, b'a', n] => {
                self.flush();
                self.alignment = n % 3;
            }
            [0x1b, b'E', n] => {
                self.flush();
                self.style.bold = n & 1 != 0;
            }
            [0x1b, b'!', n] => {
                self.flush();
                self.style.font = if n & 1 != 0 { 'B' } else { 'A' };
                self.style.bold = n & 8 != 0;
                self.style.height = 1 + ((n >> 4) & 1);
                self.style.width = 1 + ((n >> 5) & 1);
                self.style.underline = n & 128 != 0;
            }
            [0x1b, b'-', n] => {
                self.flush();
                self.style.underline = matches!(n, 1 | 2 | 49 | 50);
            }
            [0x1b, b'M', n] => {
                self.flush();
                self.style.font = if matches!(n, 1 | 49) { 'B' } else { 'A' };
            }
            [0x1b, b'J', _] => self.line(false),
            [0x1b, b'd', n] => {
                for _ in 0..(*n).max(1) {
                    self.line(true);
                }
            }
            [0x1b, b'*', mode, _, _, dots @ ..] => self.stripe(*mode, word(&cmd[3..]), dots)?,
            [0x1d, b'!', n] => {
                self.flush();
                self.style.width = ((n >> 4) & 7) + 1;
                self.style.height = (n & 7) + 1;
            }
            [0x1d, b'B', n] => {
                self.flush();
                self.style.reverse = n & 1 != 0;
            }
            [0x1d, b'k', code, ..] => {
                self.line(false);
                let raw = if *code >= 65 {
                    &cmd[4..]
                } else {
                    &cmd[3..cmd.len() - 1]
                };
                let data = if matches!(raw, [b'{', b'A'..=b'C', ..]) {
                    &raw[2..]
                } else {
                    raw
                };
                self.blocks.push(Block::Barcode {
                    align: self.align(),
                    symbology: symbology(*code),
                    data: data.iter().copied().map(char::from).collect(),
                });
            }
            [0x1d, b'(', b'k', _, _, b'1', b'P', _, data @ ..] => {
                self.qr = data.iter().copied().map(char::from).collect()
            }
            [0x1d, b'(', b'k', _, _, b'1', b'Q', _, ..] => {
                self.line(false);
                self.image_bytes += self.qr.len();
                if self.image_bytes > MAX_BYTES {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidData,
                        "QR data too large",
                    ));
                }
                self.blocks.push(Block::Qrcode {
                    align: self.align(),
                    data: self.qr.clone(),
                });
            }
            [0x1d, b'8', b'L', ..] => self.graphics(&cmd[7..])?,
            [0x1d, b'(', b'L', ..] => self.graphics(&cmd[5..])?,
            [0x1d, b'v', ..] => {
                self.image(word(&cmd[4..]) * 8, word(&cmd[6..]), packed(&cmd[8..]))?
            }
            [0x1b, b'i' | b'm'] | [0x1d, b'V', ..] => {
                self.line(false);
                self.blocks.push(Block::Cut);
            }
            [0x1b, b'p', ..] | [0x10, 0x14, 1, ..] => {
                self.line(false);
                self.blocks.push(Block::Pulse);
            }
            [0x1b, 0x0c | 0x32 | 0x3c | 0x4c | 0x53 | 0x76]
            | [0x1c, 0x26 | 0x2e]
            | [0x1d, 0x3a | 0x63] => {}
            [0x1b, n] => self.warn("unknown ESC", *n),
            [0x1d, n @ (0x2a | 0x43 | 0x51 | 0x67 | 0x7a)] => self.warn("unsupported GS", *n),
            [0x1d, n] => self.warn("unknown GS", *n),
            [0x1c, n] => self.warn("unknown FS", *n),
            _ => {}
        }
        if self.blocks.len() + self.runs.len() > 65536 {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Too many print elements",
            ));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    use serde_json::json;

    #[test]
    fn reprinting_stored_dots_shares_pixels_and_preserves_the_viewer_format() {
        let mut decoder = Decoder::default();
        let store = b"\x1d(L\r\0\x30\x70\x30\x01\x01\x31\x08\0\x03\0\x10\x04\x01";
        let print = b"\x1d(L\x02\x0002";
        let packet = [store.as_slice(), print, print].concat();
        decoder
            .feed(&packet, &Identity::new(1), State::default())
            .unwrap();
        let job = decoder.finish().unwrap();
        let [Block::Image { data: a, .. }, Block::Image { data: b, .. }] = job.blocks.as_slice()
        else {
            panic!("expected two renderings of the stored graphic")
        };
        assert!(std::ptr::eq(a.as_ptr(), b.as_ptr()));
        for block in json!(job)["blocks"].as_array().unwrap() {
            assert_eq!(block["data"], "EAQB");
        }
    }

    #[test]
    fn incomplete_or_oversized_graphics_do_not_become_jobs() {
        let id = Identity::new(1);
        let mut decoder = Decoder::default();
        for bytes in [
            b"\x1d8L\xff\xff\xff\xff".as_slice(),
            b"\x1dv0\0\xff\xff\xff\xff",
        ] {
            let error = decoder.feed(bytes, &id, State::default()).err().unwrap();
            assert_eq!(error.kind(), io::ErrorKind::InvalidData);
            assert!(decoder.finish().is_none());
        }
        decoder
            .feed(b"\x1dv0\0\x02\0\x01\0\xff", &id, State::default())
            .unwrap();
        assert!(decoder.finish().is_none());
    }

    #[test]
    fn stripe_feed_styles_and_codes_survive_fragmentation() {
        let mut decoder = Decoder::default();
        let id = Identity::new(1);
        let mut data = b"\x1b*\x21\x08\0".to_vec();
        let mut columns = [0u8; 24];
        columns[0] = 128;
        columns[4] = 1;
        columns[23] = 1;
        data.extend(columns);
        data.extend(b"\n\n\x1b!\xb9Special\x1b-\x00\x1dB\x01\x1bM\x00Caf\xe9\n");
        data.extend(b"\x1dkI\x05{Babc\x1d(k\x06\0\x31P0xyz\x1d(k\x03\0\x31Q0\x1dV0");
        for b in data {
            decoder.feed(&[b], &id, State::default()).unwrap();
        }
        let job = json!(decoder.finish().unwrap());
        let blocks = job["blocks"].as_array().unwrap();
        let mut rows = [0u8; 24];
        rows[0] = 128;
        rows[15] = 64;
        rows[23] = 1;
        assert_eq!(blocks[0]["data"], STANDARD.encode(rows));
        assert_eq!(blocks[1]["runs"], json!([]));
        assert_eq!(
            blocks[2]["runs"][0],
            json!({"text":"Special","font":"B","width":2,"height":2,"bold":true,"underline":true,"reverse":false})
        );
        assert_eq!(blocks[2]["runs"][1]["text"], "Café");
        assert_eq!(
            blocks[3],
            json!({"type":"barcode","align":"left","symbology":"CODE128","data":"abc"})
        );
        assert_eq!(
            blocks[4],
            json!({"type":"qrcode","align":"left","data":"xyz"})
        );
        assert_eq!(blocks[5]["type"], "cut");
        assert_eq!(job["warnings"], json!([]));
    }

    #[test]
    fn label_graphics_are_opaque_across_splits_and_acks_separate_jobs() {
        let sample = include_bytes!("../../samples/label.bin");
        let mut decoder = Decoder::default();
        let id = Identity::new(1);
        let mut replies = Vec::new();
        let mut jobs = Vec::new();
        for chunk in sample.chunks(11) {
            let batch = decoder.feed(chunk, &id, State::default()).unwrap();
            replies.extend(batch.replies.bytes);
            jobs.extend(batch.jobs);
        }
        assert_eq!(replies, b"\x14\0\0\x0f9A@\x007\"1002\0");
        assert_eq!(jobs.len(), 1);
        let label = json!(jobs[0]);
        assert_eq!(label["lfc"], true);
        assert_eq!(label["bytes"], 12094);
        assert_eq!(label["blocks"][0]["width"], 416);
        assert_eq!(label["blocks"][0]["height"], 232);
        assert_eq!(label["blocks"][1]["type"], "cut");
        let stream=b"\x1d8L\r\0\0\0\x30\x70\x30\x01\x01\x31\x08\0\x03\0\x10\x04\x01\x1d(L\x02\x0002\x1dVB\0\x1d(H\x06\x000\x0024D2";
        let pair = decoder
            .feed(&stream.repeat(2), &id, State::default())
            .unwrap();
        assert_eq!(pair.jobs.len(), 2);
        assert_eq!(pair.replies.bytes, b"7\"24D2\x007\"24D2\0");
        assert_eq!(json!(pair.jobs[1])["blocks"][0]["data"], "EAQB");
    }

    #[test]
    fn split_receipt_keeps_text_style_and_prints_only_at_job_end() {
        let id = Identity::new(1);
        let mut decoder = Decoder::default();
        let mut jobs = Vec::new();
        let mut replies = Vec::new();
        for b in include_bytes!("../../samples/receipt.bin") {
            let batch = decoder.feed(&[*b], &id, State::default()).unwrap();
            replies.extend(batch.replies.bytes);
            jobs.extend(batch.jobs);
        }
        assert_eq!(replies, b"\x167\"1001\0");
        assert_eq!(jobs.len(), 1);
        let job = json!(jobs[0]);
        assert_eq!(job["lfc"], false);
        assert_eq!(job["bytes"], 381);
        assert_eq!(job["warnings"], json!([]));
        let blocks = job["blocks"].as_array().unwrap();
        assert_eq!(blocks[0]["align"], "center");
        assert_eq!(blocks[0]["runs"][0]["text"], "NORTH PIER BAKERY");
        assert!(blocks.iter().any(|b| {
            b["runs"][0]["bold"] == true
                && b["runs"][0]["text"]
                    .as_str()
                    .is_some_and(|s| s.contains("RM 20.00"))
        }));
        assert_eq!(blocks.last().unwrap()["type"], "cut");
        assert!(decoder.finish().is_none());
    }
}
