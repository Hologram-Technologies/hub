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

pub mod bridge;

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
    /// Blocks a list names are still missing and no holder is left to ask: how many.
    Incomplete(usize),
    /// The text is not a holder: an endpoint id, or `id@ip:port`.
    NotAHolder(String),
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
            Refused::NotAHolder(h) => write!(f, "{h} is not an endpoint id or id@ip:port"),
            Refused::Incomplete(n) => {
                write!(f, "{n} listed blocks are missing and no holder is left")
            }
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

/// What follows a request to a holder for a file's blocks (the kernel's hubSequence, HK-108).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Next {
    /// Every listed block is held and checked.
    Done,
    /// Blocks are missing and a holder is left: it is asked for the rest.
    Resume,
    /// Blocks are missing and no holder is left.
    Refuse,
}

/// The kernel's hubSequence rule table (`app/tools/specs/hubSequence.json`), which Lean proves:
/// `crates/hub-iroh/tests/sequence.rs` holds this function to the table on every request.
pub fn sequence_decision(held_all: bool, sources_left: bool) -> Next {
    if held_all {
        return Next::Done;
    }
    if sources_left {
        return Next::Resume;
    }
    Next::Refuse
}

/// What one [`fetch_blocks`] did.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Fetched {
    /// Blocks the store held before any holder was asked.
    pub held: usize,
    /// Blocks holders gave, each checked against its CID's BLAKE3 as it streamed.
    pub fetched: usize,
    /// Requests sent: one to a holder that has every block asked of it, a few more to one that has some.
    pub requests: usize,
}

async fn missing(store: &iroh_blobs::api::Store, hashes: &[Hash]) -> Result<Vec<Hash>, Refused> {
    let mut out = Vec::new();
    for h in hashes {
        if !store
            .has(*h)
            .await
            .map_err(|e| Refused::Store(e.to_string()))?
            && !out.contains(h)
        {
            out.push(*h);
        }
    }
    Ok(out)
}

/// Asks one holder for `want`, in as few requests as it allows.
///
/// Why halves: iroh's provider answers a request for many blobs with none of them when it lacks even one (measured
/// against iroh-blobs 0.105). So a request that leaves blocks missing is asked again as two halves, down to single
/// blocks: a holder with every block costs one request, and one with a run of them a few. Requests that bring
/// nothing are bounded by twice the depth of that halving, so a holder with nothing is left after a handful of
/// small refusals and never asked block by block.
async fn ask(
    store: &iroh_blobs::api::Store,
    conn: &iroh::endpoint::Connection,
    want: &[Hash],
    requests: &mut usize,
) -> Result<(), Refused> {
    let mut wasted = 0usize;
    let allowed = 2 * (usize::BITS - want.len().leading_zeros()) as usize + 2;
    let mut pending = vec![want.to_vec()];
    while let Some(part) = pending.pop() {
        if wasted > allowed {
            break;
        }
        *requests += 1;
        let request: iroh_blobs::protocol::GetManyRequest = part.iter().copied().collect();
        let _ = store.remote().execute_get_many(conn.clone(), request).await;
        let still = missing(store, &part).await?;
        if still.is_empty() {
            continue;
        }
        if still.len() == part.len() {
            wasted += 1;
        }
        if still.len() > 1 {
            let (first, second) = still.split_at(still.len() / 2);
            pending.push(second.to_vec());
            pending.push(first.to_vec());
        }
    }
    Ok(())
}

/// Brings into `store` every block `cids` names, in one iroh request to a holder that has them all (HK-108).
///
/// Why one request: a file of a revision is thousands of 256 KiB blocks, and asking for them one at a time costs a
/// round trip each. The list of blocks is already known and checked (it is the file's block list), so the whole of
/// what is missing is named in a single request and streams back on one connection. Each block stays its own object:
/// iroh checks it against the BLAKE3 its CID names as it arrives and the store keeps nothing that fails, so a holder
/// that gives only some has still given blocks worth keeping. hubSequence then decides: done, the next holder for
/// the rest, or refused.
pub async fn fetch_blocks(
    store: &iroh_blobs::api::Store,
    endpoint: &iroh::Endpoint,
    holders: &[iroh::EndpointAddr],
    cids: &[String],
) -> Result<Fetched, Refused> {
    let hashes = cids
        .iter()
        .map(|c| hash_of_cid(c))
        .collect::<Result<Vec<Hash>, Refused>>()?;
    let mut want = missing(store, &hashes).await?;
    let total = want.len();
    let mut done = Fetched {
        held: hashes.len() - total,
        ..Fetched::default()
    };
    let mut left = holders.iter();
    loop {
        let next = left.next();
        match sequence_decision(want.is_empty(), next.is_some()) {
            Next::Done => {
                done.fetched = total;
                return Ok(done);
            }
            Next::Refuse => return Err(Refused::Incomplete(want.len())),
            Next::Resume => {}
        }
        let Some(holder) = next else {
            return Err(Refused::Incomplete(want.len()));
        };
        // A holder that cannot be reached has given nothing; the next is asked.
        if let Ok(conn) = endpoint.connect(holder.clone(), iroh_blobs::ALPN).await {
            ask(store, &conn, &want, &mut done.requests).await?;
        }
        want = missing(store, &hashes).await?;
    }
}
