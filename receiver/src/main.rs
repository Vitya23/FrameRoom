// SPDX-License-Identifier: GPL-3.0-or-later
// Each run serves one phone. No session keys or media are written to disk.
mod audio;
mod picture;
use mdns_sd::{IfKind, ServiceDaemon, ServiceInfo};
use rust_airplay::{
    Config,
    discovery::Advertisement,
    render::*,
    server::{DEFAULT_FEATURES, PinMode},
};
use std::io::{self, Read, Write};
use std::net::{IpAddr, Ipv4Addr};
use std::sync::{
    Arc,
    atomic::{AtomicBool, AtomicU32, Ordering},
    mpsc,
};
use std::{thread, time::Duration};
use tokio::sync::Notify;

fn packet(tag: u8, data: &[u8]) -> io::Result<()> {
    let mut out = io::stdout().lock();
    out.write_all(&[tag])?;
    out.write_all(&(data.len() as u32).to_le_bytes())?;
    out.write_all(data)?;
    out.flush()
}

#[derive(Debug)]
struct Room {
    paired: AtomicBool,
    playing: AtomicBool,
    ended: AtomicBool,
    done: Notify,
    volume: AtomicU32,
    sender: mpsc::SyncSender<Vec<u8>>,
}
impl Room {
    fn new(sender: mpsc::SyncSender<Vec<u8>>) -> Arc<Self> {
        Arc::new(Self {
            paired: false.into(),
            playing: false.into(),
            ended: false.into(),
            done: Notify::new(),
            volume: 1f32.to_bits().into(),
            sender,
        })
    }
    fn finish(&self, tag: u8) {
        if !self.ended.swap(true, Ordering::AcqRel) {
            self.playing.store(false, Ordering::Release);
            if tag != 0 {
                let _ = packet(tag, &[]);
            }
            self.done.notify_one();
        }
    }
    fn authorize(&self) -> Result<(), RenderError> {
        if self.paired.load(Ordering::Acquire) && !self.ended.load(Ordering::Acquire) {
            Ok(())
        } else {
            Err(RenderError::Failed("No paired session".into()))
        }
    }
}

#[derive(Debug)]
struct Screen(Arc<Room>);
impl Renderer for Screen {
    fn open_video(&self, c: VideoConfig) -> Result<Box<dyn VideoStream>, RenderError> {
        self.0.authorize()?;
        picture::open(self.0.clone(), c.codec)
    }
    fn open_audio(&self, c: AudioConfig) -> Result<Box<dyn AudioStream>, RenderError> {
        self.0.authorize()?;
        audio::open(self.0.clone(), c)
    }
    fn set_volume(&self, v: Volume) -> Result<(), RenderError> {
        self.0
            .volume
            .store((v.level() as f32).to_bits(), Ordering::Relaxed);
        Ok(())
    }
}

// Separate DNS-SD from the library's all-interface advertiser. Both the listener and
// the address in the records must match the NIC selected in the phone dialog.
struct Bonjour {
    daemon: ServiceDaemon,
    names: Vec<String>,
}
impl Bonjour {
    fn start(address: IpAddr, id: &str, a: Advertisement) -> Result<Self, mdns_sd::Error> {
        let mut service = Self {
            daemon: ServiceDaemon::new()?,
            names: Vec::new(),
        };
        service.daemon.disable_interface(IfKind::All)?;
        service.daemon.enable_interface(IfKind::Addr(address))?;
        let host = format!("frameroom-{id}.local.");
        for (kind, name, props) in [
            ("_airplay._tcp.local.", a.airplay_name, a.airplay_txt),
            ("_raop._tcp.local.", a.raop_name, a.raop_txt),
        ] {
            let info = ServiceInfo::new(kind, &name, &host, address, a.port, props)?;
            let key = info.get_fullname().to_owned();
            service.daemon.register(info)?;
            service.names.push(key);
        }
        Ok(service)
    }
}
impl Drop for Bonjour {
    fn drop(&mut self) {
        for name in &self.names {
            if let Ok(done) = self.daemon.unregister(name) {
                let _ = done.recv_timeout(Duration::from_millis(150));
            }
        }
        let _ = self.daemon.shutdown();
    }
}

fn config(id: &str, addr: IpAddr, room: Arc<Room>, height: u64, rate: u64) -> Option<Config> {
    if id.len() != 4 || !id.as_bytes().iter().all(u8::is_ascii_hexdigit) {
        return None;
    }
    let mut seed = [0; 32];
    getrandom::fill(&mut seed).ok()?;
    let mut cfg = Config::new(
        format!("FrameRoom {id}"),
        seed,
        Arc::new(Screen(room.clone())),
    );
    cfg.bind = addr;
    cfg.port = 0;
    cfg.advertise = false;
    cfg.pin = PinMode::OneTime;
    // iOS screen mirroring uses /pair-pin-start and /pair-setup-pin. Keep this
    // capability in both DNS-SD records and in the GET /info display description.
    const PIN_PAIRING: u64 = 1 << 27;
    const MULTI_CODEC: u64 = 1 << 42;
    cfg.features =
        Some(DEFAULT_FEATURES | PIN_PAIRING | if height > 1080 { MULTI_CODEC } else { 0 });
    cfg.display.width = height * 16 / 9;
    cfg.display.height = height;
    cfg.display.refresh_rate = rate as f64;
    cfg.display.max_fps = rate;
    let pending = room.clone();
    cfg.on_pin = Some(Arc::new(move |pin| {
        if pending.paired.load(Ordering::Acquire) || pending.ended.load(Ordering::Acquire) {
            return;
        }
        if pin.len() != 4
            || !pin.as_bytes().iter().all(u8::is_ascii_digit)
            || packet(b'C', pin.as_bytes()).is_err()
        {
            pending.finish(b'P');
        }
    }));
    cfg.on_client = Some(Arc::new(move |_| {
        if room.paired.swap(true, Ordering::AcqRel) {
            room.finish(b'P');
        } else if packet(b'C', &[]).is_err() {
            room.finish(0);
        }
    }));
    Some(cfg)
}

async fn receive(id: String, address: IpAddr, height: u64, rate: u64) -> Result<(), ()> {
    let (tx, rx) = mpsc::sync_channel(4);
    let room = Room::new(tx);
    let mut cfg = config(&id, address, room.clone(), height, rate).ok_or(())?;
    if let Ok(label) = std::env::var("FR_AIR_LABEL") {
        if !label.is_empty() && label.len() <= 35 && label.chars().count() <= 20
            && label.chars().all(|c| c.is_ascii_alphanumeric()
                || matches!(c, 'А'..='я' | 'Ё' | 'ё' | ' ' | '_' | '-')) {
            cfg.name = format!("FrameRoom {label} {id}");
        }
    }
    let closed = room.clone();
    thread::spawn(move || {
        let _ = io::stdin().read(&mut [0]);
        closed.finish(0);
    });
    thread::spawn(move || {
        for pcm in rx {
            if packet(b'A', &pcm).is_err() {
                break;
            }
        }
    });
    let (tx, mut bound) = tokio::sync::mpsc::channel(1);
    cfg.on_bound = Some(Arc::new(move |adv| {
        let _ = tx.try_send(adv);
    }));
    let (stop, stopping) = tokio::sync::oneshot::channel::<()>();
    let mut server = tokio::spawn(rust_airplay::serve(cfg, async move {
        let _ = stopping.await;
    }));
    let adv = tokio::time::timeout(Duration::from_secs(8), bound.recv())
        .await
        .map_err(|_| ())?
        .ok_or(())?;
    let service = Bonjour::start(address, &id, adv).map_err(|_| ())?;
    let mut tick = tokio::time::interval(Duration::from_millis(750));
    let expires = tokio::time::sleep(Duration::from_secs(180));
    tokio::pin!(expires);
    if packet(b'R', &[]).is_ok() {
        loop {
            tokio::select! {
                _=room.done.notified()=>break,
                _=&mut server=>return Err(()),
                _=&mut expires, if !room.playing.load(Ordering::Acquire)=>{room.finish(b'T');break;}
                _=tick.tick()=>{if packet(b'.',&[]).is_err(){break;}}
            }
        }
    }
    let _ = stop.send(());
    drop(service);
    let _ = tokio::time::timeout(Duration::from_secs(1), server).await;
    Ok(())
}

#[tokio::main(worker_threads = 3)]
async fn main() {
    let mut hello = [0; 8];
    if io::stdin().read_exact(&mut hello).is_err() || &hello != b"FR-AIR2\n" {
        return;
    }
    let mut args = std::env::args().skip(1);
    let Some(id) = args.next() else {
        return;
    };
    let Some(addr) = args
        .next()
        .and_then(|s| s.parse::<Ipv4Addr>().ok())
        .filter(Ipv4Addr::is_private)
    else {
        return;
    };
    let height = match std::env::var("FR_AIR_SIZE").as_deref() {
        Ok("720") => 720,
        Ok("1440") => 1440,
        Ok("2160") => 2160,
        _ => 1080,
    };
    let rate = if std::env::var("FR_AIR_RATE").as_deref() == Ok("30") {
        30
    } else {
        60
    };
    if receive(id, addr.into(), height, rate).await.is_err() {
        let _ = packet(b'N', &[]);
    }
}

#[cfg(test)]
mod tests;
