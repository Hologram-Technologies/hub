"""The registry word of the hub kernel (HK-107), as a holospace/kernel-spec/1 rule table.

hubTag decides whether the registry manifest Hugging Face gives for a tag of a GGUF model is published as a plain file
of the site. A published manifest is what an Ollama or llama.cpp client pulls by, with no program of the hub answering,
so it is published only when the model it names is one the signed index already holds by SHA-256 and size: the
manifest then says nothing about the model's bytes that the signed record does not. Written and rendered exactly as the
containers words are (app/tools/containers_specs.py says how and why). The table in app/tools/specs/ is the reference
tests/registry/tree.mjs holds web/registry.mjs to, sharing no code.

  python app/tools/registry_specs.py <holospace tools/kernel-words dir> <scratch dir>
  python <kernel-words dir>/kgen.py app/tools/specs/hubTag.json app/src

The tools are holospace's at commit 965389af (tools/kernel-words); the rendered modules in app/src are the source (R1).
"""
import json, os, shutil, sys

sys.path.insert(0, sys.argv[1])
import agent_specs as A

A.SPECS.clear()

A.spec("hubTag", "HK-107", "Whether a tag's registry manifest is published",
 "decide whether the registry manifest Hugging Face gives for a tag of a GGUF model is published as a file of the site, or left out",
 [("manifest", ["read", "refused"], "whether Hugging Face answered the tag with a manifest that reads as one"),
  ("model", ["one", "other"], "whether the manifest names exactly one model"),
  ("address", ["held", "unknown"], "whether that model's SHA-256 is the SHA-256 of a GGUF file the signed record names"),
  ("size", ["agree", "differ"], "whether its size is the size the signed record gives that file")],
 ["publish", "skip"],
 [([("manifest", "refused")], "skip", "a tag Hugging Face gives no manifest for is left out"),
  ([("model", "other")], "skip", "a manifest that names no model, or several, is left out"),
  ([("address", "unknown")], "skip", "a manifest whose model the signed record does not name is left out"),
  ([("size", "differ")], "skip", "and one whose model is another size than the record gives")],
 "publish", "a manifest that names one model, by the SHA-256 and size the signed record gives, is published",
 [("never", [("manifest", "refused")], "publish", "never a tag with no manifest"),
  ("never", [("model", "other")], "publish", "never a manifest without exactly one model"),
  ("never", [("address", "unknown")], "publish", "never a model the signed record does not name"),
  ("never", [("size", "differ")], "publish", "never a model of another size"),
  ("always", [("manifest", "read"), ("model", "one"), ("address", "held"), ("size", "agree")], "publish", "a manifest the signed record bears out is always published")],
 [("read one held agree", "publish"), ("refused one held agree", "skip"), ("read other held agree", "skip"),
  ("read one unknown agree", "skip"), ("read one held differ", "skip")],
 "The site carries, as plain files, the registry manifest of each tag of each GGUF model the signed index holds, published only when the manifest names exactly one model whose SHA-256 and size are those of a file the signed record names, and one redirect rule for blobs, so an Ollama client pulls such a model from the published files with no program of the hub answering, and checks every blob against its SHA-256 itself")

scratch = sys.argv[2]
os.makedirs(f"{scratch}/shell/test/specs", exist_ok=True)
here = os.path.join(os.path.dirname(os.path.abspath(__file__)), "specs")
os.makedirs(here, exist_ok=True)
for d in A.SPECS:
    A.write(scratch, d)
    shutil.copyfile(f"{scratch}/shell/test/specs/{d['word']}.json", os.path.join(here, f"{d['word']}.json"))
