use nix::ifaddrs::getifaddrs;
use nix::net::if_::InterfaceFlags;
use serde_json::Value;
use std::collections::BTreeMap;
use std::{collections::HashSet, net::Ipv4Addr};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LocalNet {
    pub address: Ipv4Addr,
    pub interface: u32,
    pub mask: u32,
}

pub fn interfaces() -> Vec<LocalNet> {
    let Ok(all) = getifaddrs() else { return vec![] };
    all.filter_map(|i| {
        if !i.flags.contains(InterfaceFlags::IFF_UP) {
            return None;
        }
        let interface = i.interface_name.strip_prefix("en")?.parse().ok()?;
        let address = i.address?.as_sockaddr_in()?.ip();
        let mask = u32::from(i.netmask?.as_sockaddr_in()?.ip());
        (address.is_private() && mask != 0).then_some(LocalNet {
            address,
            interface,
            mask,
        })
    })
    .collect()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Sharing {
    pub net: LocalNet,
    pub client: Ipv4Addr,
    pub addresses: BTreeMap<u32, Ipv4Addr>,
}

impl Sharing {
    pub fn available(&self, networks: &[LocalNet]) -> bool {
        let mask = self.net.mask;
        networks.contains(&self.net)
            && !networks.iter().any(|n| n.address == self.client)
            && self.addresses.values().all(|ip| {
                let addr = u32::from(*ip);
                let host = addr & !mask;
                ip.is_private()
                    && host != 0
                    && host != !mask
                    && (addr ^ u32::from(self.client)) & mask == 0
                    && networks
                        .iter()
                        .any(|n| n.address == *ip && n.interface == self.net.interface)
            })
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Command {
    Status,
    Disable,
    Enable(Sharing),
}

// Only the native window can change sharing. Every address must already
// belong to the same private interface as the single selected sender.
pub(crate) fn command(request: &str, networks: &[LocalNet]) -> Result<Command, &'static str> {
    match request {
        "status" => return Ok(Command::Status),
        "disable" => return Ok(Command::Disable),
        _ => {}
    }
    let config = serde_json::from_str::<Value>(request).ok();
    let peer = config
        .as_ref()
        .and_then(|c| c["client"].as_str())
        .unwrap_or(request);
    let ip = peer
        .parse::<Ipv4Addr>()
        .ok()
        .filter(Ipv4Addr::is_private)
        .ok_or("Enter the device’s private IPv4 address.")?;
    if networks.iter().any(|net| net.address == ip) {
        return Err("Enter the sending device’s address, not this Mac’s address.");
    }
    let mut routes = networks.iter().filter(|net| {
        let client = u32::from(ip);
        let id = client & !net.mask;
        (client ^ u32::from(net.address)) & net.mask == 0 && id != 0 && id != !net.mask
    });
    let net = routes
        .next()
        .ok_or("Join the same private Wi-Fi as the device and check its IP address.")?;
    if routes.next().is_some() {
        return Err("Two Mac interfaces match. Disconnect one and try again.");
    }
    let addresses: BTreeMap<u32, Ipv4Addr> = if let Some(mut config) = config {
        serde_json::from_value(config["addresses"].take())
            .map_err(|_| "Choose an IP address for each printer.")?
    } else {
        BTreeMap::from([(1, net.address)])
    };
    if addresses.is_empty() {
        return Err("Assign a Mac IP address to each printer.");
    }
    if addresses.values().collect::<HashSet<_>>().len() != addresses.len() {
        return Err("Each printer needs a different IP address.");
    }
    let sharing = Sharing {
        net: *net,
        client: ip,
        addresses,
    };
    if !sharing.available(networks) {
        return Err("Choose addresses assigned to this Mac on the sending device’s network.");
    }
    Ok(Command::Enable(sharing))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const LAN: LocalNet = LocalNet {
        address: Ipv4Addr::new(192, 168, 3, 7),
        interface: 0,
        mask: 0xffffff00,
    };
    #[test]
    fn sharing_stops_if_an_address_disappears_or_changes_interface() {
        let alias = LocalNet {
            address: Ipv4Addr::new(192, 168, 3, 8),
            mask: u32::MAX,
            ..LAN
        };
        let request =
            json!({"client":"192.168.3.5","addresses":{"1":"192.168.3.7","2":"192.168.3.8"}})
                .to_string();
        let Command::Enable(settings) = command(&request, &[LAN, alias]).unwrap() else {
            panic!("missing share")
        };
        assert!(settings.available(&[LAN, alias]));
        assert!(!settings.available(&[LAN]));
        assert!(!settings.available(&[
            LAN,
            LocalNet {
                interface: 1,
                ..alias
            }
        ]));
        assert!(!settings.available(&[
            LocalNet {
                interface: 1,
                ..LAN
            },
            LocalNet {
                interface: 1,
                ..alias
            }
        ]));
        assert!(!settings.available(&[
            LAN,
            alias,
            LocalNet {
                address: settings.client,
                ..alias
            }
        ]));
    }

    #[test]
    fn assigns_each_printer_a_distinct_local_address_on_the_clients_lan() {
        let alias = LocalNet {
            address: Ipv4Addr::new(192, 168, 3, 8),
            mask: u32::MAX,
            interface: 0,
        };
        let inputs = [LAN, alias];
        let request = |second: &str| {
            let config = json!({"client":"192.168.3.5","addresses":{"1":"192.168.3.7","2":second}});
            command(&config.to_string(), &inputs)
        };
        let Command::Enable(s) = request("192.168.3.8").unwrap() else {
            panic!("expected a valid printer address")
        };
        assert_eq!(s.addresses[&2], alias.address);
        for ip in [
            "192.168.3.7",
            "192.168.3.5",
            "192.168.3.77",
            "127.0.0.1",
            "0.0.0.0",
        ] {
            assert!(request(ip).is_err());
        }
    }
    #[test]
    fn limits_the_listener_to_one_peer() {
        assert_eq!(
            command("192.168.3.5", &[LAN]),
            Ok(Command::Enable(Sharing {
                net: LAN,
                client: Ipv4Addr::new(192, 168, 3, 5),
                addresses: BTreeMap::from([(1, LAN.address)])
            }))
        );
        assert_eq!(command("disable", &[]), Ok(Command::Disable));
        assert_eq!(command("status", &[]), Ok(Command::Status));
        for ip in [
            "192.168.3.7",
            "192.168.3.0",
            "192.168.3.255",
            "192.168.2.1",
            "127.0.0.1",
            "0.0.0.0",
            "1.1.1.1",
            "192.168.3.256",
            "*",
            "host",
            "192.168.3.1/24",
            "::1",
        ] {
            assert!(command(ip, &[LAN]).is_err(), "{ip}");
        }
        assert!(command("192.168.3.5", &[LAN, LAN]).is_err());
        assert!(command("192.168.3.5", &[]).is_err());
    }
}
