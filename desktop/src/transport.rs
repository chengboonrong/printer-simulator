use super::{
    parser::{Decoder, Job},
    protocol::{Address, Identity, State},
};
use parking_lot::Mutex;
use serde::Serialize;
use serde_json::{Value, json};
use std::{
    collections::VecDeque,
    io,
    net::{Ipv4Addr, SocketAddr},
    sync::Arc,
    time::Duration,
};
use time::{OffsetDateTime, macros::format_description};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpSocket, TcpStream, UdpSocket},
    sync::{broadcast, watch},
    task::{JoinHandle, JoinSet},
};
use uuid::Uuid;

fn now() -> String {
    OffsetDateTime::now_utc()
        .format(format_description!(
            "[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z"
        ))
        .unwrap_or_default()
}

#[derive(Serialize)]
pub struct Receipt {
    pub id: Uuid,
    #[serde(rename = "receivedAt")]
    received_at: String,
    peer: SocketAddr,
    #[serde(flatten)]
    job: Job,
}

pub struct Notice {
    pub name: &'static str,
    pub data: String,
}

#[derive(Default)]
pub struct Data {
    pub state: State,
    pub jobs: VecDeque<Receipt>,
    pub logs: VecDeque<String>,
    clients: Vec<SocketAddr>,
}

impl Data {
    pub fn connections(&self) -> usize {
        self.clients.len()
    }
    fn owner(&self) -> u32 {
        // The Android emulator reaches loopback via NAT.
        match self.clients.first().map(SocketAddr::ip) {
            Some(std::net::IpAddr::V4(ip)) if ip.is_loopback() => 0x0a000210,
            Some(std::net::IpAddr::V4(ip)) => ip.into(),
            _ => 0,
        }
    }
}

// Local samples, a POS client and the viewer all use this same device.
pub struct Device {
    pub identity: Identity,
    pub data: Mutex<Data>,
    pub notices: broadcast::Sender<Arc<Notice>>,
    state_tx: broadcast::Sender<State>,
    changed: watch::Sender<()>,
    pub sample: tokio::sync::Mutex<()>,
}

impl Device {
    pub fn new(id: u32, changed: watch::Sender<()>) -> Arc<Self> {
        Arc::new(Self {
            identity: Identity::new(id),
            data: Mutex::default(),
            notices: broadcast::channel(64).0,
            state_tx: broadcast::channel(32).0,
            changed,
            sample: tokio::sync::Mutex::new(()),
        })
    }
    fn send(&self, name: &'static str, data: impl Serialize) {
        if self.notices.receiver_count() > 0
            && let Ok(data) = serde_json::to_string(&data)
        {
            let _ = self.notices.send(Arc::new(Notice { name, data }));
        }
    }
    pub fn log(&self, message: String) {
        let stamp = now();
        let line = format!("{} {message}", stamp.get(11..23).unwrap_or_default());
        self.send("log", &line);
        let mut data = self.data.lock();
        if data.logs.len() >= 500 {
            data.logs.pop_front();
        }
        data.logs.push_back(line);
    }
    pub fn update(&self, patch: Value) -> Result<State, String> {
        let mut data = self.data.lock();
        let previous = data.state;
        data.state.apply(patch)?;
        let next = data.state;
        drop(data);
        if previous != next {
            let _ = self.state_tx.send(next);
            self.send("state", next);
            self.changed.send_replace(());
            self.log(format!("[state] {}", json!(next)));
        }
        Ok(next)
    }
    pub fn clear(&self) {
        self.data.lock().jobs.clear();
        self.send("cleared", json!({}));
        self.changed.send_replace(());
    }
    fn record(&self, peer: SocketAddr, job: Job, reason: &str) {
        let receipt = Receipt {
            id: Uuid::new_v4(),
            received_at: now(),
            peer,
            job,
        };
        let kind = if receipt.job.lfc { "label" } else { "job" };
        let warnings = if receipt.job.warnings.is_empty() {
            String::new()
        } else {
            format!(", warnings: {}", receipt.job.warnings.join("; "))
        };
        self.log(format!(
            "[tcp] {kind} {:.8} from {peer}: {} blocks, {}B ({reason}){warnings}",
            receipt.id.to_string(),
            receipt.job.block_count(),
            receipt.job.bytes
        ));
        self.send("receipt", &receipt);
        let mut data = self.data.lock();
        if data.jobs.len() >= 100 {
            data.jobs.pop_back();
        }
        data.jobs.push_front(receipt);
        self.changed.send_replace(());
    }
    fn connection(&self, peer: SocketAddr, connected: bool) {
        let mut data = self.data.lock();
        if connected {
            data.clients.push(peer);
        } else if let Some(i) = data.clients.iter().position(|c| *c == peer) {
            data.clients.remove(i);
        }
        self.send(
            "connection",
            json!({"peer":peer,"connected":connected,"connections":data.connections()}),
        );
        drop(data);
        self.log(format!(
            "[tcp] {} {peer}",
            if connected {
                "connected"
            } else {
                "disconnected"
            }
        ));
    }
}

// Runs on drop even if the Wi-Fi listener is cancelled during a read.
struct Client(Arc<Device>, SocketAddr);
impl Drop for Client {
    fn drop(&mut self) {
        self.0.connection(self.1, false);
    }
}

impl Client {
    async fn serve(device: Arc<Device>, peer: SocketAddr, mut socket: TcpStream) -> io::Result<()> {
        let mut changes = device.state_tx.subscribe();
        let mut state = device.data.lock().state;
        if !state.connected {
            return Ok(());
        }
        device.connection(peer, true);
        let _client = Self(device.clone(), peer);
        let mut decoder = Decoder::default();
        let mut buf = [0; 8192];
        let mut asb = false;
        let idle = tokio::time::sleep(Duration::ZERO);
        tokio::pin!(idle);
        loop {
            tokio::select! {
                biased;
                change = changes.recv() => {
                    let Ok(next) = change else { break };
                    state = next;
                    if !state.connected {
                        break;
                    }
                    if asb {
                        socket.write_all(&state.asb()).await?;
                    }
                }
                _ = &mut idle, if decoder.has_content() => {
                    if let Some(job) = decoder.finish() && state.blocker().is_none() {
                        device.record(peer, job, "idle");
                    }
                }
                count = socket.read(&mut buf) => {
                    let count = count?;
                    if count == 0 {
                        if let Some(job) = decoder.finish() && state.blocker().is_none() {
                            device.record(peer, job, "disconnect");
                        }
                        break;
                    }
                    let batch = decoder.feed(&buf[..count], &device.identity, state)?;
                    for job in batch.jobs {
                        device.record(peer, job, "job end");
                    }
                    if batch.replies.ended && let Some(reason) = state.blocker() {
                        device.log(format!("[tcp] job from {peer} not printed: {reason}"));
                    }
                    if let Some(enabled) = batch.replies.asb {
                        asb = enabled;
                    }
                    if !batch.replies.bytes.is_empty() {
                        socket.write_all(&batch.replies.bytes).await?;
                    }
                    if decoder.has_content() {
                        idle.as_mut().reset(tokio::time::Instant::now() + Duration::from_secs(2));
                    }
                }
            }
        }
        Ok(())
    }
}

pub struct Sockets {
    listener: TcpListener,
    tcp: SocketAddr,
    query: UdpSocket,
    udp: SocketAddr,
    address: Address,
    sender: Ipv4Addr,
}

pub struct Binding {
    pub tcp: SocketAddr,
    pub udp: SocketAddr,
    task: JoinHandle<()>,
}
impl Binding {
    pub async fn stop(mut self) {
        self.task.abort();
        let _ = (&mut self.task).await;
    }
}
impl Drop for Binding {
    fn drop(&mut self) {
        self.task.abort();
    }
}
impl Sockets {
    pub fn local(ip: Ipv4Addr, tcp: u16, udp: u16) -> io::Result<Self> {
        if !ip.is_loopback() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Expected a local printer address",
            ));
        }
        Self::bind(
            Address {
                ip,
                mask: 0xff000000,
            },
            Ipv4Addr::LOCALHOST,
            tcp,
            udp,
        )
    }
    pub fn bind(address: Address, sender: Ipv4Addr, tcp: u16, udp: u16) -> io::Result<Self> {
        if address.ip.is_unspecified() || sender.is_unspecified() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Specify a printer and sender address",
            ));
        }
        let query = std::net::UdpSocket::bind((address.ip, udp))?;
        query.set_nonblocking(true)?;
        let query = UdpSocket::from_std(query)?;
        let socket = TcpSocket::new_v4()?;
        socket.set_reuseaddr(true)?;
        socket.bind((address.ip, tcp).into())?;
        let listener = socket.listen(128)?;
        Ok(Self {
            tcp: listener.local_addr()?,
            listener,
            udp: query.local_addr()?,
            query,
            address,
            sender,
        })
    }
    fn accepts(&self, peer: SocketAddr) -> bool {
        peer.ip() == self.sender
            || (self.sender == Ipv4Addr::LOCALHOST
                && self.address.ip.is_loopback()
                && peer.ip() == self.address.ip)
    }
    pub fn start(self, device: Arc<Device>) -> Binding {
        let tcp = self.tcp;
        let udp = self.udp;
        device.log(format!("[enpc] discovery listening on UDP {}", udp.port()));
        device.log(format!("[tcp] printer listening on {tcp}"));
        let task = tokio::spawn(async move {
            let mut clients = JoinSet::new();
            let mut packet = [0; 2048];
            loop {
                tokio::select! {
                    accepted = self.listener.accept() => {
                        let Ok((socket, peer)) = accepted else { break };
                        if self.accepts(peer) {
                            clients.spawn(Client::serve(device.clone(), peer, socket));
                        }
                    }
                    result = self.query.recv_from(&mut packet) => {
                        let Ok((n, peer)) = result else { continue };
                        if !self.accepts(peer) {
                            continue;
                        }
                        let owner = {
                            let data = device.data.lock();
                            if !data.state.connected {
                                continue;
                            }
                            data.owner()
                        };
                        if let Some(reply) = device.identity.enpc(&packet[..n], self.address, owner) {
                            let _ = self.query.send_to(&reply, peer).await;
                        }
                    }
                    Some(result) = clients.join_next(), if !clients.is_empty() => {
                        if let Ok(Err(err)) = result && err.kind() == io::ErrorKind::InvalidData {
                            device.log(format!("[tcp] print rejected: {err}"));
                        }
                    }
                }
            }
        });
        Binding { tcp, udp, task }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::time::timeout;

    #[tokio::test]
    async fn raw_text_without_a_job_id_flushes_once_on_idle_and_once_on_close() {
        let device = Device::new(1, watch::channel(()).0);
        let mut events = device.notices.subscribe();
        let binding = Sockets::local(Ipv4Addr::LOCALHOST, 0, 0)
            .unwrap()
            .start(device.clone());
        let mut socket = TcpStream::connect(binding.tcp).await.unwrap();
        socket.write_all(b"first").await.unwrap();
        let started = tokio::time::Instant::now();
        timeout(Duration::from_secs(5), async {
            while events.recv().await.unwrap().name != "receipt" {}
        })
        .await
        .unwrap();
        assert!(started.elapsed() >= Duration::from_millis(1900));
        assert_eq!(device.data.lock().jobs.len(), 1);
        socket.write_all(b"second\x1b\xff").await.unwrap();
        socket.shutdown().await.unwrap();
        assert_eq!(socket.read(&mut [0]).await.unwrap(), 0);
        let data = device.data.lock();
        assert_eq!(data.jobs.len(), 2);
        assert_eq!(
            json!(data.jobs[0])["blocks"][0]["runs"][0]["text"],
            "second"
        );
        assert_eq!(json!(data.jobs[1])["blocks"][0]["runs"][0]["text"], "first");
        assert!(
            data.logs
                .iter()
                .any(|line| line.contains("unknown ESC 0xff"))
        );
    }

    #[tokio::test]
    async fn udp_reports_the_owner_until_tcp_disconnects_and_respects_the_allowed_sender() {
        let device = Device::new(1, watch::channel(()).0);
        let binding = Sockets::local(Ipv4Addr::LOCALHOST, 0, 0)
            .unwrap()
            .start(device.clone());
        let udp = UdpSocket::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let owner = || async {
            udp.send_to(b"EPSONQ\x03\0\0\x17\0\0\0\0", binding.udp)
                .await
                .unwrap();
            let mut reply = [0; 64];
            let (n, from) = timeout(Duration::from_secs(2), udp.recv_from(&mut reply))
                .await
                .unwrap()
                .unwrap();
            assert_eq!(from, binding.udp);
            assert_eq!(n, 18);
            reply[14..18].to_vec()
        };
        assert_eq!(owner().await, [0, 0, 0, 0]);
        let mut tcp = TcpStream::connect(binding.tcp).await.unwrap();
        tcp.write_all(b"\x10\x04\x01").await.unwrap();
        assert_eq!(tcp.read_u8().await.unwrap(), 0x16);
        assert_eq!(owner().await, [10, 0, 2, 16]);
        tcp.shutdown().await.unwrap();
        assert_eq!(tcp.read(&mut [0]).await.unwrap(), 0);
        assert_eq!(owner().await, [0; 4]);
        let blocked = Sockets::bind(
            Address {
                ip: Ipv4Addr::LOCALHOST,
                mask: 0xff000000,
            },
            Ipv4Addr::new(192, 168, 1, 8),
            0,
            0,
        )
        .unwrap()
        .start(device);
        udp.send_to(b"EPSONQ\x03\0\0\x17\0\0\0\0", blocked.udp)
            .await
            .unwrap();
        assert!(
            timeout(Duration::from_millis(120), udp.recv_from(&mut [0; 48]))
                .await
                .is_err()
        );
        let mut denied = TcpStream::connect(blocked.tcp).await.unwrap();
        assert_eq!(denied.read(&mut [0; 1]).await.unwrap(), 0);
        binding.stop().await;
        blocked.stop().await;
    }

    #[tokio::test]
    async fn socket_prints_and_pushes_state_to_a_connected_pos() {
        timeout(Duration::from_secs(4), async {
            let pair = Sockets::local(Ipv4Addr::LOCALHOST, 0, 0).unwrap();
            let device = Device::new(1, watch::channel(()).0);
            let binding = pair.start(device.clone());
            let mut socket = TcpStream::connect(binding.tcp).await.unwrap();
            socket.write_all(b"\x1da\x01").await.unwrap();
            let mut status = [0; 4];
            socket.read_exact(&mut status).await.unwrap();
            assert_eq!(status, [20, 0, 0, 15]);
            device.update(json!({"paper":"empty"})).unwrap();
            socket.read_exact(&mut status).await.unwrap();
            assert_eq!(status, [28, 0, 15, 15]);
            socket
                .write_all(include_bytes!("../../samples/receipt.bin"))
                .await
                .unwrap();
            let mut sensor = [0; 1];
            socket.read_exact(&mut sensor).await.unwrap();
            assert_eq!(sensor, [30]);
            assert!(device.data.lock().jobs.is_empty());
            device.update(json!({"paper":"ok"})).unwrap();
            socket.read_exact(&mut status).await.unwrap();
            assert_eq!(status, [20, 0, 0, 15]);
            socket
                .write_all(include_bytes!("../../samples/label.bin"))
                .await
                .unwrap();
            let mut response = [0; 15];
            socket.read_exact(&mut response).await.unwrap();
            assert_eq!(&response[8..], b"7\"1002\0");
            assert_eq!(device.data.lock().jobs.len(), 1);
            device.update(json!({"connected":false})).unwrap();
            assert_eq!(socket.read(&mut status).await.unwrap(), 0);
            binding.stop().await;
        })
        .await
        .unwrap();
    }
}
