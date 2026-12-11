"""The route word of the hub kernel (HK-112), as a holospace/kernel-spec/1 rule table.

hubRoute decides whether a route to bytes is used. A reader has one list of routes: those the hub's route table or the
device's own configuration lists, and those found by asking a router who provides a block's CID. No route is trusted
for what it sends, since every block is checked against its address before it is admitted; this word guards what the
reader is willing to ask. A route that carries a secret is never asked, so a lookup or a read gives no credential
away. A route found through a router is never one to this machine or into a private network, so an answer from a
router cannot turn the reader against what sits beside it. Written and rendered exactly as the containers words are
(app/tools/containers_specs.py says how and why). The table in app/tools/specs/ is the reference
tests/containers/routes.mjs holds web/routes.mjs to, sharing no code.

  python app/tools/route_specs.py <holospace tools/kernel-words dir> <scratch dir>
  python <kernel-words dir>/kgen.py app/tools/specs/hubRoute.json app/src

The tools are holospace's at commit 965389af (tools/kernel-words); the rendered modules in app/src are the source (R1).
"""
import json, os, shutil, sys

sys.path.insert(0, sys.argv[1])
import agent_specs as A

A.SPECS.clear()

A.spec("hubRoute", "HK-112", "Whether a route to bytes is used",
 "decide whether a route to bytes, listed by the hub or the device or found by asking a router for a block's CID, is used or refused",
 [("source", ["listed", "found"], "whether the hub's route table or the device lists the route, or a router's answer for a CID gave it"),
  ("form", ["https", "loopback", "other"], "whether the route is an HTTPS address, an address of this machine itself, or anything else"),
  ("place", ["public", "private"], "whether the route's host is a public name or address, or a private or local one"),
  ("secret", ["none", "carried"], "whether the route's address carries a credential or a query")],
 ["use", "refuse"],
 [([("secret", "carried")], "refuse", "a route that carries a secret is never asked"),
  ([("form", "other")], "refuse", "a route that is neither HTTPS nor this machine itself is never asked"),
  ([("source", "found"), ("form", "loopback")], "refuse", "a router's answer never points the reader at this machine"),
  ([("source", "found"), ("place", "private")], "refuse", "nor into a private network")],
 "use", "a listed route, and a found one that is a public HTTPS address, is used; every block it sends is still checked against its address",
 [("never", [("secret", "carried")], "use", "never a route that carries a secret"),
  ("never", [("form", "other")], "use", "never a route in another form"),
  ("never", [("source", "found"), ("form", "loopback")], "use", "never a found route to this machine"),
  ("never", [("source", "found"), ("place", "private")], "use", "never a found route into a private network"),
  ("always", [("source", "found"), ("form", "https"), ("place", "public"), ("secret", "none")], "use", "a found public HTTPS route is always used"),
  ("always", [("source", "listed"), ("form", "loopback"), ("secret", "none")], "use", "a listed route to this machine is always used")],
 [("listed https public none", "use"), ("listed loopback private none", "use"), ("listed https private none", "use"),
  ("found https public none", "use"), ("found https public carried", "refuse"), ("listed other public none", "refuse"),
  ("found loopback private none", "refuse"), ("found https private none", "refuse")],
 "A reader has one list of routes to a model's blocks, in one order: what the device holds, the device's own program, the hub's block holder, holders found by asking a router for the revision's CID, and plain hosts of the file's bytes. A route is used only when the kernel's hubRoute says so: never one that carries a secret, never one that is neither HTTPS nor this machine, and never a found one that points at this machine or into a private network. Every block from every route is checked against its address before it is admitted, so the list decides only who is asked.")

scratch = sys.argv[2]
os.makedirs(f"{scratch}/shell/test/specs", exist_ok=True)
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "specs")
os.makedirs(here, exist_ok=True)
for d in A.SPECS:
    A.write(scratch, d)
    shutil.copyfile(f"{scratch}/shell/test/specs/{d['word']}.json", os.path.join(here, f"{d['word']}.json"))
