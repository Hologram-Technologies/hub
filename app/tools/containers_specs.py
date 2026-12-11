"""The containers words of the hub kernel (HK-79 to HK-83), as holospace/kernel-spec/1 rule tables.

Written with holospace's own kernel-spec helpers, so a word reads the same from the hub to the tab: agent_specs.py checks,
on every request, that each stated guarantee holds and each example answers as stated, then writes the table; kgen.py
renders the table into the word's model and its proofs, which `prismpm verify` proves with Lean's kernel. The tables
are kept in app/tools/specs/ as the reference tests/containers/kernel.mjs holds web/containers.mjs to, sharing no code.

  python app/tools/containers_specs.py <holospace tools/kernel-words dir> <scratch dir>
  python <kernel-words dir>/kgen.py app/tools/specs/<word>.json app/src      (for each word)

kgen.py leaves a blank line before each Proofs module's \end{semanticmodule}; the hub's pinned `lexlean fmt` refuses
it (LLL1003), so that one line is removed from each rendered Proofs module. It also writes a structure's fields one per
line, and the pinned formatter puts three short fields on one line (hubFile, hubRange, hubSource), so those are joined.
Under the hub's pinned LexLean some invariant theorems kgen writes (linear_arithmetic) observe Classical.choice and some
do not, and the policy is exact (LLV7005), so each theorem declares what the pinned LexLean observes for it, read from
`prismpm verify`, as gen_kernel.py's CLASSICAL does per module.

The tools are holospace's at commit 965389af (tools/kernel-words); the rendered modules in app/src are the source (R1).
"""
import json, os, shutil, sys

sys.path.insert(0, sys.argv[1])
import agent_specs as A

A.SPECS.clear()

A.spec("hubBlock", "HK-79", "Whether a block from a provider is delivered",
 "decide, for each block a provider sends for a file of a revision descriptor, whether it is delivered, asked of another provider, or refused",
 [("cid", ["match", "differ"], "whether the block's BLAKE3 dag-cbor CID is the one the block list names"),
  ("shape", ["canonical", "other"], "whether the block is a canonical DAG-CBOR map of data and an optional next link"),
  ("link", ["match", "differ"], "whether its next link is the one the block list names"),
  ("size", ["match", "differ"], "whether its payload is the size the block list names"),
  ("sources", ["left", "none"], "whether a provider not yet asked for this block remains")],
 ["deliver", "retry", "refuse"],
 [([("cid", "differ"), ("sources", "left")], "retry", "a block that is not its CID is asked of another provider"),
  ([("cid", "differ")], "refuse", "and with none left, refused"),
  ([("shape", "other"), ("sources", "left")], "retry", "a block that is not a canonical block is asked of another provider"),
  ([("shape", "other")], "refuse", "and with none left, refused"),
  ([("link", "differ"), ("sources", "left")], "retry", "a block that does not lead where the list says is asked of another provider"),
  ([("link", "differ")], "refuse", "and with none left, refused"),
  ([("size", "differ"), ("sources", "left")], "retry", "a block of another size is asked of another provider"),
  ([("size", "differ")], "refuse", "and with none left, refused")],
 "deliver", "a block that is its CID, canonical, linked and sized as the list names is delivered",
 [("never", [("cid", "differ")], "deliver", "never a block that is not its CID"),
  ("never", [("shape", "other")], "deliver", "never a block that is not canonical"),
  ("never", [("link", "differ")], "deliver", "never a block that leads elsewhere"),
  ("never", [("size", "differ")], "deliver", "never a block of another size"),
  ("never", [("sources", "left")], "refuse", "never refused while another provider may send it"),
  ("never", [("sources", "none")], "retry", "never asked again when no provider is left"),
  ("always", [("cid", "match"), ("shape", "canonical"), ("link", "match"), ("size", "match")], "deliver", "a block that holds is always delivered")],
 [("match canonical match match left", "deliver"), ("differ canonical match match left", "retry"),
  ("differ canonical match match none", "refuse"), ("match other match match none", "refuse"),
  ("match canonical differ match left", "retry"), ("match canonical match differ none", "refuse")],
 "A block of a file is delivered only when it is the BLAKE3 dag-cbor CID the block list names, a canonical block, and its next link and size are the list's; otherwise it is asked of another provider while one is left, and refused when none is")

A.spec("hubFile", "HK-80", "Whether what was read of a file is released",
 "decide whether the bytes read of a file are released to the reader, held back, or refused",
 [("read", ["whole", "part"], "whether the whole file was asked for, or a byte range of it"),
  ("blocks", ["all", "missing"], "whether every block of what was asked has been delivered"),
  ("kappa", ["match", "differ", "unknown"], "whether the file's bytes are the BLAKE3 the descriptor names, are not, or are not yet known")],
 ["release", "hold", "refuse"],
 [([("blocks", "missing")], "hold", "nothing is released before every block of it is in"),
  ([("read", "part")], "release", "a range is released block by block: each block was checked against its CID"),
  ([("kappa", "match")], "release", "a whole file is released when it is its BLAKE3"),
  ([("kappa", "differ")], "refuse", "a whole file that is not its BLAKE3 is refused")],
 "hold", "a whole file whose BLAKE3 is not yet known is held",
 [("never", [("blocks", "missing")], "release", "never released with a block missing"),
  ("never", [("read", "whole"), ("kappa", "differ")], "release", "never a whole file that is not its BLAKE3"),
  ("never", [("read", "whole"), ("kappa", "unknown")], "release", "never a whole file before its BLAKE3 is known"),
  ("always", [("read", "whole"), ("blocks", "all"), ("kappa", "differ")], "refuse", "a whole file that is not its BLAKE3 is always refused"),
  ("always", [("read", "whole"), ("blocks", "all"), ("kappa", "match")], "release", "a whole file that is its BLAKE3 is always released"),
  ("always", [("read", "part"), ("blocks", "all")], "release", "a range whose blocks are all in is always released")],
 [("whole all match", "release"), ("whole all differ", "refuse"), ("whole all unknown", "hold"),
  ("whole missing match", "hold"), ("part all unknown", "release"), ("part missing unknown", "hold")],
 "A whole file is released only when every block is in and its bytes are the BLAKE3 the descriptor names, and refused when they are not; a byte range is released once every block it covers is in, each checked against its CID")

A.spec("hubDescriptor", "HK-81", "Whether a revision descriptor is used",
 "decide whether a revision descriptor read from its chain is used to answer for a repository and commit",
 [("kind", ["revision", "other"], "whether the descriptor's kind is hologram.hub.revision/1"),
  ("files", ["wellformed", "malformed"], "whether every file entry names its path, size, BLAKE3 and block list"),
  ("repo", ["pinned", "other"], "whether it describes the repository it was pinned for"),
  ("commit", ["pinned", "other"], "whether it describes the commit it was pinned for")],
 ["accept", "refuse"],
 [([("kind", "other")], "refuse", "only a revision descriptor describes a revision"),
  ([("files", "malformed")], "refuse", "a file entry that does not name its facts names nothing"),
  ([("repo", "other")], "refuse", "a descriptor for another repository is not this one's"),
  ([("commit", "other")], "refuse", "a descriptor for another commit is not this one's")],
 "accept", "a well-formed revision descriptor for the pinned repository and commit is used",
 [("never", [("kind", "other")], "accept", "never another kind"),
  ("never", [("files", "malformed")], "accept", "never a malformed file list"),
  ("never", [("repo", "other")], "accept", "never another repository's"),
  ("never", [("commit", "other")], "accept", "never another commit's"),
  ("always", [("kind", "revision"), ("files", "wellformed"), ("repo", "pinned"), ("commit", "pinned")], "accept", "the pinned descriptor is always used")],
 [("revision wellformed pinned pinned", "accept"), ("other wellformed pinned pinned", "refuse"),
  ("revision malformed pinned pinned", "refuse"), ("revision wellformed other pinned", "refuse"),
  ("revision wellformed pinned other", "refuse")],
 "A revision descriptor is used only when it is a hologram.hub.revision/1 whose every file entry is well formed, describing the repository and commit it was pinned for")

A.spec("hubRange", "HK-82", "How a file read with a Range header is answered",
 "decide whether a file read is answered whole, as the part asked for, or as a range that cannot be satisfied",
 [("header", ["none", "bytes", "other"], "whether the request has no Range header, a bytes range, or a header that is not one"),
  ("start", ["inside", "past"], "whether the range starts before the end of the file"),
  ("order", ["forward", "reversed"], "whether the range, cut to the file, ends after it starts")],
 ["whole", "part", "unsatisfiable"],
 [([("header", "none")], "whole", "a read with no range is answered whole"),
  ([("header", "other")], "whole", "a header that is not a bytes range is ignored, as HTTP says"),
  ([("start", "past")], "unsatisfiable", "a range starting past the end is not satisfiable"),
  ([("order", "reversed")], "unsatisfiable", "nor one that ends before it starts")],
 "part", "a bytes range inside the file is answered with that part",
 [("never", [("header", "none")], "part", "never a part when none was asked"),
  ("never", [("start", "past")], "part", "never a part past the end"),
  ("never", [("order", "reversed")], "part", "never a reversed part"),
  ("never", [("header", "none")], "unsatisfiable", "a read with no range is always satisfiable"),
  ("always", [("header", "bytes"), ("start", "inside"), ("order", "forward")], "part", "a range inside the file always gets its part"),
  ("always", [("header", "bytes"), ("start", "past")], "unsatisfiable", "a range past the end is always unsatisfiable")],
 [("none inside forward", "whole"), ("bytes inside forward", "part"), ("bytes past forward", "unsatisfiable"),
  ("bytes inside reversed", "unsatisfiable"), ("other past reversed", "whole")],
 "A file read with no Range header, or one that is not a bytes range, is answered whole; a bytes range that starts inside the file and ends after it starts is answered with that part, and any other bytes range as unsatisfiable")

A.spec("hubSource", "HK-83", "Where the next blocks are asked for",
 "decide where the reader asks next for blocks it does not hold: its own cache, a peer on the DHT, a block holder, a plain host, or nowhere",
 [("cache", ["holds", "none"], "whether the reader's own cache holds the blocks"),
  ("dht", ["ready", "none"], "whether a peer the DHT names for the blocks, not yet asked in this round, remains"),
  ("holder", ["ready", "none"], "whether a block holder not yet asked in this round remains"),
  ("host", ["ready", "none"], "whether a plain HTTPS host with the file not yet asked in this round remains")],
 ["cache", "dht", "holder", "host", "none"],
 [([("cache", "holds")], "cache", "what the reader holds is read from its own cache first"),
  ([("dht", "ready")], "dht", "then from peers the DHT names, peer to peer"),
  ([("holder", "ready")], "holder", "then from the block holders, the hub's gateway among them"),
  ([("host", "ready")], "host", "then from a plain host, its bytes cut into blocks and checked")],
 "none", "with no source left in this round, nothing is asked",
 [("never", [("cache", "holds")], "dht", "never a peer for what the cache holds"),
  ("never", [("cache", "holds")], "holder", "never a holder for what the cache holds"),
  ("never", [("cache", "holds")], "host", "never a host for what the cache holds"),
  ("never", [("cache", "none"), ("dht", "ready")], "holder", "never a holder while a peer is left"),
  ("never", [("cache", "none"), ("dht", "ready")], "host", "never a host while a peer is left"),
  ("never", [("cache", "none"), ("holder", "ready")], "host", "never a host while a holder is left"),
  ("never", [("dht", "ready")], "none", "never nowhere while a peer is left"),
  ("never", [("holder", "ready")], "none", "never nowhere while a holder is left"),
  ("never", [("host", "ready")], "none", "never nowhere while a host is left"),
  ("always", [("cache", "holds")], "cache", "the cache always first")],
 [("holds ready ready ready", "cache"), ("none ready ready ready", "dht"), ("none none ready ready", "holder"),
  ("none none none ready", "host"), ("none none none none", "none")],
 "Blocks a reader does not hold are asked first of its own cache, then of peers the DHT names, then of block holders, then of plain HTTPS hosts whose bytes are cut into blocks and checked, and of nothing when no source is left")

scratch = sys.argv[2]
os.makedirs(f"{scratch}/shell/test/specs", exist_ok=True)
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "specs")
os.makedirs(here, exist_ok=True)
for d in A.SPECS:
    A.write(scratch, d)
    shutil.copyfile(f"{scratch}/shell/test/specs/{d['word']}.json", os.path.join(here, f"{d['word']}.json"))
