use super::{
    network::Sharing,
    protocol::{Address, MODEL},
    transport::{Binding, Device, Sockets},
};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    io::{self, ErrorKind},
    net::Ipv4Addr,
    sync::Arc,
};
use tokio::sync::watch;

const TCP: u16 = 9100;
const UDP: u16 = 3289;
const LOCAL: Ipv4Addr = Ipv4Addr::LOCALHOST;

#[derive(Debug)]
pub enum Error {
    Missing,
    Invalid(String),
    Conflict(String),
}
impl Error {
    pub fn invalid(message: &str) -> Self {
        Self::Invalid(message.to_owned())
    }
    pub fn conflict(message: &str) -> Self {
        Self::Conflict(message.to_owned())
    }
}

pub struct Station {
    name: String,
    pub device: Arc<Device>,
    pub local: Binding,
    local_ip: Option<Ipv4Addr>,
    wifi: Option<Binding>,
}

pub struct Printers {
    items: BTreeMap<u32, Station>,
    next: u32,
    pub changed: watch::Sender<()>,
    pub sharing: Option<Sharing>,
}

impl Printers {
    pub fn new(default_ports: bool) -> io::Result<Self> {
        let mut group = Self {
            items: BTreeMap::new(),
            next: 1,
            changed: watch::channel(()).0,
            sharing: None,
        };
        // Preserve another running simulator. Only the local primary can
        // fall back to a free port. All explicit printer IPs use 9100.
        let pair = if default_ports {
            Sockets::local(LOCAL, TCP, UDP).or_else(|e| match e.kind() {
                ErrorKind::AddrInUse => Sockets::local(LOCAL, 0, 0),
                _ => Err(e),
            })?
        } else {
            Sockets::local(LOCAL, 0, 0)?
        };
        group.add("Counter", Some(LOCAL), pair);
        Ok(group)
    }

    fn add(&mut self, name: &str, local_ip: Option<Ipv4Addr>, pair: Sockets) -> u32 {
        let id = self.next;
        self.next += 1;
        let device = Device::new(id, self.changed.clone());
        let local = pair.start(device.clone());
        device.log(format!(
            "Emulating Epson {MODEL} (MAC {})",
            device.identity.mac()
        ));
        self.items.insert(
            id,
            Station {
                name: name.into(),
                device,
                local,
                local_ip,
                wifi: None,
            },
        );
        self.changed.send_replace(());
        id
    }
    pub fn get(&self, id: u32) -> Result<&Station, Error> {
        self.items.get(&id).ok_or(Error::Missing)
    }
    pub fn summary(&self, id: u32) -> Result<Value, Error> {
        let station = self.get(id)?;
        let data = station.device.data.lock();
        let mut summary = json!({"id":id.to_string(),"name":station.name,"tcpPort":station.local.tcp.port(),
             "state":data.state,"jobs":data.jobs.len(),"model":MODEL});
        if let Some(last) = data.jobs.front() {
            summary["lastJob"] = json!(last.id);
        }
        if let Some(ip) = station.local_ip {
            summary["localIp"] = json!(ip);
        }
        if let Some(wifi) = &station.wifi {
            summary["wifiIp"] = json!(wifi.tcp.ip());
        }
        Ok(summary)
    }
    pub fn info(&self, id: u32) -> Result<Value, Error> {
        let station = self.get(id)?;
        let mut info = self.summary(id)?;
        let identity = &station.device.identity;
        info["target"] = if station.local.tcp.ip() == LOCAL {
            json!("10.0.2.2")
        } else {
            json!(station.local.tcp.ip())
        };
        info["sampleSource"] = json!("Mac");
        info["udpPort"] = json!(station.local.udp.port());
        info["serialNumber"] = json!(identity.serial);
        info["macAddress"] = json!(identity.mac());
        info["connections"] = json!(station.device.data.lock().connections());
        Ok(info)
    }
    pub fn list(&self) -> Value {
        let items: Vec<_> = self
            .items
            .keys()
            .filter_map(|&id| self.summary(id).ok())
            .collect();
        json!({"editable":true,"sharing":self.sharing.is_some(),"printers":items})
    }

    pub fn share(&mut self, settings: Sharing) -> Result<(), String> {
        if self.sharing.is_some() {
            return Err("Stop sharing before changing devices.".into());
        }
        if !self.items.keys().eq(settings.addresses.keys()) {
            return Err("Choose a separate IP address for each printer.".into());
        }
        // Reserve every socket before starting any task. If one port is busy,
        // dropping the partial vector synchronously rolls back both protocols.
        let mut pairs = Vec::new();
        for &ip in settings.addresses.values() {
            let address = Address {
                ip,
                mask: settings.net.mask,
            };
            pairs.push(Sockets::bind(address, settings.client, TCP, UDP).map_err(
                |e| match e.kind() {
                    ErrorKind::AddrInUse => format!(
                        "Printer ports are busy on {ip}. Close the other LAN simulator first."
                    ),
                    _ => format!("Cannot share {ip}: {e}"),
                },
            )?);
        }
        for (item, pair) in self.items.values_mut().zip(pairs) {
            item.wifi = Some(pair.start(item.device.clone()));
        }
        self.sharing = Some(settings);
        self.changed.send_replace(());
        Ok(())
    }
    pub fn unshare(&mut self) -> Vec<Binding> {
        self.sharing = None;
        self.changed.send_replace(());
        self.items
            .values_mut()
            .filter_map(|p| p.wifi.take())
            .collect()
    }
    fn editable(&self) -> Result<(), Error> {
        if self.sharing.is_some() {
            return Err(Error::conflict(
                "Stop Wi-Fi sharing before changing printers.",
            ));
        }
        Ok(())
    }

    pub fn save(&mut self, current: Option<u32>, value: Value) -> Result<u32, Error> {
        self.editable()?;
        let bad = || Error::invalid("Invalid printer settings.");
        let obj = value.as_object().ok_or_else(bad)?;
        if obj
            .keys()
            .any(|k| k != "name" && (current.is_some() || k != "localIp"))
        {
            return Err(bad());
        }
        let name = value["name"].as_str().ok_or_else(bad)?.trim();
        if name.is_empty()
            || name.encode_utf16().count() > 40
            || name.chars().any(|c| c.is_ascii_control())
        {
            return Err(Error::invalid("Use a printer name of 1 to 40 characters."));
        }
        if self
            .items
            .iter()
            .any(|(&id, p)| Some(id) != current && name.to_lowercase() == p.name.to_lowercase())
        {
            return Err(Error::invalid("Choose a different name for each printer."));
        }
        if let Some(id) = current {
            self.items.get_mut(&id).ok_or(Error::Missing)?.name = name.into();
            self.changed.send_replace(());
            return Ok(id);
        }
        if self.items.len() >= 12 {
            return Err(Error::conflict(
                "Remove a printer to add another. The limit is 12.",
            ));
        }
        let local_ip = if let Some(ip) = obj.get("localIp") {
            Some(
                ip.as_str()
                    .and_then(|s| s.parse::<Ipv4Addr>().ok())
                    .filter(|a| matches!(a.octets(), [127, 0, 0, 2..=254]))
                    .ok_or_else(|| {
                        Error::invalid("Choose a loopback IP from 127.0.0.2 to 127.0.0.254.")
                    })?,
            )
        } else {
            None
        };
        let pair = match local_ip {
            Some(ip) => Sockets::local(ip, TCP, UDP),
            None => Sockets::local(LOCAL, 0, 0),
        }
        .map_err(|e| match e.kind() {
            ErrorKind::AddrNotAvailable => {
                Error::conflict("Add this local IP to lo0 first, then retry.")
            }
            ErrorKind::AddrInUse => {
                Error::conflict("This IP already has a printer. Choose another.")
            }
            _ => Error::conflict(&e.to_string()),
        })?;
        Ok(self.add(name, local_ip, pair))
    }
    pub fn remove(&mut self, id: u32) -> Result<Binding, Error> {
        self.editable()?;
        if id == 1 {
            return Err(Error::conflict("Keep the primary printer or rename it."));
        }
        let item = self.items.remove(&id).ok_or(Error::Missing)?;
        self.changed.send_replace(());
        Ok(item.local)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> Sharing {
        Sharing {
            client: LOCAL,
            net: crate::network::LocalNet {
                address: LOCAL,
                mask: 0xff000000,
                interface: 0,
            },
            addresses: BTreeMap::from([
                (1, Ipv4Addr::new(127, 0, 0, 2)),
                (2, Ipv4Addr::new(127, 0, 0, 3)),
            ]),
        }
    }

    #[tokio::test]
    async fn incomplete_mapping_never_opens_a_printer() {
        let mut group = Printers::new(false).unwrap();
        assert!(group.share(settings()).is_err());
        assert_eq!(group.list()["sharing"], false);
    }

    // Linux supplies 127/8 without requiring aliases on the user's Mac.
    #[cfg(target_os = "linux")]
    #[tokio::test]
    async fn sharing_rolls_back_on_a_conflict_and_releases_all_ips_on_stop() {
        use tokio::{
            io::{AsyncReadExt, AsyncWriteExt},
            net::TcpStream,
        };
        let mut group = Printers::new(false).unwrap();
        group.save(None, json!({"name":"Kitchen"})).unwrap();
        let one = settings().addresses[&1];
        let two = settings().addresses[&2];
        let busy = std::net::TcpListener::bind((two, TCP)).unwrap();
        assert!(group.share(settings()).is_err());
        assert!(TcpStream::connect((one, TCP)).await.is_err());
        assert!(std::net::UdpSocket::bind((one, UDP)).is_ok());
        drop(busy);
        group.share(settings()).unwrap();
        assert!(group.remove(2).is_err());
        assert!(group.save(None, json!({"name":"Third"})).is_err());
        let mut socket = TcpStream::connect((two, TCP)).await.unwrap();
        socket
            .write_all(include_bytes!("../../samples/label.bin"))
            .await
            .unwrap();
        let mut response = [0; 15];
        socket.read_exact(&mut response).await.unwrap();
        assert_eq!(group.summary(1).unwrap()["jobs"], 0);
        assert_eq!(group.summary(2).unwrap()["jobs"], 1);
        for binding in group.unshare() {
            binding.stop().await;
        }
        assert_eq!(socket.read(&mut response).await.unwrap(), 0);
        assert!(TcpStream::connect((two, TCP)).await.is_err());
        assert_eq!(group.summary(2).unwrap()["jobs"], 1);
        group.share(settings()).unwrap();
    }

    #[tokio::test]
    async fn names_addresses_and_limits_belong_to_one_session() {
        let mut group = Printers::new(false).unwrap();
        assert_eq!(group.list()["printers"][0]["name"], "Counter");
        for name in ["", "Counter", "counter", "test\nstation"] {
            assert!(group.save(None, json!({"name":name})).is_err());
        }
        for ip in [
            "0.0.0.0",
            "127.0.0.1",
            "127.0.0.255",
            "192.168.1.2",
            "127.0.0.2:9100",
        ] {
            assert!(
                group
                    .save(None, json!({"name":"Prep","localIp":ip}))
                    .is_err()
            );
        }
        let id = group.save(None, json!({"name":"Prep"})).unwrap();
        assert_ne!(
            group.info(1).unwrap()["macAddress"],
            group.info(id).unwrap()["macAddress"]
        );
        group
            .get(id)
            .unwrap()
            .device
            .update(json!({"paper":"empty"}))
            .unwrap();
        assert_eq!(group.summary(id).unwrap()["state"]["paper"], "empty");
        assert_eq!(group.summary(1).unwrap()["state"]["paper"], "ok");
        assert_eq!(group.save(Some(id), json!({"name":"Kitchen"})).unwrap(), id);
        assert_eq!(group.summary(id).unwrap()["state"]["paper"], "empty");
        assert!(group.remove(1).is_err());
        group.remove(id).unwrap().stop().await;
        assert!(group.get(id).is_err());
        for n in 2..=12 {
            assert_ne!(group.save(None, json!({"name":n.to_string()})).unwrap(), id);
        }
        assert!(matches!(
            group.save(None, json!({"name":"Extra"})),
            Err(Error::Conflict(_))
        ));
    }
}
