//! جسر محلي بين إضافة المتصفح والتطبيق: 127.0.0.1 فقط + رمز سري في الرأس.
//! ⚠️ نقي من Tauri — التوجيه يُمرَّر من طبقة الأوامر (`handler`)، فتُختبر
//! قراءة الطلب وكتابة الردّ بلا أي واجهة.

use std::io::{self, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::Duration;

/// أقصى جسم مقبول: نداءات الإضافة صغيرة (رابط + اختيار) — لا رفع ملفات.
const MAX_BODY: usize = 64 * 1024;

/// طلب مفكوك (رأس + جسم نصّي).
pub struct Request {
    pub method: String,
    pub path: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

impl Request {
    /// قيمة رأس بأحرف صغيرة (الرؤوس تُخزَّن صغيرة أصلاً).
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k == name)
            .map(|(_, v)| v.as_str())
    }

    /// جسم JSON إن كان صالحاً (غير الصالح = None لا ذعر).
    pub fn json(&self) -> Option<serde_json::Value> {
        serde_json::from_str(&self.body).ok()
    }
}

/// ردّ يكتبه الجسر (الحالة + جسم JSON).
pub struct Reply {
    pub status: u16,
    pub body: String,
}

impl Reply {
    pub fn json(value: serde_json::Value) -> Self {
        Self { status: 200, body: value.to_string() }
    }

    /// رفض صريح بصيغة موحّدة يفهمها الإضافة.
    pub fn error(status: u16, message: &str) -> Self {
        Self {
            status,
            body: serde_json::json!({ "ok": false, "error": message }).to_string(),
        }
    }
}

/// تشغيل الخادم في خيط مستقل — يعيد المنفذ الفعلي (يُجرَّب التالي عند الانشغال).
pub fn start<F>(start_port: u16, token: String, handler: F) -> io::Result<u16>
where
    F: Fn(Request) -> Reply + Send + Sync + 'static,
{
    let mut bound = None;
    for offset in 0..16u16 {
        let port = start_port.saturating_add(offset);
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", port)) {
            bound = Some((listener, port));
            break;
        }
    }
    let (listener, port) = bound.ok_or_else(|| {
        io::Error::new(io::ErrorKind::AddrInUse, "no free loopback port for the bridge")
    })?;
    let handler = std::sync::Arc::new(handler);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let handler = handler.clone();
            let token = token.clone();
            std::thread::spawn(move || {
                let _ = serve(stream, &token, handler.as_ref());
            });
        }
    });
    Ok(port)
}

/// جلسة واحدة: رأس + جسم حسب Content-Length، ثم توجيه وردّ.
fn serve<F>(mut stream: TcpStream, token: &str, handler: &F) -> io::Result<()>
where
    F: Fn(Request) -> Reply,
{
    let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(20)));

    let Some((head, mut body)) = read_head(&mut stream)? else {
        return write_reply(&mut stream, &Reply::error(400, "bad request"));
    };
    let (method, path, headers) = parse_head(&head);
    let mut request = Request { method, path, headers, body: String::new() };

    // طلب الفحص المسبق من المتصفح (CORS) — قبل التحقق من الرمز
    if request.method == "OPTIONS" {
        return write_reply(&mut stream, &Reply { status: 204, body: String::new() });
    }

    let given = request.header("x-du-token").unwrap_or("");
    if token.is_empty() || given != token {
        return write_reply(&mut stream, &Reply::error(403, "forbidden"));
    }

    let want = request
        .header("content-length")
        .and_then(|v| v.trim().parse::<usize>().ok())
        .unwrap_or(0)
        .min(MAX_BODY);
    let mut chunk = [0u8; 4096];
    while body.len() < want {
        let n = stream.read(&mut chunk)?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(want);

    request.body = String::from_utf8_lossy(&body).to_string();
    let reply = handler(request);
    write_reply(&mut stream, &reply)
}

/// توجيه الطلب إلى المسار وحده (query يُسقط) وقراءة الرؤوس بأحرف صغيرة.
fn parse_head(head: &str) -> (String, String, Vec<(String, String)>) {
    let mut lines = head.split("\r\n");
    let first = lines.next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("").to_ascii_uppercase();
    let path = parts.next().unwrap_or("/").split('?').next().unwrap_or("/").to_string();
    let mut headers = Vec::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.push((k.trim().to_ascii_lowercase(), v.trim().to_string()));
        }
    }
    (method, path, headers)
}

/// قراءة الرأس كاملاً ثم ما وصل من الجسم (الباقي يُقرأ في `serve`).
fn read_head(stream: &mut TcpStream) -> io::Result<Option<(String, Vec<u8>)>> {
    let mut buf: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        let n = stream.read(&mut chunk)?;
        if n == 0 {
            return Ok(None);
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(index) = find(&buf, b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&buf[..index]).to_string();
            return Ok(Some((head, buf[index + 4..].to_vec())));
        }
        if buf.len() > MAX_BODY + 8192 {
            return Ok(None);
        }
    }
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        204 => "No Content",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        422 => "Unprocessable Entity",
        _ => "OK",
    }
}

/// ردّ JSON مع رؤوس CORS (طلب الإضافة يأتي من أصل الامتداد).
fn write_reply(stream: &mut TcpStream, reply: &Reply) -> io::Result<()> {
    let head = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\n\
         Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Content-Type, X-DU-Token\r\n\
         Access-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Max-Age: 600\r\n\
         Connection: close\r\n\r\n",
        reply.status,
        reason(reply.status),
        reply.body.as_bytes().len()
    );
    stream.write_all(head.as_bytes())?;
    stream.write_all(reply.body.as_bytes())?;
    stream.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn head_parsing_keeps_path_and_lowercases_headers() {
        let (method, path, headers) = parse_head(
            "POST /downultra/add?x=1 HTTP/1.1\r\nContent-Length: 12\r\nX-DU-Token: abc",
        );
        assert_eq!(method, "POST");
        assert_eq!(path, "/downultra/add");
        assert!(headers.iter().any(|(k, v)| k == "x-du-token" && v == "abc"));
        assert!(headers.iter().any(|(k, v)| k == "content-length" && v == "12"));
    }

    fn free_port() -> u16 {
        let probe = TcpListener::bind(("127.0.0.1", 0)).expect("probe");
        let port = probe.local_addr().expect("addr").port();
        drop(probe);
        port
    }

    fn roundtrip(port: u16, request: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("connect");
        stream.write_all(request.as_bytes()).expect("write");
        let mut out = String::new();
        stream.read_to_string(&mut out).expect("read");
        out
    }

    #[test]
    fn serves_a_route_for_the_matching_token_only() {
        let port = free_port();
        start(port, "secret".into(), |req| {
            Reply::json(serde_json::json!({ "ok": true, "path": req.path }))
        })
        .expect("start");
        std::thread::sleep(Duration::from_millis(60));

        let ok = roundtrip(
            port,
            "POST /downultra/ping HTTP/1.1\r\nHost: 127.0.0.1\r\nX-DU-Token: secret\r\n\
             Content-Length: 2\r\n\r\n{}",
        );
        assert!(ok.starts_with("HTTP/1.1 200"), "{ok}");
        assert!(ok.contains("\"ok\":true"), "{ok}");

        let denied = roundtrip(
            port,
            "POST /downultra/ping HTTP/1.1\r\nHost: 127.0.0.1\r\nX-DU-Token: wrong\r\n\
             Content-Length: 2\r\n\r\n{}",
        );
        assert!(denied.starts_with("HTTP/1.1 403"), "{denied}");
    }

    #[test]
    fn preflight_is_answered_without_a_token() {
        let port = free_port();
        start(port, "secret".into(), |_| Reply::json(serde_json::json!({}))).expect("start");
        std::thread::sleep(Duration::from_millis(60));
        let out = roundtrip(
            port,
            "OPTIONS /downultra/add HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
        );
        assert!(out.starts_with("HTTP/1.1 204"), "{out}");
        assert!(out.contains("Access-Control-Allow-Origin: *"), "{out}");
    }
}
