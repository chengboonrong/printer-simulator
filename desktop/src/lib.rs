mod engine;
pub use engine::Engine;
pub mod network;
mod parser;
mod printers;
mod protocol;
mod samples;
mod transport;
mod viewer;

#[cfg(test)]
mod lifecycle {
    use super::*;
    use serde_json::json;
    use std::{
        net::{TcpStream, UdpSocket},
        sync::mpsc,
        time::Duration,
    };
    #[test]
    fn starts_private_and_releases_all_sockets_on_exit() {
        let (tx, rx) = mpsc::channel();
        let engine = Engine::launch(false, move |s| {
            let _ = tx.send(s);
        })
        .unwrap();
        let tcp = engine.tcp;
        let udp = engine.udp;
        let http = engine.http;
        assert!(tcp.ip().is_loopback() && udp.ip().is_loopback() && http.ip().is_loopback());
        assert!(TcpStream::connect(tcp).is_ok());
        assert!(TcpStream::connect(http).is_ok());
        assert!(UdpSocket::bind(udp).is_err());
        engine.send("status".into()).unwrap();
        let status = rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!(status["client"], json!(null));
        assert_eq!(status["host"], json!(null));
        engine
            .send(r#"{"client":"127.0.0.1","addresses":{"1":"127.0.0.1"}}"#.into())
            .unwrap();
        let denied = rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert!(denied["error"].is_string() && denied["host"].is_null());
        drop(engine);
        assert!(TcpStream::connect(tcp).is_err());
        assert!(TcpStream::connect(http).is_err());
        assert!(UdpSocket::bind(udp).is_ok());
    }
}
