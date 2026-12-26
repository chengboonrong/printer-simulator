use crate::Action;
use serde_json::Value;
use std::{
    env,
    error::Error,
    io::{BufRead, BufReader, Write},
    process::{Child, Command, Stdio},
    sync::mpsc,
    thread,
    time::Duration,
};
use tao::event_loop::EventLoopProxy;

pub struct Engine {
    process: Child,
}

impl Engine {
    pub fn launch(events: EventLoopProxy<Action>) -> Result<(Self, String), Box<dyn Error>> {
        let executable = env::current_exe()?;
        let bundle = executable
            .parent()
            .and_then(|p| p.parent())
            .ok_or("App bundle missing")?;
        let process = Command::new(bundle.join("Helpers/PrinterEngine"))
            .arg("--jitless")
            .arg("desktop/engine.mjs")
            .current_dir(bundle.join("Resources"))
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()?;
        let mut engine = Self { process };
        let out = engine
            .process
            .stdout
            .take()
            .ok_or("Printer output missing")?;
        let (ready, port) = mpsc::channel();
        thread::spawn(move || {
            let mut lines = BufReader::new(out).lines().map_while(Result::ok);
            let first = lines
                .next()
                .and_then(|line| serde_json::from_str::<Value>(&line).ok());
            let number = first
                .and_then(|v| v["ready"].as_u64())
                .and_then(|n| u16::try_from(n).ok());
            let _ = ready.send(number);
            for line in lines {
                if let Ok(status) = serde_json::from_str(&line) {
                    let _ = events.send_event(Action::Status(status));
                }
            }
            let _ = events.send_event(Action::Stopped);
        });
        let port = port
            .recv_timeout(Duration::from_secs(10))?
            .ok_or("Printer could not start")?;
        Ok((engine, format!("http://127.0.0.1:{port}/")))
    }

    pub fn send(&mut self, command: Value) -> std::io::Result<()> {
        if let Some(input) = self.process.stdin.as_mut() {
            writeln!(input, "{command}")?;
        }
        Ok(())
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        // Closing stdin shuts down the print sockets, even on a forced GUI exit.
        drop(self.process.stdin.take());
        for _ in 0..40 {
            if let Ok(Some(_)) = self.process.try_wait() {
                return;
            }
            thread::sleep(Duration::from_millis(25));
        }
        let _ = self.process.kill();
        let _ = self.process.wait();
    }
}
