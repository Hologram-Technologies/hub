"""The sequence word of the hub kernel (HK-108), as a holospace/kernel-spec/1 rule table.

hubSequence decides what follows a request to a holder for every block a file's block list names, sent as one iroh
request. Each block is its own object, checked against the BLAKE3 its CID names as it streams, so a holder that gives
only some has still given blocks worth keeping: the fetch goes on with the next holder for the rest, and is done only
when every listed block is held. Written and rendered exactly as the containers words are
(app/tools/containers_specs.py says how and why). The table in app/tools/specs/ is the reference
crates/hub-iroh/tests/sequence.rs holds crates/hub-iroh to, sharing no code.

  python app/tools/sequence_specs.py <holospace tools/kernel-words dir> <scratch dir>
  python <kernel-words dir>/kgen.py app/tools/specs/hubSequence.json app/src

The tools are holospace's at commit 965389af (tools/kernel-words); the rendered modules in app/src are the source (R1).
"""
import json, os, shutil, sys

sys.path.insert(0, sys.argv[1])
import agent_specs as A

A.SPECS.clear()

A.spec("hubSequence", "HK-108", "What follows a request for a file's blocks",
 "decide, after a holder has answered one request for every block a file's block list names, whether the fetch is done, goes on with the next holder, or is refused",
 [("held", ["all", "some"], "whether every block the list names is now held, each checked against the BLAKE3 its CID names"),
  ("sources", ["left", "none"], "whether a holder not yet asked remains")],
 ["done", "resume", "refuse"],
 [([("held", "all")], "done", "with every listed block held and checked, the fetch is done"),
  ([("sources", "left")], "resume", "with blocks missing, the next holder is asked for the rest")],
 "refuse", "with blocks missing and no holder left, the fetch is refused",
 [("never", [("held", "some")], "done", "never done while a listed block is missing"),
  ("always", [("held", "all")], "done", "always done once every listed block is held"),
  ("never", [("sources", "left")], "refuse", "never refused while a holder is left to ask"),
  ("always", [("held", "some"), ("sources", "none")], "refuse", "blocks missing with no holder left is always refused")],
 [("all left", "done"), ("all none", "done"), ("some left", "resume"), ("some none", "refuse")],
 "A peer fetches every block a file's block list names from a holder in one iroh request, each block checked against the BLAKE3 its CID names as it streams and kept only then; when a holder gives only some, the checked blocks are kept and the rest are asked of the next holder, and the fetch is refused when blocks are missing and no holder is left")

scratch = sys.argv[2]
os.makedirs(f"{scratch}/shell/test/specs", exist_ok=True)
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "specs")
os.makedirs(here, exist_ok=True)
for d in A.SPECS:
    A.write(scratch, d)
    shutil.copyfile(f"{scratch}/shell/test/specs/{d['word']}.json", os.path.join(here, f"{d['word']}.json"))
