Feature: containers

  @HK-74 @build
  Scenario: Every file of an indexed revision is written as a UOR Containers block chain with a block list over it, and the revision as a hologram.hub.revision/1 descriptor stored as a chain and named by its chain CID; the packer refuses bytes that are not the LFS SHA-256 or git blob the revision names, and the descriptor keeps each file's BLAKE3, git blob id and SHA-256 apart from its chain
    Given a Hugging Face revision of a safetensors file, files kept in git, a nested path and an empty file, served by a stand-in for Hugging Face's routes
    When tools/containers-pack.mjs packs it, and again with one file's bytes changed, with a file over the packed size, and with --lists-only
    Then every file is SI's chain and block list, copied unchanged and held to SOURCE.md's SHA-256, and the descriptor is a chain in UTF-8 path order named by its chain CID
    And each file keeps its raw BLAKE3 CID, its chain, Hugging Face's git blob id and, for an LFS file, its SHA-256 as separate facts, with the byte span of every tensor
    And a file whose bytes are not the LFS SHA-256 or git blob Hugging Face names is refused as pack.bytes, a file over the packed size as pack.size before any byte is read, and --lists-only writes no data block

  @HK-75 @build
  Scenario: A file of a revision descriptor is read from untrusted block providers and plain HTTPS hosts alike: a block is delivered only when its CID, its canonical shape, the next link the block list names and its size hold, a block that fails is asked of the next provider, a whole file is released only when it is the BLAKE3 the descriptor names, and a byte range fetches only the blocks it covers
    Given a packed revision, block holders that answer honestly, hold half the blocks, alter every third block or forge every block, and plain HTTPS hosts with the right and the wrong bytes
    When web/containers.mjs reads every file, a byte range and one tensor through them
    Then every file is its bytes, an altered block is refused and asked of the next provider, and holders of halves together serve every block
    And a host's bytes are cut into blocks with the next links the list names and checked as a holder's are, and a host's wrong bytes are refused as blocks.unavailable
    And a range fetches only the blocks it covers, and a whole file whose bytes are not the descriptor's BLAKE3 is refused as file.kappa with its last piece held back

  @HK-76 @build
  Scenario: The containers runner answers an unchanged Hugging Face client from a revision descriptor: model info, tree and resolve with ranges carry Hugging Face's commit, ETag and size, so huggingface_hub pointed at it with HF_ENDPOINT downloads every file byte-exact from block providers while huggingface.co is not asked
    Given a packed revision pinned in runner/containers.mjs, three block holders of which one alters blocks, and no other host reachable
    When model info, tree and resolve are asked with and without ranges, and huggingface_hub with HF_ENDPOINT alone downloads the snapshot and a missing file
    Then the answers carry Hugging Face's commit, ETag, linked size, the file's BLAKE3 CID and the descriptor's CID, a range is answered 206 and one past the end 416
    And a missing file, revision or repository is answered with EntryNotFound, RevisionNotFound or RepoNotFound
    And every file arrives byte-exact, a missing one is EntryNotFoundError, and the holder that altered blocks was refused

  @HK-77 @build
  Scenario: The containers sweep packs the records of the signed index it is given, most downloaded first within a byte budget, writes each revision descriptor with its blocks, and names every repository or file it did not pack with the reason
    Given a signed index naming a small repository downloaded most and a larger one downloaded less, one whose record is not the bytes the root names, one holding a file over the packed size, and one Hugging Face cannot serve
    When tools/containers-sweep.mjs plans it within a byte budget and runs the plan
    Then the plan takes repositories most downloaded first while the budget lasts and names each one left out as RecordMismatch, pack.size or sweep.budget
    And the run writes each packed revision's descriptor and blocks and names it in pins.json by its chain CID
    And a planned repository that could not be packed is named in skipped.json with its code

  @HK-78 @build
  Scenario: A tensor is read by its name from a revision descriptor, across every safetensors file of the revision, as exactly the bytes the tensor index names, each block checked; reading in layer order, embeddings first, then each numbered layer, then the rest, fetches the next tensors ahead while one is used, and a name the index does not hold is refused
    Given a revision of two safetensors shards whose layers are split across them and out of order, a block holder that alters blocks and an honest one
    When web/containers.mjs openTensors reads each tensor by name, reads them all with inOrder, and is asked for a name the index does not hold
    Then the names cover both shards in layer order: embeddings, layers by number, then the rest
    And each tensor is exactly the bytes its index names, an altered block refused and asked of the next holder
    And while one tensor is in use exactly the next ones asked for are being fetched, and an unknown name is refused as tensor.unknown

  @HK-79 @build
  Scenario: A block of a file is delivered only when it is the BLAKE3 dag-cbor CID the block list names, a canonical block, and its next link and size are the list's; otherwise it is asked of another provider while one is left, and refused when none is
    Given the kernel's hubBlock word, its rule table, and a block that is true, altered, of another shape, linked elsewhere or of another size
    When kgen.py renders the table into the kernel, prismpm verify proves its guarantees, and tests/containers/kernel.mjs runs web/containers.mjs against the table on every request
    Then every rule, the judge and every guarantee in the kernel are the table's, and Lean proves each guarantee for every request
    And web/containers.mjs answers as the table on every request, and the reader and runner act on that answer

  @HK-80 @build
  Scenario: A whole file is released only when every block is in and its bytes are the BLAKE3 the descriptor names, and refused when they are not; a byte range is released once every block it covers is in, each checked against its CID
    Given the kernel's hubFile word, its rule table, and whole and ranged reads of files whose BLAKE3 matches and does not
    When kgen.py renders the table into the kernel, prismpm verify proves its guarantees, and tests/containers/kernel.mjs runs web/containers.mjs against the table on every request
    Then every rule, the judge and every guarantee in the kernel are the table's, and Lean proves each guarantee for every request
    And web/containers.mjs answers as the table on every request, and the reader and runner act on that answer

  @HK-81 @build
  Scenario: A revision descriptor is used only when it is a hologram.hub.revision/1 whose every file entry is well formed, describing the repository and commit it was pinned for
    Given the kernel's hubDescriptor word, its rule table, and descriptors of another kind, with a malformed file entry, and pinned for another repository or commit
    When kgen.py renders the table into the kernel, prismpm verify proves its guarantees, and tests/containers/kernel.mjs runs web/containers.mjs against the table on every request
    Then every rule, the judge and every guarantee in the kernel are the table's, and Lean proves each guarantee for every request
    And web/containers.mjs answers as the table on every request, and the reader and runner act on that answer

  @HK-82 @build
  Scenario: A file read with no Range header, or one that is not a bytes range, is answered whole; a bytes range that starts inside the file and ends after it starts is answered with that part, and any other bytes range as unsatisfiable
    Given the kernel's hubRange word, its rule table, and reads through the runner with no Range header, one that is not a bytes range, and ranges inside, past and reversed
    When kgen.py renders the table into the kernel, prismpm verify proves its guarantees, and tests/containers/kernel.mjs runs web/containers.mjs against the table on every request
    Then every rule, the judge and every guarantee in the kernel are the table's, and Lean proves each guarantee for every request
    And web/containers.mjs answers as the table on every request, and the reader and runner act on that answer

  @HK-83 @build
  Scenario: Blocks a reader does not hold are asked first of its own cache, then of block holders, then of plain HTTPS hosts whose bytes are cut into blocks and checked, and of nothing when no source is left
    Given the kernel's hubSource word, its rule table, and a reader given a plain host before a block holder that holds every block
    When kgen.py renders the table into the kernel, prismpm verify proves its guarantees, and tests/containers/kernel.mjs runs web/containers.mjs against the table on every request
    Then every rule, the judge and every guarantee in the kernel are the table's, and Lean proves each guarantee for every request
    And web/containers.mjs answers as the table on every request, and the reader and runner act on that answer

  @HK-84 @build
  Scenario: The containers sweep continues from the pins its previous rounds wrote: a revision already packed at the commit the index names is carried forward without reading its bytes again, and one whose commit moved is packed again
    Given a first round's pins, and one pin whose commit the signed index has since moved
    When tools/containers-sweep.mjs plans and runs the next round against the same index
    Then the revision packed at the commit the index names is carried forward, and none of its bytes is read
    And the moved one is packed again, and round.json names only what this round packed and the blocks it wrote

  @HK-85 @build
  Scenario: The publish service pins a containers round only when its statement carries the signature the hub model pins for the containers workflow: each descriptor and list block the round names is fetched over IPFS, checked against its CID and pinned alone, never recursively, and the published pins name each repository at its newest signed revision
    Given a revision packed lists only, a fake IPFS node that can fetch its blocks, and statements signed by the containers workflow and by another identity
    When the publish service is asked to pin a round, a round signed earlier, a round with an altered block, and a round that is not its statement's SHA-256
    Then only the containers workflow's round is pinned, every block checked against its CID and pinned alone
    And a round signed earlier never moves a repository back, and the altered or mismatched round is refused and publishes nothing

  @HK-86 @build
  Scenario: The publish service serves a containers block, alone or in a CAR, only from what its node already holds, so a request for any other CID is answered 404 without the node fetching it
    Given a node holding a pinned round and a CID only the network holds
    When a block is asked for alone and in a CAR, directly and through the routes
    Then the held block is answered, the other is 404 or left out of the CAR, and the node never fetches it

  @HK-87 @build
  Scenario: Each record of the signed index names its revision descriptor CID when holohub.io pins one for the commit the record names, and only after the index build has read that descriptor and found it is the repository and commit of the record; any other pin is left out of the record
    Given pins for a repository at its record's commit, for another repository borrowing that descriptor, and for a descriptor no one serves
    When tools/containers-index.mjs checks records at the pinned commit, at a moved commit, and for the other repositories
    Then only the record whose repository and commit the descriptor names gets its CID, a stale one is removed
    And every pin left out is said, and a build that cannot reach the pins indexes every record without one

  @HK-89 @build
  Scenario: holohub.io keeps a κ bucket version only when the hub's own buckets workflow signed it: the round names the bucket and version, every block the version reaches is in the round and hashes to its CID, each block is pinned alone, and a bucket never goes back to a version signed earlier
    Given a bucket of three objects carried in a CAR, a node that is the hub's, and statements signed by each hub workflow
    When the round is made from the CAR and the publisher is asked to keep it
    Then the round holds exactly the blocks the version reaches, and a missing, extra or altered block or a wrong SHA-256 is refused
    And the publisher keeps the bucket only from the buckets workflow, pins each block alone, and keeps the newest signed version

  @HK-90 @build
  Scenario: holohub.io serves the Hugging Face Hub bucket API read side from the bucket versions it keeps, from blocks its node holds: the unchanged huggingface_hub client lists, reads paths-info and reads files with Range, a bucket missing from a namespace it keeps buckets in is RepoNotFound, and making, changing or deleting a bucket is refused
    Given the bucket kept at its newest signed version and the unchanged huggingface_hub client with HF_ENDPOINT pointed at the hub
    When the client asks for the bucket's info, tree, paths-info, a file and a range of one, an absent bucket, and a new bucket
    Then it gets every file and range byte-exact, BucketNotFoundError for the absent bucket, and a refusal for the new one
    And a file whose block the node lost is never fetched from the network nor served whole

  @HK-91 @build
  Scenario: holohub.io serves over iroh-blobs exactly the BLAKE3 dag-cbor blocks its IPFS node pins, each under the BLAKE3 hash its CID names, read from the node offline and checked against that hash before it is served, so a peer fetches a block by its CID's digest with every 16 KiB verified, and a block that is not its CID's hash is never served
    Given a node that pins two hub blocks, a block whose bytes are not its CID, a block it does not hold and a CIDv0
    When the hub's iroh endpoint syncs from the node and a second endpoint asks it for each block by its CID's BLAKE3
    Then the two blocks are served byte-exact, and the forged block and the missing one are neither stored nor served
    And the publish service names the endpoint's id from its public file only, and never its key

  @HK-92 @build
  Scenario: holohub.io answers a bucket in any namespace it keeps no bucket in with Hugging Face's own answer, passed through unchanged and marked x-hub-source: huggingface, so the unchanged huggingface_hub client reaches every public bucket through one HF_ENDPOINT: no credential goes on and no cookie comes back, a page link is turned back to holohub.io, a file is Hugging Face's redirect to its own CDN, a namespace the hub keeps any bucket in is never asked of Hugging Face, and any write is refused here
    Given a stand-in for huggingface.co holding a public bucket in a namespace the hub keeps no bucket in, its listing paged by a Link back to itself
    When the unchanged huggingface_hub client, pointed at holohub.io by HF_ENDPOINT alone, reads that bucket's info, lists the namespace and reads a file, and a write and a file's HEAD are sent directly
    Then the info, both pages of the listing and the file's bytes arrive, the next page is asked of holohub.io, and the file is Hugging Face's redirect
    And every passed-through answer is marked x-hub-source: huggingface, carries no cookie, and no credential reached the stand-in
    And a namespace the hub keeps buckets in is never asked of Hugging Face, and the write is refused with 405 and never passed on

  @HK-93 @build
  Scenario: holohub.io answers every bucket operation Hugging Face publishes, for a bucket it keeps and for one it passes through: each read it serves as HK-90 and HK-92 say, and each operation it does not serve with a typed refusal, 405 for a write and 501 NotImplemented for a read, never an answer without a type
    Given a bucket the hub keeps, a bucket only Hugging Face holds, and the fifteen bucket operations Hugging Face publishes
    When each operation is asked of holohub.io for each bucket
    Then every read is served, and every write is refused with 405 MethodNotAllowed and never reaches Hugging Face
    And a read the hub does not serve for a bucket it keeps is 501 NotImplemented, and for the other bucket is Hugging Face's own answer

  @HK-97 @build
  Scenario: A page on any origin may read a block the node holds by its CID, the revision each repository is pinned at, and the description of the iroh endpoint: these answers carry Access-Control-Allow-Origin for every origin, and no other containers route does
    Given the containers routes of a node that holds a block
    When the block, the pins, the iroh endpoint's description and the bucket map are each read
    Then the block, the pins and the description carry Access-Control-Allow-Origin for every origin
    And the bucket map carries none

  @HK-102 @build
  Scenario: A tool running on the person's own machine is used with no setup: when it answers, takes chat requests and has the model, the request goes to it, and a private prompt goes to it only when the prompt stays on the person's own machines; a tool that re-runs a model and gives a receipt is used to check a reply; a tool that does not answer is shown as not running
    Given the hubLocal rule table, and every combination of whether a tool answers, what it speaks, where a prompt stays, whether the prompt is private and whether it has the model
    When tests/compute/words.mjs asks web/compute.mjs for each, and asks a tool that refuses, answers badly, or has no address
    Then every answer is the table's, and each of its 11 guarantees holds on every request
    And a tool that does not answer is not running, and a shared mesh is never shown as usable for what a person types
    And HolospaceHubLocal and its proofs are the table, rule by rule and guarantee by guarantee

  @HK-103 @build
  Scenario: Two providers are ordered by one fact the reader chose: the one whose pages state it comes before one whose pages do not, a missing fact is never read as zero, equal numbers and two missing facts stay level, and otherwise the lower number comes first when the reader wants low and the higher when the reader wants high
    Given the hubOrder rule table, and the published provider rows
    When tests/compute/words.mjs asks web/compute.mjs for every combination, then orders the rows by price, by context, by evidence and by no fact
    Then every answer is the table's, and each of its 9 guarantees holds on every request
    And no provider without a price is ahead of one with a price, the cheaper is ahead of the dearer, and equal or missing facts are in name order
    And a price of zero is a price while a missing price is nothing, written and ordered as nothing

  @HK-105 @build
  Scenario: The number of models a page shows is the number of rows in the published browse index, and it is shown only when every sort order of that index lists exactly that many rows and the roll it was built from listed exactly that many; otherwise no number is shown
    Given the hubCount rule table, and index roots whose figures agree, and roots where a sort order or the roll says another number
    When tests/browse/count.mjs asks web/count.mjs for every combination, for each root, and for twenty thousand counts in short
    Then every answer is the table's and each of its 4 guarantees holds, and a root whose figures disagree shows no number
    And a short count never says more than the count
    And the home button and the Models pill take that one number, and a built index is held to the rule before it is published

  @HK-108 @build
  Scenario: A peer fetches every block a file's block list names from a holder in one iroh request, each block checked against the BLAKE3 its CID names as it streams and kept only then; when a holder gives only some, the checked blocks are kept and the rest are asked of the next holder, and the fetch is refused when blocks are missing and no holder is left
    Given the fixture HK-108 needs
    When the suite exercises HK-108
    Then A peer fetches every block a file's block list names from a holder in one iroh request, each block checked against the BLAKE3 its CID names as it streams and kept only then; when a holder gives only some, the checked blocks are kept and the rest are asked of the next holder, and the fetch is refused when blocks are missing and no holder is left

  @HK-109 @build
  Scenario: A device's iroh program answers the runner's block requests on loopback in the holder form the reader already asks, a block by its CID and a run of blocks as one CAR, bringing each from iroh holders as HK-108 says, and serves over iroh every block it holds; a name that is not a hub block's CID is refused, a block no holder gave is answered as not found, and a block a file names is added only when its BLAKE3 is the one its name gives
    Given the fixture HK-109 needs
    When the suite exercises HK-109
    Then A device's iroh program answers the runner's block requests on loopback in the holder form the reader already asks, a block by its CID and a run of blocks as one CAR, bringing each from iroh holders as HK-108 says, and serves over iroh every block it holds; a name that is not a hub block's CID is refused, a block no holder gave is answered as not found, and a block a file names is added only when its BLAKE3 is the one its name gives

  @HK-110 @build
  Scenario: The device's containers runner answers a registry client for a pinned GGUF model: a tag's manifest is passed on only when the kernel's hubTag bears it out against the pinned revision's descriptor, the model blob is answered with a redirect to the runner's own file route under another host name so its bytes come as checked blocks, any other blob is passed on only when the manifest names it and its bytes are the SHA-256 asked for, and everything else is refused
    Given the fixture HK-110 needs
    When the suite exercises HK-110
    Then The device's containers runner answers a registry client for a pinned GGUF model: a tag's manifest is passed on only when the kernel's hubTag bears it out against the pinned revision's descriptor, the model blob is answered with a redirect to the runner's own file route under another host name so its bytes come as checked blocks, any other blob is passed on only when the manifest names it and its bytes are the SHA-256 asked for, and everything else is refused

  @HK-111 @build
  Scenario: One command starts a device: it reads the pinned revisions and the hub's iroh endpoint from the hub, starts the iroh bridge with that endpoint and any others it is given as holders, and starts the containers runner with the bridge first and the hub's file routes after it, so a Hugging Face or registry client pointed at the device reads checked blocks with no holder named by hand
    Given the fixture HK-111 needs
    When the suite exercises HK-111
    Then One command starts a device: it reads the pinned revisions and the hub's iroh endpoint from the hub, starts the iroh bridge with that endpoint and any others it is given as holders, and starts the containers runner with the bridge first and the hub's file routes after it, so a Hugging Face or registry client pointed at the device reads checked blocks with no holder named by hand

  @HK-112 @build
  Scenario: A reader has one list of routes to a model's blocks, in one order: what the device holds, the device's own program, the hub's block holder, holders found by asking a router for the revision's CID, and plain hosts of the file's bytes. A route is used only when the kernel's hubRoute says so: never one that carries a secret, never one that is neither HTTPS nor this machine, and never a found one that points at this machine or into a private network. Every block from every route is checked against its address before it is admitted, so the list decides only who is asked
    Given the fixture HK-112 needs
    When the suite exercises HK-112
    Then A reader has one list of routes to a model's blocks, in one order: what the device holds, the device's own program, the hub's block holder, holders found by asking a router for the revision's CID, and plain hosts of the file's bytes. A route is used only when the kernel's hubRoute says so: never one that carries a secret, never one that is neither HTTPS nor this machine, and never a found one that points at this machine or into a private network. Every block from every route is checked against its address before it is admitted, so the list decides only who is asked

  @HK-113 @build
  Scenario: A model page knows which providers serve its model, joined exactly from each provider's public model list: by the Hugging Face id the provider states for a model, else by the provider's own id only when that is exactly an id the catalogue holds; a list that could not be read gives no route, nothing is guessed from a similar name, and the published routes name their format and the stream contract
    Given provider rows with stated Hugging Face ids, provider ids, unknown ids, near names, an unread list and duplicates, and the published rows
    When tests/stream/routes.mjs joins them with tools/stream-routes.mjs against a catalogue
    Then each model is joined by its stated id, else by an exact catalogue id, spelled as the catalogue spells it
    And an unknown id, a near name, a stated id pointing elsewhere and an unread list give no route and no error
    And the published rows are the reader's shape, read over HTTPS

  @HK-114 @build
  Scenario: Whatever catalogue says a model has a file with a hash, the index takes the claim only as far as it was checked: a bad signature, an unadmitted source or bytes that say otherwise refuse it; bytes read with the claimed hash, or two agreeing witnesses, make it hold; one witness makes it derived; and a valid claim nobody checked is listed and shown as unchecked; the kernel itself answers every claim, and the indexer asks it rather than restating the rule
    Given the hubClaim rule table, and the kernel built from app/
    When tests/sources/claim.mjs asks the kernel every combination of signature, admission, bytes read and witnesses, by operation 10
    Then every answer is the table's, and each of its 12 guarantees holds on every request
    And a value the word does not name is no claim, and a fact outside the table is refused before the kernel is asked
    And HolospaceHubClaim and its proofs are the table, rule by rule and guarantee by guarantee

  @HK-115 @build
  Scenario: Every catalogue the hub reads by itself is read whole each night and written as κ objects: a source, a listing of its claims in one order cut into pages that each fit one block, every block named by the BLAKE3 κ of its bytes; the same claims give the same listing whatever order they came in, a block that is not its κ is refused, a catalogue that cannot be read to its last page keeps its last whole listing, a catalogue that caps paging is read as overlapping slices whose union is one listing and refused when that union is short of a whole catalogue's stated total, and the signed listings are published under data/sources/ from IPFS only
    Given one page of ModelScope's and of OpenCSG's own answers, a listing too large for one block, and a catalogue that stops answering
    When tests/sources/claim.mjs turns them into claims and listings with tools/sources/, and tests/sources/root.mjs checks a written listing
    Then each public model is one claim, gated, private and unnamed ones are left out, and an error page is no page
    And the same claims give the same listing κ in any order, and every page and block is its κ
    And a page that cannot be read stops the listing, so no part of a catalogue is published as the whole
    And Docker Hub read from both ends and Kaggle read in five orders each give one listing, and a union short of a whole catalogue is refused

  @HK-116 @build
  Scenario: A catalogue the hub reads each night is browsed on the Models page from its own published listing: choosing it in Sources pages through its claims in model order and finds a model by the start of its name, every block checked by its κ before a row is drawn; a model only a catalogue lists opens where that catalogue shows it, one this hub has checked keeps its checked answer, a tampered or missing block or a listing of another source is refused, and where no listing is published the page says so
    Given two catalogues' listings written as the nightly read writes them, one cut into several pages
    When tests/sources/reader.mjs reads them with web/sources.mjs as the Models page does
    Then a slice is the claims in model order across the pages it spans, and a name finds the models it begins
    And a block that is not its κ, a block not served and a listing of another source are refused by name
    And a host with no listings has none, and a catalogue not published is no listing

  @HK-118 @build
  Scenario: the local runner reads the hub's kernel, signed index, witness manifests and address snapshot from any of its mirrors: each read goes to the first mirror that answers and holds the path, passing over one that cannot be reached, answers 5xx or does not hold it, so it runs with holohub.io's server down; a URL outside the hub is fetched as asked, a cancelled read is not retried, and with no mirror reachable the failure is thrown; the mirrors are holohub.io and the GitHub Pages mirror unless MIRRORS names others
    Given three mirrors served from memory: one that cannot be reached, one that holds part of the hub, one that holds all of it
    When tests/runner/mirrors.mjs reads the hub's files through runner/mirrors.mjs
    Then each read is answered by the first mirror that holds its path, and a URL outside the hub is fetched once
    And a path no mirror holds is a 404, every mirror down is an error, and a cancelled read stops at once
