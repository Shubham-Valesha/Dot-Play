//! Home feed, its continuation pages, listening history and library playlists.

use crate::models::{HomeFeedResponse, HomeSection};
use crate::search::search_tracks;
use crate::session::SessionState;
use crate::ytmusic::parse::{extract_continuation_token, parse_feed_item, parse_shelves};
use crate::ytmusic::{attach_youtube_auth, web_remix_context, with_ytm_headers, HTTP_CLIENT};
use tauri::State;

#[tauri::command]
pub(crate) async fn get_home_feed(state: State<'_, SessionState>) -> Result<HomeFeedResponse, String> {
    let client = &*HTTP_CLIENT;
    let maybe_cookies = state.cookies.lock().unwrap().clone();

    let body = serde_json::json!({
        "context": web_remix_context(),
        "browseId": "FEmusic_home"
    });

    let mut request = with_ytm_headers(client.post("https://music.youtube.com/youtubei/v1/browse"));

    request = attach_youtube_auth(request, &maybe_cookies);

    if let Ok(res) = request.json(&body).send().await {
        if let Ok(json) = res.json::<serde_json::Value>().await {
            let mut sections = Vec::new();
            let mut continuation_token = None;

            if let Some(shelves) = json.pointer(
                "/contents/singleColumnBrowseResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer/contents",
            ).and_then(|v| v.as_array()) {
                sections = parse_shelves(shelves);
            }

            if let Some(section_list) = json.pointer(
                "/contents/singleColumnBrowseResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer"
            ) {
                continuation_token = extract_continuation_token(section_list);
            }

            if !sections.is_empty() {
                return Ok(HomeFeedResponse {
                    sections,
                    continuation_token,
                });
            }
        }
    }

    // Fallback: If network or browse failed, populate trending shelves
    let (trending, chill) = tokio::join!(
        search_tracks("trending music 2026".to_string()),
        search_tracks("lofi chill beats".to_string()),
    );
    let (trending, chill) = (trending.unwrap_or_default(), chill.unwrap_or_default());

    let mut fallback_sections = Vec::new();
    if !trending.is_empty() {
        fallback_sections.push(HomeSection {
            title: "Trending on YouTube Music".to_string(),
            items: trending,
        });
    }
    if !chill.is_empty() {
        fallback_sections.push(HomeSection {
            title: "Chill & Relax".to_string(),
            items: chill,
        });
    }

    Ok(HomeFeedResponse {
        sections: fallback_sections,
        continuation_token: None,
    })
}

#[tauri::command]
pub(crate) async fn get_home_feed_continuation(
    state: State<'_, SessionState>,
    continuation: String,
) -> Result<HomeFeedResponse, String> {
    let clean_continuation = continuation.trim();
    if clean_continuation.is_empty() {
        return Ok(HomeFeedResponse {
            sections: Vec::new(),
            continuation_token: None,
        });
    }

    let client = &*HTTP_CLIENT;
    let maybe_cookies = state.cookies.lock().unwrap().clone();

    let body = serde_json::json!({
        "context": web_remix_context(),
        "continuation": clean_continuation
    });

    // The token can contain '%', '=' and '+', so it goes through the query encoder.
    let mut request = with_ytm_headers(
        client
            .post("https://music.youtube.com/youtubei/v1/browse")
            .query(&[("continuation", clean_continuation), ("ctoken", clean_continuation)]),
    );

    request = attach_youtube_auth(request, &maybe_cookies);

    let res = request
        .json(&body)
        .send()
        .await
        .map_err(|e| format!("Continuation network error: {}", e))?;

    let json: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("Failed to parse continuation response: {}", e))?;

    let mut sections = Vec::new();
    let mut next_token = None;

    if let Some(shelves) = json.pointer("/continuationContents/sectionListContinuation/contents")
        .and_then(|v| v.as_array()) {
        sections = parse_shelves(shelves);
    }

    if let Some(section_list) = json.pointer("/continuationContents/sectionListContinuation") {
        next_token = extract_continuation_token(section_list);
    }

    Ok(HomeFeedResponse {
        sections,
        continuation_token: next_token,
    })
}

#[tauri::command]
pub(crate) async fn get_history(state: State<'_, SessionState>) -> Result<HomeFeedResponse, String> {
    let maybe_cookies = state.cookies.lock().unwrap().clone();
    if maybe_cookies.is_none() {
        return Ok(HomeFeedResponse {
            sections: Vec::new(),
            continuation_token: None,
        });
    }

    let client = &*HTTP_CLIENT;
    let body = serde_json::json!({
        "context": web_remix_context(),
        "browseId": "FEmusic_history"
    });

    let mut request = with_ytm_headers(client.post("https://music.youtube.com/youtubei/v1/browse"));

    request = attach_youtube_auth(request, &maybe_cookies);

    // Failures are errors, not an empty list: the app keeps its saved copy of the
    // history and would otherwise replace it with nothing.
    let res = request
        .json(&body)
        .send()
        .await
        .and_then(|res| res.error_for_status())
        .map_err(|e| format!("History request failed: {e}"))?;
    let json = res
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("History response could not be read: {e}"))?;

    let section_list = json.pointer(
        "/contents/singleColumnBrowseResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer",
    );
    let sections = section_list
        .and_then(|list| list.pointer("/contents"))
        .and_then(|v| v.as_array())
        .map(|shelves| parse_shelves(shelves))
        .unwrap_or_default();
    let continuation_token = section_list.and_then(extract_continuation_token);

    Ok(HomeFeedResponse {
        sections,
        continuation_token,
    })
}

#[tauri::command]
pub(crate) async fn get_library_playlists(state: State<'_, SessionState>) -> Result<HomeFeedResponse, String> {
    let maybe_cookies = state.cookies.lock().unwrap().clone();
    if maybe_cookies.is_none() {
        return Ok(HomeFeedResponse {
            sections: Vec::new(),
            continuation_token: None,
        });
    }

    let client = &*HTTP_CLIENT;
    let browse_ids = ["FEmusic_liked_playlists", "FEmusic_library_landing"];
    // Empty only when YouTube answered with nothing; unreachable is an error, so the app
    // keeps the playlists it already shows instead of clearing them.
    let mut answered = false;

    for browse_id in browse_ids {
        let body = serde_json::json!({
            "context": web_remix_context(),
            "browseId": browse_id
        });

        let mut request = with_ytm_headers(client.post("https://music.youtube.com/youtubei/v1/browse"));

        request = attach_youtube_auth(request, &maybe_cookies);

        let response = request
            .json(&body)
            .send()
            .await
            .and_then(|res| res.error_for_status());
        if let Ok(res) = response {
            if let Ok(json) = res.json::<serde_json::Value>().await {
                answered = true;
                let shelves_opt = json
                    .pointer(
                        "/contents/singleColumnBrowseResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer/contents",
                    )
                    .or_else(|| {
                        json.pointer(
                            "/contents/twoColumnBrowseResultsRenderer/secondaryContents/sectionListRenderer/contents",
                        )
                    })
                    .or_else(|| {
                        json.pointer(
                            "/contents/twoColumnBrowseResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer/contents",
                        )
                    })
                    .and_then(|v| v.as_array());

                let mut sections = Vec::new();
                if let Some(shelves) = shelves_opt {
                    sections = parse_shelves(shelves);
                } else if let Some(grid) = json.pointer(
                    "/contents/singleColumnBrowseResultsRenderer/tabs/0/tabRenderer/content/gridRenderer",
                ) {
                    let section_title = grid
                        .pointer("/header/gridHeaderRenderer/title/runs/0/text")
                        .and_then(|v| v.as_str())
                        .unwrap_or("Playlists");
                    let mut items = Vec::new();
                    if let Some(grid_items) = grid.get("items").and_then(|v| v.as_array()) {
                        for item in grid_items {
                            if let Some(parsed) = parse_feed_item(item) {
                                items.push(parsed);
                            }
                        }
                    }
                    if !items.is_empty() {
                        sections.push(HomeSection {
                            title: section_title.to_string(),
                            items,
                        });
                    }
                }

                let continuation_token = json
                    .pointer(
                        "/contents/singleColumnBrowseResultsRenderer/tabs/0/tabRenderer/content/sectionListRenderer",
                    )
                    .and_then(|sl| extract_continuation_token(sl));

                if !sections.is_empty() {
                    return Ok(HomeFeedResponse {
                        sections,
                        continuation_token,
                    });
                }
            }
        }
    }

    if !answered {
        return Err("Library request failed".to_string());
    }
    Ok(HomeFeedResponse {
        sections: Vec::new(),
        continuation_token: None,
    })
}

/// The library page behind a tab of the Library view.
fn library_browse_id(tab: &str) -> Option<&'static str> {
    match tab {
        "albums" => Some("FEmusic_liked_albums"),
        "artists" => Some("FEmusic_library_corpus_artists"),
        "songs" => Some("FEmusic_liked_videos"),
        _ => None,
    }
}

/// Every card and row of a library page, in its order, whichever way the page lays
/// them out (a grid of cards for albums, a list of rows for artists and songs).
fn library_items(json: &serde_json::Value) -> Vec<crate::models::SearchResult> {
    fn walk(value: &serde_json::Value, out: &mut Vec<crate::models::SearchResult>) {
        match value {
            serde_json::Value::Object(map) => {
                if map.contains_key("musicTwoRowItemRenderer") || map.contains_key("musicResponsiveListItemRenderer") {
                    out.extend(parse_feed_item(value));
                } else {
                    map.values().for_each(|v| walk(v, out));
                }
            }
            serde_json::Value::Array(items) => items.iter().for_each(|v| walk(v, out)),
            _ => {}
        }
    }
    let mut out = Vec::new();
    // Only the page body (or a later page's): the header and menus hold no library items.
    for body in LIBRARY_BODIES.iter().filter_map(|key| json.get(*key)) {
        walk(body, &mut out);
    }
    out
}

/// Where a library response keeps its items: a first page, then the two shapes of a later page.
const LIBRARY_BODIES: [&str; 3] = ["contents", "continuationContents", "onResponseReceivedActions"];
/// Pages of one library tab followed before stopping (a page holds about 25 items).
const MAX_LIBRARY_PAGES: usize = 60;

/// The token that fetches the next page of a library list, wherever the page keeps it.
fn library_continuation(json: &serde_json::Value) -> Option<String> {
    fn walk(value: &serde_json::Value) -> Option<String> {
        match value {
            serde_json::Value::Object(map) => {
                let token = map
                    .get("nextContinuationData")
                    .and_then(|data| data.get("continuation"))
                    .or_else(|| map.get("continuationItemRenderer").and_then(|item| item.pointer("/continuationEndpoint/continuationCommand/token")))
                    .and_then(|token| token.as_str())
                    .filter(|token| !token.is_empty());
                match token {
                    Some(token) => Some(token.to_string()),
                    None => map.values().find_map(walk),
                }
            }
            serde_json::Value::Array(items) => items.iter().find_map(walk),
            _ => None,
        }
    }
    LIBRARY_BODIES.iter().filter_map(|key| json.get(*key)).find_map(walk)
}

/// One page of a library tab: the first by its browse id, a later one by its token.
async fn library_page(cookies: &Option<String>, browse_id: &str, continuation: Option<&str>) -> Result<serde_json::Value, String> {
    let mut request = HTTP_CLIENT.post("https://music.youtube.com/youtubei/v1/browse");
    let body = match continuation {
        Some(token) => {
            // The token can contain '%', '=' and '+', so it goes through the query encoder.
            request = request.query(&[("continuation", token), ("ctoken", token)]);
            serde_json::json!({ "context": web_remix_context(), "continuation": token })
        }
        None => serde_json::json!({ "context": web_remix_context(), "browseId": browse_id }),
    };
    attach_youtube_auth(with_ytm_headers(request), cookies)
        .json(&body)
        .send()
        .await
        .and_then(|res| res.error_for_status())
        .map_err(|e| format!("Library request failed: {e}"))?
        .json()
        .await
        .map_err(|e| format!("Failed to read the library: {e}"))
}

/// One tab of the signed-in user's library: "albums", "artists" (subscriptions) or "songs".
/// The whole list, following the page's "next page" tokens; a later page that fails ends the
/// list there instead of losing what was already read.
#[tauri::command]
pub(crate) async fn get_library_tab(
    state: State<'_, SessionState>,
    tab: String,
) -> Result<Vec<crate::models::SearchResult>, String> {
    let browse_id = library_browse_id(&tab).ok_or_else(|| format!("Unknown library tab: {tab}"))?;
    let maybe_cookies = state.cookies.lock().unwrap().clone();
    if maybe_cookies.is_none() {
        return Err("Sign in to see your library".to_string());
    }
    let first = library_page(&maybe_cookies, browse_id, None).await?;
    let mut items = library_items(&first);
    let mut next = library_continuation(&first);
    for _ in 1..MAX_LIBRARY_PAGES {
        let Some(token) = next.take() else { break };
        let Ok(page) = library_page(&maybe_cookies, browse_id, Some(&token)).await else { break };
        let more = library_items(&page);
        if more.is_empty() {
            break;
        }
        items.extend(more);
        next = library_continuation(&page);
    }
    Ok(items)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_known_tabs_have_a_page() {
        assert_eq!(library_browse_id("albums"), Some("FEmusic_liked_albums"));
        assert_eq!(library_browse_id("artists"), Some("FEmusic_library_corpus_artists"));
        assert_eq!(library_browse_id("songs"), Some("FEmusic_liked_videos"));
        assert_eq!(library_browse_id("playlists"), None);
    }

    #[test]
    fn library_items_come_from_grids_and_lists_alike() {
        let card = json!({ "musicTwoRowItemRenderer": {
            "title": { "runs": [{ "text": "Discovery" }] },
            "subtitle": { "runs": [{ "text": "Album" }] },
            "navigationEndpoint": { "browseEndpoint": { "browseId": "MPREb_album" } },
        } });
        let row = json!({ "musicResponsiveListItemRenderer": {
            "playlistItemData": { "videoId": "vid1" },
            "flexColumns": [
                { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "One More Time" }] } } },
                { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "Daft Punk" }] } } },
            ],
        } });
        let page = json!({
            "header": { "musicTwoRowItemRenderer": { "title": { "runs": [{ "text": "Not an item" }] } } },
            "contents": { "singleColumnBrowseResultsRenderer": { "tabs": [{ "tabRenderer": { "content": { "sectionListRenderer": { "contents": [
                { "gridRenderer": { "items": [card] } },
                { "musicShelfRenderer": { "contents": [row] } },
            ] } } } }] } },
        });
        let titles: Vec<String> = library_items(&page).into_iter().map(|i| i.title).collect();
        assert_eq!(titles, ["Discovery", "One More Time"]);
        assert!(library_items(&json!({})).is_empty());
    }

    #[test]
    fn next_page_token_is_found_in_every_shape() {
        // A grid's own continuations (albums), a shelf's (songs), and the newer trailing item.
        let grid = json!({ "contents": { "sectionListRenderer": { "contents": [
            { "gridRenderer": { "items": [], "continuations": [{ "nextContinuationData": { "continuation": "GRID" } }] } },
        ] } } });
        assert_eq!(library_continuation(&grid).as_deref(), Some("GRID"));
        let shelf = json!({ "continuationContents": { "musicShelfContinuation": {
            "contents": [], "continuations": [{ "nextContinuationData": { "continuation": "SHELF" } }],
        } } });
        assert_eq!(library_continuation(&shelf).as_deref(), Some("SHELF"));
        let appended = json!({ "onResponseReceivedActions": [{ "appendContinuationItemsAction": { "continuationItems": [
            { "continuationItemRenderer": { "continuationEndpoint": { "continuationCommand": { "token": "ITEM" } } } },
        ] } }] });
        assert_eq!(library_continuation(&appended).as_deref(), Some("ITEM"));
        // The last page has none; a token outside the page body (a sort menu's) doesn't count.
        let last = json!({ "header": { "nextContinuationData": { "continuation": "MENU" } }, "continuationContents": { "gridContinuation": { "items": [] } } });
        assert_eq!(library_continuation(&last), None);
    }

    #[test]
    fn later_pages_give_their_items_too() {
        let card = |title: &str| json!({ "musicTwoRowItemRenderer": {
            "title": { "runs": [{ "text": title }] },
            "subtitle": { "runs": [{ "text": "Album" }] },
            "navigationEndpoint": { "browseEndpoint": { "browseId": "MPREb_album" } },
        } });
        let grid_page = json!({ "continuationContents": { "gridContinuation": { "items": [card("Homework"), card("Discovery")] } } });
        assert_eq!(library_items(&grid_page).iter().map(|i| i.title.as_str()).collect::<Vec<_>>(), ["Homework", "Discovery"]);
        let appended = json!({ "onResponseReceivedActions": [{ "appendContinuationItemsAction": { "continuationItems": [card("Alive 2007")] } }] });
        assert_eq!(library_items(&appended).len(), 1);
    }
}
