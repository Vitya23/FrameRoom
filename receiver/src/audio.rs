// SPDX-License-Identifier: GPL-3.0-or-later
use super::*;
use rusty_aac::decode::Decoder as Eld;
use std::sync::Mutex;
use symphonia::core::{
    audio::SampleBuffer,
    codecs::{CODEC_TYPE_ALAC, CodecParameters, Decoder as Alac},
    formats::Packet,
};

enum Decoder {
    Aac(Box<Eld>),
    Alac(Box<dyn Alac>),
}
fn invalid() -> RenderError {
    RenderError::Failed("Unexpected iPhone audio format".into())
}

impl Decoder {
    fn new(c: AudioConfig) -> Result<Self, RenderError> {
        if c.sample_rate != 44_100 || c.channels != 2 {
            return Err(invalid());
        }
        match c.codec {
            AudioCodec::AacEld => {
                // MPEG-4 AudioSpecificConfig, object type 39, 44.1 kHz stereo,
                // 480 or 512 samples per channel. Decode raw packets without ADTS probing.
                let frame = match c.samples_per_frame {
                    480 => 0x50,
                    512 => 0x40,
                    _ => return Err(invalid()),
                };
                let asc =
                    rusty_aac::config::parse(&[0xf8, 0xe8, frame, 0]).map_err(|_| invalid())?;
                let decoder = Eld::with_stream_config(asc).map_err(|_| invalid())?;
                Ok(Self::Aac(Box::new(decoder)))
            }
            AudioCodec::Alac if (1..=4096).contains(&c.samples_per_frame) => {
                let mut cookie = Vec::with_capacity(24);
                cookie.extend_from_slice(&u32::from(c.samples_per_frame).to_be_bytes());
                cookie.extend_from_slice(&[0, 16, 40, 10, 14, 2, 0, 255]);
                cookie.extend_from_slice(&[0; 8]);
                cookie.extend_from_slice(&c.sample_rate.to_be_bytes());
                let mut params = CodecParameters::new();
                params
                    .for_codec(CODEC_TYPE_ALAC)
                    .with_extra_data(cookie.into_boxed_slice());
                symphonia::default::get_codecs()
                    .make(&params, &Default::default())
                    .map(Self::Alac)
                    .map_err(|_| invalid())
            }
            _ => Err(invalid()),
        }
    }
    fn samples(&mut self, f: AudioFrame) -> Result<Vec<f32>, RenderError> {
        if f.data.is_empty() || f.data.len() > 65536 {
            return Err(invalid());
        }
        match self {
            Self::Aac(d) => {
                let audio = d.decode(&f.data, None).map_err(|_| invalid())?;
                if audio.channels != 2 || audio.sample_rate != 44100 {
                    return Err(invalid());
                }
                Ok(audio.samples)
            }
            Self::Alac(d) => {
                let frame = d
                    .decode(&Packet::new_from_boxed_slice(
                        0,
                        f.timestamp,
                        0,
                        f.data.into_boxed_slice(),
                    ))
                    .map_err(|_| invalid())?;
                let spec = *frame.spec();
                if spec.rate != 44100 || spec.channels.count() != 2 || frame.capacity() > 4096 {
                    return Err(invalid());
                }
                let mut samples = SampleBuffer::<f32>::new(frame.capacity() as u64, spec);
                samples.copy_interleaved_ref(frame);
                Ok(samples.samples().to_vec())
            }
        }
    }
}

struct Sound {
    room: Arc<Room>,
    config: AudioConfig,
    state: Mutex<(Decoder, Format)>,
}
impl std::fmt::Debug for Sound {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("Sound")
    }
}
pub fn open(room: Arc<Room>, config: AudioConfig) -> Result<Box<dyn AudioStream>, RenderError> {
    let d = Decoder::new(config)?;
    let fmt = Format {
        rate: config.sample_rate,
        channels: config.channels as usize,
        ..Default::default()
    };
    Ok(Box::new(Sound {
        room,
        config,
        state: Mutex::new((d, fmt)),
    }))
}
impl AudioStream for Sound {
    fn push(&self, f: AudioFrame) -> Result<(), RenderError> {
        if !self.room.playing.load(Ordering::Acquire) {
            return Ok(());
        }
        let mut state = self.state.lock().map_err(|_| invalid())?;
        let data = state.0.samples(f)?;
        state.1.volume = f32::from_bits(self.room.volume.load(Ordering::Relaxed));
        let buf = state.1.convert(&data);
        if !buf.is_empty() {
            let _ = self.room.sender.try_send(buf);
        }
        Ok(())
    }
    fn flush(&self) -> Result<(), RenderError> {
        let mut state = self.state.lock().map_err(|_| invalid())?;
        state.0 = Decoder::new(self.config)?;
        state.1.phase = 0;
        state.1.prev = [0.; 2];
        Ok(())
    }
    fn close(&self) -> Result<(), RenderError> {
        Ok(())
    }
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

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn phone_audio_formats() {
        let mut fmt = AudioConfig {
            codec: AudioCodec::AacEld,
            ..Default::default()
        };
        for n in [480, 512] {
            fmt.samples_per_frame = n;
            assert!(Decoder::new(fmt).is_ok());
        }
        let asc = rusty_aac::config::parse(&[0xf8, 0xe8, 0x50, 0]).unwrap();
        assert_eq!(
            (
                asc.object_type,
                asc.sample_rate,
                asc.channels(),
                asc.frame_length
            ),
            (39, 44100, 2, 480)
        );
        fmt.codec = AudioCodec::Alac;
        fmt.samples_per_frame = 352;
        assert!(Decoder::new(fmt).is_ok());
        fmt.samples_per_frame = u16::MAX;
        assert!(Decoder::new(fmt).is_err());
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
