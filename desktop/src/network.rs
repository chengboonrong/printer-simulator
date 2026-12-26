use nix::ifaddrs::getifaddrs;
use nix::net::if_::InterfaceFlags;
use serde_json::{Value, json};
use std::{collections::HashSet, net::Ipv4Addr};

#[derive(Clone, Copy, Debug)]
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

// The native window accepts one peer and a selection of already assigned IPs.
pub fn command(request: &str, networks: &[LocalNet]) -> Result<Value, &'static str> {
    match request {
        "status" | "disable" => return Ok(json!({"action":request})),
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
    let mut command = json!({"action":"enable", "host":net.address, "client":ip});
    if let Some(config) = config {
        let addresses = config["addresses"]
            .as_object()
            .filter(|a| !a.is_empty())
            .ok_or("Assign a Mac IP address to each printer.")?;
        let mut used = HashSet::new();
        for value in addresses.values() {
            let selected = value
                .as_str()
                .and_then(|s| s.parse::<Ipv4Addr>().ok())
                .ok_or("Choose an IP address for each printer.")?;
            if !used.insert(selected) {
                return Err("Each printer needs a different IP address.");
            }
            if !networks
                .iter()
                .any(|n| n.address == selected && n.interface == net.interface)
                || (u32::from(selected) ^ u32::from(ip)) & net.mask != 0
            {
                return Err(
                    "Choose addresses assigned to this Mac on the sending device’s network.",
                );
            }
        }
        command["addresses"] = config["addresses"].clone();
    }
    Ok(command)
}

#[cfg(test)]
mod tests {
    use super::*;
    const LAN: LocalNet = LocalNet {
        address: Ipv4Addr::new(192, 168, 3, 7),
        interface: 0,
        mask: 0xffffff00,
    };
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
        assert_eq!(
            request("192.168.3.8").unwrap()["addresses"]["2"],
            "192.168.3.8"
        );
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
            Ok(json!({"action":"enable","host":"192.168.3.7","client":"192.168.3.5"}))
        );
        assert_eq!(command("disable", &[]), Ok(json!({"action":"disable"})));
        assert_eq!(command("status", &[]), Ok(json!({"action":"status"})));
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
