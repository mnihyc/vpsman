//! A control plane for one test: it answers every request as the test says.
use std::io::{BufRead, BufReader, Read, Write};

pub(crate) struct Request {
    /// Method and address, such as `GET /api/v1/jobs?limit=5`.
    pub(crate) line: String,
    /// Null when nothing was sent along.
    pub(crate) body: serde_json::Value,
}

pub(crate) fn scripted_api(
    mut reply: impl FnMut(&Request) -> serde_json::Value + Send + 'static,
) -> String {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let api_url = format!("http://{}", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for socket in listener.incoming() {
            let mut socket = socket.unwrap();
            let mut input = BufReader::new(&socket);
            let mut line = String::new();
            input.read_line(&mut line).unwrap();
            let mut length = 0;
            loop {
                let mut header = String::new();
                input.read_line(&mut header).unwrap();
                let header = header.trim().to_ascii_lowercase();
                if header.is_empty() {
                    break;
                }
                if let Some(value) = header.strip_prefix("content-length:") {
                    length = value.trim().parse().unwrap();
                }
            }
            let mut body = vec![0; length];
            input.read_exact(&mut body).unwrap();
            let request = Request {
                line: line
                    .trim_end_matches([' ', '\r', '\n'])
                    .replace(" HTTP/1.1", ""),
                body: serde_json::from_slice(&body).unwrap_or_default(),
            };
            let answer = reply(&request).to_string();
            write!(
                socket,
                "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{answer}",
                answer.len(),
            )
            .unwrap();
        }
    });
    api_url
}
