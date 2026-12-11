//! HK-91: the hub's iroh endpoint serves exactly the hub blocks its node pins, each under its CID's BLAKE3.
//!
//! The node is a fake of the two kubo API calls the endpoint makes, on a local port; the peer that fetches is a
//! second endpoint on this machine, reached by its direct address with relays off, so the test needs no network.

use std::{
    collections::HashMap,
    io::{Read, Write},
    net::TcpListener,
    thread,
};

use data_encoding::BASE32_NOPAD;
use hub_iroh::{hash_of_cid, sync, Node};
use iroh::{endpoint::presets, protocol::Router, Endpoint, RelayMode};
use iroh_blobs::{store::mem::MemStore, BlobsProtocol, Hash};

fn cid_of(bytes: &[u8]) -> String {
    let mut bin = vec![0x01, 0x71, 0x1e, 0x20];
    bin.extend_from_slice(Hash::new(bytes).as_bytes());
    format!("b{}", BASE32_NOPAD.encode(&bin).to_ascii_lowercase())
}

/// Answers pin/ls with `pins` and block/get with `blocks`; any other block is not held (500).
fn fake_node(pins: Vec<String>, blocks: HashMap<String, Vec<u8>>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").expect("a local port");
    let addr = listener.local_addr().expect("its address");
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut s) = stream else { continue };
            let mut buf = [0u8; 8192];
            let n = s.read(&mut buf).unwrap_or(0);
            let head = String::from_utf8_lossy(&buf[..n]).to_string();
            let line = head.lines().next().unwrap_or("").to_string();
            let (status, body): (&str, Vec<u8>) = if line.contains("/api/v0/pin/ls") {
                let keys: Vec<String> = pins
                    .iter()
                    .map(|c| format!("\"{c}\":{{\"Type\":\"direct\"}}"))
                    .collect();
                // kubo answers `{}` when nothing is pinned directly.
                let body = if keys.is_empty() {
                    "{}".to_string()
                } else {
                    format!("{{\"Keys\":{{{}}}}}", keys.join(","))
                };
                ("200 OK", body.into_bytes())
            } else if line.contains("/api/v0/block/get") && line.contains("offline=true") {
                let arg = line
                    .split("arg=")
                    .nth(1)
                    .and_then(|r| r.split(['&', ' ']).next())
                    .unwrap_or("");
                match blocks.get(arg) {
                    Some(b) => ("200 OK", b.clone()),
                    None => (
                        "500 Internal Server Error",
                        b"block was not found locally (offline)".to_vec(),
                    ),
                }
            } else {
                ("500 Internal Server Error", b"unknown".to_vec())
            };
            let _ = write!(
                s,
                "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                body.len()
            );
            let _ = s.write_all(&body);
        }
    });
    format!("http://{addr}")
}

#[test]
fn a_cid_digest_is_the_iroh_hash() {
    let block = b"a hub block".to_vec();
    assert_eq!(
        hash_of_cid(&cid_of(&block)).expect("a block CID"),
        Hash::new(&block)
    );
    assert!(
        hash_of_cid("QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG").is_err(),
        "a CIDv0 is not a hub block"
    );
    assert!(
        hash_of_cid("bafkr4ihkr4ld3m4gqkjf4reryxsy2s5tkbxprqkow6fin2iiyvreuzzab4").is_err(),
        "a raw CID is not a hub block"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_node_with_no_direct_pins_is_an_empty_sync() {
    // kubo 0.43 answers pin/ls with `{}` when nothing is pinned directly.
    let node = Node::new(&fake_node(Vec::new(), HashMap::new()));
    let store = MemStore::new();
    assert_eq!(
        sync(&node, &store).await.expect("a sync"),
        hub_iroh::Synced::default()
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn serves_only_blocks_that_are_their_cid() {
    let good: Vec<Vec<u8>> = vec![b"descriptor block".to_vec(), vec![7u8; 200_000]];
    let forged_bytes = b"what the CID names".to_vec();
    let forged = cid_of(&forged_bytes);
    let lost = cid_of(b"pinned but not held");
    let mut blocks: HashMap<String, Vec<u8>> =
        good.iter().map(|b| (cid_of(b), b.clone())).collect();
    blocks.insert(forged.clone(), b"other bytes".to_vec());
    let mut pins: Vec<String> = blocks.keys().cloned().collect();
    pins.push(lost.clone());
    pins.push("QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG".into());
    let node = Node::new(&fake_node(pins, blocks));

    let store = MemStore::new();
    let first = sync(&node, &store).await.expect("a sync");
    assert_eq!(first.added, 2);
    assert_eq!(first.other, 1);
    let mut refused = first.refused.clone();
    refused.sort();
    let mut expected = vec![forged.clone(), lost.clone()];
    expected.sort();
    assert_eq!(
        refused, expected,
        "a block that is not its CID, or not held, is never added"
    );
    assert!(!store
        .has(hash_of_cid(&forged).expect("cid"))
        .await
        .expect("has"));
    let again = sync(&node, &store).await.expect("a second sync");
    assert_eq!(
        (again.added, again.held),
        (0, 2),
        "what is held is not read again"
    );

    let server = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await
        .expect("bind");
    let router = Router::builder(server.clone())
        .accept(iroh_blobs::ALPN, BlobsProtocol::new(&store, None))
        .spawn();
    let client = Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await
        .expect("bind");
    let got = MemStore::new();
    for b in &good {
        let hash = hash_of_cid(&cid_of(b)).expect("cid");
        let conn = client
            .connect(server.addr(), iroh_blobs::ALPN)
            .await
            .expect("connect");
        got.remote().fetch(conn, hash).await.expect("fetch");
        assert_eq!(
            got.get_bytes(hash).await.expect("bytes").as_ref(),
            b.as_slice(),
            "a peer gets the block by its CID's digest"
        );
    }
    let conn = client
        .connect(server.addr(), iroh_blobs::ALPN)
        .await
        .expect("connect");
    assert!(
        got.remote()
            .fetch(conn, hash_of_cid(&forged).expect("cid"))
            .await
            .is_err(),
        "the forged block is not served"
    );
    router.shutdown().await.expect("shutdown");
    client.close().await;
}
