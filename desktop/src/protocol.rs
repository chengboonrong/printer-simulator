use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Paper {
    #[default]
    Ok,
    NearEnd,
    Empty,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub connected: bool,
    pub online: bool,
    pub cover_open: bool,
    pub paper: Paper,
}

impl Default for State {
    fn default() -> Self {
        Self {
            connected: true,
            online: true,
            cover_open: false,
            paper: Paper::Ok,
        }
    }
}

impl State {
    // Validate the whole patch before changing any printer or notifying clients.
    pub fn apply(&mut self, patch: Value) -> Result<(), String> {
        let Value::Object(fields) = patch else {
            return Err("Expected a JSON object".into());
        };
        let mut next = *self;
        for (key, v) in fields {
            let boolean = || {
                v.as_bool()
                    .ok_or_else(|| format!("\"{key}\" must be a boolean"))
            };
            match key.as_str() {
                "connected" => next.connected = boolean()?,
                "online" => next.online = boolean()?,
                "coverOpen" => next.cover_open = boolean()?,
                "paper" => {
                    next.paper = serde_json::from_value(v)
                        .map_err(|_| "\"paper\" must be one of ok, near-end, empty")?
                }
                _ => return Err(format!("Unknown field \"{key}\"")),
            }
        }
        *self = next;
        Ok(())
    }

    pub fn blocker(self) -> Option<&'static str> {
        if self.cover_open {
            Some("cover open")
        } else if self.paper == Paper::Empty {
            Some("paper empty")
        } else if !self.online {
            Some("offline")
        } else {
            None
        }
    }

    // Four-byte Epson Automatic Status Back.
    pub fn asb(self) -> [u8; 4] {
        let paper = match self.paper {
            Paper::Ok => 0,
            Paper::NearEnd => 3,
            Paper::Empty => 15,
        };
        [
            0x14 | (u8::from(self.blocker().is_some()) << 3) | (u8::from(self.cover_open) << 5),
            0,
            paper,
            15,
        ]
    }
}

pub const MODEL: &str = "TM-L100";
pub const EXTENDED_ASB: [u8; 4] = [0x39, 0x41, 0x40, 0];

#[derive(Clone, Copy)]
pub struct Address {
    pub ip: std::net::Ipv4Addr,
    pub mask: u32,
}

#[derive(Clone)]
pub struct Identity {
    pub serial: String,
    mac: [u8; 6],
}

impl Identity {
    pub fn new(id: u32) -> Self {
        let serial = if id == 1 {
            "TESTL10001".to_owned()
        } else {
            format!("SIM{id:07}")
        };
        // Preserve the synthetic addresses from v1.1 so saved POS profiles still match.
        let hash = sha1_smol::Sha1::from(format!("{MODEL}/{serial}"))
            .digest()
            .bytes();
        Self {
            serial,
            mac: [0x64, 0xeb, 0x8c, hash[0], hash[1], hash[2]],
        }
    }

    pub fn mac(&self) -> String {
        self.mac.map(|n| format!("{n:02X}")).join(":")
    }

    // Epson ENPC, 14-byte big-endian header. Layouts adapted from the MIT
    // Thermal Printer Simulator, as in src/enpc.ts. See THIRD_PARTY_NOTICES.md.
    pub fn enpc(&self, request: &[u8], net: Address, owner: u32) -> Option<Vec<u8>> {
        let header = request.get(..14)?;
        if &header[..5] != b"EPSON" || !matches!(header[5], b'Q' | b'C') {
            return None;
        }
        let mut answer = header.to_vec();
        answer[5] = answer[5].to_ascii_lowercase();
        let mut body = Vec::new();
        let mut status = 0u16;
        let function = u16::from_be_bytes([header[8], header[9]]);
        match (header[5], header[6], function) {
            (b'Q', 0, 0) => {
                body.extend(b"UB-E04");
                body.resize(32, 0);
                body.extend([0, 1, 255, 255, 0x15, 0, 2, 0]);
                body.extend(self.mac);
                body.extend([0, 0, 0, 1, 0, 0, 0, 1]);
            }
            (b'Q', _, 1) => {
                body.resize(6, 0);
                body.extend(b"UB-E04");
                body.resize(42, 0);
                body.extend(MODEL.as_bytes());
                body.resize(170, 0);
            }
            (b'Q', 0, 0x10) => {
                let gateway = if net.ip.is_loopback() {
                    0
                } else {
                    (u32::from(net.ip) & net.mask).wrapping_add(1)
                };
                body.push(1);
                body.extend(self.mac);
                body.extend([0, 0]);
                body.extend(net.ip.octets());
                body.extend(net.mask.to_be_bytes());
                body.extend(gateway.to_be_bytes());
                body.extend([0x80, 0x7c]);
            }
            (b'Q', 3, 0x10 | 0x21) => {
                body.push(0x0e);
                body.extend(State::default().asb());
                body.extend([0xff; 4]);
                body.extend(EXTENDED_ASB);
            }
            (b'Q', 3, 0x17) => body.extend(owner.to_be_bytes()),
            (b'Q', 3, 0) => {
                body.extend([0, 5, 1, 2, 1]);
                body.extend(MODEL.as_bytes());
                body.resize(133, 0);
            }
            (b'C', 3, 0x15) if matches!(&request[12..], [0, 1, 0 | 1]) => body.push(request[14]),
            (b'C', _, 0x16) => {}
            _ => status = 0xffff,
        }
        answer[10..12].copy_from_slice(&status.to_be_bytes());
        answer[12..14].copy_from_slice(&(body.len() as u16).to_be_bytes());
        answer.extend(body);
        Some(answer)
    }
}

#[derive(Default)]
pub struct Replies {
    pub bytes: Vec<u8>,
    pub asb: Option<bool>,
    pub label: bool,
    pub ended: bool,
}

impl Replies {
    // Commands arrive whole. Bytes inside a raster or barcode are never queries.
    pub fn query(&mut self, cmd: &[u8], id: &Identity, state: State) -> bool {
        let out = &mut self.bytes;
        match cmd {
            [0x10, 4, n] => out.push(match n {
                2 => {
                    0x12 | (u8::from(state.cover_open) << 2)
                        | (u8::from(state.paper == Paper::Empty) << 5)
                }
                3 => 0x12,
                4 => match state.paper {
                    Paper::Ok => 0x12,
                    Paper::NearEnd => 0x1e,
                    Paper::Empty => 0x7e,
                },
                _ => 0x16 | (u8::from(state.blocker().is_some()) << 3),
            }),
            [0x10, 0x14, 0x14, 0, 0, 1, 8] => {
                self.label = true;
                out.extend(state.asb());
                out.extend(EXTENDED_ASB);
            }
            [0x10, 0x14, 7, n] => out.extend(match n {
                1 => state.asb(),
                2 => EXTENDED_ASB,
                _ => [0x37, 0x23, 0x30, 0],
            }),
            [0x10, 0x14, 8, ..] => out.extend(b"7%\0"),
            [0x10, 0x14, 6, ..] => out.extend(b"7\\0\0"),
            [0x1b, b'=', _] => {}
            [0x1c, b'(', b'e', ..] => {
                if matches!(&cmd[5..],[0x33,n,..] if *n!=0) {
                    out.extend(EXTENDED_ASB);
                }
            }
            [0x1d, b'I', n] => match n {
                1 | 49 => out.push(0x20),
                2 | 50 => out.push(2),
                3 | 51 => out.push(0),
                33 => out.extend([0x3d, 0x21, 0, 0, 0, 0]),
                110 => out.extend(b"=n\0"),
                n => {
                    let value = match n {
                        36 => "155",
                        65 | 97 => "1.00",
                        66 | 98 => "EPSON",
                        67 | 99 => MODEL,
                        68 | 100 => &id.serial,
                        69 | 101 => "EN",
                        _ => "",
                    };
                    out.push(b'_');
                    out.extend(value.as_bytes());
                    out.push(0);
                }
            },
            [0x1d, b'r', _] => out.push(0),
            [0x1d, b'a', n] => {
                self.asb = Some(*n != 0);
                if *n != 0 {
                    out.extend(state.asb());
                }
            }
            [0x1d, b'(', b'E', _, _, payload @ ..] => {
                if let [6, key, ..] = payload {
                    let value = if *key == 3 { 6 } else { 0 };
                    out.extend(format!("7'{key}\x1f{value}\0").as_bytes());
                }
            }
            [0x1d, b'(', b'H', _, _, payload @ ..] => {
                if let [0x30, _, a, b, c, d] = payload {
                    self.ended = true;
                    if state.blocker().is_none() {
                        out.extend([0x37, 0x22, *a, *b, *c, *d, 0]);
                    }
                }
            }
            _ => return false,
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_id_and_acknowledgement_follow_the_printers_state() {
        let id = Identity::new(1);
        let mut out = Replies::default();
        let mut state = State::default();
        for cmd in [
            b"\x10\x14\x14\0\0\x01\x08".as_slice(),
            b"\x1dIC",
            b"\x1da\x01",
            b"\x1d(H\x06\x000\x001234",
        ] {
            assert!(out.query(cmd, &id, state));
        }
        assert_eq!(
            out.bytes,
            b"\x14\0\0\x0f9A@\0_TM-L100\0\x14\0\0\x0f7\"1234\0"
        );
        assert!(out.label && out.ended);
        assert_eq!(out.asb, Some(true));
        state.paper = Paper::Empty;
        let mut blocked = Replies::default();
        assert!(blocked.query(b"\x10\x04\x04", &id, state));
        assert!(blocked.query(b"\x1d(H\x06\x000\x001234", &id, state));
        assert_eq!(blocked.bytes, [0x7e]);
        assert!(blocked.ended);
    }

    #[test]
    fn discovery_uses_each_printers_own_mac_ip_and_port_owner() {
        let id = Identity::new(1);
        assert_eq!(id.mac(), "64:EB:8C:95:98:4B");
        assert_ne!(id.mac(), Identity::new(2).mac());
        let net = Address {
            ip: std::net::Ipv4Addr::LOCALHOST,
            mask: 0xff000000,
        };
        let reply = id.enpc(b"EPSONQ\0\0\0\x10\0\0\0\0", net, 0).unwrap();
        assert_eq!(&reply[23..27], &[127, 0, 0, 1]);
        let owner = id
            .enpc(b"EPSONQ\x03\0\0\x17\0\0\0\0", net, 0x0a000210)
            .unwrap();
        assert_eq!(&owner[14..], &[10, 0, 2, 16]);
        for k in [0, 1, 2] {
            let mut request = b"EPSONC\x03\0\0\x15\0\0\0\x01\0".to_vec();
            request[14] = k;
            let response = id.enpc(&request, net, 0).unwrap();
            request[5] = b'c';
            if k < 2 {
                assert_eq!(response, request);
            } else {
                assert_eq!(&response[10..], &[255, 255, 0, 0]);
            }
        }
        assert!(id.enpc(b"bad", net, 0).is_none());
    }

    #[test]
    fn label_status_reflects_cover_and_paper_without_printing() {
        let mut state = State::default();
        assert_eq!(state.asb(), [0x14, 0, 0, 15]);
        state
            .apply(serde_json::json!({"paper":"near-end"}))
            .unwrap();
        assert_eq!(state.asb(), [0x14, 0, 3, 15]);
        state
            .apply(serde_json::json!({"coverOpen":true,"paper":"empty"}))
            .unwrap();
        assert_eq!(state.asb(), [0x3c, 0, 15, 15]);
        assert_eq!(state.blocker(), Some("cover open"));
        assert!(state.apply(serde_json::json!({"paper":"full"})).is_err());
    }
}
