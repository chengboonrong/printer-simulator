use nix::ifaddrs::getifaddrs;
use nix::net::if_::InterfaceFlags;
use serde_json::{Value, json};
use std::net::Ipv4Addr;

#[derive(Clone, Copy, Debug)]
pub struct LocalNet {
    pub address: Ipv4Addr,
    mask: u32,
}

pub fn interfaces() -> Vec<LocalNet> {
    let Ok(all) = getifaddrs() else { return vec![] };
    all.filter_map(|i| {
        if !i.interface_name.starts_with("en") || !i.flags.contains(InterfaceFlags::IFF_UP) {
            return None;
        }
        let address = i.address?.as_sockaddr_in()?.ip();
        let mask = u32::from(i.netmask?.as_sockaddr_in()?.ip());
        (address.is_private() && mask != 0).then_some(LocalNet { address, mask })
    })
    .collect()
}

// Only exact private peers on a directly connected LAN are valid. The user
// supplies the peer, never a listener address or an arbitrary command.
pub fn command(request: &str, networks: &[LocalNet]) -> Result<Value, &'static str> {
    match request {
        "status" | "disable" => return Ok(json!({"action":request})),
        _ => {}
    }
    let ip = request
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
    Ok(json!({"action":"enable", "host":net.address, "client":ip}))
}

#[cfg(test)]
mod tests {
    use super::*;
    const LAN: LocalNet = LocalNet {
        address: Ipv4Addr::new(192, 168, 3, 7),
        mask: 0xffffff00,
    };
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
