use axum::Router;
use std::io::{Read, Write};

/// Serves the router as an ordinary program would, asks for each path over TCP and gives the whole answers.
pub async fn ask(app: Router, paths: &'static [&'static str]) -> Vec<String> {
    let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = l.local_addr().unwrap();
    tokio::spawn(async { axum::serve(l, app).await });
    let one = move |path: &&str| {
        let mut s = std::net::TcpStream::connect(addr).unwrap();
        write!(s, "GET {path} HTTP/1.1\r\nhost: x\r\nauthorization: Bearer hunter2\r\nconnection: close\r\n\r\n").unwrap();
        let mut t = String::new();
        s.read_to_string(&mut t).unwrap();
        t
    };
    tokio::task::spawn_blocking(move || paths.iter().map(one).collect()).await.unwrap()
}
