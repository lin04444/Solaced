//! Native networking for Discover, URL import and downloads.
//!
//! Every remote byte is treated as untrusted: only http(s) addresses, a bounded
//! number of redirects (never from https down to http, never to other schemes),
//! size limits on every response, content sniffing instead of trusting headers,
//! and full validation of downloaded books before they reach the library.
use crate::error::{AppError, AppResult};
use crate::meta;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use url::Url;

const MAX_REDIRECTS: usize = 8;
/// Request headers the interface may add (catalogue API keys and language).
const ALLOWED_HEADERS: [&str; 2] = ["X-Goog-Api-Key", "Accept-Language"];
pub const MAX_TEXT_BYTES: u64 = 8 * 1024 * 1024;
const MAX_IMAGE_BYTES: u64 = 10 * 1024 * 1024;
pub const MAX_DOWNLOAD_BYTES: u64 = 1024 * 1024 * 1024;
/// Total uncompressed size an EPUB may expand to (decompression bombs).
const MAX_UNCOMPRESSED: u64 = 2 * 1024 * 1024 * 1024;
/// Minimum spacing between requests to the same host (politeness / rate limits).
const HOST_INTERVAL: Duration = Duration::from_millis(250);

pub struct Net {
    agent: ureq::Agent,
    cancel: Mutex<HashMap<String, Arc<AtomicBool>>>,
    last_hit: Mutex<HashMap<String, Instant>>,
}

impl Net {
    pub fn new(version: &str) -> Self {
        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(15))
            .timeout_read(Duration::from_secs(45))
            .redirects(0)
            .user_agent(&format!("Solaced/{version} (desktop e-reader)"))
            .try_proxy_from_env(true)
            .build();
        Self { agent, cancel: Mutex::new(HashMap::new()), last_hit: Mutex::new(HashMap::new()) }
    }

    fn pace(&self, url: &Url) {
        let host = url.host_str().unwrap_or("").to_string();
        let wait = {
            let mut m = self.last_hit.lock().unwrap_or_else(|e| e.into_inner());
            let now = Instant::now();
            let wait = m.get(&host).map(|t| HOST_INTERVAL.saturating_sub(now.duration_since(*t))).unwrap_or_default();
            m.insert(host, now + wait);
            wait
        };
        if !wait.is_zero() {
            std::thread::sleep(wait);
        }
    }

    /// GET with manual, validated redirects. Returns the response and the final URL.
    fn get(&self, url: &Url, headers: &[(&str, String)]) -> AppResult<(ureq::Response, Url)> {
        let mut current = url.clone();
        for _ in 0..=MAX_REDIRECTS {
            self.pace(&current);
            let mut req = self.agent.get(current.as_str());
            let same_host = current.host_str() == url.host_str();
            for (k, v) in headers {
                // API keys go only to the host they were meant for, never along a redirect elsewhere.
                if !same_host && ALLOWED_HEADERS.iter().any(|h| h.eq_ignore_ascii_case(k)) {
                    continue;
                }
                req = req.set(k, v);
            }
            let resp = match req.call() {
                Ok(r) => r,
                Err(ureq::Error::Status(code, r)) => {
                    let base = status_error(code, &r);
                    return Err(api_error(code, r).unwrap_or(base));
                }
                Err(ureq::Error::Transport(t)) => return Err(transport_error(&t)),
            };
            if (300..400).contains(&resp.status()) {
                let loc = resp
                    .header("location")
                    .ok_or_else(|| AppError::new("network", "The source sent an incomplete redirect."))?;
                let next = current
                    .join(loc)
                    .map_err(|_| AppError::new("network", "The source redirected to an invalid address."))?;
                check_redirect(&current, &next)?;
                current = next;
                continue;
            }
            return Ok((resp, current));
        }
        Err(AppError::new("network", "The source redirected too many times."))
    }

    pub fn fetch_text(&self, url: &str, extra: &[(String, String)]) -> AppResult<FetchedText> {
        let url = parse_url(url)?;
        let mut headers: Vec<(&str, String)> = vec![("Accept", "application/atom+xml, application/xml;q=0.9, application/json;q=0.9, text/*;q=0.5".into())];
        for (k, v) in extra {
            // Only headers a catalogue API needs; never cookies or authorisation of other kinds.
            let name = ALLOWED_HEADERS.iter().find(|h| h.eq_ignore_ascii_case(k)).ok_or_else(|| AppError::invalid("This request header is not allowed."))?;
            if v.len() > 512 || v.chars().any(|c| c.is_control()) {
                return Err(AppError::invalid("Invalid header value."));
            }
            headers.push((name, v.clone()));
        }
        let (resp, final_url) = self.get(&url, &headers)?;
        let content_type = resp.content_type().to_string();
        let charset = resp.charset().to_ascii_lowercase();
        let bytes = read_limited(resp.into_reader(), MAX_TEXT_BYTES, "The source sent an unreasonably large response.")?;
        let enc = encoding_rs::Encoding::for_label(charset.as_bytes()).unwrap_or(encoding_rs::UTF_8);
        let (text, _, _) = enc.decode(&bytes);
        Ok(FetchedText { url: final_url.to_string(), content_type, text: text.into_owned() })
    }

    /// Looks at what an address serves without downloading it.
    pub fn probe(&self, url: &str) -> AppResult<Probe> {
        let url = parse_url(url)?;
        let (resp, final_url) = self.get(&url, &[("Range", "bytes=0-4095".into())])?;
        let content_type = resp.content_type().to_ascii_lowercase();
        let size = resp
            .header("content-range")
            .and_then(|v| v.rsplit('/').next())
            .and_then(|v| v.trim().parse::<u64>().ok())
            .or_else(|| if resp.status() == 200 { resp.header("content-length").and_then(|v| v.parse().ok()) } else { None });
        let resumable = resp.status() == 206;
        let disposition = resp.header("content-disposition").map(|s| s.to_string());
        let head = read_limited(resp.into_reader().take(4096), 4096, "")?;
        let name = file_name(disposition.as_deref(), &final_url);
        let format = sniff(&head, &content_type, &name);
        let kind = match format {
            Some(_) => "ebook",
            None if is_opds(&head, &content_type) => "opds",
            None if content_type.contains("html") || starts_like_html(&head) => "html",
            None => "other",
        };
        Ok(Probe { url: final_url.to_string(), content_type, size, file_name: name, format: format.map(|s| s.to_string()), kind: kind.into(), resumable })
    }

    /// Downloads a remote image once into the cover cache and returns its local path.
    pub fn cache_image(&self, url: &str, dir: &Path) -> AppResult<PathBuf> {
        let parsed = parse_url(url)?;
        let key = hex::encode(&Sha256::digest(parsed.as_str().as_bytes())[..16]);
        let path = dir.join(format!("{key}.img"));
        if path.is_file() {
            return Ok(path);
        }
        let (resp, _) = self.get(&parsed, &[("Accept", "image/*".into())])?;
        let bytes = read_limited(resp.into_reader(), MAX_IMAGE_BYTES, "The cover image is too large.")?;
        if image::guess_format(&bytes).is_err() {
            return Err(AppError::invalid("The cover is not an image."));
        }
        std::fs::create_dir_all(dir)?;
        let tmp = dir.join(format!("{key}.part"));
        std::fs::write(&tmp, &bytes)?;
        std::fs::rename(&tmp, &path)?;
        Ok(path)
    }

    pub fn cancel(&self, id: &str) {
        if let Some(flag) = self.cancel.lock().unwrap_or_else(|e| e.into_inner()).get(id) {
            flag.store(true, Ordering::SeqCst);
        }
    }

    /// Streams a book into `dir/<id>/`, resuming a partial file when the server
    /// supports ranges. `progress` is called at most every ~150 ms.
    pub fn download(
        &self,
        id: &str,
        url: &str,
        dir: &Path,
        name_hint: &str,
        max_bytes: u64,
        progress: &dyn Fn(u64, Option<u64>),
    ) -> AppResult<Downloaded> {
        if !safe_id(id) {
            return Err(AppError::invalid("Invalid download id."));
        }
        let url = parse_url(url)?;
        let flag = Arc::new(AtomicBool::new(false));
        self.cancel.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_string(), flag.clone());
        let result = self.download_inner(id, &url, dir, name_hint, max_bytes, progress, &flag);
        self.cancel.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        if flag.load(Ordering::SeqCst) {
            let _ = std::fs::remove_dir_all(dir.join(id));
            return Err(AppError::new("cancelled", "The download was cancelled."));
        }
        result
    }

    #[allow(clippy::too_many_arguments)]
    fn download_inner(
        &self,
        id: &str,
        url: &Url,
        dir: &Path,
        name_hint: &str,
        max_bytes: u64,
        progress: &dyn Fn(u64, Option<u64>),
        flag: &AtomicBool,
    ) -> AppResult<Downloaded> {
        let work = dir.join(id);
        std::fs::create_dir_all(&work)?;
        let part = work.join("download.part");
        let have = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
        let mut headers = vec![("Accept", "application/epub+zip, application/pdf;q=0.9, */*;q=0.5".to_string())];
        if have > 0 {
            headers.push(("Range", format!("bytes={have}-")));
        }
        let (resp, final_url) = self.get(url, &headers)?;
        let resumed = have > 0 && resp.status() == 206;
        let content_type = resp.content_type().to_ascii_lowercase();
        let disposition = resp.header("content-disposition").map(|s| s.to_string());
        let total = if resumed {
            resp.header("content-range").and_then(|v| v.rsplit('/').next()).and_then(|v| v.trim().parse::<u64>().ok())
        } else {
            resp.header("content-length").and_then(|v| v.parse::<u64>().ok())
        };
        if total.is_some_and(|t| t > max_bytes) {
            return Err(AppError::new("tooLarge", "The file is larger than the download limit."));
        }
        let mut file = std::fs::OpenOptions::new().create(true).write(true).append(resumed).truncate(!resumed).open(&part)?;
        let mut received = if resumed { have } else { 0 };
        let mut reader = resp.into_reader();
        let mut buf = vec![0u8; 64 * 1024];
        let mut last = Instant::now() - Duration::from_secs(1);
        loop {
            if flag.load(Ordering::SeqCst) {
                return Err(AppError::new("cancelled", "The download was cancelled."));
            }
            let n = reader.read(&mut buf).map_err(|e| {
                crate::log::warn(&format!("download {id} interrupted: {e}"));
                AppError::new("interrupted", "The connection was interrupted. You can retry; the download continues where it stopped when the source allows it.")
            })?;
            if n == 0 {
                break;
            }
            received += n as u64;
            if received > max_bytes {
                drop(file);
                let _ = std::fs::remove_file(&part);
                return Err(AppError::new("tooLarge", "The file is larger than the download limit."));
            }
            file.write_all(&buf[..n])?;
            if last.elapsed() >= Duration::from_millis(150) {
                last = Instant::now();
                progress(received, total);
            }
        }
        file.flush()?;
        file.sync_all()?;
        drop(file);
        progress(received, total);
        if total.is_some_and(|t| received < t) {
            return Err(AppError::new("interrupted", "The download ended early. You can retry it."));
        }
        // Validate: sniff the real format, then check the archive structure.
        let mut head = vec![0u8; 4096];
        let n = std::fs::File::open(&part)?.read(&mut head)?;
        head.truncate(n);
        let name = file_name(disposition.as_deref(), &final_url);
        let format = sniff(&head, &content_type, &name).ok_or_else(|| {
            let _ = std::fs::remove_file(&part);
            if starts_like_html(&head) {
                AppError::new("notEbook", "The address returned a web page instead of an ebook file.")
            } else {
                AppError::new("notEbook", "The downloaded file is not a supported ebook.")
            }
        })?;
        if let Err(e) = validate_book(&part, format) {
            let _ = std::fs::remove_file(&part);
            return Err(e);
        }
        let base = sanitize_name(if name_hint.trim().is_empty() { name.trim_end_matches(&format!(".{format}")) } else { name_hint });
        let dest = work.join(format!("{base}.{format}"));
        std::fs::rename(&part, &dest)?;
        Ok(Downloaded { path: dest.to_string_lossy().to_string(), size: received, format: format.to_string(), url: final_url.to_string() })
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchedText {
    pub url: String,
    pub content_type: String,
    pub text: String,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    pub url: String,
    pub content_type: String,
    pub size: Option<u64>,
    pub file_name: String,
    pub format: Option<String>,
    /// "ebook", "opds", "html" or "other"
    pub kind: String,
    pub resumable: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Downloaded {
    pub path: String,
    pub size: u64,
    pub format: String,
    pub url: String,
}

pub fn parse_url(s: &str) -> AppResult<Url> {
    let s = s.trim();
    if s.len() > 4096 {
        return Err(AppError::invalid("The address is too long."));
    }
    let u = Url::parse(s).map_err(|_| AppError::invalid("This is not a valid web address."))?;
    if u.scheme() != "https" && u.scheme() != "http" {
        return Err(AppError::invalid("Only http and https addresses are supported."));
    }
    if u.host_str().unwrap_or("").is_empty() {
        return Err(AppError::invalid("The address has no host."));
    }
    Ok(u)
}

/// Redirects may not leave http(s) and may not downgrade from https to http.
pub fn check_redirect(from: &Url, to: &Url) -> AppResult<()> {
    if to.scheme() != "https" && to.scheme() != "http" {
        return Err(AppError::new("unsafeRedirect", "The source redirected to an unsupported kind of address."));
    }
    if from.scheme() == "https" && to.scheme() == "http" {
        return Err(AppError::new("unsafeRedirect", "The source redirected from a secure to an insecure address, so Solaced stopped."));
    }
    Ok(())
}

/// Catalogue APIs (Google) explain quota and key problems in a JSON body.
fn api_error(code: u16, r: ureq::Response) -> Option<AppError> {
    if !r.content_type().contains("json") {
        return None;
    }
    let body = read_limited(r.into_reader(), 16 * 1024, "").ok()?;
    let v: serde_json::Value = serde_json::from_slice(&body).ok()?;
    let err = v.get("error")?;
    let message = err.get("message").and_then(|m| m.as_str()).unwrap_or("").chars().take(300).collect::<String>();
    let reason = err.pointer("/errors/0/reason").and_then(|m| m.as_str()).or_else(|| err.pointer("/details/0/reason").and_then(|m| m.as_str())).unwrap_or("");
    let lower = format!("{message} {reason}").to_ascii_lowercase();
    let kind = if lower.contains("quota") || lower.contains("ratelimit") || lower.contains("dailylimit") {
        "quota"
    } else if lower.contains("api key") || lower.contains("api_key") || lower.contains("keyinvalid") || reason.eq_ignore_ascii_case("API_KEY_INVALID") {
        "badKey"
    } else if code == 403 && (lower.contains("disabled") || lower.contains("not been used")) {
        "apiDisabled"
    } else {
        return None;
    };
    Some(AppError::new(kind, if message.is_empty() { format!("The catalogue refused the request (HTTP {code}).") } else { message }))
}

fn status_error(code: u16, r: &ureq::Response) -> AppError {
    match code {
        401 | 403 => AppError::new("permission", "This source requires signing in or does not allow access to this item."),
        404 | 410 => AppError::new("notFound", "The source no longer has this item (not found)."),
        416 => AppError::new("interrupted", "The source could not continue the earlier download. Retry to start again."),
        429 => {
            let after = r.header("retry-after").unwrap_or("").to_string();
            AppError::new("rateLimited", if after.is_empty() { "The source asked Solaced to slow down. Try again in a little while.".to_string() } else { format!("The source asked Solaced to slow down. Try again in {after} seconds.") })
        }
        500..=599 => AppError::new("network", format!("The source is having problems right now (HTTP {code}).")),
        _ => AppError::new("network", format!("The source answered with an unexpected status (HTTP {code}).")),
    }
}

fn transport_error(t: &ureq::Transport) -> AppError {
    crate::log::warn(&format!("network: {t}"));
    use ureq::ErrorKind::*;
    match t.kind() {
        Dns | ConnectionFailed => AppError::new("offline", "The source could not be reached. Check your internet connection."),
        Io => AppError::new("network", "The connection to the source was interrupted."),
        InvalidUrl | UnknownScheme => AppError::invalid("This is not a valid web address."),
        ProxyConnect | ProxyUnauthorized | InvalidProxyUrl => AppError::new("network", "The network proxy refused the connection."),
        _ => AppError::new("network", "The source could not be reached securely."),
    }
}

fn read_limited(reader: impl Read, limit: u64, msg: &str) -> AppResult<Vec<u8>> {
    let mut out = Vec::new();
    reader
        .take(limit + 1)
        .read_to_end(&mut out)
        .map_err(|_| AppError::new("network", "The connection to the source was interrupted."))?;
    if out.len() as u64 > limit && !msg.is_empty() {
        return Err(AppError::new("tooLarge", msg.to_string()));
    }
    Ok(out)
}

fn starts_like_html(head: &[u8]) -> bool {
    let s = String::from_utf8_lossy(&head[..head.len().min(512)]).to_ascii_lowercase();
    let s = s.trim_start_matches('\u{feff}').trim_start();
    s.starts_with("<!doctype html") || s.starts_with("<html") || (s.starts_with('<') && s.contains("<head"))
}

fn is_opds(head: &[u8], content_type: &str) -> bool {
    if content_type.contains("opds") {
        return true;
    }
    let s = String::from_utf8_lossy(head);
    s.contains("<feed") && (s.contains("opds") || s.contains("http://www.w3.org/2005/Atom"))
}

/// Determines the book format from the bytes themselves. Headers and file
/// names only decide between text formats, which have no signature.
pub fn sniff(head: &[u8], content_type: &str, name: &str) -> Option<&'static str> {
    if head.starts_with(b"PK\x03\x04") {
        let s = String::from_utf8_lossy(&head[..head.len().min(200)]);
        if s.contains("mimetypeapplication/epub+zip") || content_type.contains("epub") || name.to_ascii_lowercase().ends_with(".epub") {
            return Some("epub");
        }
        return None;
    }
    if head.starts_with(b"%PDF-") {
        return Some("pdf");
    }
    if head.contains(&0) {
        return None;
    }
    let lower = name.to_ascii_lowercase();
    if content_type.starts_with("text/plain") || lower.ends_with(".txt") {
        if starts_like_html(head) {
            return None;
        }
        return Some("txt");
    }
    if content_type.contains("markdown") || lower.ends_with(".md") || lower.ends_with(".markdown") {
        return Some("md");
    }
    None
}

pub fn validate_book(path: &Path, format: &str) -> AppResult<()> {
    if format == "epub" {
        let f = std::fs::File::open(path)?;
        let mut zip = zip::ZipArchive::new(std::io::BufReader::new(f))
            .map_err(|_| AppError::new("corrupt", "The downloaded EPUB is damaged or incomplete."))?;
        if zip.len() > meta::MAX_ZIP_ENTRIES {
            return Err(AppError::new("corrupt", "The EPUB contains too many files."));
        }
        let mut total = 0u64;
        for i in 0..zip.len() {
            let e = zip.by_index_raw(i).map_err(|_| AppError::new("corrupt", "The EPUB archive could not be read."))?;
            if !meta::safe_entry_name(e.name()) {
                return Err(AppError::new("corrupt", "The EPUB contains unsafe file paths."));
            }
            total = total.saturating_add(e.size());
            // Compression ratios above 1000:1 on large entries are a decompression bomb signature.
            if e.size() > 64 * 1024 * 1024 && e.size() / e.compressed_size().max(1) > 1000 {
                return Err(AppError::new("corrupt", "The EPUB contains a suspicious compressed file."));
            }
        }
        if total > MAX_UNCOMPRESSED {
            return Err(AppError::new("corrupt", "The EPUB expands to an unreasonable size."));
        }
        meta::epub_from_archive(&mut zip)?;
    } else if format == "pdf" {
        let mut head = [0u8; 5];
        std::fs::File::open(path)?.read_exact(&mut head)?;
        if &head != b"%PDF-" {
            return Err(AppError::new("corrupt", "The PDF is damaged."));
        }
    }
    Ok(())
}

fn file_name(disposition: Option<&str>, url: &Url) -> String {
    if let Some(d) = disposition {
        for part in d.split(';') {
            let part = part.trim();
            if let Some(v) = part.strip_prefix("filename*=") {
                let v = v.rsplit("''").next().unwrap_or(v);
                let decoded = url::form_urlencoded::parse(format!("x={v}").as_bytes()).next().map(|(_, v)| v.to_string()).unwrap_or_default();
                if !decoded.is_empty() {
                    return decoded;
                }
            }
            if let Some(v) = part.strip_prefix("filename=") {
                let v = v.trim_matches('"');
                if !v.is_empty() {
                    return v.to_string();
                }
            }
        }
    }
    url.path_segments()
        .and_then(|mut s| s.next_back())
        .filter(|s| !s.is_empty())
        .map(|s| url::form_urlencoded::parse(format!("x={s}").as_bytes()).next().map(|(_, v)| v.to_string()).unwrap_or_else(|| s.to_string()))
        .unwrap_or_else(|| "book".into())
}

pub fn sanitize_name(s: &str) -> String {
    let cleaned: String = s
        .chars()
        .map(|c| if c.is_alphanumeric() || " -_.,()'&".contains(c) { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let cleaned = cleaned.trim_matches(['.', ' ']).chars().take(80).collect::<String>();
    if cleaned.is_empty() {
        return "book".into();
    }
    // Windows reserves device names, whatever the extension.
    let stem = cleaned.split('.').next().unwrap_or("").to_ascii_lowercase();
    let reserved = matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
        || ((stem.starts_with("com") || stem.starts_with("lpt")) && stem.len() == 4 && stem.as_bytes()[3].is_ascii_digit());
    if reserved { format!("_{cleaned}") } else { cleaned }
}

pub fn safe_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn urls_and_redirects_are_checked() {
        assert!(parse_url("file:///etc/passwd").is_err());
        assert!(parse_url("javascript:alert(1)").is_err());
        assert!(parse_url("not a url").is_err());
        assert!(parse_url("https://example.org/a.epub").is_ok());
        let https = Url::parse("https://a.org/x").unwrap();
        assert!(check_redirect(&https, &Url::parse("http://a.org/y").unwrap()).is_err());
        assert!(check_redirect(&https, &Url::parse("ftp://a.org/y").unwrap()).is_err());
        assert!(check_redirect(&https, &Url::parse("https://cdn.a.org/y").unwrap()).is_ok());
        let http = Url::parse("http://a.org/x").unwrap();
        assert!(check_redirect(&http, &Url::parse("https://a.org/y").unwrap()).is_ok());
    }

    #[test]
    fn sniffing_trusts_bytes_not_headers() {
        assert_eq!(sniff(b"PK\x03\x04....mimetypeapplication/epub+zip", "application/octet-stream", "x"), Some("epub"));
        assert_eq!(sniff(b"PK\x03\x04 random zip", "application/zip", "archive.zip"), None);
        assert_eq!(sniff(b"%PDF-1.7", "application/epub+zip", "a.epub"), Some("pdf"));
        assert_eq!(sniff(b"<!DOCTYPE html><html>", "application/epub+zip", "a.epub"), None);
        assert_eq!(sniff(b"<!DOCTYPE html><html>", "text/plain", "a.txt"), None);
        assert_eq!(sniff(b"Chapter 1", "text/plain; charset=utf-8", "book"), Some("txt"));
        assert!(starts_like_html(b"\n  <!doctype html>"));
    }

    #[test]
    fn names_are_sanitised() {
        assert_eq!(sanitize_name("CON"), "_CON");
        assert_eq!(sanitize_name("aux.tar"), "_aux.tar");
        assert_eq!(sanitize_name("Console"), "Console");
        assert_eq!(sanitize_name("../../etc/passwd"), "etc passwd");
        assert_eq!(sanitize_name("Pride and Prejudice: A Novel"), "Pride and Prejudice A Novel");
        assert_eq!(sanitize_name("..."), "book");
        assert!(!safe_id("../x"));
        assert!(safe_id("dl-12_ab"));
        let u = Url::parse("https://a.org/files/My%20Book.epub?x=1").unwrap();
        assert_eq!(file_name(None, &u), "My Book.epub");
        assert_eq!(file_name(Some("attachment; filename=\"pg1342.epub\""), &u), "pg1342.epub");
    }

    fn zip_with(entries: &[(&str, &[u8])]) -> Vec<u8> {
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut w = zip::ZipWriter::new(&mut buf);
            let o = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
            for (n, d) in entries {
                w.start_file(*n, o).unwrap();
                w.write_all(d).unwrap();
            }
            w.finish().unwrap();
        }
        buf.into_inner()
    }

    #[test]
    fn validates_downloaded_archives() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("x.epub");
        std::fs::write(&p, zip_with(&[("mimetype", b"application/epub+zip"), ("../evil.txt", b"x")])).unwrap();
        assert!(validate_book(&p, "epub").unwrap_err().message.contains("unsafe"));
        std::fs::write(&p, b"PK\x03\x04 truncated").unwrap();
        assert_eq!(validate_book(&p, "epub").unwrap_err().kind, "corrupt");
        let bomb = vec![0u8; 80 * 1024 * 1024];
        std::fs::write(&p, zip_with(&[("mimetype", b"application/epub+zip"), ("big.html", &bomb)])).unwrap();
        assert!(validate_book(&p, "epub").unwrap_err().message.contains("suspicious"));
        std::fs::write(&p, b"%PDF-1.4 ...").unwrap();
        assert!(validate_book(&p, "pdf").is_ok());
    }
}
