"""The claim word of the hub kernel (HK-114), as a holospace/kernel-spec/1 rule table.

Every catalogue the hub reads (Hugging Face, ModelScope, OpenCSG, a torrent index, a source a person adds) says the
same kind of thing: model M has file F with hash H, served at L. That saying is a claim, a κ object of its own, and
hubClaim decides how far the index takes it: refused, listed (the source says so and nothing checked it), derived
(one witness fetched the bytes and named their κ) or holds (the reader's own read matched, or two independent
witnesses agree). Each rule tests one fact, so the proofs need no choice axiom. Written and rendered exactly as the
compute words are (app/tools/compute_specs.py says how): agent_specs.py checks every guarantee and example and writes
the table, kgen.py renders it into the word's model and proofs, and the one blank line kgen leaves before each Proofs
module's end is removed for the pinned formatter. tests/sources/claim.mjs holds tools/sources/claim.mjs to the table.

  python app/tools/claim_specs.py <holospace tools/kernel-words dir at 965389af> <scratch dir>
  python <kernel-words dir>/kgen.py app/tools/specs/hubClaim.json app/src
"""
import os, shutil, sys

sys.path.insert(0, sys.argv[1])
import agent_specs as A

A.SPECS.clear()

A.spec("hubClaim", "HK-114", "How far the index takes what a catalogue says",
 "decide whether a catalogue's claim that a model has a file with a given hash is refused, listed, derived or holds",
 [("signed", ["valid", "invalid"], "whether the head that carries the claim is signed by its source's owner and that signer was valid at its own log head"),
  ("source", ["admitted", "unknown"], "whether the source passed admission: a valid owner, an adapter that replays its examples, and a spot-check of its claims"),
  ("bytes", ["match", "differ", "unread"], "what reading the bytes gave: their hash is the claimed one, it is another, or they were not read"),
  ("witness", ["two", "one", "none"], "how many independent witnesses have fetched the bytes and named their κ: two or more who agree, one, or none")],
 ["holds", "derived", "listed", "refused"],
 [([("signed", "invalid")], "refused", "a claim whose head is not validly signed is refused"),
  ([("source", "unknown")], "refused", "a claim from a source that was not admitted is refused"),
  ([("bytes", "differ")], "refused", "a claim the bytes contradict is refused, whoever made it"),
  ([("bytes", "match")], "holds", "bytes read and found to have the claimed hash hold"),
  ([("witness", "two")], "holds", "two independent witnesses who agree hold"),
  ([("witness", "one")], "derived", "one witness's reading is derived, not yet held")],
 "listed", "a valid claim nobody has checked is listed: shown, and said to be unchecked",
 [("never", [("signed", "invalid")], "holds", "never held on an invalid signature"),
  ("never", [("signed", "invalid")], "derived", "never derived on an invalid signature"),
  ("never", [("signed", "invalid")], "listed", "never listed on an invalid signature"),
  ("never", [("source", "unknown")], "holds", "never held from a source that was not admitted"),
  ("never", [("source", "unknown")], "listed", "never listed from a source that was not admitted"),
  ("never", [("bytes", "differ")], "holds", "never held when the bytes say otherwise"),
  ("never", [("bytes", "differ")], "derived", "never derived when the bytes say otherwise"),
  ("never", [("bytes", "differ")], "listed", "never listed when the bytes say otherwise"),
  ("never", [("bytes", "match")], "listed", "never merely listed once the bytes are read and match"),
  ("always", [("signed", "valid"), ("source", "admitted"), ("bytes", "match")], "holds", "a valid claim whose bytes match always holds"),
  ("always", [("signed", "valid"), ("source", "admitted"), ("bytes", "unread"), ("witness", "none")], "listed", "a valid claim nobody checked is always listed"),
  ("always", [("signed", "valid"), ("source", "admitted"), ("bytes", "unread"), ("witness", "one")], "derived", "a valid claim with one witness is always derived")],
 [("valid admitted match none", "holds"), ("valid admitted unread two", "holds"), ("valid admitted unread one", "derived"),
  ("valid admitted unread none", "listed"), ("invalid admitted match two", "refused"), ("valid unknown match none", "refused"),
  ("valid admitted differ two", "refused")],
 "Whatever catalogue says a model has a file with a hash, the index takes the claim only as far as it was checked: a bad signature, an unadmitted source or bytes that say otherwise refuse it; bytes read with the claimed hash, or two agreeing witnesses, make it hold; one witness makes it derived; and a valid claim nobody checked is listed and shown as unchecked.")

scratch = sys.argv[2]
os.makedirs(f"{scratch}/shell/test/specs", exist_ok=True)
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "specs")
os.makedirs(here, exist_ok=True)
for d in A.SPECS:
    A.write(scratch, d)
    shutil.copyfile(f"{scratch}/shell/test/specs/{d['word']}.json", os.path.join(here, f"{d['word']}.json"))
