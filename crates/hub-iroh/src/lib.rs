//! Serves the blocks holohub.io's IPFS node pins over iroh-blobs, under the same BLAKE3 hash (HK-91).
//!
//! Why: a UOR Containers block is named by a CIDv1 whose multihash is the BLAKE3 of the block's bytes, and iroh-blobs
//! names a blob by exactly that BLAKE3. So every block the hub pins is already an iroh blob: a peer that knows a
//! block's CID asks iroh for the CID's digest and gets the bytes verified in 16 KiB groups as they stream, over QUIC,
//! directly or through n0's public relays (the owner's choice, 2026-12-11). The κ and the CID stay distinct: this
//! crate reads the digest out of the CID and never names one by the other.
//!
//! What: [`sync`] asks the node for its direct pins (the containers rounds pin each block alone, HK-85), reads each
//! BLAKE3 dag-cbor block the store does not hold yet offline, and adds it only when its BLAKE3 is the CID's digest.
//! The binary binds an endpoint with a key kept across restarts and serves the store.

use std::time::Duration;

use data_encoding::BASE32_NOPAD;
use iroh_blobs::Hash;

/// CIDv1, dag-cbor (0x71), BLAKE3 multihash (0x1e) of 32 bytes: the header every hub block's binary CID starts with.
const BLOCK_PREFIX: [u8; 5] = [0x01, 0x71, 0x1e, 0x20, 0x00];

/// Why a block, a pin list or a node answer was not used.
#[derive(Debug)]
pub enum Refused {
    /// The text is not a CIDv1 dag-cbor BLAKE3 CID in base32.
    NotABlockCid(String),
    /// The node did not answer, or answered with an error.
    Node(String),
    /// The node's block is not the BLAKE3 its CID names.
    NotItsCid(String),
    /// The local store refused an operation.
    Store(String),
}

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Refused::NotABlockCid(c) => write!(f, "{c} is not a BLAKE3 dag-cbor CIDv1"),
            Refused::Node(why) => write!(f, "the IPFS node: {why}"),
            Refused::NotItsCid(c) => {
                write!(f, "the node's block {c} is not the BLAKE3 its CID names")
            }
            Refused::Store(why) => write!(f, "the blob store: {why}"),
        }
    }
}

impl std::error::Error for Refused {}

/// The BLAKE3 digest a hub block's CID names, which is the block's iroh-blobs hash.
pub fn hash_of_cid(cid: &str) -> Result<Hash, Refused> {
    let refuse = || Refused::NotABlockCid(cid.to_string());
    let body = cid.strip_prefix('b').ok_or_else(refuse)?;
    let bytes = BASE32_NOPAD
        .decode(body.to_ascii_uppercase().as_bytes())
        .map_err(|_| refuse())?;
    if bytes.len() != 36 || bytes[..4] != BLOCK_PREFIX[..4] {
        return Err(refuse());
    }
    let mut digest = [0u8; 32];
    digest.copy_from_slice(&bytes[4..]);
    Ok(Hash::from_bytes(digest))
}

/// The kubo HTTP API at `base` (`http://host:port`), asked only for what it already holds. Plain HTTP/1.0 on the
/// node's private network: one request per connection, the answer read to its end, never chunked.
#[derive(Clone)]
pub struct Node {
    host: String,
}

impl Node {
    /// The node whose API is at `base`, e.g. `http://hub-ipfs:5001`.
    pub fn new(base: &str) -> Node {
        let host = base
            .trim_start_matches("http://")
            .trim_end_matches('/')
            .to_string();
        Node { host }
    }

    async fn call(&self, path: &str, query: &[(&str, &str)]) -> Result<Vec<u8>, Refused> {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let node = |why: String| Refused::Node(format!("{path}: {why}"));
        // Every value asked here is a CID or a fixed word: base32 and ASCII letters, which need no escaping.
        let pairs: Vec<String> = query.iter().map(|(k, v)| format!("{k}={v}")).collect();
        let request = format!(
            "POST /api/v0/{path}?{} HTTP/1.0\r\nHost: {}\r\nContent-Length: 0\r\n\r\n",
            pairs.join("&"),
            self.host
        );
        let exchange = async {
            let mut s = tokio::net::TcpStream::connect(&self.host).await?;
            s.write_all(request.as_bytes()).await?;
            let mut answer = Vec::new();
            s.read_to_end(&mut answer).await?;
            Ok::<_, std::io::Error>(answer)
        };
        let answer = tokio::time::timeout(Duration::from_secs(60), exchange)
            .await
            .map_err(|_| node("no answer in 60 s".into()))?
            .map_err(|e| node(e.to_string()))?;
        let split = answer
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .ok_or_else(|| node("no header".into()))?;
        let head = String::from_utf8_lossy(&answer[..split]);
        let status = head.split_whitespace().nth(1).unwrap_or("");
        let body = answer[split + 4..].to_vec();
        if status != "200" {
            return Err(node(format!(
                "answered {status}: {}",
                String::from_utf8_lossy(&body[..body.len().min(200)])
            )));
        }
        Ok(body)
    }

    /// Every CID the node pins directly (one block, not what it links to): the containers rounds' blocks.
    pub async fn direct_pins(&self) -> Result<Vec<String>, Refused> {
        let body = self.call("pin/ls", &[("type", "direct")]).await?;
        let value: serde_json::Value =
            serde_json::from_slice(&body).map_err(|e| Refused::Node(format!("pin/ls: {e}")))?;
        // A node that pins nothing directly answers `{}`, with no Keys at all.
        if !value.is_object() {
            return Err(Refused::Node("pin/ls answered no object".into()));
        }
        let mut cids: Vec<String> = match value.get("Keys").and_then(|k| k.as_object()) {
            Some(keys) => keys.keys().cloned().collect(),
            None => Vec::new(),
        };
        cids.sort();
        Ok(cids)
    }

    /// One block the node already holds; it is asked offline, so it never fetches one.
    pub async fn held(&self, cid: &str) -> Result<Vec<u8>, Refused> {
        let offline = [("arg", cid), ("offline", "true")];
        self.call("block/get", &offline).await
    }
}

/// What one [`sync`] did.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Synced {
    /// Blocks added to the store.
    pub added: usize,
    /// Blocks the store already held.
    pub held: usize,
    /// Direct pins that are not hub blocks (another codec or hash), left alone.
    pub other: usize,
    /// Blocks the node could not give, or gave with bytes that are not their CID: never added.
    pub refused: Vec<String>,
}

/// Adds to `store` every hub block `node` pins directly that the store does not hold, each only when its BLAKE3 is
/// the digest its CID names.
pub async fn sync(node: &Node, store: &iroh_blobs::api::Store) -> Result<Synced, Refused> {
    let mut done = Synced::default();
    for cid in node.direct_pins().await? {
        let Ok(hash) = hash_of_cid(&cid) else {
            done.other += 1;
            continue;
        };
        if store
            .has(hash)
            .await
            .map_err(|e| Refused::Store(e.to_string()))?
        {
            done.held += 1;
            continue;
        }
        let bytes = match node.held(&cid).await {
            Ok(b) => b,
            Err(_) => {
                done.refused.push(cid);
                continue;
            }
        };
        if Hash::new(&bytes) != hash {
            done.refused.push(cid);
            continue;
        }
        let tag = store
            .add_bytes(bytes)
            .await
            .map_err(|e| Refused::Store(e.to_string()))?;
        if tag.hash != hash {
            return Err(Refused::NotItsCid(cid));
        }
        done.added += 1;
    }
    Ok(done)
}
