//! HK-108: every block a file's block list names is fetched from a holder in one iroh request, each checked against
//! its CID's BLAKE3; a holder that gives only some is followed by the next, and missing blocks with no holder left
//! are a refusal.
//!
//! Holders and the peer are endpoints on this machine, reached by direct address with relays off, so the test needs
//! no network. The rule is read from `app/tools/specs/hubSequence.json` by hand, sharing no code with the crate.

use std::time::Instant;

use data_encoding::BASE32_NOPAD;
use hub_iroh::{fetch_blocks, hash_of_cid, sequence_decision, Fetched, Next, Refused};
use iroh::{endpoint::presets, protocol::Router, Endpoint, RelayMode};
use iroh_blobs::{store::mem::MemStore, BlobsProtocol, Hash};

fn cid_of(bytes: &[u8]) -> String {
    let mut cid = vec![0x01, 0x71, 0x1e, 0x20];
    cid.extend_from_slice(Hash::new(bytes).as_bytes());
    format!("b{}", BASE32_NOPAD.encode(&cid).to_ascii_lowercase())
}

/// `n` blocks of `len` bytes, each different.
fn blocks(n: usize, len: usize) -> Vec<Vec<u8>> {
    (0..n)
        .map(|i| {
            let mut b = vec![(i % 251) as u8; len];
            b[..8].copy_from_slice(&(i as u64).to_le_bytes());
            b
        })
        .collect()
}

async fn endpoint() -> Endpoint {
    Endpoint::builder(presets::Minimal)
        .relay_mode(RelayMode::Disabled)
        .bind()
        .await
        .expect("bind")
}

/// A holder of `held`: its endpoint and the router that keeps it serving.
async fn holder(held: &[Vec<u8>]) -> (Endpoint, Router) {
    let store = MemStore::new();
    for b in held {
        store.add_bytes(b.clone()).await.expect("add");
    }
    let ep = endpoint().await;
    let router = Router::builder(ep.clone())
        .accept(iroh_blobs::ALPN, BlobsProtocol::new(&store, None))
        .spawn();
    (ep, router)
}

#[test]
fn the_decision_is_its_rule_table() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../app/tools/specs/hubSequence.json"
    );
    let spec: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(path).expect("the table")).expect("JSON");
    assert_eq!(spec["schema"], "holospace/kernel-spec/1");
    assert_eq!(spec["word"], "hubSequence");
    let name = |n: Next| match n {
        Next::Done => "done",
        Next::Resume => "resume",
        Next::Refuse => "refuse",
    };
    let holds = |when: &serde_json::Value, held: &str, sources: &str| {
        when.as_array().expect("when").iter().all(|w| {
            let v = w["value"].as_str().expect("value");
            match w["field"].as_str().expect("field") {
                "held" => v == held,
                "sources" => v == sources,
                other => panic!("an unknown field {other}"),
            }
        })
    };
    let mut seen = 0;
    for held in ["all", "some"] {
        for sources in ["left", "none"] {
            let got = name(sequence_decision(held == "all", sources == "left"));
            let judged = spec["rules"]
                .as_array()
                .expect("rules")
                .iter()
                .find(|r| holds(&r["when"], held, sources))
                .map(|r| r["then"].as_str().expect("then"))
                .unwrap_or_else(|| spec["otherwise"].as_str().expect("otherwise"));
            assert_eq!(got, judged, "{held} {sources}");
            for p in spec["properties"].as_array().expect("properties") {
                if holds(&p["when"], held, sources) {
                    assert_eq!(
                        got == p["then"].as_str().expect("then"),
                        p["kind"] == "always",
                        "{} on {held} {sources}",
                        p["id"]
                    );
                }
            }
            seen += 1;
        }
    }
    assert_eq!(seen, 4);
    assert_eq!(
        spec["fields"].as_array().expect("fields").len(),
        2,
        "the table has the two facts this test walks"
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn a_file_is_fetched_in_one_request_and_a_short_holder_is_followed_by_the_next() {
    let all = blocks(40, 262_144);
    let cids: Vec<String> = all.iter().map(|b| cid_of(b)).collect();
    let (whole, _r1) = holder(&all).await;
    let (half, _r2) = holder(&all[..17]).await;
    let (none, _r3) = holder(&[]).await;
    let peer = endpoint().await;

    // One holder with everything: one request.
    let got = MemStore::new();
    let did = fetch_blocks(&got, &peer, &[whole.addr()], &cids)
        .await
        .expect("a fetch");
    assert_eq!(
        did,
        Fetched {
            held: 0,
            fetched: 40,
            requests: 1
        }
    );
    for (b, cid) in all.iter().zip(&cids) {
        assert_eq!(
            got.get_bytes(hash_of_cid(cid).expect("cid"))
                .await
                .expect("bytes")
                .as_ref(),
            b.as_slice(),
            "every block is the bytes its CID names"
        );
    }
    // Asked again, nothing is fetched and no holder is asked.
    let again = fetch_blocks(&got, &peer, &[whole.addr()], &cids)
        .await
        .expect("a fetch");
    assert_eq!(
        again,
        Fetched {
            held: 40,
            fetched: 0,
            requests: 0
        }
    );

    // A holder with nothing, then one with some, then one with all: what each gave is kept, the rest asked of the next.
    let got = MemStore::new();
    let did = fetch_blocks(
        &got,
        &peer,
        &[none.addr(), half.addr(), whole.addr()],
        &cids,
    )
    .await
    .expect("a fetch");
    assert_eq!((did.held, did.fetched), (0, 40));
    assert!(
        did.requests < 40,
        "a holder with nothing and one with some cost a few requests ({}), never one per block",
        did.requests
    );
    assert!(got
        .has(hash_of_cid(&cids[39]).expect("cid"))
        .await
        .expect("has"));

    // Blocks missing and no holder left: refused, by how many, and what was given is still held.
    let got = MemStore::new();
    let refused = fetch_blocks(&got, &peer, &[none.addr(), half.addr()], &cids)
        .await
        .expect_err("a refusal");
    assert!(matches!(refused, Refused::Incomplete(23)), "{refused}");
    assert!(got
        .has(hash_of_cid(&cids[0]).expect("cid"))
        .await
        .expect("has"));
    assert!(got
        .has(hash_of_cid(&cids[16]).expect("cid"))
        .await
        .expect("has"));
    assert!(!got
        .has(hash_of_cid(&cids[39]).expect("cid"))
        .await
        .expect("has"));
    let empty = fetch_blocks(&MemStore::new(), &peer, &[], &cids)
        .await
        .expect_err("a refusal");
    assert!(matches!(empty, Refused::Incomplete(40)), "{empty}");

    // A name that is not a hub block's CID is refused before any holder is asked.
    let bad = fetch_blocks(
        &MemStore::new(),
        &peer,
        &[whole.addr()],
        &["QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG".to_string()],
    )
    .await
    .expect_err("a refusal");
    assert!(matches!(bad, Refused::NotABlockCid(_)), "{bad}");
}

#[tokio::test(flavor = "multi_thread")]
async fn one_request_is_not_slower_than_one_per_block() {
    let all = blocks(160, 262_144);
    let cids: Vec<String> = all.iter().map(|b| cid_of(b)).collect();
    let (whole, _r) = holder(&all).await;
    let peer = endpoint().await;

    let got = MemStore::new();
    let t = Instant::now();
    fetch_blocks(&got, &peer, &[whole.addr()], &cids)
        .await
        .expect("a fetch");
    let one = t.elapsed();

    let got = MemStore::new();
    let t = Instant::now();
    let conn = peer
        .connect(whole.addr(), iroh_blobs::ALPN)
        .await
        .expect("connect");
    for cid in &cids {
        got.remote()
            .fetch(conn.clone(), hash_of_cid(cid).expect("cid"))
            .await
            .expect("fetch");
    }
    let each = t.elapsed();
    println!(
        "MEASURED 40 MB in 160 blocks: one request {:.0} ms, one request per block {:.0} ms",
        one.as_secs_f64() * 1000.0,
        each.as_secs_f64() * 1000.0
    );
    assert!(
        one < each * 2,
        "one request for all ({one:?}) must not cost twice one per block ({each:?})"
    );
}
