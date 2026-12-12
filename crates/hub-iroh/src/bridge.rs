//! The loopback bridge (HK-109): the runner on a device asks it for blocks in the holder form the reader already
//! speaks, and it brings them from iroh holders.
//!
//! Why a bridge and not a second reader: every rule about a block, a file and a range is carried out by the reader
//! (`web/containers.mjs`), held to the kernel's tables. This program only moves canonical block bytes. It answers
//! `GET /ipfs/{cid}?format=raw` and `POST /_car` (a JSON list of CIDs, answered as one CAR), exactly what a "blocks"
//! provider answers, so the runner needs no change to use iroh. What it holds it also serves over iroh, so a device
//! that read a model is a holder of it.

use std::path::Path;

use iroh::{Endpoint, EndpointAddr, EndpointId};
use iroh_blobs::{api::Store, Hash};
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
};

use crate::{fetch_blocks, hash_of_cid, Refused};

/// The most CIDs one `POST /_car` may name, as the runner's own holder route allows.
pub const MAX_RUN: usize = 512;
const MAX_HEAD: usize = 16 * 1024;
const MAX_BODY: usize = 64 * 1024;

/// A holder as the device is told of it: an endpoint id, or `id@ip:port` to reach it directly.
pub fn holder(text: &str) -> Result<EndpointAddr, Refused> {
    let refuse = || Refused::NotAHolder(text.to_string());
    let (id, at) = match text.split_once('@') {
        Some((id, at)) => (id, Some(at)),
        None => (text, None),
    };
    let id: EndpointId = id.parse().map_err(|_| refuse())?;
    let addr = EndpointAddr::new(id);
    match at {
        None => Ok(addr),
        Some(at) => Ok(addr.with_ip_addr(at.parse().map_err(|_| refuse())?)),
    }
}

/// The 36 bytes of a hub block's binary CID: CIDv1, dag-cbor, BLAKE3-256, then the digest.
fn cid_bytes(hash: &Hash) -> [u8; 36] {
    let mut out = [0u8; 36];
    out[..4].copy_from_slice(&[0x01, 0x71, 0x1e, 0x20]);
    out[4..].copy_from_slice(hash.as_bytes());
    out
}

fn varint(mut n: usize, out: &mut Vec<u8>) {
    while n >= 0x80 {
        out.push((n & 0x7f) as u8 | 0x80);
        n >>= 7;
    }
    out.push(n as u8);
}

/// A CARv1 of `blocks` in the order given, its root the first block asked for: the header is the canonical DAG-CBOR
/// `{roots, version: 1}`, each section a length, the block's CID and its bytes unchanged.
pub fn car(root: Option<&Hash>, blocks: &[(Hash, Vec<u8>)]) -> Vec<u8> {
    let mut head = vec![0xa2, 0x65];
    head.extend_from_slice(b"roots");
    match root {
        Some(h) => {
            head.extend_from_slice(&[0x81, 0xd8, 0x2a, 0x58, 0x25, 0x00]);
            head.extend_from_slice(&cid_bytes(h));
        }
        None => head.push(0x80),
    }
    head.push(0x67);
    head.extend_from_slice(b"version");
    head.push(0x01);
    let mut out = Vec::new();
    varint(head.len(), &mut out);
    out.extend_from_slice(&head);
    for (hash, bytes) in blocks {
        varint(36 + bytes.len(), &mut out);
        out.extend_from_slice(&cid_bytes(hash));
        out.extend_from_slice(bytes);
    }
    out
}

/// Adds to `store` every file of `dir` whose name is a hub block's CID and whose bytes are that CID's BLAKE3.
/// Returns how many were added and how many were left out.
pub async fn import(store: &Store, dir: &Path) -> Result<(usize, usize), Refused> {
    let mut added = 0;
    let mut left = 0;
    let entries = std::fs::read_dir(dir).map_err(|e| Refused::Store(e.to_string()))?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        let (Ok(hash), Ok(bytes)) = (hash_of_cid(&name), std::fs::read(entry.path())) else {
            left += 1;
            continue;
        };
        if Hash::new(&bytes) != hash {
            left += 1;
            continue;
        }
        store
            .add_bytes(bytes)
            .await
            .map_err(|e| Refused::Store(e.to_string()))?;
        added += 1;
    }
    Ok((added, left))
}

/// What the bridge answers a request with.
#[derive(Debug, PartialEq, Eq)]
pub struct Answer {
    /// The HTTP status.
    pub status: u16,
    /// The media type of the body.
    pub kind: &'static str,
    /// The body.
    pub body: Vec<u8>,
}

fn refusal(status: u16, code: &str, why: &str) -> Answer {
    let body = serde_json::json!({ "error": code, "message": why }).to_string();
    Answer {
        status,
        kind: "application/json",
        body: body.into_bytes(),
    }
}

async fn held(store: &Store, hash: Hash) -> Result<Option<Vec<u8>>, Refused> {
    if !store
        .has(hash)
        .await
        .map_err(|e| Refused::Store(e.to_string()))?
    {
        return Ok(None);
    }
    let bytes = store
        .get_bytes(hash)
        .await
        .map_err(|e| Refused::Store(e.to_string()))?;
    Ok(Some(bytes.to_vec()))
}

/// Brings `cids` from the holders. Blocks no holder gave are simply not held afterwards: the reader, which knows what
/// other sources it has, decides what a missing block means.
async fn bring(
    store: &Store,
    endpoint: &Endpoint,
    holders: &[EndpointAddr],
    cids: &[String],
) -> Result<(), Refused> {
    match fetch_blocks(store, endpoint, holders, cids).await {
        Ok(_) | Err(Refused::Incomplete(_)) => Ok(()),
        Err(e) => Err(e),
    }
}

/// Answers one request of the holder form: a block by its CID, or a run of blocks as one CAR.
pub async fn answer(
    store: &Store,
    endpoint: &Endpoint,
    holders: &[EndpointAddr],
    method: &str,
    target: &str,
    body: &[u8],
) -> Answer {
    let path = target.split('?').next().unwrap_or(target);
    let done = async {
        if let Some(cid) = path.strip_prefix("/ipfs/") {
            if method != "GET" && method != "HEAD" {
                return Ok(refusal(405, "method", "a block is read with GET"));
            }
            let Ok(hash) = hash_of_cid(cid) else {
                return Ok(refusal(
                    400,
                    "cid",
                    "the name is not a BLAKE3 dag-cbor CIDv1",
                ));
            };
            bring(store, endpoint, holders, &[cid.to_string()]).await?;
            return Ok(match held(store, hash).await? {
                Some(bytes) => Answer {
                    status: 200,
                    kind: "application/vnd.ipld.raw",
                    body: bytes,
                },
                None => refusal(404, "missing", "no holder gave this block"),
            });
        }
        if path == "/_car" {
            if method != "POST" {
                return Ok(refusal(
                    405,
                    "method",
                    "a run of blocks is asked for with POST",
                ));
            }
            let Ok(cids) = serde_json::from_slice::<Vec<String>>(body) else {
                return Ok(refusal(400, "list", "the body is not a JSON list of CIDs"));
            };
            if cids.len() > MAX_RUN {
                return Ok(refusal(413, "run", "a run names at most 512 blocks"));
            }
            let mut hashes = Vec::with_capacity(cids.len());
            for cid in &cids {
                let Ok(hash) = hash_of_cid(cid) else {
                    return Ok(refusal(400, "cid", "a name is not a BLAKE3 dag-cbor CIDv1"));
                };
                hashes.push(hash);
            }
            bring(store, endpoint, holders, &cids).await?;
            let mut blocks = Vec::new();
            for hash in &hashes {
                if let Some(bytes) = held(store, *hash).await? {
                    blocks.push((*hash, bytes));
                }
            }
            return Ok(Answer {
                status: 200,
                kind: "application/vnd.ipld.car; version=1",
                body: car(hashes.first(), &blocks),
            });
        }
        Ok(refusal(
            404,
            "route",
            "the bridge answers /ipfs/{cid} and /_car",
        ))
    };
    let result: Result<Answer, Refused> = done.await;
    result.unwrap_or_else(|e| refusal(500, "store", &e.to_string()))
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        400 => "Bad Request",
        404 => "Not Found",
        405 => "Method Not Allowed",
        413 => "Content Too Large",
        _ => "Internal Server Error",
    }
}

async fn read_request(stream: &mut TcpStream) -> Option<(String, String, Vec<u8>)> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let head_end = loop {
        if let Some(at) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break at + 4;
        }
        if buf.len() > MAX_HEAD {
            return None;
        }
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let mut lines = head.split("\r\n");
    let mut first = lines.next()?.split(' ');
    let (method, target) = (first.next()?.to_string(), first.next()?.to_string());
    let length = lines
        .filter_map(|l| l.split_once(':'))
        .find(|(k, _)| k.eq_ignore_ascii_case("content-length"))
        .and_then(|(_, v)| v.trim().parse::<usize>().ok())
        .unwrap_or(0);
    if length > MAX_BODY {
        return Some((method, "/_too_large".into(), Vec::new()));
    }
    let mut body = buf[head_end..].to_vec();
    while body.len() < length {
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 {
            return None;
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(length);
    Some((method, target, body))
}

/// Serves the holder form on `listener` until the task is dropped. One request per connection, on loopback.
pub async fn serve(
    listener: TcpListener,
    store: Store,
    endpoint: Endpoint,
    holders: Vec<EndpointAddr>,
) {
    loop {
        let Ok((mut stream, _)) = listener.accept().await else {
            continue;
        };
        let (store, endpoint, holders) = (store.clone(), endpoint.clone(), holders.clone());
        tokio::spawn(async move {
            let Some((method, target, body)) = read_request(&mut stream).await else {
                return;
            };
            let a = if target == "/_too_large" {
                refusal(413, "body", "the request body is too large")
            } else {
                answer(&store, &endpoint, &holders, &method, &target, &body).await
            };
            let head = format!(
                "HTTP/1.1 {} {}\r\ncontent-type: {}\r\ncontent-length: {}\r\naccess-control-allow-origin: *\r\nconnection: close\r\n\r\n",
                a.status,
                reason(a.status),
                a.kind,
                a.body.len()
            );
            let _ = stream.write_all(head.as_bytes()).await;
            if method != "HEAD" {
                let _ = stream.write_all(&a.body).await;
            }
            let _ = stream.shutdown().await;
        });
    }
}
