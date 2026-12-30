// The digest the storage modules import as "./hash.mjs": the hub's one hasher (../hash.mjs), so this set hashes
// exactly as the rest of the hub does. This file is the hub's; the modules beside it are copies (../SOURCE.md).
export { blake3, sha256HexSync, toHex } from "../hash.mjs";
