// SPDX-License-Identifier: GPL-3.0-or-later
// Standalone FrameRoom receiver. No app profile, desktop capture or viewer credentials.
// IPC: one byte tag, u32 LE payload length, payload. Stdout is a binary pipe.
mod picture;
use shairplay::{
    AudioFormat, AudioHandler, AudioSession, BindConfig, MdnsScope, MdnsScopeApplied,
    MemoryPairingStore, PacketKind, PairingStore, RaopServer, VideoHandler, VideoPacket,
    VideoSession,
};
use std::io::{self, Read, Write};
use std::net::{IpAddr, Ipv4Addr};
use std::sync::atomic::AtomicU32;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, mpsc};
use std::{thread, time::Duration};
use tokio::sync::Notify;

fn packet(tag: u8, data: &[u8]) -> io::Result<()> {
    let mut out = io::stdout().lock();
    out.write_all(&[tag])?;
    out.write_all(&(data.len() as u32).to_le_bytes())?;
    out.write_all(data)?;
    out.flush()
}

#[derive(Default)]
struct Format {
    rate: u32,
    channels: usize,
    volume: f32,
    phase: u32,
    prev: [f32; 2],
}

impl Format {
    // The panel already has a low-latency 48 kHz stereo PCM16 AudioWorklet.
    fn convert(&mut self, data: &[f32]) -> Vec<u8> {
        let mut out = Vec::with_capacity(data.len() * 3);
        if !(8000..=96000).contains(&self.rate) || !(1..=2).contains(&self.channels) {
            return out;
        }
        for sample in data.chunks_exact(self.channels) {
            let next = [sample[0], sample[self.channels - 1]];
            while self.phase < 48000 {
                let t = self.phase as f32 / 48000.;
                for (a, b) in self.prev.iter().zip(next) {
                    let x = (a + (b - a) * t) * self.volume;
                    out.extend_from_slice(&((x.clamp(-1., 1.) * 32767.) as i16).to_le_bytes());
                }
                self.phase += self.rate;
            }
            self.phase -= 48000;
            self.prev = next;
        }
        out
    }
}

#[derive(Clone)]
struct Room {
    paired: Arc<MemoryPairingStore>,
    active: Arc<AtomicBool>,
    volume: Arc<AtomicU32>,
    ended: Arc<Notify>,
    sender: mpsc::SyncSender<Vec<u8>>,
}
impl Room {
    fn fail(&self, tag: u8) {
        let _ = packet(tag, &[]);
        self.ended.notify_one();
    }
}

struct Sound {
    session: Room,
    format: Format,
}
impl AudioHandler for Room {
    fn audio_init(&self, format: AudioFormat) -> Box<dyn AudioSession> {
        Box::new(Sound {
            session: self.clone(),
            format: Format {
                rate: format.sample_rate,
                channels: format.channels as usize,
                ..Default::default()
            },
        })
    }
    fn on_volume(&self, db: f32) {
        let value = if db <= -144. {
            0.
        } else {
            10f32.powf(db.min(0.) / 20.)
        };
        self.volume.store(value.to_bits(), Ordering::Relaxed);
    }
}
impl AudioSession for Sound {
    fn audio_process(&mut self, data: &[f32]) {
        if !self.session.active.load(Ordering::Acquire) || data.len() > 32768 {
            return;
        }
        self.format.volume = f32::from_bits(self.session.volume.load(Ordering::Relaxed));
        let chunk = self.format.convert(data);
        if !chunk.is_empty() {
            let _ = self.session.sender.try_send(chunk);
        }
    }
    fn audio_flush(&mut self) {
        self.format.phase = 0;
        self.format.prev = [0.; 2];
    }
}
struct Film {
    session: Room,
    picture: picture::Picture,
    showing: bool,
    closed: bool,
}
impl VideoHandler for Room {
    fn video_init(&self) -> Box<dyn VideoSession> {
        Box::new(Film {
            session: self.clone(),
            picture: Default::default(),
            showing: false,
            closed: false,
        })
    }
}
impl VideoSession for Film {
    fn on_video(&mut self, video: VideoPacket) {
        if self.closed {
            return;
        }
        if !self.session.paired.has_any_pairing() {
            self.closed = true;
            self.session.fail(b'P');
            return;
        }
        let data = &video.payload;
        match video.kind {
            PacketKind::AvcC | PacketKind::HvcC => {
                if self
                    .picture
                    .configure(data, video.kind == PacketKind::HvcC)
                    .is_none()
                {
                    self.session.fail(b'F');
                }
            }
            PacketKind::Payload => {
                let Some((tag, picture)) = self.picture.convert(data) else {
                    return;
                };
                if !self.showing {
                    if self.session.active.swap(true, Ordering::AcqRel) {
                        self.session.fail(b'E');
                        return;
                    }
                    self.showing = true;
                    if packet(b'S', &[]).is_err() {
                        self.session.ended.notify_one();
                        return;
                    }
                }
                if packet(tag, &picture).is_err() {
                    self.session.ended.notify_one();
                }
            }
            _ => {}
        }
    }
    fn on_video_end(&mut self) {
        if self.showing && !self.closed {
            self.session.active.store(false, Ordering::Release);
            self.session.fail(b'E');
        }
        self.closed = true;
    }
}
impl Drop for Film {
    fn drop(&mut self) {
        self.on_video_end();
    }
}

fn fresh_code() -> Option<String> {
    loop {
        let n = getrandom::u32().ok()?;
        if n < 4_294_962_000 {
            return Some((1000 + n % 9000).to_string());
        }
    }
}

#[tokio::main(worker_threads = 3)]
async fn main() {
    let mut hello = [0; 8];
    if io::stdin().read_exact(&mut hello).is_err() || &hello != b"FR-AIR2\n" {
        return;
    }
    let mut args = std::env::args().skip(1);
    let name = match args.next() {
        Some(s) if s.len() == 4 && s.bytes().all(|c| c.is_ascii_hexdigit()) => {
            format!("FrameRoom {s}")
        }
        _ => return,
    };
    let Some(address) = args.next().and_then(|s| s.parse::<Ipv4Addr>().ok()) else {
        return;
    };
    if !address.is_private() {
        return;
    }
    let addr = IpAddr::V4(address);
    let Some(code) = fresh_code() else { return };
    let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(4);
    let done = Arc::new(Notify::new());
    let session = Arc::new(Room {
        paired: Arc::new(MemoryPairingStore::default()),
        volume: Arc::new(AtomicU32::new(1f32.to_bits())),
        active: Arc::new(AtomicBool::new(false)),
        sender: tx,
        ended: done.clone(),
    });
    let closed = done.clone();
    thread::spawn(move || {
        let _ = io::stdin().read(&mut [0]);
        closed.notify_one();
    });
    thread::spawn(move || {
        for pcm in rx {
            if packet(b'A', &pcm).is_err() {
                break;
            }
        }
    });
    let bind = BindConfig {
        bind_addrs: vec![addr],
        port: 7000,
        auto_port: true,
    };
    let Ok(mut receiver) = RaopServer::builder()
        .name(name)
        .bind(bind)
        .mdns_scope(MdnsScope::Addrs(vec![addr]))
        .pin(code.clone())
        .pairing_store(session.paired.clone())
        .output_max_channels(2)
        .max_clients(5)
        .video_handler(session.clone())
        .build(session.clone())
    else {
        let _ = packet(b'X', &[]);
        return;
    };
    if !matches!(
        tokio::time::timeout(Duration::from_secs(8), receiver.start()).await,
        Ok(Ok(()))
    ) || !receiver.is_running()
        || !matches!(receiver.mdns_scope_applied(),Some(MdnsScopeApplied::Interfaces(ids)) if !ids.is_empty())
    {
        let _ = packet(b'N', &[]);
        receiver.stop().await;
        return;
    }
    let mut tick = tokio::time::interval(Duration::from_millis(750));
    let timeout = tokio::time::sleep(Duration::from_secs(180));
    tokio::pin!(timeout);
    let mut waiting = true;
    if packet(b'R', &[]).is_ok() && packet(b'C', code.as_bytes()).is_ok() {
        loop {
            tokio::select! {
                _=done.notified()=>break,
                _=&mut timeout, if !session.active.load(Ordering::Acquire)=>{let _=packet(b'T',&[]);break;}
                _=tick.tick()=>{
                    if waiting&&session.paired.has_any_pairing(){waiting=false;let _=packet(b'C',&[]);}
                    if packet(b'.',&[]).is_err(){break;}
                }
            }
        }
    }
    receiver.stop().await;
}
#[cfg(test)]
mod tests {
    use super::*;
    // The build test sets CI to disable Bonjour. Read only our own loopback
    // receiver's public display description, without pairing or media.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn display_offer() {
        if std::env::var("FR_DISPLAY_TEST").is_err() {
            return;
        }
        assert!(std::env::var("CI").is_ok());
        let height = std::env::var("FR_AIR_SIZE")
            .unwrap()
            .parse::<u64>()
            .unwrap();
        let rate = std::env::var("FR_AIR_RATE")
            .unwrap()
            .parse::<u64>()
            .unwrap();
        let (tx, _rx) = mpsc::sync_channel(2);
        let room = Arc::new(Room {
            paired: Default::default(),
            volume: Arc::new(AtomicU32::new(1f32.to_bits())),
            active: Default::default(),
            ended: Default::default(),
            sender: tx,
        });
        let mut server = RaopServer::builder()
            .name("FrameRoom local test")
            .bind(BindConfig {
                bind_addrs: vec![IpAddr::V4(Ipv4Addr::LOCALHOST)],
                port: 0,
                auto_port: false,
            })
            .pin(fresh_code().unwrap())
            .pairing_store(room.paired.clone())
            .video_handler(room.clone())
            .build(room)
            .unwrap();
        server.start().await.unwrap();
        let info = server.service_info();
        let features = info
            .airplay_txt
            .iter()
            .find(|(k, _)| k == "features")
            .unwrap()
            .1
            .as_str();
        let high = features
            .split(',')
            .nth(1)
            .map(|s| u64::from_str_radix(s.trim_start_matches("0x"), 16).unwrap())
            .unwrap_or(0);
        assert_eq!(high & (1 << 10) != 0, height > 1080);
        let mut socket = std::net::TcpStream::connect((Ipv4Addr::LOCALHOST, info.port)).unwrap();
        socket
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        socket
            .write_all(b"GET /info RTSP/1.0\r\nCSeq: 1\r\n\r\n")
            .unwrap();
        let mut buf = [0u8; 32768];
        let mut n = 0;
        let data = loop {
            let k = socket.read(&mut buf[n..]).unwrap();
            assert!(k > 0);
            n += k;
            if let Some(start) = buf[..n].windows(4).position(|x| x == b"\r\n\r\n") {
                let head = std::str::from_utf8(&buf[..start]).unwrap();
                assert!(head.lines().next().unwrap().contains(" 200 "));
                let len = head
                    .lines()
                    .find_map(|x| {
                        x.to_lowercase()
                            .strip_prefix("content-length:")
                            .and_then(|s| s.trim().parse::<usize>().ok())
                    })
                    .unwrap();
                if n >= start + 4 + len {
                    break &buf[start + 4..start + 4 + len];
                }
            }
        };
        let v = plist::Value::from_reader(std::io::Cursor::new(data)).unwrap();
        let display = v.as_dictionary().unwrap()["displays"].as_array().unwrap()[0]
            .as_dictionary()
            .unwrap();
        assert_eq!(
            display["widthPixels"].as_unsigned_integer(),
            Some(height * 16 / 9)
        );
        assert_eq!(display["heightPixels"].as_unsigned_integer(), Some(height));
        assert_eq!(display["maxFPS"].as_unsigned_integer(), Some(rate));
        drop(socket);
        server.stop().await;
    }
    #[test]
    fn stereo_timing_and_mute() {
        let mut fmt = Format {
            rate: 44100,
            channels: 1,
            volume: 1.,
            ..Default::default()
        };
        let mut pcm = vec![];
        for _ in 0..10 {
            pcm.extend(fmt.convert(&[0.25; 441]));
        }
        assert_eq!(pcm.len(), 4800 * 4);
        assert_eq!(&pcm[12..16], &[255, 31, 255, 31]);
        fmt.volume = 0.;
        assert!(fmt.convert(&[1.; 441]).iter().all(|x| *x == 0));
    }
}
