//! Metadata extraction for supported formats. Nothing is invented:
//! missing fields stay empty and the title falls back to the file name.
use crate::error::{AppError, AppResult};
use std::io::Read;
use std::path::Path;

/// Upper bounds protecting against malformed or hostile archives.
pub const MAX_ZIP_ENTRIES: usize = 20_000;
pub const MAX_ENTRY_BYTES: u64 = 64 * 1024 * 1024;
const MAX_XML_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Metadata {
    pub title: String,
    pub author: String,
    pub description: String,
    pub language: String,
    pub published: String,
    pub publisher: String,
    pub series: String,
    pub series_index: Option<f64>,
    pub identifier: String,
    pub cover: Option<Vec<u8>>,
}

pub fn detect_format(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    match ext.as_str() {
        "epub" => Some("epub"),
        "pdf" => Some("pdf"),
        "txt" | "text" => Some("txt"),
        "md" | "markdown" | "mdown" | "mkd" => Some("md"),
        "html" | "htm" | "xhtml" => Some("html"),
        _ => None,
    }
}

/// Validates a path stored inside an archive: no absolute paths,
/// no parent traversal, no drive prefixes.
pub fn safe_entry_name(name: &str) -> bool {
    if name.is_empty() || name.starts_with('/') || name.starts_with('\\') || name.contains('\0') {
        return false;
    }
    if name.len() > 1 && name.as_bytes()[1] == b':' {
        return false;
    }
    !name.split(['/', '\\']).any(|seg| seg == "..")
}

pub fn file_stem_title(path: &Path) -> String {
    path.file_stem()
        .and_then(|s| s.to_str())
        .map(|s| {
            // "letters-from-the-coast" → "letters from the coast"; keep single hyphens ("Jean-Christophe").
            let s = s.replace('_', " ");
            if !s.contains(' ') && s.matches('-').count() >= 2 { s.replace('-', " ") } else { s }
        })
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Untitled".into())
}

pub fn extract(path: &Path, format: &str) -> AppResult<Metadata> {
    let mut m = match format {
        "epub" => epub(path)?,
        "txt" | "md" | "html" => text_meta(path, format)?,
        _ => Metadata::default(), // PDF metadata is read by the PDF engine in the frontend
    };
    if m.title.trim().is_empty() {
        m.title = file_stem_title(path);
    }
    Ok(m)
}

// ---------------- EPUB ----------------

fn read_entry<R: Read + std::io::Seek>(zip: &mut zip::ZipArchive<R>, name: &str, limit: u64) -> AppResult<Vec<u8>> {
    let mut f = zip
        .by_name(name)
        .map_err(|_| AppError::new("corrupt", format!("The EPUB is missing “{name}”.")))?;
    if f.size() > limit {
        return Err(AppError::new("corrupt", "The EPUB contains an unreasonably large file."));
    }
    let mut buf = Vec::with_capacity(f.size().min(limit) as usize);
    // `take` guards against lying size headers (zip bombs).
    (&mut f).take(limit + 1).read_to_end(&mut buf)
        .map_err(|_| AppError::new("corrupt", "The EPUB archive could not be read."))?;
    if buf.len() as u64 > limit {
        return Err(AppError::new("corrupt", "The EPUB contains an unreasonably large file."));
    }
    Ok(buf)
}

fn decode_xml(bytes: &[u8]) -> String {
    let (cow, _, _) = encoding_rs::UTF_8.decode(bytes);
    cow.into_owned()
}

fn resolve_rel(base_file: &str, href: &str) -> String {
    let href = href.split('#').next().unwrap_or("");
    let href = percent_decode(href);
    let mut parts: Vec<&str> = base_file.split('/').collect();
    parts.pop();
    for seg in href.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    parts.join("/")
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 3 <= bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
            if let Ok(v) = u8::from_str_radix(hex, 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn epub(path: &Path) -> AppResult<Metadata> {
    let file = std::fs::File::open(path)?;
    let mut zip = zip::ZipArchive::new(std::io::BufReader::new(file))
        .map_err(|_| AppError::new("corrupt", "This EPUB is damaged or is not a valid archive."))?;
    epub_from_archive(&mut zip)
}

pub fn epub_from_archive<R: Read + std::io::Seek>(zip: &mut zip::ZipArchive<R>) -> AppResult<Metadata> {
    if zip.len() > MAX_ZIP_ENTRIES {
        return Err(AppError::new("corrupt", "The EPUB contains too many files."));
    }
    for i in 0..zip.len() {
        let name = zip.by_index_raw(i).map(|f| f.name().to_string()).unwrap_or_default();
        if !safe_entry_name(&name) {
            return Err(AppError::new("corrupt", "The EPUB contains unsafe file paths."));
        }
    }
    if zip.by_name("META-INF/encryption.xml").is_ok() {
        // Font obfuscation is allowed; real DRM uses encryption.xml with non-font algorithms.
        let enc = decode_xml(&read_entry(zip, "META-INF/encryption.xml", MAX_XML_BYTES)?);
        if is_drm(&enc) {
            return Err(AppError::new("drm", "This book is protected by DRM. Solaced only opens DRM-free books."));
        }
    }
    let container = decode_xml(&read_entry(zip, "META-INF/container.xml", MAX_XML_BYTES)?);
    let cdoc = roxmltree::Document::parse(&container)
        .map_err(|_| AppError::new("corrupt", "The EPUB container file is malformed."))?;
    let opf_path = cdoc
        .descendants()
        .find(|n| n.has_tag_name("rootfile"))
        .and_then(|n| n.attribute("full-path"))
        .ok_or_else(|| AppError::new("corrupt", "The EPUB does not declare a package document."))?
        .to_string();
    let opf = decode_xml(&read_entry(zip, &opf_path, MAX_XML_BYTES)?);
    let mut m = parse_opf(&opf)?;
    if let Some(href) = find_cover_href(&opf) {
        let full = resolve_rel(&opf_path, &href);
        if let Ok(bytes) = read_entry(zip, &full, 16 * 1024 * 1024) {
            if image::guess_format(&bytes).is_ok() {
                m.cover = Some(bytes);
            }
        }
    }
    Ok(m)
}

fn is_drm(encryption_xml: &str) -> bool {
    let Ok(doc) = roxmltree::Document::parse(encryption_xml) else { return true };
    doc.descendants()
        .filter(|n| n.has_tag_name("EncryptionMethod"))
        .filter_map(|n| n.attribute("Algorithm"))
        .any(|alg| {
            alg != "http://www.idpf.org/2008/embedding" && alg != "http://ns.adobe.com/pdf/enc#RC"
        })
}

fn text_of(n: roxmltree::Node) -> String {
    n.descendants()
        .filter(|d| d.is_text())
        .filter_map(|d| d.text())
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn parse_opf(opf: &str) -> AppResult<Metadata> {
    let doc = roxmltree::Document::parse_with_options(opf, roxmltree::ParsingOptions { allow_dtd: true, ..Default::default() })
        .map_err(|_| AppError::new("corrupt", "The EPUB package document is malformed."))?;
    let Some(meta) = doc.descendants().find(|n| n.has_tag_name("metadata")) else {
        return Ok(Metadata::default());
    };
    let mut m = Metadata::default();
    fn dc<'a, 'i>(meta: roxmltree::Node<'a, 'i>, name: &'static str) -> impl Iterator<Item = roxmltree::Node<'a, 'i>> {
        meta.children().filter(move |n| n.is_element() && n.tag_name().name() == name)
    }
    m.title = dc(meta, "title").map(text_of).find(|s| !s.is_empty()).unwrap_or_default();
    let creators: Vec<String> = dc(meta, "creator")
        .filter(|n| {
            // Prefer authors; skip editors/illustrators when roles are given.
            let role = n.attributes().find(|a| a.name() == "role").map(|a| a.value());
            role.is_none() || role == Some("aut")
        })
        .map(text_of)
        .filter(|s| !s.is_empty())
        .collect();
    m.author = creators.join(", ");
    m.description = dc(meta, "description").map(text_of).next().unwrap_or_default();
    m.language = dc(meta, "language").map(text_of).next().unwrap_or_default();
    m.published = dc(meta, "date").map(text_of).next().unwrap_or_default();
    m.publisher = dc(meta, "publisher").map(text_of).next().unwrap_or_default();
    m.identifier = dc(meta, "identifier").map(text_of).next().unwrap_or_default();
    for n in meta.children().filter(|n| n.is_element()) {
        // Calibre series metadata
        match (n.attribute("name"), n.attribute("content")) {
            (Some("calibre:series"), Some(v)) => m.series = v.trim().to_string(),
            (Some("calibre:series_index"), Some(v)) => m.series_index = v.trim().parse().ok(),
            _ => {}
        }
        // EPUB 3 collections
        if n.tag_name().name() == "meta" && n.attribute("property") == Some("belongs-to-collection") && m.series.is_empty() {
            m.series = text_of(n);
            if let Some(id) = n.attribute("id") {
                let refines = format!("#{id}");
                for r in meta.children().filter(|r| r.attribute("refines") == Some(refines.as_str())) {
                    if r.attribute("property") == Some("group-position") {
                        m.series_index = text_of(r).parse().ok();
                    }
                }
            }
        }
    }
    // Strip HTML from descriptions (commonly present in calibre exports).
    if m.description.contains('<') {
        m.description = strip_tags(&m.description);
    }
    Ok(m)
}

fn find_cover_href(opf: &str) -> Option<String> {
    let doc = roxmltree::Document::parse_with_options(opf, roxmltree::ParsingOptions { allow_dtd: true, ..Default::default() }).ok()?;
    let items: Vec<_> = doc.descendants().filter(|n| n.has_tag_name("item")).collect();
    // EPUB 3: properties="cover-image"
    if let Some(i) = items.iter().find(|n| n.attribute("properties").map(|p| p.split_whitespace().any(|x| x == "cover-image")).unwrap_or(false)) {
        return i.attribute("href").map(String::from);
    }
    // EPUB 2: <meta name="cover" content="id">
    if let Some(id) = doc.descendants().find(|n| n.has_tag_name("meta") && n.attribute("name") == Some("cover")).and_then(|n| n.attribute("content")) {
        if let Some(i) = items.iter().find(|n| n.attribute("id") == Some(id)) {
            return i.attribute("href").map(String::from);
        }
    }
    // Heuristic: an image item whose id or href is literally "cover"
    items
        .iter()
        .find(|n| {
            n.attribute("media-type").map(|t| t.starts_with("image/")).unwrap_or(false)
                && (n.attribute("id").map(|s| s.to_ascii_lowercase().contains("cover")).unwrap_or(false)
                    || n.attribute("href").map(|s| s.to_ascii_lowercase().contains("cover")).unwrap_or(false))
        })
        .and_then(|n| n.attribute("href"))
        .map(String::from)
}

pub fn strip_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for ch in s.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            c if !in_tag => out.push(c),
            _ => {}
        }
    }
    let out = out
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ");
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

// ---------------- TXT / Markdown / HTML ----------------

/// Decode a text file to UTF-8, detecting BOMs and legacy encodings.
pub fn decode_text(bytes: &[u8]) -> (String, &'static str) {
    if let Some((enc, bom_len)) = encoding_rs::Encoding::for_bom(bytes) {
        let (cow, _) = enc.decode_without_bom_handling(&bytes[bom_len..]);
        return (cow.into_owned(), enc.name());
    }
    if let Ok(s) = std::str::from_utf8(bytes) {
        return (s.to_string(), "UTF-8");
    }
    let mut det = chardetng::EncodingDetector::new();
    det.feed(&bytes[..bytes.len().min(512 * 1024)], bytes.len() <= 512 * 1024);
    let enc = det.guess(None, true);
    let (cow, _, _) = enc.decode(bytes);
    (cow.into_owned(), enc.name())
}

fn text_meta(path: &Path, format: &str) -> AppResult<Metadata> {
    let mut f = std::fs::File::open(path)?;
    let mut head = vec![0u8; 256 * 1024];
    let n = f.read(&mut head)?;
    head.truncate(n);
    let (text, _) = decode_text(&head);
    let mut m = Metadata::default();
    match format {
        "md" => {
            // YAML front matter title/author, else first level-1 heading.
            if let Some(rest) = text.strip_prefix("---") {
                if let Some(end) = rest.find("\n---") {
                    for line in rest[..end].lines() {
                        if let Some((k, v)) = line.split_once(':') {
                            let v = v.trim().trim_matches('"').trim_matches('\'').to_string();
                            match k.trim().to_ascii_lowercase().as_str() {
                                "title" => m.title = v,
                                "author" => m.author = v,
                                "description" => m.description = v,
                                "lang" | "language" => m.language = v,
                                "date" => m.published = v,
                                _ => {}
                            }
                        }
                    }
                }
            }
            if m.title.is_empty() {
                if let Some(l) = text.lines().find(|l| l.starts_with("# ")) {
                    m.title = l[2..].trim().to_string();
                }
            }
        }
        "html" => {
            let lower = text.to_ascii_lowercase();
            if let (Some(a), Some(b)) = (lower.find("<title"), lower.find("</title>")) {
                if let Some(gt) = lower[a..].find('>') {
                    let start = a + gt + 1;
                    if start <= b {
                        m.title = strip_tags(&text[start..b]);
                    }
                }
            }
            for (name, field) in [("author", 0), ("description", 1)] {
                let needle = format!("name=\"{name}\"");
                if let Some(pos) = lower.find(&needle) {
                    let tag_start = lower[..pos].rfind('<').unwrap_or(pos);
                    let tag_end = lower[pos..].find('>').map(|e| pos + e).unwrap_or(lower.len());
                    let tag = &text[tag_start..tag_end];
                    if let Some(c) = tag.find("content=\"") {
                        let v = &tag[c + 9..];
                        let v = v.split('"').next().unwrap_or("").to_string();
                        if field == 0 { m.author = v } else { m.description = v }
                    }
                }
            }
            if let Some(p) = lower.find("<html") {
                let tag_end = lower[p..].find('>').map(|e| p + e).unwrap_or(p);
                if let Some(l) = lower[p..tag_end].find("lang=\"") {
                    m.language = lower[p + l + 6..].split('"').next().unwrap_or("").to_string();
                }
            }
        }
        _ => plain_text_meta(&text, &mut m),
    }
    Ok(m)
}

/// Title (and "by …" author) from the opening lines of a plain-text book,
/// e.g. "LETTERS FROM THE COAST\n\nby C. Placeholder".
fn plain_text_meta(text: &str, m: &mut Metadata) {
    let lines: Vec<&str> = text.lines().map(|l| l.trim()).filter(|l| !l.is_empty()).take(6).collect();
    let Some(first) = lines.first() else { return };
    let words = first.split_whitespace().count();
    let looks_like_title = (1..=12).contains(&words)
        && first.chars().count() <= 80
        && !first.ends_with(['.', ',', ';', ':'])
        && !first.chars().all(|c| !c.is_alphabetic());
    if !looks_like_title {
        return;
    }
    let mut title = first.to_string();
    if title.chars().any(|c| c.is_alphabetic()) && !title.chars().any(|c| c.is_lowercase()) {
        title = title_case(&title);
    }
    m.title = title;
    for l in lines.iter().skip(1).take(3) {
        let lower = l.to_lowercase();
        for prefix in ["by ", "von ", "par ", "di ", "por "] {
            if lower.starts_with(prefix) && l.chars().count() <= 80 {
                m.author = l[prefix.len()..].trim().to_string();
                return;
            }
        }
    }
}

fn title_case(s: &str) -> String {
    const SMALL: [&str; 12] = ["a", "an", "and", "the", "of", "in", "on", "at", "to", "for", "from", "by"];
    s.split_whitespace()
        .enumerate()
        .map(|(i, w)| {
            let lw = w.to_lowercase();
            if i > 0 && SMALL.contains(&lw.as_str()) {
                lw
            } else {
                let mut c = lw.chars();
                c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    pub fn make_epub(opf_meta: &str, extra: &[(&str, &[u8])]) -> Vec<u8> {
        let mut buf = std::io::Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            let o: zip::write::SimpleFileOptions = Default::default();
            z.start_file("mimetype", o).unwrap();
            z.write_all(b"application/epub+zip").unwrap();
            z.start_file("META-INF/container.xml", o).unwrap();
            z.write_all(br#"<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>"#).unwrap();
            z.start_file("OEBPS/content.opf", o).unwrap();
            write!(z, r#"<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">{opf_meta}</metadata><manifest><item id="c" href="images/cover%20art.png" media-type="image/png" properties="cover-image"/></manifest><spine/></package>"#).unwrap();
            for (n, d) in extra {
                z.start_file(*n, o).unwrap();
                z.write_all(d).unwrap();
            }
            z.finish().unwrap();
        }
        buf.into_inner()
    }

    fn png() -> Vec<u8> {
        let img = image::RgbImage::new(2, 3);
        let mut out = std::io::Cursor::new(Vec::new());
        img.write_to(&mut out, image::ImageFormat::Png).unwrap();
        out.into_inner()
    }

    #[test]
    fn parses_epub_metadata_and_cover() {
        let bytes = make_epub(
            r#"<dc:title>The Quiet Room</dc:title><dc:creator>Ada North</dc:creator><dc:creator opf:role="edt" xmlns:opf="http://www.idpf.org/2007/opf">Ed Itor</dc:creator><dc:language>en</dc:language><dc:description>&lt;p&gt;A &lt;b&gt;calm&lt;/b&gt; book.&lt;/p&gt;</dc:description><meta name="calibre:series" content="Rooms"/><meta name="calibre:series_index" content="2"/>"#,
            &[("OEBPS/images/cover art.png", &png())],
        );
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        let m = epub_from_archive(&mut z).unwrap();
        assert_eq!(m.title, "The Quiet Room");
        assert_eq!(m.author, "Ada North");
        assert_eq!(m.language, "en");
        assert_eq!(m.description, "A calm book.");
        assert_eq!(m.series, "Rooms");
        assert_eq!(m.series_index, Some(2.0));
        assert!(m.cover.is_some());
    }

    #[test]
    fn rejects_traversal_and_drm() {
        assert!(!safe_entry_name("../evil"));
        assert!(!safe_entry_name("a/../../evil"));
        assert!(!safe_entry_name("/abs"));
        assert!(!safe_entry_name("C:evil"));
        assert!(safe_entry_name("OEBPS/text/ch1.xhtml"));
        let bytes = make_epub("<dc:title>x</dc:title>", &[("../evil.txt", b"x")]);
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        assert_eq!(epub_from_archive(&mut z).unwrap_err().kind, "corrupt");
        let enc = br#"<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container" xmlns:enc="http://www.w3.org/2001/04/xmlenc#"><enc:EncryptedData><enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/></enc:EncryptedData></encryption>"#;
        let bytes = make_epub("<dc:title>x</dc:title>", &[("META-INF/encryption.xml", enc)]);
        let mut z = zip::ZipArchive::new(std::io::Cursor::new(bytes)).unwrap();
        assert_eq!(epub_from_archive(&mut z).unwrap_err().kind, "drm");
    }

    #[test]
    fn corrupt_epub_is_reported() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("broken.epub");
        std::fs::write(&p, b"PK\x03\x04 definitely not a zip").unwrap();
        assert_eq!(epub(&p).unwrap_err().kind, "corrupt");
    }

    #[test]
    fn decodes_legacy_encodings() {
        let (s, enc) = decode_text("héllo".as_bytes());
        assert_eq!((s.as_str(), enc), ("héllo", "UTF-8"));
        let (s, _) = decode_text(&[0xEF, 0xBB, 0xBF, b'h', b'i']);
        assert_eq!(s, "hi");
        let (bytes, _, _) = encoding_rs::WINDOWS_1251.encode("Привет, как дела? Это проверка кодировки текста.");
        let (s, _) = decode_text(&bytes);
        assert!(s.starts_with("Привет"));
        let (bytes, _, _) = encoding_rs::UTF_16LE.encode("x");
        let _ = bytes; // utf-16 handled through BOM
        let (s, _) = decode_text(&[0xFF, 0xFE, b'o', 0, b'k', 0]);
        assert_eq!(s, "ok");
    }

    #[test]
    fn text_titles() {
        let dir = tempfile::tempdir().unwrap();
        let md = dir.path().join("notes_on_light.md");
        std::fs::write(&md, "---\ntitle: \"On Light\"\nauthor: Ada\n---\n# Heading\n").unwrap();
        let m = extract(&md, "md").unwrap();
        assert_eq!((m.title.as_str(), m.author.as_str()), ("On Light", "Ada"));
        let html = dir.path().join("page.html");
        std::fs::write(&html, "<html lang=\"fr\"><head><title>Le Livre</title><meta name=\"author\" content=\"Anon\"></head></html>").unwrap();
        let m = extract(&html, "html").unwrap();
        assert_eq!((m.title.as_str(), m.author.as_str(), m.language.as_str()), ("Le Livre", "Anon", "fr"));
        let txt = dir.path().join("a_plain_story.txt");
        std::fs::write(&txt, "Once upon a time there was a story.").unwrap();
        assert_eq!(extract(&txt, "txt").unwrap().title, "a plain story");
        let txt2 = dir.path().join("letters-from-the-coast.txt");
        std::fs::write(&txt2, "LETTERS FROM THE COAST\n\nby C. Placeholder\n\nChapter 1\n\nText.").unwrap();
        let m = extract(&txt2, "txt").unwrap();
        assert_eq!((m.title.as_str(), m.author.as_str()), ("Letters from the Coast", "C. Placeholder"));
    }

    #[test]
    fn resolves_relative_hrefs() {
        assert_eq!(resolve_rel("OEBPS/content.opf", "images/a%20b.jpg"), "OEBPS/images/a b.jpg");
        assert_eq!(resolve_rel("OEBPS/x/content.opf", "../c.jpg"), "OEBPS/c.jpg");
        assert_eq!(resolve_rel("content.opf", "c.jpg"), "c.jpg");
    }
}
