// SPDX-License-Identifier: GPL-3.0-or-later
// rust-airplay supplies complete Annex B access units, including parameter sets.
use super::*;
const MAX: usize = 8 * 1024 * 1024;

#[derive(Debug)]
struct Film {
    room: Arc<Room>,
    hevc: bool,
    first: AtomicBool,
    closed: AtomicBool,
}
pub fn open(room: Arc<Room>, codec: VideoCodec) -> Result<Box<dyn VideoStream>, RenderError> {
    let hevc = match codec {
        VideoCodec::H264 => false,
        VideoCodec::H265 => true,
        _ => return Err(RenderError::Unavailable("Unsupported video".into())),
    };
    Ok(Box::new(Film {
        room,
        hevc,
        first: true.into(),
        closed: false.into(),
    }))
}

fn tag(data: &[u8], key: bool, hevc: bool) -> Option<u8> {
    if data.len() > MAX || data.len() < 5 || !data.starts_with(&[0, 0, 0, 1]) {
        return None;
    }
    Some(match (hevc, key) {
        (true, true) => b'H',
        (true, false) => b'h',
        (false, true) => b'K',
        (false, false) => b'V',
    })
}
impl VideoStream for Film {
    fn push(&self, f: VideoFrame) -> Result<(), RenderError> {
        self.room.authorize()?;
        if self.closed.load(Ordering::Acquire) {
            return Err(RenderError::Failed("Closed".into()));
        }
        let Some(t) = tag(&f.data, f.keyframe, self.hevc) else {
            self.room.finish(b'F');
            return Err(RenderError::Failed("Invalid access unit".into()));
        };
        if self.first.load(Ordering::Acquire) {
            if !f.keyframe {
                return Ok(());
            }
            if self.room.playing.swap(true, Ordering::AcqRel) {
                self.room.finish(b'E');
                return Err(RenderError::Failed("Second video stream".into()));
            }
            self.first.store(false, Ordering::Release);
            if packet(b'S', &[]).is_err() {
                self.room.finish(0);
                return Err(RenderError::Failed("Closed".into()));
            }
        }
        packet(t, &f.data).map_err(|_| {
            self.room.finish(0);
            RenderError::Failed("Closed".into())
        })
    }
    fn flush(&self) -> Result<(), RenderError> {
        Ok(())
    }
    fn close(&self) -> Result<(), RenderError> {
        if !self.closed.swap(true, Ordering::AcqRel) && !self.first.load(Ordering::Acquire) {
            self.room.finish(b'E');
        }
        Ok(())
    }
}
impl Drop for Film {
    fn drop(&mut self) {
        let _ = self.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn annex_b() {
        let bytes = [0, 0, 0, 1, 0x65];
        for n in 0..bytes.len() {
            assert_eq!(tag(&bytes[..n], true, false), None);
        }
        assert_eq!(tag(&[0, 0, 0, 4, 1], true, false), None);
        assert_eq!(tag(&bytes, true, false), Some(b'K'));
        assert_eq!(tag(&bytes, false, false), Some(b'V'));
        assert_eq!(tag(&bytes, true, true), Some(b'H'));
        assert_eq!(tag(&bytes, false, true), Some(b'h'));
    }
}
