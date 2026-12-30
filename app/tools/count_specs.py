"""The count word of the hub kernel (HK-105), as a holospace/kernel-spec/1 rule table.

hubCount decides whether a page may show the number of models in the catalogue. The number is one thing everywhere it
appears: the rows of the published browse index. It is shown only when the index's own figures agree: every sort
order lists exactly that many rows, so each is reachable in every order and by search, and the roll it was built
from listed exactly that many. Written and rendered exactly as the containers words are
(app/tools/containers_specs.py says how and why). The table in app/tools/specs/ is the reference
tests/browse/count.mjs holds web/count.mjs to, sharing no code.

  python app/tools/count_specs.py <holospace tools/kernel-words dir> <scratch dir>
  python <kernel-words dir>/kgen.py app/tools/specs/hubCount.json app/src

The tools are holospace's at commit 965389af (tools/kernel-words); the rendered modules in app/src are the source (R1).
"""
import json, os, shutil, sys

sys.path.insert(0, sys.argv[1])
import agent_specs as A

A.SPECS.clear()

A.spec("hubCount", "HK-105", "Whether the number of models is shown",
 "decide whether a page shows the number of models in the catalogue, or shows no number",
 [("index", ["read", "unread"], "whether the published browse index was read and states how many rows it holds"),
  ("orders", ["agree", "differ"], "whether every sort order of the index lists exactly that many rows"),
  ("listed", ["agree", "differ"], "whether the roll the index was built from listed exactly that many models")],
 ["show", "hide"],
 [([("index", "unread")], "hide", "with no index read there is no number to show"),
  ([("orders", "differ")], "hide", "a number some sort order does not reach is not shown"),
  ([("listed", "differ")], "hide", "nor one the roll's own count of listed models does not match")],
 "show", "the number every figure of the index agrees on is shown",
 [("never", [("index", "unread")], "show", "never a number without the index"),
  ("never", [("orders", "differ")], "show", "never a number a sort order contradicts"),
  ("never", [("listed", "differ")], "show", "never a number the roll contradicts"),
  ("always", [("index", "read"), ("orders", "agree"), ("listed", "agree")], "show", "a number every figure agrees on is always shown")],
 [("read agree agree", "show"), ("unread agree agree", "hide"), ("read differ agree", "hide"), ("read agree differ", "hide")],
 "The number of models a page shows is the number of rows in the published browse index, and it is shown only when every sort order of that index lists exactly that many rows and the roll it was built from listed exactly that many; otherwise no number is shown.")

scratch = sys.argv[2]
os.makedirs(f"{scratch}/shell/test/specs", exist_ok=True)
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "specs")
os.makedirs(here, exist_ok=True)
for d in A.SPECS:
    A.write(scratch, d)
    shutil.copyfile(f"{scratch}/shell/test/specs/{d['word']}.json", os.path.join(here, f"{d['word']}.json"))
