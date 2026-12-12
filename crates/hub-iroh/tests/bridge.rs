//! HK-109: the loopback bridge answers the holder form the reader asks (a block by its CID, a run as one CAR),
//! brings blocks from iroh holders, and holds what it brought.
//!
//! The holder and the device are endpoints on this machine, reached by direct address with relays off, so the test
//! needs no network. The CAR is read back by hand, as the reader's `carBlocks` reads it.

use data_encoding::BASE32_NOPAD;
use hub_iroh::{
    bridge::{answer, car, holder, import, serve, MAX_RUN},
    hash_of_cid, Refused,
};
use iroh::{endpoint::presets, protocol::Router, Endpoint, RelayMode};
use iroh_blobs::{store::mem::MemStore, BlobsProtocol, Hash};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

fn cid_of(bytes: &[u8]) -> String {
    let mut cid = vec![0x01, 0x71, 0x1e, 0x20];
    cid.extend_from_slice(Hash::new(bytes).as_bytes());
    format!("b{}", BASE32_NOPAD.encode(&cid).to_ascii_lowercase())
}

async fn endpoint() -> Endpoint {
    Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await
        .expect("bind")
}

/// The sections of a CAR after its header: each a CID's 36 bytes and the block.
fn sections(car: &[u8]) -> Vec<(Vec<u8>, Vec<u8>)> {
    let mut at = 0;
    let varint = |at: &mut usize| {
        let (mut n, mut shift) = (0usize, 0);
        loop {
            let b = car[*at];
            *at += 1;
            n |= ((b & 0x7f) as usize) << shift;
            if b < 0x80 {
                return n;
            }
            shift += 7;
        }
    };
    let head = varint(&mut at);
    at += head;
    let mut out = Vec::new();
    while at < car.len() {
        let len = varint(&mut at);
        out.push((car[at..at + 36].to_vec(), car[at + 36..at + len].to_vec()));
        at += len;
    }
    out
}

#[test]
fn a_car_is_its_header_and_each_block_unchanged() {
    let (a, b) = (b"first block".to_vec(), vec![9u8; 70_000]);
    let (ha, hb) = (Hash::new(&a), Hash::new(&b));
    let bytes = car(Some(&ha), &[(ha, a.clone()), (hb, b.clone())]);
    // The canonical DAG-CBOR header: {"roots": [CID], "version": 1}.
    let mut head = vec![0xa2, 0x65];
    head.extend_from_slice(b"roots");
    head.extend_from_slice(&[0x81, 0xd8, 0x2a, 0x58, 0x25, 0x00, 0x01, 0x71, 0x1e, 0x20]);
    head.extend_from_slice(ha.as_bytes());
    head.push(0x67);
    head.extend_from_slice(b"version");
    head.push(0x01);
    assert_eq!(bytes[0] as usize, head.len());
    assert_eq!(&bytes[1..1 + head.len()], head.as_slice());
    let got = sections(&bytes);
    assert_eq!(got.len(), 2);
    assert_eq!(&got[0].0[4..], ha.as_bytes());
    assert_eq!(got[0].1, a);
    assert_eq!(&got[1].0[..4], &[0x01, 0x71, 0x1e, 0x20]);
    assert_eq!(got[1].1, b, "a block past one length byte is carried whole");
    assert_eq!(sections(&car(None, &[])).len(), 0);
}

#[test]
fn a_holder_is_an_endpoint_id_with_or_without_an_address() {
    let id = iroh::SecretKey::generate().public();
    assert_eq!(holder(&id.to_string()).expect("an id").id, id);
    let at = holder(&format!("{id}@127.0.0.1:4433")).expect("an id and address");
    assert_eq!(
        at.ip_addrs().next().map(|a| a.to_string()).as_deref(),
        Some("127.0.0.1:4433")
    );
    for bad in ["", "not-an-id", &format!("{id}@nowhere")] {
        assert!(
            matches!(holder(bad), Err(Refused::NotAHolder(_))),
            "{bad} is refused"
        );
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn the_bridge_brings_blocks_from_a_holder_and_holds_them() {
    let blocks: Vec<Vec<u8>> = (0..6u8)
        .map(|i| vec![i + 1; 100_000 + i as usize])
        .collect();
    let cids: Vec<String> = blocks.iter().map(|b| cid_of(b)).collect();
    let lost = cid_of(b"a block no holder has");

    // A holder that took its blocks from a directory: only files that are the BLAKE3 their name gives are added.
    let dir = std::env::temp_dir().join(format!("hub-iroh-import-{}", std::process::id()));
    std::fs::create_dir_all(&dir).expect("dir");
    for (b, c) in blocks.iter().zip(&cids) {
        std::fs::write(dir.join(c), b).expect("write");
    }
    std::fs::write(dir.join(&lost), b"other bytes").expect("write");
    std::fs::write(dir.join("README"), b"not a block").expect("write");
    let held = MemStore::new();
    assert_eq!(import(&held, &dir).await.expect("an import"), (6, 2));
    std::fs::remove_dir_all(&dir).ok();
    assert!(!held
        .has(hash_of_cid(&lost).expect("cid"))
        .await
        .expect("has"));
    let server = endpoint().await;
    let _router = Router::builder(server.clone())
        .accept(iroh_blobs::ALPN, BlobsProtocol::new(&held, None))
        .spawn();

    let device = endpoint().await;
    let store = MemStore::new();
    let holders = vec![server.addr()];
    let ask = |method: &'static str, target: String, body: Vec<u8>| {
        let (store, device, holders) = (store.clone(), device.clone(), holders.clone());
        async move { answer(&store, &device, &holders, method, &target, &body).await }
    };

    // One block by its CID.
    let one = ask("GET", format!("/ipfs/{}?format=raw", cids[0]), vec![]).await;
    assert_eq!((one.status, one.kind), (200, "application/vnd.ipld.raw"));
    assert_eq!(one.body, blocks[0]);
    // A run as one CAR: every block the holder has, in the order asked, and the one nobody has left out.
    let mut run = cids.clone();
    run.insert(3, lost.clone());
    let body = serde_json::to_vec(&run).expect("json");
    let many = ask("POST", "/_car".into(), body).await;
    assert_eq!(
        (many.status, many.kind),
        (200, "application/vnd.ipld.car; version=1")
    );
    let got = sections(&many.body);
    assert_eq!(got.len(), 6);
    for (k, (cid, bytes)) in got.iter().enumerate() {
        assert_eq!(&cid[4..], Hash::new(&blocks[k]).as_bytes());
        assert_eq!(bytes, &blocks[k], "block {k} is carried unchanged");
    }
    // What it brought it holds: with no holder at all, the same blocks are still answered.
    let alone = answer(
        &store,
        &device,
        &[],
        "POST",
        "/_car",
        &serde_json::to_vec(&cids).expect("json"),
    )
    .await;
    assert_eq!(sections(&alone.body).len(), 6);

    // The refusals, each typed.
    let code = |a: &hub_iroh::bridge::Answer| {
        let v: serde_json::Value = serde_json::from_slice(&a.body).expect("a JSON refusal");
        (a.status, v["error"].as_str().expect("a code").to_string())
    };
    assert_eq!(
        code(&ask("GET", format!("/ipfs/{lost}"), vec![]).await),
        (404, "missing".into())
    );
    assert_eq!(
        code(
            &ask(
                "GET",
                "/ipfs/QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG".into(),
                vec![]
            )
            .await
        ),
        (400, "cid".into())
    );
    assert_eq!(
        code(&ask("POST", format!("/ipfs/{}", cids[0]), vec![]).await),
        (405, "method".into())
    );
    assert_eq!(
        code(&ask("GET", "/_car".into(), vec![]).await),
        (405, "method".into())
    );
    assert_eq!(
        code(&ask("POST", "/_car".into(), b"{}".to_vec()).await),
        (400, "list".into())
    );
    assert_eq!(
        code(&ask("POST", "/_car".into(), b"[\"nope\"]".to_vec()).await),
        (400, "cid".into())
    );
    let long = serde_json::to_vec(&vec![cids[0].clone(); MAX_RUN + 1]).expect("json");
    assert_eq!(
        code(&ask("POST", "/_car".into(), long).await),
        (413, "run".into())
    );
    assert_eq!(
        code(&ask("GET", "/models".into(), vec![]).await),
        (404, "route".into())
    );

    // Over loopback HTTP, as the runner asks.
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("listen");
    let port = listener.local_addr().expect("addr").port();
    let serving = tokio::spawn(serve(
        listener,
        (*store).clone(),
        device.clone(),
        holders.clone(),
    ));
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .expect("connect");
    let request = format!(
        "GET /ipfs/{}?format=raw HTTP/1.1\r\nhost: 127.0.0.1\r\n\r\n",
        cids[5]
    );
    stream.write_all(request.as_bytes()).await.expect("write");
    let mut reply = Vec::new();
    stream.read_to_end(&mut reply).await.expect("read");
    let split = reply
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .expect("a head");
    let head = String::from_utf8_lossy(&reply[..split]).to_string();
    assert!(head.starts_with("HTTP/1.1 200 OK\r\n"), "{head}");
    assert!(head.contains(&format!("content-length: {}", blocks[5].len())));
    assert_eq!(&reply[split + 4..], blocks[5].as_slice());
    serving.abort();
}
