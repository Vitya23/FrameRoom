// SPDX-License-Identifier: GPL-3.0-or-later
// Media framing for WebCodecs. Only complete length-delimited NAL units are sent.
const MAX: usize = 8 * 1024 * 1024;
#[derive(Default)]
pub struct Picture {
    config: Vec<u8>,
    length: usize,
    hevc: bool,
    need_idr: bool,
}
fn take<'a>(input: &mut &'a [u8], n: usize) -> Option<&'a [u8]> {
    let (a, b) = input.split_at_checked(n)?;
    *input = b;
    Some(a)
}
fn number(input: &mut &[u8], n: usize) -> Option<usize> {
    Some(take(input, n)?.iter().fold(0, |v, b| v * 256 + *b as usize))
}
fn append(out: &mut Vec<u8>, input: &mut &[u8], n: usize) -> Option<()> {
    if n == 0 || out.len() + 4 + n > MAX {
        return None;
    }
    out.extend_from_slice(&[0, 0, 0, 1]);
    out.extend_from_slice(take(input, n)?);
    Some(())
}
impl Picture {
    pub fn configure(&mut self, bytes: &[u8], hevc: bool) -> Option<()> {
        *self = Self::default();
        let mut input = bytes;
        if bytes.first() != Some(&1) {
            let tag = if hevc { b"hvcC" } else { b"avcC" };
            let pos = bytes.windows(4).position(|b| b == tag)?;
            input = &bytes[pos + 4..];
        }
        if number(&mut input, 1)? != 1 {
            return None;
        }
        let mut config = Vec::new();
        let length;
        if hevc {
            take(&mut input, 20)?;
            length = 1 + (number(&mut input, 1)? & 3);
            let count = number(&mut input, 1)?;
            for _ in 0..count {
                take(&mut input, 1)?;
                for _ in 0..number(&mut input, 2)? {
                    let n = number(&mut input, 2)?;
                    append(&mut config, &mut input, n)?;
                }
            }
        } else {
            take(&mut input, 3)?;
            length = 1 + (number(&mut input, 1)? & 3);
            for mask in [31, 255] {
                let count = number(&mut input, 1)? & mask;
                if count == 0 {
                    return None;
                }
                for _ in 0..count {
                    let n = number(&mut input, 2)?;
                    append(&mut config, &mut input, n)?;
                }
            }
        }
        if config.is_empty() {
            return None;
        }
        *self = Picture {
            config,
            length,
            hevc,
            need_idr: true,
        };
        Some(())
    }
    pub fn convert(&mut self, mut data: &[u8]) -> Option<(u8, Vec<u8>)> {
        if self.length == 0 || data.len() > MAX {
            return None;
        }
        let mut out = Vec::with_capacity(data.len() + self.config.len());
        let mut key = false;
        while !data.is_empty() {
            let n = number(&mut data, self.length)?;
            let header = *data.first()?;
            key |= if self.hevc {
                matches!((header >> 1) & 63, 16..=21)
            } else {
                header & 31 == 5
            };
            append(&mut out, &mut data, n)?;
        }
        if self.need_idr && !key || out.is_empty() {
            return None;
        }
        if key {
            if self.config.len() + out.len() > MAX {
                return None;
            }
            out.splice(0..0, self.config.iter().copied());
            self.need_idr = false;
        }
        let tag = match (self.hevc, key) {
            (true, true) => b'H',
            (true, false) => b'h',
            (false, true) => b'K',
            (false, false) => b'V',
        };
        Some((tag, out))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn avc_and_truncation() {
        let mut p = Picture::default();
        let config = [1, 66, 0, 31, 255, 225, 0, 2, 103, 7, 1, 0, 1, 104];
        for len in 0..config.len() {
            assert!(p.configure(&config[..len], false).is_none());
        }
        p.configure(&config, false).unwrap();
        assert!(p.convert(&[0, 0, 0, 1, 1]).is_none());
        let (tag, b) = p.convert(&[0, 0, 0, 2, 101, 3]).unwrap();
        assert_eq!(tag, b'K');
        assert_eq!(
            &b,
            [0, 0, 0, 1, 103, 7, 0, 0, 0, 1, 104, 0, 0, 0, 1, 101, 3].as_slice()
        );
        assert_eq!(p.convert(&[0, 0, 0, 1, 1]).unwrap().0, b'V');
        assert!(p.convert(&[255; 4]).is_none());
    }
    #[test]
    fn hevc_and_resize() {
        let mut p = Picture::default();
        let mut hvcc = b"\0\0\0\0hvc1\0\0\0\0hvcC".to_vec();
        hvcc.push(1);
        hvcc.extend([0; 20]);
        hvcc.extend([3, 1, 32, 0, 1, 0, 2, 64, 1]);
        p.configure(&hvcc, true).unwrap();
        assert_eq!(p.convert(&[0, 0, 0, 2, 38, 1]).unwrap().0, b'H');
        assert_eq!(p.convert(&[0, 0, 0, 2, 2, 1]).unwrap().0, b'h');
        p.configure(&hvcc, true).unwrap();
        assert!(p.convert(&[0, 0, 0, 2, 2, 1]).is_none());
    }
}
