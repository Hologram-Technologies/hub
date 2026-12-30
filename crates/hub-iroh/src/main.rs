//! The hub's iroh endpoint (HK-91): serves the blocks its IPFS node pins, by their BLAKE3, through n0's relays.
//!
//!   IPFS_API=http://hub-ipfs:5001 STATE=/state hub-iroh
//!
//! Keeps its secret key in `$STATE/iroh.key`, so its endpoint id outlives restarts, and writes that id to
//! `$STATE/public/iroh.json`, the only file the publish service is shown, to answer at /_hologram/containers/iroh.
//! Syncs every `SYNC_SECONDS`.

use std::{path::Path, time::Duration};

use hub_iroh::{sync, Node};
use iroh::{endpoint::presets, protocol::Router, Endpoint, SecretKey};
use iroh_blobs::{store::fs::FsStore, BlobsProtocol};

fn key_at(path: &Path) -> SecretKey {
    if let Ok(bytes) = std::fs::read(path) {
        if let Ok(b) = <[u8; 32]>::try_from(bytes.as_slice()) {
            return SecretKey::from_bytes(&b);
        }
    }
    let key = SecretKey::generate();
    if let Err(e) = std::fs::write(path, key.to_bytes()) {
        eprintln!(
            "hub-iroh: the key could not be kept at {}: {e}",
            path.display()
        );
    }
    key
}

fn fail(what: &str, e: impl std::fmt::Display) -> ! {
    eprintln!("hub-iroh: {what}: {e}");
    std::process::exit(1);
}

/// The bridge (HK-109): `PORT`, `STATE`, `HOLDERS` (comma-separated `id` or `id@ip:port`), `IMPORT` (a directory of
/// blocks named by CID) and `RELAY` (`off` for direct addresses only) from the environment.
async fn bridge() {
    let state = std::path::PathBuf::from(std::env::var("STATE").unwrap_or_else(|_| "state".into()));
    if let Err(e) = std::fs::create_dir_all(&state) {
        fail("the state directory could not be made", e);
    }
    let holders = std::env::var("HOLDERS")
        .unwrap_or_default()
        .split(',')
        .filter(|s| !s.trim().is_empty())
        .map(|s| hub_iroh::bridge::holder(s.trim()))
        .collect::<Result<Vec<_>, _>>()
        .unwrap_or_else(|e| fail("HOLDERS", e));
    let store = FsStore::load(state.join("iroh-blobs"))
        .await
        .unwrap_or_else(|e| fail("the blob store could not be opened", e));
    if let Ok(dir) = std::env::var("IMPORT") {
        match hub_iroh::bridge::import(&store, Path::new(&dir)).await {
            Ok((added, left)) => {
                println!("hub-iroh: holds {added} blocks of {dir}, left {left} out")
            }
            Err(e) => fail("IMPORT", e),
        }
    }
    // RELAY=off keeps the endpoint to direct addresses: a device on a closed network, and a test with no network.
    let key = key_at(&state.join("iroh.key"));
    let bound = if std::env::var("RELAY").as_deref() == Ok("off") {
        Endpoint::builder(presets::Minimal)
            .relay_mode(iroh::RelayMode::Disabled)
            .secret_key(key)
            .bind()
            .await
    } else {
        Endpoint::builder(presets::N0).secret_key(key).bind().await
    };
    let endpoint = bound.unwrap_or_else(|e| fail("the endpoint could not bind", e));
    let router = Router::builder(endpoint.clone())
        .accept(iroh_blobs::ALPN, BlobsProtocol::new(&store, None))
        .spawn();
    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(8791);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port))
        .await
        .unwrap_or_else(|e| fail("the loopback port could not be bound", e));
    let direct: Vec<String> = endpoint
        .bound_sockets()
        .iter()
        .map(|a| a.to_string())
        .collect();
    println!(
        "hub-iroh: bridge on http://127.0.0.1:{port}, serving as {} at {}, {} holders",
        endpoint.id(),
        direct.join(" "),
        holders.len()
    );
    tokio::select! {
        _ = hub_iroh::bridge::serve(listener, (*store).clone(), endpoint.clone(), holders) => {}
        _ = tokio::signal::ctrl_c() => {}
    }
    router.shutdown().await.ok();
}

#[tokio::main]
async fn main() {
    if std::env::args().nth(1).as_deref() == Some("bridge") {
        return bridge().await;
    }
    let state =
        std::path::PathBuf::from(std::env::var("STATE").unwrap_or_else(|_| "/state".into()));
    let node =
        Node::new(&std::env::var("IPFS_API").unwrap_or_else(|_| "http://hub-ipfs:5001".into()));
    let every = Duration::from_secs(
        std::env::var("SYNC_SECONDS")
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(60),
    );

    let store = FsStore::load(state.join("iroh-blobs"))
        .await
        .unwrap_or_else(|e| fail("the blob store could not be opened", e));
    let endpoint = Endpoint::builder(presets::N0)
        .secret_key(key_at(&state.join("iroh.key")))
        .bind()
        .await
        .unwrap_or_else(|e| fail("the endpoint could not bind", e));
    let router = Router::builder(endpoint.clone())
        .accept(iroh_blobs::ALPN, BlobsProtocol::new(&store, None))
        .spawn();
    endpoint.online().await;
    let id = endpoint.id();
    let about = format!(
        "{{\"endpoint\":\"{id}\",\"alpn\":\"{}\"}}\n",
        String::from_utf8_lossy(iroh_blobs::ALPN)
    );
    let public = state.join("public");
    if let Err(e) = std::fs::create_dir_all(&public)
        .and_then(|_| std::fs::write(public.join("iroh.json"), about))
    {
        eprintln!(
            "hub-iroh: {}/iroh.json could not be written: {e}",
            public.display()
        );
    }
    println!("hub-iroh: serving as {id}");

    loop {
        match sync(&node, &store).await {
            Ok(s) if s.added > 0 || !s.refused.is_empty() => {
                println!(
                    "hub-iroh: added {}, held {}, other {}, refused {}",
                    s.added,
                    s.held,
                    s.other,
                    s.refused.len()
                )
            }
            Ok(_) => {}
            Err(e) => eprintln!("hub-iroh: sync: {e}"),
        }
        tokio::select! {
            _ = tokio::time::sleep(every) => {}
            _ = tokio::signal::ctrl_c() => break,
        }
    }
    router.shutdown().await.ok();
}
