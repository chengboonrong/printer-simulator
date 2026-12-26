use crate::{
    network::{self, Command},
    printers::Printers,
    viewer::{self, Group},
};
use parking_lot::Mutex;
use serde_json::{Value, json};
use std::{
    io,
    net::{Ipv4Addr, SocketAddr},
    sync::{Arc, mpsc},
    thread,
    time::Duration,
};
use tokio::{net::TcpListener, runtime::Builder, sync::mpsc as channel};

type Ports = (SocketAddr, SocketAddr, SocketAddr);

/// A single I/O thread owns every listener and connection in the Mac app.
/// The window is the sole sender of network configuration changes.
pub struct Engine {
    pub http: SocketAddr,
    pub tcp: SocketAddr,
    pub udp: SocketAddr,
    commands: Option<channel::Sender<String>>,
    thread: Option<thread::JoinHandle<()>>,
}

impl Engine {
    pub fn launch(
        default_ports: bool,
        notify: impl Fn(Value) + Send + 'static,
    ) -> io::Result<Self> {
        let (ready, ports) = mpsc::sync_channel(1);
        let (commands, input) = channel::channel(16);
        let runtime = Builder::new_current_thread().enable_all().build()?;
        let thread = thread::Builder::new()
            .name("printer-io".into())
            .spawn(move || {
                if let Err(err) = runtime.block_on(run(default_ports, &ready, input, &notify)) {
                    let _ = ready.send(Err(err));
                }
                notify(json!({"stopped":true}));
            })?;
        let (http, tcp, udp) = ports
            .recv_timeout(Duration::from_secs(10))
            .map_err(|_| io::Error::other("Printer could not start"))??;
        Ok(Self {
            http,
            tcp,
            udp,
            commands: Some(commands),
            thread: Some(thread),
        })
    }

    pub fn send(&self, command: String) -> io::Result<()> {
        self.commands
            .as_ref()
            .ok_or_else(|| io::Error::other("Printer stopped"))?
            .try_send(command)
            .map_err(io::Error::other)
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.commands.take();
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

async fn run(
    default_ports: bool,
    ready: &mpsc::SyncSender<io::Result<Ports>>,
    mut input: channel::Receiver<String>,
    notify: &impl Fn(Value),
) -> io::Result<()> {
    let printers = Printers::new(default_ports)?;
    let printer = printers
        .get(1)
        .map_err(|_| io::Error::other("Primary printer missing"))?;
    let http = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let addresses = (http.local_addr()?, printer.local.tcp, printer.local.udp);
    if ready.send(Ok(addresses)).is_err() {
        return Ok(());
    }

    let group = Arc::new(Mutex::new(printers));
    let server = viewer::serve(http, group.clone());
    tokio::pin!(server);
    let mut check = tokio::time::interval(Duration::from_secs(5));
    loop {
        tokio::select! {
            exit = &mut server => return exit,
            request = input.recv() => {
                let Some(request) = request else { return Ok(()) };
                notify(handle(&group, &request, &network::interfaces()).await);
            }
            _ = check.tick(), if group.lock().sharing.is_some() => {
                let networks = network::interfaces();
                let gone = group.lock().sharing.as_ref().is_some_and(|s| !s.available(&networks));
                if gone {
                    notify(handle(&group, "status", &networks).await);
                }
            }
        }
    }
}

async fn handle(group: &Group, request: &str, networks: &[network::LocalNet]) -> Value {
    let mut error = None;
    let mut closing = Vec::new();
    {
        let mut printers = group.lock();
        if printers
            .sharing
            .as_ref()
            .is_some_and(|s| !s.available(networks))
        {
            closing = printers.unshare();
            error = Some("The Mac network changed. Sharing has stopped.".to_owned());
        } else {
            match network::command(request, networks) {
                Ok(Command::Status) => {}
                Ok(Command::Disable) => closing = printers.unshare(),
                Ok(Command::Enable(settings)) => error = printers.share(settings).err(),
                Err(msg) => error = Some(msg.into()),
            }
        }
    }
    for binding in closing {
        binding.stop().await;
    }
    let printers = group.lock();
    let mut status = match &printers.sharing {
        None => json!({"host":null,"client":null}),
        Some(s) => json!({"host":s.net.address,"client":s.client,"addresses":s.addresses}),
    };
    if let Some(message) = error {
        status["error"] = json!(message);
    }
    status
}
