"""The compute words of the hub kernel (HK-102, HK-103), as holospace/kernel-spec/1 rule tables.

hubLocal decides what is done with an AI tool running on the person's own machine; hubOrder decides which of two
providers the Compute page lists first. Each rule tests one fact, so the proofs need no choice axiom: where a prompt
may go is one fact (a private prompt bound for shared machines is withheld), which providers state the sorted fact is
one, and which stated number the reader wants first is one. Written and rendered exactly as the containers words are
(app/tools/containers_specs.py says how and why): agent_specs.py checks every guarantee and example and writes the
table, kgen.py renders the table into the word's model and proofs, and the one blank line kgen leaves before each
Proofs module's end is removed for the pinned formatter. The tables in app/tools/specs/ are the reference
tests/compute/words.mjs holds web/compute.mjs to, sharing no code.

  python app/tools/compute_specs.py <holospace tools/kernel-words dir> <scratch dir>
  python <kernel-words dir>/kgen.py app/tools/specs/<word>.json app/src      (for each word)

The tools are holospace's at commit 965389af (tools/kernel-words); the rendered modules in app/src are the source (R1).
"""
import json, os, shutil, sys

sys.path.insert(0, sys.argv[1])
import agent_specs as A

A.SPECS.clear()

A.spec("hubLocal", "HK-102", "What is done with an AI tool running on the person's own machine",
 "decide whether a tool on the person's own machine, such as EXO, Mesh LLM or Gensyn's runner, is sent this request, used to check a reply, shown as not running, or passed over",
 [("answers", ["yes", "silent"], "whether the tool answers at its address on this machine"),
  ("speaks", ["chat", "receipts", "other"], "whether it takes chat requests in the common shape, re-runs a model and gives a receipt, or neither"),
  ("goes", ["device", "own", "shared", "withheld"], "where a prompt sent to it goes: this device, the person's own machines, machines shared with others, or nowhere, because it would reach shared machines and the person keeps the prompt private"),
  ("model", ["served", "absent"], "whether the tool has the model the request names")],
 ["use", "check", "absent", "skip"],
 [([("answers", "silent")], "absent", "a tool that does not answer is shown as not running and nothing is sent to it"),
  ([("speaks", "other")], "skip", "a tool that speaks neither shape is passed over"),
  ([("goes", "withheld")], "skip", "a private prompt is never sent to machines shared with others"),
  ([("model", "absent")], "skip", "a tool without the named model is passed over"),
  ([("speaks", "receipts")], "check", "a tool that re-runs and gives a receipt is used to check a reply")],
 "use", "a running tool that takes chat requests and has the model is sent the request",
 [("never", [("answers", "silent")], "use", "never a request to a tool that is not running"),
  ("never", [("answers", "silent")], "check", "never a check by a tool that is not running"),
  ("never", [("goes", "withheld")], "use", "never a private prompt to shared machines"),
  ("never", [("goes", "withheld")], "check", "never a private prompt to shared machines for checking"),
  ("never", [("model", "absent")], "use", "never a request to a tool without the model"),
  ("never", [("model", "absent")], "check", "never a check by a tool without the model"),
  ("never", [("speaks", "other")], "use", "never a request in a shape the tool does not speak"),
  ("never", [("speaks", "receipts")], "use", "never a chat request to a tool that only re-runs"),
  ("never", [("speaks", "chat")], "check", "never a chat tool's word taken as a check"),
  ("always", [("answers", "yes"), ("speaks", "chat"), ("goes", "device"), ("model", "served")], "use", "a running chat tool on this device with the model is always used, private prompt or not"),
  ("always", [("answers", "yes"), ("speaks", "chat"), ("goes", "own"), ("model", "served")], "use", "and so is one across the person's own machines")],
 [("yes chat device served", "use"), ("yes chat own served", "use"), ("yes chat withheld served", "skip"),
  ("yes chat shared served", "use"), ("silent chat device served", "absent"),
  ("yes receipts device served", "check"), ("yes chat device absent", "skip"), ("yes other device served", "skip")],
 "A tool running on the person's own machine is used with no setup: when it answers, takes chat requests and has the model, the request goes to it, and a private prompt goes to it only when the prompt stays on the person's own machines; a tool that re-runs a model and gives a receipt is used to check a reply; a tool that does not answer is shown as not running.")

A.spec("hubOrder", "HK-103", "Which of two providers is listed first",
 "decide, for two providers and one fact the reader chose to sort by, whether the first is listed before the second, after it, or level with it",
 [("stated", ["both", "first", "second", "neither"], "which of the two providers' own pages state the fact"),
  ("lead", ["first", "level", "second"], "which of the two stated numbers the reader wants first, the lower as for a price or the higher as for a context size: the first's, neither because they are equal or one is missing, or the second's")],
 ["before", "after", "level"],
 [([("stated", "neither")], "level", "two providers that state nothing stay level"),
  ([("stated", "second")], "after", "a provider that does not state the fact is listed after one that does"),
  ([("stated", "first")], "before", "and one that states it is listed before one that does not"),
  ([("lead", "level")], "level", "equal numbers stay level"),
  ([("lead", "first")], "before", "the number the reader wants first goes first")],
 "after", "otherwise the first is listed after the second",
 [("never", [("stated", "second")], "before", "never a provider with nothing stated ahead of another"),
  ("never", [("stated", "neither")], "before", "never one of two providers that state nothing ahead"),
  ("never", [("stated", "first")], "after", "never a stated fact behind a missing one"),
  ("never", [("stated", "first")], "level", "never a stated fact level with a missing one"),
  ("never", [("stated", "both"), ("lead", "level")], "before", "never one of two equal numbers ahead"),
  ("never", [("stated", "both"), ("lead", "level")], "after", "never one of two equal numbers behind"),
  ("never", [("stated", "both"), ("lead", "second")], "before", "never the number the reader wants later ahead"),
  ("always", [("stated", "both"), ("lead", "first")], "before", "the number the reader wants first is always ahead"),
  ("always", [("stated", "neither")], "level", "two missing facts are always level")],
 [("both first", "before"), ("both second", "after"), ("both level", "level"), ("second level", "after"),
  ("first level", "before"), ("neither level", "level")],
 "Two providers are ordered by one fact the reader chose: the one whose pages state it comes before one whose pages do not, a missing fact is never read as zero, equal numbers and two missing facts stay level, and otherwise the lower number comes first when the reader wants low and the higher when the reader wants high.")

scratch = sys.argv[2]
os.makedirs(f"{scratch}/shell/test/specs", exist_ok=True)
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "specs")
os.makedirs(here, exist_ok=True)
for d in A.SPECS:
    A.write(scratch, d)
    shutil.copyfile(f"{scratch}/shell/test/specs/{d['word']}.json", os.path.join(here, f"{d['word']}.json"))
