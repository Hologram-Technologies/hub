"""The compute words of the hub kernel (HK-102, HK-103), as holospace/kernel-spec/1 rule tables.

hubLocal decides what is done with an AI tool running on the person's own machine; hubOrder decides which of two
providers the Compute page lists first. Written and rendered exactly as the containers words are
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
  ("stays", ["device", "own", "shared"], "whether a prompt sent to it stays on this device, on the person's own machines, or reaches machines shared with others"),
  ("prompt", ["open", "private"], "whether the person lets the prompt leave their own machines"),
  ("model", ["served", "absent"], "whether the tool has the model the request names")],
 ["use", "check", "absent", "skip"],
 [([("answers", "silent")], "absent", "a tool that does not answer is shown as not running and nothing is sent to it"),
  ([("speaks", "other")], "skip", "a tool that speaks neither shape is passed over"),
  ([("stays", "shared"), ("prompt", "private")], "skip", "a private prompt is never sent to machines shared with others"),
  ([("model", "absent")], "skip", "a tool without the named model is passed over"),
  ([("speaks", "receipts")], "check", "a tool that re-runs and gives a receipt is used to check a reply")],
 "use", "a running tool that takes chat requests and has the model is sent the request",
 [("never", [("answers", "silent")], "use", "never a request to a tool that is not running"),
  ("never", [("answers", "silent")], "check", "never a check by a tool that is not running"),
  ("never", [("stays", "shared"), ("prompt", "private")], "use", "never a private prompt to shared machines"),
  ("never", [("stays", "shared"), ("prompt", "private")], "check", "never a private prompt to shared machines for checking"),
  ("never", [("model", "absent")], "use", "never a request to a tool without the model"),
  ("never", [("model", "absent")], "check", "never a check by a tool without the model"),
  ("never", [("speaks", "other")], "use", "never a request in a shape the tool does not speak"),
  ("never", [("speaks", "receipts")], "use", "never a chat request to a tool that only re-runs"),
  ("never", [("speaks", "chat")], "check", "never a chat tool's word taken as a check"),
  ("always", [("answers", "yes"), ("speaks", "chat"), ("stays", "device"), ("model", "served")], "use", "a running chat tool on this device with the model is always used, private prompt or not"),
  ("always", [("answers", "yes"), ("speaks", "chat"), ("stays", "own"), ("model", "served")], "use", "and so is one across the person's own machines")],
 [("yes chat device open served", "use"), ("yes chat device private served", "use"), ("yes chat own private served", "use"),
  ("yes chat shared private served", "skip"), ("yes chat shared open served", "use"), ("silent chat device open served", "absent"),
  ("yes receipts device open served", "check"), ("yes chat device open absent", "skip"), ("yes other device open served", "skip")],
 "A tool running on the person's own machine is used with no setup: when it answers, takes chat requests and has the model, the request goes to it, and a private prompt goes to it only when the prompt stays on the person's own machines; a tool that re-runs a model and gives a receipt is used to check a reply; a tool that does not answer is shown as not running.")

A.spec("hubOrder", "HK-103", "Which of two providers is listed first",
 "decide, for two providers and one fact the reader chose to sort by, whether the first is listed before the second, after it, or level with it",
 [("first", ["stated", "absent"], "whether the first provider's own pages state the fact"),
  ("second", ["stated", "absent"], "whether the second provider's own pages state the fact"),
  ("size", ["less", "equal", "more"], "whether the first provider's stated whole number is less than, equal to or more than the second's"),
  ("want", ["low", "high"], "whether the reader wants the lower number first, as for a price, or the higher, as for a context size")],
 ["before", "after", "level"],
 [([("first", "absent"), ("second", "absent")], "level", "two providers that state nothing stay level"),
  ([("first", "absent")], "after", "a provider that does not state the fact is listed after one that does"),
  ([("second", "absent")], "before", "and one that states it is listed before one that does not"),
  ([("size", "equal")], "level", "equal numbers stay level"),
  ([("size", "less"), ("want", "low")], "before", "the lower number first when the reader wants low"),
  ([("size", "more"), ("want", "high")], "before", "the higher number first when the reader wants high")],
 "after", "otherwise the first is listed after the second",
 [("never", [("first", "absent")], "before", "never a provider with nothing stated ahead of another"),
  ("never", [("second", "absent"), ("first", "stated")], "after", "never a stated fact behind a missing one"),
  ("never", [("second", "absent"), ("first", "stated")], "level", "never a stated fact level with a missing one"),
  ("never", [("first", "stated"), ("second", "stated"), ("size", "equal")], "before", "never one of two equal numbers ahead"),
  ("never", [("first", "stated"), ("second", "stated"), ("size", "equal")], "after", "never one of two equal numbers behind"),
  ("never", [("first", "stated"), ("second", "stated"), ("size", "more"), ("want", "low")], "before", "never the dearer ahead of the cheaper"),
  ("never", [("first", "stated"), ("second", "stated"), ("size", "less"), ("want", "high")], "before", "never the smaller ahead of the larger"),
  ("always", [("first", "stated"), ("second", "absent")], "before", "a stated fact is always ahead of a missing one"),
  ("always", [("first", "absent"), ("second", "absent")], "level", "two missing facts are always level")],
 [("stated stated less low", "before"), ("stated stated more low", "after"), ("stated stated more high", "before"),
  ("stated stated equal low", "level"), ("absent stated less low", "after"), ("stated absent more low", "before"),
  ("absent absent equal high", "level")],
 "Two providers are ordered by one fact the reader chose: the one whose pages state it comes before one whose pages do not, a missing fact is never read as zero, equal numbers and two missing facts stay level, and otherwise the lower number comes first when the reader wants low and the higher when the reader wants high.")

scratch = sys.argv[2]
os.makedirs(f"{scratch}/shell/test/specs", exist_ok=True)
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "specs")
os.makedirs(here, exist_ok=True)
for d in A.SPECS:
    A.write(scratch, d)
    shutil.copyfile(f"{scratch}/shell/test/specs/{d['word']}.json", os.path.join(here, f"{d['word']}.json"))
