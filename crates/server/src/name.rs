//! What a display name may be (ADR 0002, 2.2).
use crate::Refusal;
use crate::account::{NAME_INVALID, NAME_TAKEN};
use unicode_normalization::UnicodeNormalization;

pub struct Name {
    pub shown: String,
    /// What makes two names the same one.
    pub key: String,
}

/// The names that stand for someone without a name in the records of others.
const TAKEN: [&str; 2] = ["탈퇴한사용자", "내장ai"];

impl Name {
    pub fn read(given: &str) -> Result<Name, Refusal> {
        let shown: String = given.trim().nfc().collect();
        if !(2..=12).contains(&shown.chars().count()) || shown.chars().any(unseen) {
            return Err(NAME_INVALID);
        }
        let key = shown.to_lowercase();
        if TAKEN.contains(&key.split_whitespace().collect::<String>().as_str()) {
            return Err(NAME_TAKEN);
        }
        Ok(Name { shown, key })
    }
}

/// Control characters, and the ones that leave no mark or turn the text around: with them two names look the same.
fn unseen(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{ad}' | '\u{34f}' | '\u{61c}' | '\u{115f}' | '\u{1160}' | '\u{180e}' | '\u{200b}'..='\u{200f}'
            | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{2800}' | '\u{3164}' | '\u{feff}' | '\u{ffa0}')
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(given: &str) -> Result<(String, String), &'static str> {
        Name::read(given).map(|n| (n.shown, n.key)).map_err(|e| e.1)
    }

    #[test]
    fn a_name_is_trimmed_and_has_2_to_12_characters() {
        assert_eq!(read("  칠곡의밤 "), Ok(("칠곡의밤".into(), "칠곡의밤".into())));
        assert_eq!(read("Baek Ma"), Ok(("Baek Ma".into(), "baek ma".into())));
        assert_eq!(read("열두 글자 이름 된다1").unwrap().0.chars().count(), 12);
        let unseen = ["가\u{0}나", "가\n나", "가\u{200b}나", "\u{202e}나가", "\u{3164}\u{3164}"];
        for bad in ["", " 가 ", "가나다라마바사아자차카타파"].into_iter().chain(unseen) {
            assert_eq!(read(bad), Err("name_invalid"), "{bad:?}");
        }
    }

    #[test]
    fn the_same_letters_written_another_way_are_the_same_name() {
        let apart: String = "칠곡".nfd().collect();
        assert_ne!(apart, "칠곡");
        assert_eq!(read(&apart), read("칠곡"));
    }

    #[test]
    fn nobody_is_called_what_a_record_calls_someone_without_a_name() {
        for taken in ["탈퇴한 사용자", "탈퇴한사용자", " 내장 AI", "내장 ai", "내장\u{a0}AI"] {
            assert_eq!(read(taken), Err("name_taken"), "{taken:?}");
        }
    }
}
