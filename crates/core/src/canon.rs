//! Canonical bytes and their SHA-256 (ADR 0001, decision 4). The same value always gives the same bytes.

use crate::fx::Fx;
use crate::rng::Rng;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

/// Appends the canonical bytes of a value. There is no impl for `usize`: its width differs between targets.
pub trait Canon {
    fn put(&self, out: &mut Vec<u8>);
}

pub fn sha256(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    sha256(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

macro_rules! canon_int {
    ($($t:ty),*) => {$(
        impl Canon for $t {
            fn put(&self, out: &mut Vec<u8>) {
                out.extend_from_slice(&self.to_le_bytes());
            }
        }
    )*};
}
canon_int!(u8, i8, u16, i16, u32, i32, u64, i64);

impl Canon for bool {
    fn put(&self, out: &mut Vec<u8>) {
        out.push(*self as u8);
    }
}

impl Canon for Fx {
    fn put(&self, out: &mut Vec<u8>) {
        self.raw().put(out);
    }
}

impl Canon for Rng {
    fn put(&self, out: &mut Vec<u8>) {
        self.state().put(out);
    }
}

fn put_len(len: usize, out: &mut Vec<u8>) {
    u32::try_from(len).expect("length exceeds u32").put(out);
}

impl Canon for str {
    fn put(&self, out: &mut Vec<u8>) {
        put_len(self.len(), out);
        out.extend_from_slice(self.as_bytes());
    }
}

impl Canon for String {
    fn put(&self, out: &mut Vec<u8>) {
        self.as_str().put(out);
    }
}

impl<T: Canon> Canon for Option<T> {
    fn put(&self, out: &mut Vec<u8>) {
        self.is_some().put(out);
        if let Some(x) = self {
            x.put(out);
        }
    }
}

impl<T: Canon> Canon for [T] {
    fn put(&self, out: &mut Vec<u8>) {
        put_len(self.len(), out);
        self.iter().for_each(|x| x.put(out));
    }
}

impl<T: Canon> Canon for Vec<T> {
    fn put(&self, out: &mut Vec<u8>) {
        self.as_slice().put(out);
    }
}

/// Fixed length, so no count.
impl<T: Canon, const N: usize> Canon for [T; N] {
    fn put(&self, out: &mut Vec<u8>) {
        self.iter().for_each(|x| x.put(out));
    }
}

impl<A: Canon, B: Canon> Canon for (A, B) {
    fn put(&self, out: &mut Vec<u8>) {
        self.0.put(out);
        self.1.put(out);
    }
}

/// Ascending keys.
impl<K: Canon, V: Canon> Canon for BTreeMap<K, V> {
    fn put(&self, out: &mut Vec<u8>) {
        put_len(self.len(), out);
        self.iter().for_each(|x| (x.0, x.1).put(out));
    }
}

impl<T: Canon + ?Sized> Canon for &T {
    fn put(&self, out: &mut Vec<u8>) {
        (**self).put(out);
    }
}

/// Declares structs whose canonical bytes are their fields in declaration order.
macro_rules! canon_struct {
    ($($(#[$m:meta])* pub struct $name:ident { $($(#[$fm:meta])* pub $f:ident: $t:ty,)* })*) => {$(
        $(#[$m])* pub struct $name { $($(#[$fm])* pub $f: $t,)* }
        impl $crate::canon::Canon for $name {
            fn put(&self, out: &mut Vec<u8>) {
                $(self.$f.put(out);)*
            }
        }
    )*};
}
pub(crate) use canon_struct;

/// Declares fieldless enums whose canonical byte is the pinned discriminant.
macro_rules! canon_enum {
    ($($(#[$m:meta])* pub enum $name:ident { $($v:ident = $n:literal,)* })*) => {$(
        $(#[$m])*
        #[derive(Clone, Copy, PartialEq, Eq, Debug)]
        #[repr(u8)]
        pub enum $name { $($v = $n,)* }
        impl $crate::canon::Canon for $name {
            fn put(&self, out: &mut Vec<u8>) {
                out.push(*self as u8);
            }
        }
        impl $crate::decode::Decode for $name {
            fn read(r: &mut $crate::decode::Reader) -> Result<Self, $crate::decode::DecodeError> {
                match u8::read(r)? {
                    $($n => Ok($name::$v),)*
                    _ => Err($crate::decode::DecodeError::Number),
                }
            }
        }
    )*};
}
pub(crate) use canon_enum;

#[cfg(test)]
mod tests {
    use super::*;

    fn bytes(x: impl Canon) -> Vec<u8> {
        let mut out = Vec::new();
        x.put(&mut out);
        out
    }

    canon_enum! {
        pub enum Letter { A = 0, B = 7, }
    }
    canon_struct! {
        pub struct Pair { pub second: u8, pub first: Letter, }
    }

    #[test]
    fn layout_of_the_adr() {
        assert_eq!(bytes(0x0102u16), [2, 1]);
        assert_eq!(bytes(-2i32), [0xFE, 0xFF, 0xFF, 0xFF]);
        assert_eq!(bytes(true), [1]);
        assert_eq!(bytes(Fx::ONE), [0, 0, 0, 0, 1, 0, 0, 0]);
        assert_eq!(bytes(Rng::from_state(5)), [5, 0, 0, 0]);
        assert_eq!(bytes("가"), [3, 0, 0, 0, 0xEA, 0xB0, 0x80]);
        assert_eq!(bytes(None::<u8>), [0]);
        assert_eq!(bytes(Some(9u8)), [1, 9]);
        assert_eq!(bytes(vec![1u8, 2]), [2, 0, 0, 0, 1, 2]);
        assert_eq!(bytes([1u8, 2]), [1, 2]);
        assert_eq!(bytes((1u8, 2u16)), [1, 2, 0]);
        assert_eq!(bytes(Pair { second: 3, first: Letter::B }), [3, 7]);
        assert_eq!(bytes(Letter::A), [0]);
    }

    #[test]
    fn sha256_known_answer() {
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    }
}
