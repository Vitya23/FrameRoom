// SPDX-License-Identifier: GPL-3.0-or-later
use super::*;
use std::net::TcpStream;

fn request(port: u16, req: &str, status: u16) -> Vec<u8> {
    let mut socket = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
    socket
        .set_read_timeout(Some(Duration::from_secs(3)))
        .unwrap();
    write!(
        socket,
        "{req} RTSP/1.0\r\nCSeq: 1\r\nContent-Length: 0\r\n\r\n"
    )
    .unwrap();
    let mut buf = [0; 32768];
    let mut n = 0;
    loop {
        let k = socket.read(&mut buf[n..]).unwrap();
        assert!(k > 0);
        n += k;
        if let Some(start) = buf[..n].windows(4).position(|s| s == b"\r\n\r\n") {
            let head = std::str::from_utf8(&buf[..start]).unwrap();
            assert_eq!(
                head.split_whitespace()
                    .nth(1)
                    .unwrap()
                    .parse::<u16>()
                    .unwrap(),
                status
            );
            let len = head
                .lines()
                .find_map(|x| {
                    x.to_lowercase()
                        .strip_prefix("content-length:")
                        .and_then(|s| s.trim().parse::<usize>().ok())
                })
                .unwrap_or(0);
            if n >= start + 4 + len {
                return buf[start + 4..start + 4 + len].to_vec();
            }
        }
    }
}
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn display_and_pin_required() {
    let mut last = None;
    for (height, rate) in [(720, 30), (1080, 60), (1440, 60), (2160, 30)] {
        let (tx, _) = mpsc::sync_channel(2);
        let room = Room::new(tx);
        let mut c = config(
            "F012",
            Ipv4Addr::LOCALHOST.into(),
            room.clone(),
            height,
            rate,
        )
        .unwrap();
        assert_eq!(c.pin, PinMode::OneTime);
        assert!(
            !c.advertise
                && c.trace_log.is_none()
                && c.dump_video.is_none()
                && c.dump_audio.is_none()
        );
        assert!(c.clients.lock().unwrap().is_empty());
        let (prompt, mut prompted) = tokio::sync::mpsc::channel(1);
        c.on_pin = Some(Arc::new(move |code| {
            let _ = prompt.try_send(code.len() == 4 && code.bytes().all(|ch| ch.is_ascii_digit()));
        }));
        let (tx, mut rx) = tokio::sync::mpsc::channel(1);
        c.on_bound = Some(Arc::new(move |a| {
            tx.try_send(a).unwrap();
        }));
        let (stop, done) = tokio::sync::oneshot::channel::<()>();
        let server = tokio::spawn(rust_airplay::serve(c, async move {
            let _ = done.await;
        }));
        let a = tokio::time::timeout(Duration::from_secs(3), rx.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(a.airplay_name, "FrameRoom F012");
        assert_ne!(last.as_ref(), Some(&a.airplay_txt["deviceid"]));
        last = Some(a.airplay_txt["deviceid"].clone());
        assert_eq!(a.airplay_txt["flags"], "0x204");
        assert_eq!(a.raop_txt["sf"], "0x204");
        assert_eq!(a.airplay_txt["features"], a.raop_txt["ft"]);
        let info = request(a.port, "GET /info", 200);
        let data = plist::Value::from_reader(io::Cursor::new(info)).unwrap();
        let dict = data.as_dictionary().unwrap();
        let features = dict["features"].as_unsigned_integer().unwrap();
        let bits: Vec<_> = a.airplay_txt["features"]
            .split(',')
            .map(|part| u64::from_str_radix(part.trim_start_matches("0x"), 16).unwrap())
            .collect();
        assert_eq!(features, bits[0] | bits.get(1).copied().unwrap_or(0) << 32);
        assert_ne!(features & (1 << 27), 0);
        assert_eq!(features & (1 << 42) != 0, height > 1080);
        let display = dict["displays"].as_array().unwrap()[0]
            .as_dictionary()
            .unwrap();
        assert_eq!(
            display["widthPixels"].as_unsigned_integer(),
            Some(height * 16 / 9)
        );
        assert_eq!(display["heightPixels"].as_unsigned_integer(), Some(height));
        assert_eq!(display["maxFPS"].as_unsigned_integer(), Some(rate));
        assert!(prompted.try_recv().is_err());
        request(a.port, "POST /pair-pin-start", 200);
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(2), prompted.recv())
                .await
                .unwrap(),
            Some(true)
        );
        request(a.port, "SETUP rtsp://localhost/1", 470);
        let screen = Screen(room.clone());
        assert!(
            screen
                .open_video(VideoConfig {
                    width: None,
                    height: None,
                    codec: VideoCodec::H264
                })
                .is_err()
        );
        assert!(screen.open_audio(AudioConfig::default()).is_err());
        assert!(!room.paired.load(Ordering::Acquire));
        stop.send(()).unwrap();
        tokio::time::timeout(Duration::from_secs(3), server)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
    }
}
