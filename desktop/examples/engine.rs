//! Run the production engine with ephemeral ports for integration tests.
//! Only this test harness accepts native window requests on standard input.
use printer_simulator::Engine;
use serde_json::json;
use std::io::{self, BufRead, Write};

fn main() -> io::Result<()> {
    let engine = Engine::launch(false, |value| {
        // The browser test may have closed its output pipe before quitting.
        let _ = writeln!(io::stdout().lock(), "{value}");
    })?;
    println!(
        "{}",
        json!({"ready":engine.http.port(),"tcp":engine.tcp.port(),"udp":engine.udp.port()})
    );
    for line in io::stdin().lock().lines() {
        engine.send(line?)?;
    }
    Ok(())
}
