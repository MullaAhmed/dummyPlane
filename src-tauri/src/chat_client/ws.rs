//! Just enough of WebSocket (RFC 6455) for the proxy: whole messages in, frames out, no extension. The engine's
//! RPC speaks JSON text messages; the proxy reads the client's and writes them on to the engine, masked as a client.

use std::io::{self, Read, Write};

use base64::Engine as _;

pub const TEXT: u8 = 0x1;
pub const BINARY: u8 = 0x2;
pub const CLOSE: u8 = 0x8;
pub const PING: u8 = 0x9;
pub const PONG: u8 = 0xA;
const CONTINUATION: u8 = 0x0;

/// What is read of one message at most: the engine splits what it sends into 48 KiB parts.
pub const MESSAGE_LIMIT: usize = 64 * 1024 * 1024;

const GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

/// The `Sec-WebSocket-Accept` that answers `key`.
pub fn accept_key(key: &str) -> String {
    let mut sha = sha1_smol::Sha1::new();
    sha.update(key.trim().as_bytes());
    sha.update(GUID.as_bytes());
    base64::engine::general_purpose::STANDARD.encode(sha.digest().bytes())
}

/// A fresh `Sec-WebSocket-Key`.
pub fn new_key() -> String {
    base64::engine::general_purpose::STANDARD.encode(uuid::Uuid::new_v4().as_bytes())
}

/// One message, its fragments joined; a control frame comes alone, as it may arrive between fragments.
#[derive(Debug, PartialEq, Eq)]
pub struct Message {
    pub opcode: u8,
    pub payload: Vec<u8>,
}

struct Frame {
    fin: bool,
    opcode: u8,
    payload: Vec<u8>,
}

fn read_frame(from: &mut impl Read, limit: usize) -> io::Result<Frame> {
    let mut head = [0u8; 2];
    from.read_exact(&mut head)?;
    let fin = head[0] & 0x80 != 0;
    if head[0] & 0x70 != 0 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "a WebSocket extension was used",
        ));
    }
    let opcode = head[0] & 0x0F;
    let masked = head[1] & 0x80 != 0;
    let len = match head[1] & 0x7F {
        126 => {
            let mut b = [0u8; 2];
            from.read_exact(&mut b)?;
            u64::from(u16::from_be_bytes(b))
        }
        127 => {
            let mut b = [0u8; 8];
            from.read_exact(&mut b)?;
            u64::from_be_bytes(b)
        }
        n => u64::from(n),
    };
    if len > limit as u64 {
        return Err(io::Error::new(
            io::ErrorKind::FileTooLarge,
            "a WebSocket message too large",
        ));
    }
    let mut mask = [0u8; 4];
    if masked {
        from.read_exact(&mut mask)?;
    }
    let mut payload = vec![0u8; len as usize];
    from.read_exact(&mut payload)?;
    if masked {
        for (i, byte) in payload.iter_mut().enumerate() {
            *byte ^= mask[i % 4];
        }
    }
    Ok(Frame {
        fin,
        opcode,
        payload,
    })
}

/// Reads the next message.
pub fn read_message(from: &mut impl Read) -> io::Result<Message> {
    read_message_within(from, MESSAGE_LIMIT)
}

/// As `read_message`; one of more than `most` bytes is a `FileTooLarge`.
pub fn read_message_within(from: &mut impl Read, most: usize) -> io::Result<Message> {
    let mut first = read_frame(from, most)?;
    if first.opcode >= CLOSE || first.fin {
        return Ok(Message {
            opcode: first.opcode,
            payload: first.payload,
        });
    }
    let opcode = first.opcode;
    let mut payload = std::mem::take(&mut first.payload);
    loop {
        let next = read_frame(from, most.saturating_sub(payload.len()))?;
        if next.opcode >= CLOSE {
            // A control frame between fragments: answered by the caller after the message, which this cannot return yet.
            continue;
        }
        if next.opcode != CONTINUATION {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "a fragment out of order",
            ));
        }
        payload.extend_from_slice(&next.payload);
        if next.fin {
            return Ok(Message { opcode, payload });
        }
    }
}

/// Writes one whole frame; masked when this side is the client.
pub fn write_frame(
    to: &mut impl Write,
    opcode: u8,
    payload: &[u8],
    masked: bool,
) -> io::Result<()> {
    let mut frame = Vec::with_capacity(payload.len() + 14);
    frame.push(0x80 | opcode);
    let mask_bit = if masked { 0x80 } else { 0 };
    match payload.len() {
        n if n < 126 => frame.push(mask_bit | n as u8),
        n if n <= 0xFFFF => {
            frame.push(mask_bit | 126);
            frame.extend_from_slice(&(n as u16).to_be_bytes());
        }
        n => {
            frame.push(mask_bit | 127);
            frame.extend_from_slice(&(n as u64).to_be_bytes());
        }
    }
    if masked {
        let mask: [u8; 4] = uuid::Uuid::new_v4().as_bytes()[..4]
            .try_into()
            .unwrap_or([7, 1, 3, 9]);
        frame.extend_from_slice(&mask);
        frame.extend(payload.iter().enumerate().map(|(i, b)| b ^ mask[i % 4]));
    } else {
        frame.extend_from_slice(payload);
    }
    to.write_all(&frame)?;
    to.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_accept_key_is_the_rfc_s() {
        // RFC 6455, section 1.3.
        assert_eq!(
            accept_key("dGhlIHNhbXBsZSBub25jZQ=="),
            "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
        );
    }

    #[test]
    fn a_frame_written_masked_or_not_reads_back_whole() {
        for size in [0, 5, 125, 126, 70_000] {
            let payload: Vec<u8> = (0..size).map(|i| (i % 251) as u8).collect();
            for masked in [true, false] {
                let mut wire = Vec::new();
                write_frame(&mut wire, TEXT, &payload, masked).unwrap();
                let read = read_message(&mut wire.as_slice()).unwrap();
                assert_eq!(
                    read,
                    Message {
                        opcode: TEXT,
                        payload: payload.clone()
                    },
                    "{size} {masked}"
                );
            }
        }
    }

    #[test]
    fn fragments_are_joined() {
        let mut wire = vec![TEXT, 2, b'a', b'b'];
        wire.extend([0x80 | PING, 0]);
        wire.extend([0x80, 1, b'c']);
        let read = read_message(&mut wire.as_slice()).unwrap();
        assert_eq!(read.payload, b"abc");
    }

    #[test]
    fn a_compressed_frame_is_refused() {
        let wire = [0xC1u8, 0];
        assert!(read_message(&mut wire.as_slice()).is_err());
    }
}
