//! Query cleanup and candidate matching used when searching lyrics providers.

pub(crate) fn clean_query_title(title: &str) -> String {
    let t = title.trim();
    let re_markers = [
        "(official video)",
        "(official audio)",
        "(official music video)",
        "[official video]",
        "[official audio]",
        "(audio)",
        "(lyrics)",
        "(lyric video)",
        "[lyric video]",
        "(visualizer)",
        "[visualizer]",
        "(clean version)",
        "(extended mix)",
        "(full video)",
        "(full song)",
    ];
    for marker in re_markers {
        if let Some(pos) = crate::ytmusic::parse::find_ascii_ci(t, marker) {
            return t[..pos].trim().to_string();
        }
    }
    t.to_string()
}

pub(crate) fn clean_query_artist(artist: &str) -> (String, String) {
    let base = artist
        .split('•')
        .next()
        .unwrap_or(artist)
        .split('|')
        .next()
        .unwrap_or(artist)
        .replace("- Topic", "")
        .trim()
        .to_string();
    let primary = base
        .split('&')
        .next()
        .unwrap_or(&base)
        .split(',')
        .next()
        .unwrap_or(&base)
        .split("feat.")
        .next()
        .unwrap_or(&base)
        .split("ft.")
        .next()
        .unwrap_or(&base)
        .trim()
        .to_string();
    (base, primary)
}

pub(super) fn urlencoding_lite(s: &str) -> String {
    let mut out = String::new();
    for b in s.as_bytes() {
        match *b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*b as char);
            }
            b' ' => out.push_str("%20"),
            byte => out.push_str(&format!("%{:02X}", byte)),
        }
    }
    out
}

fn normalized_lyrics_key(value: &str) -> String {
    value
        .to_lowercase()
        .chars()
        .filter(|character| character.is_alphanumeric())
        .collect()
}

fn lyric_version_markers(value: &str) -> Vec<&'static str> {
    const MARKERS: &[&str] = &[
        "live", "remix", "remixed", "acoustic", "unplugged", "instrumental", "karaoke",
        "cover", "sped", "slowed", "reverb", "nightcore", "extended", "remaster",
        "remastered", "demo", "edit",
    ];
    let lower = value.to_lowercase();
    MARKERS
        .iter()
        .copied()
        .filter(|marker| lower.contains(marker))
        .collect()
}

/// Whether the candidate is a differently-named version of the song (a "Live", "Remix",
/// "[Radio Edit]", …) than the one being played. A mismatch is not fatal on its own: a
/// provider often names the same recording "Song [Radio Edit]" when the playing title has no
/// marker, and its length still matches. The markers only order equally-good candidates.
fn version_marker_mismatch(candidate_title: &str, wanted_title: &str) -> bool {
    lyric_version_markers(candidate_title) != lyric_version_markers(wanted_title)
}

fn json_string<'a>(value: &'a serde_json::Value, names: &[&str]) -> Option<&'a str> {
    names.iter().find_map(|name| value.get(*name)?.as_str())
}

pub(super) fn json_seconds(value: &serde_json::Value) -> Option<f64> {
    value
        .get("duration")
        .or_else(|| value.get("durationSeconds"))
        .and_then(|duration| duration.as_f64().or_else(|| duration.as_str()?.parse().ok()))
}

fn is_matching_lyrics_candidate(
    candidate: &serde_json::Value,
    title: &str,
    artist: &str,
    duration_seconds: i64,
) -> bool {
    let Some(candidate_title) = json_string(candidate, &["track_name", "title", "trackName"]) else {
        return false;
    };
    let wanted_title = normalized_lyrics_key(title);
    let found_title = normalized_lyrics_key(candidate_title);
    if wanted_title.is_empty()
        || found_title.is_empty()
        || !(found_title == wanted_title
            || found_title.contains(&wanted_title)
            || wanted_title.contains(&found_title))
    {
        return false;
    }

    if let Some(candidate_artist) = json_string(candidate, &["artist_name", "artist", "artistName"]) {
        let wanted_artist = normalized_lyrics_key(artist);
        let found_artist = normalized_lyrics_key(candidate_artist);
        if !wanted_artist.is_empty()
            && !found_artist.is_empty()
            && !found_artist.contains(&wanted_artist)
            && !wanted_artist.contains(&found_artist)
        {
            return false;
        }
    }

    if duration_seconds > 0 {
        if let Some(candidate_duration) = json_seconds(candidate) {
            if (candidate_duration - duration_seconds as f64).abs() > 6.0 {
                return false;
            }
        }
    }

    true
}

/// How far a candidate's length is from the song's, or `f64::MAX` when it has none.
fn duration_distance(candidate: &serde_json::Value, duration_seconds: i64) -> f64 {
    json_seconds(candidate)
        .map(|duration| (duration - duration_seconds as f64).abs())
        .unwrap_or(f64::MAX)
}

pub(super) fn best_lyrics_candidate<'a>(
    candidates: &'a [serde_json::Value],
    title: &str,
    artist: &str,
    duration_seconds: i64,
) -> Option<&'a serde_json::Value> {
    candidates
        .iter()
        .filter(|candidate| is_matching_lyrics_candidate(candidate, title, artist, duration_seconds))
        .min_by(|left, right| {
            // A candidate whose version markers match the playing title comes first; the
            // closest length decides among those. This keeps "Song [Radio Edit]" usable when
            // it is the only word-timed match for "Song", without ever preferring a "Live"
            // or "Remix" take over the plain recording.
            let key = |candidate: &serde_json::Value| {
                let marker_mismatch = json_string(candidate, &["track_name", "title", "trackName"])
                    .map(|candidate_title| version_marker_mismatch(candidate_title, title))
                    .unwrap_or(false);
                (marker_mismatch, duration_distance(candidate, duration_seconds))
            };
            let (left_mismatch, left_distance) = key(left);
            let (right_mismatch, right_distance) = key(right);
            left_mismatch
                .cmp(&right_mismatch)
                .then_with(|| left_distance.total_cmp(&right_distance))
        })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A provider names the same recording "Song [Radio Edit]" while the playing title has no
    /// marker; its length still matches, so it must stay usable (this is how BiniLyrics and
    /// lrc.red offer word-timed lyrics for official videos).
    #[test]
    fn a_marker_named_edition_is_still_usable() {
        let candidates = vec![json!({
            "track_name": "Get Lucky (feat. Pharrell Williams & Nile Rodgers) [Radio Edit]",
            "artist_name": "Daft Punk",
            "duration": 248.0,
        })];
        let picked = best_lyrics_candidate(
            &candidates,
            "Get Lucky (feat. Pharrell Williams & Nile Rodgers)",
            "Daft Punk",
            249,
        );
        assert!(picked.is_some(), "the radio edit is the only match and its length fits");
    }

    /// When both exist, the plain recording wins even if the live take's length is closer.
    #[test]
    fn the_plain_recording_beats_a_differently_named_one() {
        let candidates = vec![
            json!({ "track_name": "Song", "artist_name": "Artist", "duration": 205.0 }),
            json!({ "track_name": "Song (Live)", "artist_name": "Artist", "duration": 201.0 }),
        ];
        let picked = best_lyrics_candidate(&candidates, "Song", "Artist", 200).unwrap();
        assert_eq!(picked["track_name"], "Song");
    }

    /// A length that does not fit is still refused outright.
    #[test]
    fn a_different_length_is_still_refused() {
        let candidates = vec![json!({ "track_name": "Song", "artist_name": "Artist", "duration": 260.0 })];
        assert!(best_lyrics_candidate(&candidates, "Song", "Artist", 200).is_none());
    }

    /// The title and artist still have to match.
    #[test]
    fn a_different_song_or_artist_is_refused() {
        let other_song = vec![json!({ "track_name": "Completely Different", "artist_name": "Artist", "duration": 200.0 })];
        assert!(best_lyrics_candidate(&other_song, "Song", "Artist", 200).is_none());
        let other_artist = vec![json!({ "track_name": "Song", "artist_name": "Someone Else", "duration": 200.0 })];
        assert!(best_lyrics_candidate(&other_artist, "Song", "Artist", 200).is_none());
    }
}
