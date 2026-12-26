//! Sample and custom jobs take the same TCP path as an external POS.
use super::transport::Device;
use std::{
    io,
    net::{Ipv4Addr, SocketAddr},
    time::Duration,
};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::TcpSocket,
    time::timeout,
};

pub const RECEIPT: &[u8] = include_bytes!("../../samples/receipt.bin");
pub const LABEL: &[u8] = include_bytes!("../../samples/label.bin");

pub fn custom(kind: &str, width: u16, height: u16, dots: &[u8]) -> Result<Vec<u8>, &'static str> {
    if !matches!(kind, "receipt" | "label")
        || !matches!(width, 280 | 416 | 576)
        || !(1..=4096).contains(&height)
    {
        return Err("Invalid custom print settings.");
    }
    if dots.len() != usize::from(width / 8) * usize::from(height) || dots.iter().all(|d| *d == 0) {
        return Err("Incomplete or blank print.");
    }
    let mut job = Vec::with_capacity(64 + dots.len());
    job.extend(b"\x1b@");
    if kind == "label" {
        job.extend(b"\x10\x14\x14\0\0\x01\x08");
    } else {
        job.extend(b"\x10\x04\x01");
    }
    // GS 8 L fn 112 stores the bit-packed raster. GS ( L fn 50 prints it.
    job.extend(b"\x1d8L");
    job.extend((10 + dots.len() as u32).to_le_bytes());
    job.extend(b"0p0\x01\x01\x31");
    job.extend(width.to_le_bytes());
    job.extend(height.to_le_bytes());
    job.extend(dots);
    job.extend(b"\x1d(L\x02\x0002\x1dVB\x00\x1d(H\x06\x000\x001003");
    Ok(job)
}

pub async fn send(device: &Device, target: SocketAddr, job: &[u8]) -> Result<(), String> {
    let _busy = device
        .sample
        .try_lock()
        .map_err(|_| "Wait for the current test to finish.")?;
    let state = device.data.lock().state;
    let error = if !state.connected {
        Some("disconnected")
    } else {
        state.blocker()
    };
    if let Some(reason) = error {
        return Err(format!("Printer is {reason}. Check printer settings."));
    }
    let exchange = async {
        let socket = TcpSocket::new_v4()?;
        socket.bind((Ipv4Addr::LOCALHOST, 0).into())?;
        let mut connection = socket.connect(target).await?;
        connection.write_all(job).await?;
        connection.shutdown().await?;
        let mut response = Vec::new();
        connection.take(256).read_to_end(&mut response).await?;
        Ok::<_, io::Error>(response)
    };
    let response = timeout(Duration::from_secs(4), exchange)
        .await
        .map_err(|_| "Printer timeout")?
        .map_err(|e| e.to_string())?;
    let mut ack = *b"7\"0000\0";
    ack[2..6].copy_from_slice(&job[job.len() - 4..]);
    if !response.ends_with(&ack) {
        return Err("No matching acknowledgement. Check the job list before sending again.".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::printers::Printers;
    use base64::{Engine, engine::general_purpose::STANDARD};
    use serde_json::json;

    #[tokio::test]
    async fn custom_rasters_are_preserved_on_the_selected_print_socket() {
        let mut group = Printers::new(false).unwrap();
        let id = group.save(None, json!({"name":"Kitchen"})).unwrap();
        let s = group.get(id).unwrap();
        for (kind, w, h) in [
            ("receipt", 576, 4096),
            ("label", 416, 286),
            ("label", 280, 1),
        ] {
            let dots: Vec<_> = b"\x10\x04\x01\x1dVB\x00\x1d(H\x06\x000\x001003\0\xff"
                .iter()
                .copied()
                .cycle()
                .take(w as usize / 8 * h as usize)
                .collect();
            let packet = custom(kind, w, h, &dots).unwrap();
            send(&s.device, s.local.tcp, &packet).await.unwrap();
            let job = json!(s.device.data.lock().jobs[0]);
            assert_eq!(job["lfc"], kind == "label");
            assert_eq!(job["blocks"][0]["data"], STANDARD.encode(&dots));
            assert_eq!(job["blocks"][1]["type"], "cut");
            assert_eq!(job["warnings"], json!([]));
        }
        assert_eq!(group.summary(1).unwrap()["jobs"], 0);
        s.device.update(json!({"paper":"empty"})).unwrap();
        assert!(
            send(&s.device, s.local.tcp, LABEL)
                .await
                .unwrap_err()
                .contains("paper empty")
        );
        assert_eq!(group.summary(id).unwrap()["jobs"], 3);
        assert!(custom("label", 320, 1, &[1; 40]).is_err());
        assert!(custom("label", 280, 1, &[0; 35]).is_err());
        assert!(custom("label", 280, 1, &[1; 36]).is_err());
        assert!(custom("receipt", 576, 4097, &[1; 72]).is_err());
    }
}
