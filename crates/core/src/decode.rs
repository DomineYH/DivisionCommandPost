//! Reads canonical bytes back (ADR 0001, decision 4). Bytes that no value writes are an error, never a panic.

use crate::fx::Fx;
use crate::rng::Rng;
use std::collections::BTreeMap;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum DecodeError {
    /// The bytes end inside a value, or a length exceeds the bytes that are left.
    Short,
    /// Bytes are left after the value.
    Trailing,
    /// No such `bool`, `Option` or enum number.
    Number,
    Utf8,
    /// A repeated key, or keys of a sorted map out of order.
    Keys,
}

pub struct Reader<'a>(&'a [u8]);

impl<'a> Reader<'a> {
    pub fn new(bytes: &'a [u8]) -> Reader<'a> {
        Reader(bytes)
    }
    pub fn bytes(&mut self, n: usize) -> Result<&'a [u8], DecodeError> {
        let (head, rest) = self.0.split_at_checked(n).ok_or(DecodeError::Short)?;
        self.0 = rest;
        Ok(head)
    }
    /// A `u32` count. Every element takes at least one byte, so a larger count than the bytes left cannot be honest.
    fn count(&mut self) -> Result<usize, DecodeError> {
        let n = u32::read(self)? as usize;
        if n > self.0.len() { Err(DecodeError::Short) } else { Ok(n) }
    }
    pub fn end(self) -> Result<(), DecodeError> {
        if self.0.is_empty() { Ok(()) } else { Err(DecodeError::Trailing) }
    }
}

/// The inverse of `Canon`.
pub trait Decode: Sized {
    fn read(r: &mut Reader) -> Result<Self, DecodeError>;
}

/// The value that all of `bytes` spell.
pub fn decode<T: Decode>(bytes: &[u8]) -> Result<T, DecodeError> {
    let mut r = Reader::new(bytes);
    let x = T::read(&mut r)?;
    r.end()?;
    Ok(x)
}

macro_rules! decode_int {
    ($($t:ty),*) => {$(
        impl Decode for $t {
            fn read(r: &mut Reader) -> Result<Self, DecodeError> {
                Ok(<$t>::from_le_bytes(r.bytes(size_of::<$t>())?.try_into().expect("as many bytes as asked for")))
            }
        }
    )*};
}
decode_int!(u8, u16, u32, i32, i64);

impl Decode for bool {
    fn read(r: &mut Reader) -> Result<Self, DecodeError> {
        match u8::read(r)? {
            0 => Ok(false),
            1 => Ok(true),
            _ => Err(DecodeError::Number),
        }
    }
}

impl Decode for Fx {
    fn read(r: &mut Reader) -> Result<Self, DecodeError> {
        Ok(Fx::from_raw(i64::read(r)?))
    }
}

impl Decode for Rng {
    fn read(r: &mut Reader) -> Result<Self, DecodeError> {
        Ok(Rng::from_state(u32::read(r)?))
    }
}

impl Decode for String {
    fn read(r: &mut Reader) -> Result<Self, DecodeError> {
        let n = r.count()?;
        String::from_utf8(r.bytes(n)?.to_vec()).map_err(|_| DecodeError::Utf8)
    }
}

impl<T: Decode> Decode for Option<T> {
    fn read(r: &mut Reader) -> Result<Self, DecodeError> {
        Ok(if bool::read(r)? { Some(T::read(r)?) } else { None })
    }
}

impl<T: Decode> Decode for Vec<T> {
    fn read(r: &mut Reader) -> Result<Self, DecodeError> {
        (0..r.count()?).map(|_| T::read(r)).collect()
    }
}

impl<T: Decode> Decode for [T; 2] {
    fn read(r: &mut Reader) -> Result<Self, DecodeError> {
        Ok([T::read(r)?, T::read(r)?])
    }
}

impl<A: Decode, B: Decode> Decode for (A, B) {
    fn read(r: &mut Reader) -> Result<Self, DecodeError> {
        Ok((A::read(r)?, B::read(r)?))
    }
}

impl<K: Decode + Ord, V: Decode> Decode for BTreeMap<K, V> {
    fn read(r: &mut Reader) -> Result<Self, DecodeError> {
        let mut map = BTreeMap::new();
        for _ in 0..r.count()? {
            let k = K::read(r)?;
            if map.last_key_value().is_some_and(|(last, _)| *last >= k) {
                return Err(DecodeError::Keys);
            }
            map.insert(k, V::read(r)?);
        }
        Ok(map)
    }
}

/// Declares structs that are written and read as their fields in declaration order.
macro_rules! state_struct {
    ($($(#[$m:meta])* pub struct $name:ident { $($(#[$fm:meta])* pub $f:ident: $t:ty,)* })*) => {
        $crate::canon::canon_struct! {
            $($(#[$m])* #[derive(Clone, PartialEq, Eq, Debug)] pub struct $name { $($(#[$fm])* pub $f: $t,)* })*
        }
        $(impl $crate::decode::Decode for $name {
            fn read(r: &mut $crate::decode::Reader) -> Result<Self, $crate::decode::DecodeError> {
                $(let $f = <$t>::read(r)?;)*
                Ok($name { $($f),* })
            }
        })*
    };
}
pub(crate) use state_struct;

/// Declares an enum whose values carry fields: a pinned `u8` number, then the fields. New values go last.
macro_rules! state_enum {
    ($($(#[$m:meta])* pub enum $name:ident { $($(#[$vm:meta])* $v:ident $({ $($f:ident: $t:ty),* })? = $n:literal,)* })*) => {$(
        $(#[$m])*
        #[derive(Clone, PartialEq, Eq, Debug)]
        pub enum $name { $($(#[$vm])* $v $({ $($f: $t),* })?,)* }
        impl $crate::canon::Canon for $name {
            fn put(&self, out: &mut Vec<u8>) {
                match self {
                    $($name::$v $({ $($f),* })? => {
                        out.push($n);
                        $($($f.put(out);)*)?
                    })*
                }
            }
        }
        impl $crate::decode::Decode for $name {
            fn read(r: &mut $crate::decode::Reader) -> Result<Self, $crate::decode::DecodeError> {
                Ok(match u8::read(r)? {
                    $($n => $name::$v $({ $($f: <$t>::read(r)?),* })?,)*
                    _ => return Err($crate::decode::DecodeError::Number),
                })
            }
        }
    )*};
}
pub(crate) use state_enum;
