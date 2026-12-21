//! `crypto_secretstream_xchacha20poly1305` (libsodium's `secretstream_xchacha20poly1305.c`), the
//! attachments' encryption (`files.ts`), put together from RustCrypto's ChaCha20 (IETF, and
//! HChaCha20 for the subkey) and Poly1305, as libsodium puts it together from its own: no
//! primitive of our own. Fixtures: `fixtures/files.fixture.json`, `streams` (written by libsodium
//! in `packages/kernel/test/rust-files-fixtures.test.ts`).
//!
//! The construction, as libsodium has it:
//! - the state is a key `k` and a 12-byte ChaCha20 nonce: a 4-byte little-endian counter (from 1)
//!   and an 8-byte `inonce`. `init`: `k = HChaCha20(key, header[..16])`, `inonce = header[16..]`;
//! - a message: ChaCha20 block 0 keys Poly1305; the tag byte is the first byte of block 1
//!   XORed with its keystream (the MAC covers all 64 bytes of that block); the message is XORed
//!   from block 2. The MAC covers the AD padded to 16 bytes, the block, the ciphertext, then
//!   `mlen % 16` zero bytes (libsodium's padding, not to a multiple of 16) and both lengths;
//! - after each message `inonce ^= mac[..8]`, the counter goes up, and the state rekeys when the
//!   tag has `REKEY` or the counter wrapped to 0.

use chacha20::cipher::{KeyIvInit, StreamCipher, StreamCipherSeek};
use chacha20::{ChaCha20, R20, hchacha};
use poly1305::Poly1305;
use poly1305::universal_hash::KeyInit;
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

use super::SodiumError;
use crate::random::Random;

/// `crypto_secretstream_xchacha20poly1305_KEYBYTES`.
pub const KEY_BYTES: usize = 32;
/// `crypto_secretstream_xchacha20poly1305_HEADERBYTES`.
pub const HEADER_BYTES: usize = 24;
/// `crypto_secretstream_xchacha20poly1305_ABYTES`: the tag byte and the 16-byte MAC.
pub const ABYTES: usize = 17;
/// `crypto_secretstream_xchacha20poly1305_TAG_MESSAGE`.
pub const TAG_MESSAGE: u8 = 0;
/// `crypto_secretstream_xchacha20poly1305_TAG_PUSH`.
pub const TAG_PUSH: u8 = 1;
/// `crypto_secretstream_xchacha20poly1305_TAG_REKEY`.
pub const TAG_REKEY: u8 = 2;
/// `crypto_secretstream_xchacha20poly1305_TAG_FINAL` (`PUSH | REKEY`).
pub const TAG_FINAL: u8 = TAG_PUSH | TAG_REKEY;

const MAC_BYTES: usize = 16;
const COUNTER_BYTES: usize = 4;
const INONCE_BYTES: usize = 8;
const BLOCK: usize = 64;

/// `crypto_secretstream_xchacha20poly1305_state`: the subkey and the nonce (counter, inonce),
/// both wiped when dropped.
pub struct State {
    k: Zeroizing<[u8; KEY_BYTES]>,
    nonce: Zeroizing<[u8; COUNTER_BYTES + INONCE_BYTES]>,
}

impl State {
    /// `init`, shared by push and pull: the subkey from the key and the header's first 16 bytes,
    /// the inonce from its last 8, the counter at 1.
    fn new(key: &[u8], header: &[u8]) -> Result<State, SodiumError> {
        // libsodium.js: "invalid key length", "invalid header length".
        let key: &[u8; KEY_BYTES] = key.try_into().map_err(|_| SodiumError::InvalidUsage)?;
        let header: &[u8; HEADER_BYTES] =
            header.try_into().map_err(|_| SodiumError::InvalidUsage)?;
        let (input, inonce) = header.split_at(16);
        let input: [u8; 16] = input.try_into().map_err(|_| SodiumError::InvalidUsage)?;
        let key = Zeroizing::new(chacha20::Key::from(*key));
        let mut sub = hchacha::<R20>(&key, &input.into());
        let mut state = State {
            k: Zeroizing::new(sub.into()),
            nonce: Zeroizing::new([0; COUNTER_BYTES + INONCE_BYTES]),
        };
        zeroize::Zeroize::zeroize(sub.as_mut_slice());
        state.reset_counter();
        for (n, b) in state.nonce.iter_mut().skip(COUNTER_BYTES).zip(inonce) {
            *n = *b;
        }
        Ok(state)
    }

    /// `_crypto_secretstream_xchacha20poly1305_counter_reset`: the counter back to 1.
    fn reset_counter(&mut self) {
        for (i, b) in self.nonce.iter_mut().take(COUNTER_BYTES).enumerate() {
            *b = u8::from(i == 0);
        }
    }

    /// ChaCha20 (IETF) under the state's key and nonce, from block `block`.
    fn cipher(&self, block: u64) -> ChaCha20 {
        let mut cipher = ChaCha20::new(&(*self.k).into(), &(*self.nonce).into());
        cipher.seek(block * BLOCK as u64);
        cipher
    }

    /// `crypto_secretstream_xchacha20poly1305_rekey`: the key and inonce XORed with the keystream
    /// (from block 0), the counter back to 1.
    pub fn rekey(&mut self) {
        let mut next = Zeroizing::new([0u8; KEY_BYTES + INONCE_BYTES]);
        let (key, inonce) = next.split_at_mut(KEY_BYTES);
        key.copy_from_slice(&*self.k);
        for (n, b) in inonce.iter_mut().zip(self.nonce.iter().skip(COUNTER_BYTES)) {
            *n = *b;
        }
        self.cipher(0).apply_keystream(&mut *next);
        let (key, inonce) = next.split_at(KEY_BYTES);
        self.k.copy_from_slice(key);
        for (n, b) in self.nonce.iter_mut().skip(COUNTER_BYTES).zip(inonce) {
            *n = *b;
        }
        self.reset_counter();
    }

    /// The MAC of one message: Poly1305 keyed by block 0, over the AD, the tag block and the
    /// ciphertext, padded and with their lengths as libsodium does.
    fn mac(&self, ad: &[u8], block: &[u8; BLOCK], c: &[u8]) -> [u8; MAC_BYTES] {
        let mut poly_key = Zeroizing::new([0u8; BLOCK]);
        self.cipher(0).apply_keystream(&mut *poly_key);
        let mut key = Zeroizing::new(poly1305::Key::default());
        for (k, b) in key.iter_mut().zip(poly_key.iter()) {
            *k = *b;
        }
        let ad_pad = (16 - ad.len() % 16) % 16;
        // libsodium: `(0x10 - sizeof block + mlen) & 0xf`, which is `mlen % 16`.
        let c_pad = c.len() % 16;
        let mut input = Vec::with_capacity(ad.len() + ad_pad + BLOCK + c.len() + c_pad + 16);
        input.extend_from_slice(ad);
        input.resize(input.len() + ad_pad, 0);
        input.extend_from_slice(block);
        input.extend_from_slice(c);
        input.resize(input.len() + c_pad, 0);
        input.extend_from_slice(&(ad.len() as u64).to_le_bytes());
        input.extend_from_slice(&((BLOCK + c.len()) as u64).to_le_bytes());
        Poly1305::new(&key).compute_unpadded(&input).into()
    }

    /// After a message: `inonce ^= mac[..8]`, the counter up by one, and a rekey for `REKEY` or
    /// a counter that wrapped.
    fn advance(&mut self, mac: &[u8; MAC_BYTES], tag: u8) {
        for (n, m) in self.nonce.iter_mut().skip(COUNTER_BYTES).zip(mac) {
            *n ^= m;
        }
        // sodium_increment: little-endian.
        let mut carry = true;
        for b in self.nonce.iter_mut().take(COUNTER_BYTES) {
            if carry {
                (*b, carry) = b.overflowing_add(1);
            }
        }
        let wrapped = self.nonce.iter().take(COUNTER_BYTES).all(|b| *b == 0);
        if tag & TAG_REKEY != 0 || wrapped {
            self.rekey();
        }
    }

    /// `crypto_secretstream_xchacha20poly1305_push(state, message, ad, tag)`: the tag byte, the
    /// ciphertext and the MAC ([`ABYTES`] more than the message). No AD is the same as an empty
    /// one.
    pub fn push(&mut self, message: &[u8], ad: Option<&[u8]>, tag: u8) -> Vec<u8> {
        let mut wiped = Zeroizing::new([0u8; BLOCK]);
        let block: &mut [u8; BLOCK] = &mut wiped;
        block[0] = tag;
        self.cipher(1).apply_keystream(block);
        let mut out = Vec::with_capacity(message.len() + ABYTES);
        out.push(block[0]);
        out.extend_from_slice(message);
        if let Some(c) = out.get_mut(1..) {
            self.cipher(2).apply_keystream(c);
        }
        let mac = self.mac(
            ad.unwrap_or_default(),
            block,
            out.get(1..).unwrap_or_default(),
        );
        out.extend_from_slice(&mac);
        self.advance(&mac, tag);
        out
    }

    /// `crypto_secretstream_xchacha20poly1305_pull(state, ciphertext, ad)`: the message and its
    /// tag. The state moves on only when it opens.
    ///
    /// # Errors
    /// [`SodiumError::TooShort`] for less than [`ABYTES`] (libsodium.js throws "cipher is too
    /// short"), [`SodiumError::Decrypt`] when it doesn't open (libsodium.js returns `false`).
    pub fn pull(
        &mut self,
        ciphertext: &[u8],
        ad: Option<&[u8]>,
    ) -> Result<(Vec<u8>, u8), SodiumError> {
        let (&first, rest) = ciphertext.split_first().ok_or(SodiumError::TooShort)?;
        let Some(split) = rest.len().checked_sub(MAC_BYTES) else {
            return Err(SodiumError::TooShort);
        };
        let (c, stored) = rest.split_at(split);
        let mut wiped = Zeroizing::new([0u8; BLOCK]);
        let block: &mut [u8; BLOCK] = &mut wiped;
        block[0] = first;
        self.cipher(1).apply_keystream(block);
        let tag = block[0];
        block[0] = first;
        let mac = self.mac(ad.unwrap_or_default(), block, c);
        if !bool::from(mac.as_slice().ct_eq(stored)) {
            return Err(SodiumError::Decrypt);
        }
        let mut message = c.to_vec();
        self.cipher(2).apply_keystream(&mut message);
        self.advance(&mac, tag);
        Ok((message, tag))
    }
}

/// `crypto_secretstream_xchacha20poly1305_init_push(key)`: a new state and its header, which
/// `random` draws (libsodium's `randombytes_buf`).
///
/// # Errors
/// [`SodiumError::InvalidUsage`] unless the key has [`KEY_BYTES`].
pub fn init_push(
    key: &[u8],
    random: &mut impl Random,
) -> Result<(State, [u8; HEADER_BYTES]), SodiumError> {
    if key.len() != KEY_BYTES {
        return Err(SodiumError::InvalidUsage);
    }
    let header = random.array::<HEADER_BYTES>();
    Ok((State::new(key, &header)?, header))
}

/// `crypto_secretstream_xchacha20poly1305_init_pull(header, key)`.
///
/// # Errors
/// [`SodiumError::InvalidUsage`] unless the header has [`HEADER_BYTES`] and the key [`KEY_BYTES`].
pub fn init_pull(header: &[u8], key: &[u8]) -> Result<State, SodiumError> {
    State::new(key, header)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The rekey when the counter wraps, which 2^32 messages would take: a stream whose counter
    /// is set just before it goes on as one rekeyed by hand (libsodium's `rekey`).
    #[test]
    fn rekeys_when_the_counter_wraps() {
        let (key, header) = ([9u8; 32], [4u8; 24]);
        let mut wrapping = init_pull(&header, &key).unwrap();
        let mut by_hand = init_pull(&header, &key).unwrap();
        wrapping.nonce[..COUNTER_BYTES].copy_from_slice(&[0xff; COUNTER_BYTES]);
        by_hand.nonce[..COUNTER_BYTES].copy_from_slice(&[0xff; COUNTER_BYTES]);
        let c = wrapping.push(b"last before the wrap", None, TAG_MESSAGE);
        // By hand: the same message, then the inonce, the counter at 0 and the rekey.
        let mut plain = init_pull(&header, &key).unwrap();
        plain.nonce[..COUNTER_BYTES].copy_from_slice(&[0xff; COUNTER_BYTES]);
        assert_eq!(plain.pull(&c, None).unwrap().0, b"last before the wrap");
        let mac: [u8; MAC_BYTES] = c[c.len() - MAC_BYTES..].try_into().unwrap();
        for (n, m) in by_hand.nonce[COUNTER_BYTES..].iter_mut().zip(&mac) {
            *n ^= m;
        }
        by_hand.nonce[..COUNTER_BYTES].copy_from_slice(&[0; COUNTER_BYTES]);
        by_hand.rekey();
        assert_eq!(*wrapping.k, *by_hand.k);
        assert_eq!(*wrapping.nonce, *by_hand.nonce);
        assert_eq!(*plain.k, *by_hand.k);
        assert_eq!(&wrapping.nonce[..COUNTER_BYTES], &[1, 0, 0, 0]);
    }
}
