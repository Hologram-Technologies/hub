"""Writes app/src/Kernel.lex.tex and app/src/KernelProofs.lex.tex.

The kernel is easier to read and change as this table-driven generator than as
two thousand lines of LexLean; the generated modules are the authority, and
`lexlean fmt --check` fails if they are edited by hand without rerunning this.
The acceptance vectors are computed by the reference implementation below, an
independent second reading of the same rules, so a vector disagreeing with the
compiled guest is caught by `prismpm verify`.

Usage: python app/tools/gen_kernel.py
"""

import itertools
import json
import pathlib
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import gen_site  # noqa: E402
import site_spec  # noqa: E402
SRC = os.path.join(HERE, "..", "src")
PREFIX = "HologramHubKernel"

# Request layout, operation 1 (resolve), exactly 105 bytes:
#   0 op=1 | 1 runner (0 edge, 1 local) | 2 repo state | 3 revision kind
#   4 named ref found | 5 revision length | 6 entry (0 missing, 1 small, 2 large)
#   7 pin (0 none, 1..4 source slot) | 8..23 four sources x (holds, healthy, vetted, failed)
#   24..63 revision bytes as requested | 64..103 the release's 40-hex commit
#   104 addressed (1 when the record names an address for this file)
# `entry` and `addressed` are separate facts. `entry` decides the ETag a
# Hugging Face client is given, and only an LFS file has a SHA-256 there.
# `addressed` decides which sources may serve the file, and a second witness
# can address a file Hugging Face never did. They coincided while both came
# from the LFS pointer; they are not the same question.
# Request layout, operation 2 (accept), exactly 81 bytes:
#   0 op=2 | 1..32 expected digest | 33..64 observed digest
#   65..72 expected size (u64 BE) | 73..80 observed size (u64 BE)
# Request layout, operation 9 (identity), exactly 149 bytes:
#   0 op=9 | 1 minted (1 when the file has a BLAKE3 address) | 2 axis (1 when
#   that address is on the BLAKE3 axis, as uor-addr derives it)
#   3..34 the BLAKE3 address | 35..66 the BLAKE3 of the bytes received
#   67 named (1 when Hugging Face names the file: the LFS SHA-256, or a small
#   file's git blob SHA-1 zero-padded to 32 bytes)
#   68..99 that name | 100..131 the same digest of the bytes received
#   132..139 expected size (u64 BE) | 140..147 observed size (u64 BE)
#   148 tensorsHold (1 when every tensor the file declares matched its address)
# The answer is 40 serve (the bytes match the BLAKE3 address), 41 mint (the
# file had no BLAKE3 address and the bytes match Hugging Face's name, so
# their BLAKE3 becomes the file's address), or 42 refuse. Hugging Face's name
# vouches once, for the first mint; from then on BLAKE3 alone decides.
# Response, always 3 bytes: answer code | source slot (4 = none) | etag kind.

ANSWERS = [
    ("answerInvalid", 0),
    ("answerRedirect", 1),
    ("answerServe", 2),
    ("answerRepoNotFound", 10),
    ("answerRevisionNotFound", 11),
    ("answerEntryNotFound", 12),
    ("answerGatedRepo", 13),
    ("answerDisabledRepo", 14),
    ("answerUnknownSource", 15),
    ("answerSourceLacksFile", 16),
    ("answerNoSource", 17),
    ("answerDeliver", 20),
    ("answerQuarantine", 21),
]
SOURCE_FIELDS = ("holds", "healthy", "vetted", "failed")
FIELDS = ["runner", "repo", "revision", "entry", "addressed", "pin"] + [
    k + str(i) for i in range(4) for k in SOURCE_FIELDS
]


# ---------------------------------------------------------------- reference
def ref_eligible(runner, holds, vetted, failed, addressed):
    addressable = vetted == 1 or (runner == 1 and addressed == 1)
    return holds == 1 and failed == 0 and addressable


def ref_select(f):
    el = [
        ref_eligible(f["runner"], f["holds%d" % i], f["vetted%d" % i], f["failed%d" % i],
                     f["addressed"])
        for i in range(4)
    ]
    us = [el[i] and f["healthy%d" % i] == 1 for i in range(4)]
    if f["pin"] == 0:
        for i in range(4):
            if us[i]:
                return i
        for i in range(4):
            if el[i]:
                return i
        return 4
    if 1 <= f["pin"] <= 4:
        return f["pin"] - 1 if el[f["pin"] - 1] else 4
    return 4


def ref_answer(f):
    if f["repo"] in (1, 2):
        return 10
    if f["repo"] == 3:
        return 13
    if f["repo"] == 4:
        return 14
    if f["repo"] != 0:
        return 0
    if f["revision"] != 1:
        return 11
    if f["entry"] == 0:
        return 12
    if f["entry"] not in (1, 2):
        return 0
    if f["pin"] > 4:
        return 15
    if f["pin"] != 0 and f["holds%d" % (f["pin"] - 1)] != 1:
        return 16
    if ref_select(f) == 4:
        return 17
    return 2 if f["runner"] == 1 else 1


def ref_revision(kind, ref_found, length, matched):
    if kind == 0:
        return 1 if ref_found == 1 else 0
    if kind == 1:
        if length < 7 or length > 40:
            return 0
        return 1 if matched == 1 else 0
    return 0


def ref_dispatch(b):
    if len(b) == 105 and b[0] == 1:
        ln = b[5]
        matched = 1
        for i in range(ln):
            if 24 + i >= len(b) or 64 + i >= len(b) or b[24 + i] != b[64 + i]:
                matched = 0
                break
        f = dict(
            runner=b[1],
            repo=b[2],
            revision=ref_revision(b[3], b[4], ln, matched),
            entry=b[6],
            addressed=b[104],
            pin=b[7],
        )
        for i in range(4):
            for j, k in enumerate(SOURCE_FIELDS):
                f[k + str(i)] = b[8 + 4 * i + j]
        a = ref_answer(f)
        d = a in (1, 2)
        slot = ref_select(f) if d else 4
        etag = (1 if f["entry"] == 1 else 2) if d else 0
        return bytes([a, slot, etag])
    if len(b) == 81 and b[0] == 2:
        ok = b[1:33] == b[33:65] and b[65:73] == b[73:81]
        return bytes([20 if ok else 21, 4, 0])
    if len(b) == 2 and b[0] == 3 and b[1] < len(site_spec.ROUTES):
        return gen_site.screen_json(site_spec.ROUTES[b[1]])
    if len(b) == 5 and b[0] == 4:
        return bytes([ref_verdict(list(b[1:]))])
    if len(b) == 11 and b[0] == 5:
        return bytes([ref_trust(*b[1:])])
    if len(b) == 12 and b[0] == 6:
        return bytes([ref_complete(list(b[1:11]), b[11])])
    if len(b) == 4 and b[0] == 7:
        return bytes([ref_concur(b[1], b[2], b[3])])
    if len(b) == 4 and b[0] == 8:
        return bytes([ref_route(b[1], b[2], b[3])])
    if len(b) == 149 and b[0] == 9:
        return bytes([ref_identity(b), 4, 0])
    if len(b) == 5 and b[0] == 10 and all(v < len(f["values"]) for v, f in zip(b[1:], CLAIM["fields"])):
        return bytes([ref_claim(list(b[1:]))])
    return bytes([0, 4, 0])


def ref_identity(b):
    sizes = b[132:140] == b[140:148]
    tensors = b[148] == 1
    if b[1] == 1:
        blake3 = b[2] == 1 and b[3:35] == b[35:67]
        return 40 if blake3 and sizes and tensors else 42
    name = b[67] == 1 and b[68:100] == b[100:132]
    return 41 if name and sizes and tensors else 42


# Operation 5 (trust), exactly 11 bytes: `05 present chain time log signature
# identity subject predicate kind owner`. The eight checks are 0 or 1, as the
# page's Sigstore check measured them; kind is 1 witness or 2 publisher; owner
# is 1 when the signer owns the model's namespace. The answer is one byte:
# 0 not signed, 1 witnessed, 2 published, 3 does not check out.
TRUST_CHECKS = 7
TRUST_NAMES = ["present", "chain", "time", "log", "signature", "identity", "subject", "predicate", "kind", "owner"]


def ref_trust(present, *rest):
    checks, kind, owner = rest[:TRUST_CHECKS], rest[TRUST_CHECKS], rest[TRUST_CHECKS + 1]
    if present == 0:
        return 0
    if present == 1 and all(c == 1 for c in checks):
        if kind == 2 and owner == 1:
            return 2
        if kind == 1:
            return 1
    return 3


# Operation 7 (concur), exactly 4 bytes: `07 first second agree`. Two
# witnesses may each name an address for a file: `first` and `second` are 1
# when that witness named one, and `agree` is 1 when both named the same one.
# The answer is one byte: 1 the address may be used and two witnesses agree,
# 2 one witness named it and the page says so, 3 they disagree so the file has
# no address, 0 neither named one.
def ref_concur(first, second, agree):
    if first == 1 and second == 1:
        return 1 if agree == 1 else 3
    if first == 1 or second == 1:
        return 2
    return 0


# Operation 8 (route), exactly 4 bytes: `08 method kind operation`. The
# method is its number in `site_spec.METHODS` (1 GET, 2 HEAD, 3 POST, 0 any
# other), the kind its repository type (1 models, 2 datasets, 3 spaces, 0 for a
# row that names none), the operation the row's index in `site_spec.SURFACE`.
# The answer is one byte, the disposition's number in `site_spec.DISPOSITIONS`:
# 1 the file decision, 2 the index, 3 Hugging Face's own answer, 4 refused as
# Hugging Face refuses a client with no token. Only a (method, kind, operation)
# a row names is answered; everything else is refused (HK-32).
KIND_NO = {k: i + 1 for i, k in enumerate(site_spec.KINDS)}
OWNER = site_spec.DISPOSITIONS.index("owner")


def route_rows():
    for i, row in enumerate(site_spec.SURFACE):
        for k in ([KIND_NO[x] for x in row[2]] or [0]):
            d = site_spec.DISPOSITIONS.index(site_spec.disposition(row, site_spec.KINDS[k - 1] if k else None))
            # Hugging Face answers a HEAD wherever it answers the GET, without the body.
            methods = list(row[0]) + (["HEAD"] if "GET" in row[0] and "HEAD" not in row[0] else [])
            for m in sorted(methods, key=site_spec.METHODS.index):
                yield i, k, site_spec.METHODS.index(m), d


ROUTE_ROWS = list(route_rows())
PUBLIC_ROWS = [r for r in ROUTE_ROWS if r[3] != OWNER]


ROUTE_PARAMS = "method : Nat, kind : Nat, op : Nat"


def read_answer():
    # The answer for each read Hugging Face answers a client with no token,
    # and 0 for every other request, nested by operation, kind and method: one
    # disjunction over every case is deeper than LexLean reads (measured:
    # LLT4001, recursion limit), and a chain over conjunctions compiles to join
    # points (measured: TooLarge).
    def by_method(i, kk):
        return chain([("(method =? %d)" % m, str(d)) for j, k2, m, d in PUBLIC_ROWS if (j, k2) == (i, kk)], "0")

    def by_kind(i):
        kinds = sorted({k2 for j, k2, _, _ in PUBLIC_ROWS if j == i})
        return chain([("(kind =? %d)" % kk, by_method(i, kk)) for kk in kinds], "0")

    # The operations are split in halves by `op <? m` until at most eight are
    # left, then tested one by one, so the depth grows with the logarithm of
    # the surface and not with its length: a chain over 85 operations is too
    # large for the SDK's exporter to parse (measured 2026-12-05: TooLarge).
    def by_op(ops):
        if len(ops) <= 8:
            return chain([("(op =? %d)" % i, by_kind(i)) for i in ops], "0")
        half = len(ops) // 2
        return "(if (op <? %d) then %s else %s)" % (ops[half], by_op(ops[:half]), by_op(ops[half:]))

    ops = sorted({j for j, _, _, _ in PUBLIC_ROWS})
    return defn("readAnswer", ROUTE_PARAMS, "Nat", by_op(ops))


def ref_route(method, kind, op):
    for i, k, m, d in ROUTE_ROWS:
        if (i, k, m) == (op, kind, method):
            return d
    return OWNER


# Operation 6 (complete), exactly 12 bytes: `06 f0..f9 passthrough`. One byte
# per field of a release record, in the order `site_spec` lists them, 1 when
# the record holds it and 0 when it does not, then 1 when the source dialect
# can be asked and 0 when it cannot. The answer is one byte: 1 answer from the
# index, 2 ask the source dialect, 3 answer from the index and say so.
RECORD_FIELDS = [f[0] for f in site_spec.SCREENS["docs"]["record"]["fields"]]


# Operation 10 (claim), exactly 5 bytes: `0a signed source bytes witness`, each the index of its value in the hubClaim
# word's table (app/tools/specs/hubClaim.json, HK-114). The answer is one byte, the index of the outcome: 0 holds,
# 1 derived, 2 listed, 3 refused. The kernel asks the word itself (HolospaceHubClaim::hubClaimJudge); this reference
# reads the same table, so the vectors below are the table's, not a copy of the kernel's code.
CLAIM = json.loads((pathlib.Path(__file__).resolve().parent / "specs" / "hubClaim.json").read_text(encoding="utf-8"))
CLAIM_FIELDS = [f["name"] for f in CLAIM["fields"]]


def ref_claim(values):
    named = {f["name"]: f["values"][v] for f, v in zip(CLAIM["fields"], values)}
    for rule in CLAIM["rules"]:
        if all(named[w["field"]] == w["value"] for w in rule["when"]):
            return CLAIM["outcomes"].index(rule["then"])
    return CLAIM["outcomes"].index(CLAIM["otherwise"])


def claim_rule(values):
    """The index of the first rule of the hubClaim table that holds, or len(rules) for its otherwise."""
    named = {f["name"]: f["values"][v] for f, v in zip(CLAIM["fields"], values)}
    for i, rule in enumerate(CLAIM["rules"]):
        if all(named[w["field"]] == w["value"] for w in rule["when"]):
            return i
    return len(CLAIM["rules"])


# One request for each rule of the table and its otherwise: the acceptance vectors are one nested list in the
# kernel, and its nesting is bounded by what the linker reads. Every request the word can be asked is put to the
# built kernel by tests/sources/claim.mjs.
CLAIM_VECTORS = []
for combo in itertools.product(*(range(len(f["values"])) for f in CLAIM["fields"])):
    if claim_rule(list(combo)) not in [claim_rule(list(v[1:])) for v in CLAIM_VECTORS]:
        CLAIM_VECTORS.append(bytes([10, *combo]))


def ref_complete(fields, passthrough):
    if all(f == 1 for f in fields):
        return 1
    return 2 if passthrough == 1 else 3


# Operation 4 (verdict), exactly 5 bytes: `04 r0 r1 r2 r3`, one byte per source
# a page checked: 0 unreachable, 20 delivered (accept said the bytes match),
# 21 quarantined (they do not). The answer is one byte: 1 verified, 2 mismatch,
# 3 unreachable, 0 invalid.
def ref_verdict(results):
    if any(r not in (0, 20, 21) for r in results):
        return 0
    if 21 in results:
        return 2
    if 20 in results:
        return 1
    return 3


# ------------------------------------------------------------------ vectors
COMMIT = b"607a30d783dfa663caf39e06633721c8d4cfcd7e"
GOOD = (1, 1, 1, 0)
NONE = (0, 0, 0, 0)


def resolve(runner=0, repo=0, kind=0, ref=1, ln=0, entry=2, pin=0,
            src=(GOOD, NONE, NONE, NONE), rev=b"", commit=COMMIT, addressed=None):
    b = bytearray(105)
    b[0:8] = bytes([1, runner, repo, kind, ref, ln, entry, pin])
    for i, s in enumerate(src):
        b[8 + 4 * i:12 + 4 * i] = bytes(s)
    b[24:24 + len(rev)] = rev
    b[64:104] = commit
    # A file the record addresses, which is every file with an address of any
    # kind. Unless a vector says otherwise, so the existing vectors keep
    # meaning what they meant: an LFS file was addressed before this field.
    b[104] = (1 if entry == 2 else 0) if addressed is None else addressed
    return bytes(b)


D1 = bytes.fromhex("248dfc3911869ec493c76e65bf2fcf7f615828b0254c12b473182f0f81d3a707")
D2 = bytes.fromhex("248dfc3911869ec493c76e65bf2fcf7f615828b0254c12b473182f0f81d3a706")


def accept(e, o, es, os_):
    return bytes([2]) + e + o + es.to_bytes(8, "big") + os_.to_bytes(8, "big")


def pull(minted=1, axis=1, address=D1, observed=D1, named=1, name=D2, observed_name=D2, es=7, os_=7, tensors=1):
    return (bytes([9, minted, axis]) + address + observed + bytes([named]) + name + observed_name
            + es.to_bytes(8, "big") + os_.to_bytes(8, "big") + bytes([tensors]))


VECTORS = [
    # Identity (operation 9): served on its BLAKE3 address; refused when the
    # bytes differ from it, whatever Hugging Face's name says; refused off
    # the BLAKE3 axis, at the wrong size, or with a tensor that does not
    # match; minted from bytes Hugging Face's SHA-256 vouches for when the
    # file has no BLAKE3 address yet, and refused when it does not vouch.
    pull(),
    pull(observed=D2),
    pull(axis=0),
    pull(os_=8),
    pull(tensors=0),
    pull(minted=0),
    pull(minted=0, observed_name=D1),
    pull(minted=0, named=0),
    pull(minted=0, tensors=0),
    resolve(entry=1),
    resolve(entry=2),
    resolve(runner=1, src=((1, 1, 0, 0), NONE, NONE, NONE)),
    resolve(runner=1, entry=1, src=((1, 1, 0, 0), NONE, NONE, NONE)),
    resolve(entry=1, src=((1, 1, 0, 0), NONE, NONE, NONE)),
    # The two facts pulled apart. A small file a second witness addressed is
    # now servable by a local runner from a source nobody vetted, which it was
    # not while eligibility read `entry`; and a large file the record does not
    # address is not, which `entry` alone could never have refused.
    resolve(runner=1, entry=1, addressed=1, src=((1, 1, 0, 0), NONE, NONE, NONE)),
    resolve(runner=1, entry=2, addressed=0, src=((1, 1, 0, 0), NONE, NONE, NONE)),
    resolve(entry=1, addressed=1, src=((1, 1, 0, 0), NONE, NONE, NONE)),
    resolve(src=((1, 1, 0, 0), GOOD, NONE, NONE)),
    resolve(src=((1, 1, 1, 1), (1, 0, 1, 0), NONE, NONE)),
    resolve(src=((1, 0, 1, 0), NONE, GOOD, NONE)),
    resolve(repo=1),
    resolve(repo=2),
    resolve(repo=3),
    resolve(repo=4),
    resolve(ref=0),
    resolve(kind=1, ref=0, ln=7, rev=COMMIT[:7]),
    resolve(kind=1, ref=0, ln=6, rev=COMMIT[:6]),
    resolve(kind=1, ref=0, ln=40, rev=COMMIT[:39] + b"f"),
    resolve(kind=1, ref=0, ln=40, rev=COMMIT),
    resolve(entry=0),
    resolve(pin=2, src=(GOOD, GOOD, NONE, NONE)),
    resolve(pin=2),
    resolve(pin=5),
    resolve(pin=1, src=((1, 1, 1, 1), GOOD, NONE, NONE)),
    resolve(src=(NONE, NONE, NONE, NONE)),
    resolve(src=((1, 1, 0, 0), NONE, NONE, NONE)),
    resolve(repo=9),
    resolve(entry=3),
    accept(D1, D1, 548105171, 548105171),
    accept(D1, D2, 548105171, 548105171),
    accept(D1, D1, 548105171, 548105170),
    resolve()[:103],
    resolve()[:104],  # the length a resolve request was before `addressed`
    resolve() + b"\x00",
    b"",
    bytes([3]) + resolve()[1:],
    bytes([1]) + accept(D1, D1, 1, 1)[1:],
    bytes(256),
    bytes([4, 20, 20, 20, 0]),
    bytes([4, 20, 0, 0, 0]),
    bytes([4, 20, 21, 20, 0]),
    bytes([4, 0, 0, 0, 21]),
    bytes([4, 0, 0, 0, 0]),
    bytes([4, 20, 7, 0, 0]),
    bytes([4, 20, 20, 20]),
    bytes([5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0]),
    bytes([5, 1, 1, 1, 1, 1, 1, 1, 1, 2, 1]),
    bytes([5, 1, 1, 1, 1, 1, 1, 1, 1, 2, 0]),
    bytes([5, 1, 1, 1, 1, 1, 1, 0, 1, 1, 0]),
    bytes([5, 1, 1, 1, 1, 1, 0, 1, 1, 2, 1]),
    bytes([5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    bytes([5, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]),
    bytes([5, 2, 1, 1, 1, 1, 1, 1, 1, 1, 0]),
    bytes([6] + [1] * 10 + [1]),
    bytes([6] + [1] * 10 + [0]),
    bytes([6] + [1] * 9 + [0] + [1]),
    bytes([6] + [1] * 9 + [0] + [0]),
    bytes([6, 0] + [1] * 9 + [1]),
    bytes([6] + [0] * 10 + [0]),
    bytes([6] + [1] * 10),
    bytes([7, 1, 1, 1]),
    bytes([7, 1, 1, 0]),
    bytes([7, 1, 0, 0]),
    bytes([7, 0, 1, 0]),
    bytes([7, 0, 0, 0]),
    bytes([7, 1, 0, 1]),
    bytes([7, 1, 1]),
    bytes([8, 2, 1, 0]),  # HEAD a model file: the file decision
    bytes([8, 1, 2, 0]),  # GET a dataset file: the file decision
    bytes([8, 1, 1, 3]),  # model information: the index
    bytes([8, 1, 2, 3]),  # dataset information: Hugging Face's answer
    bytes([8, 3, 3, 6]),  # paths-info on a Space: Hugging Face's answer
    bytes([8, 1, 1, 16]),  # lfs-files: owner only, refused
    bytes([8, 3, 1, 3]),  # a POST to model information: refused
    bytes([8, 0, 1, 3]),  # a method the surface does not name: refused
    bytes([8, 1, 0, 3]),  # no repository type where the row needs one: refused
    bytes([8, 1, 0, 43]),  # whoami: refused
    bytes([8, 1, 0, 200]),  # an operation no row names: refused
    bytes([8, 1, 1]),
] + CLAIM_VECTORS + [
    bytes([10, 2, 0, 0, 0]),  # a value the claim word does not name: refused as malformed
    bytes([10, 0, 0, 0]),
]
assert len(set(VECTORS)) == len(VECTORS), "requests must be unique"
assert max(len(v) for v in VECTORS) == 256, "one request is exactly guestAllocationMaximum bytes"
VECTORS += [r for r, _ in gen_site.site_vectors()]
assert len(set(VECTORS)) == len(VECTORS), "requests must be unique"
EXPECTED = [ref_dispatch(v) for v in VECTORS]
assert all(ref_dispatch(r) == e for r, e in gen_site.site_vectors())
RESPONSE_MAXIMUM = 1 << (gen_site.largest_screen() - 1).bit_length()


# -------------------------------------------------------------- model text
AX = ["Quot.sound", "propext"]
T = "Foundation.View.Text.V1.Model::"
HEAD = (
    "\\useglossary{lexlean.std.bool@1.2.0}\n"
    "\\useglossary{lexlean.std.nat@1.2.0}\n"
    "\\useglossary{prism.arch@1.0.0}\n"
)


def hx(b):
    return "0x" + b.hex()


def pf(name):
    return "(project facts %s)" % name


def chain(cases, default):
    out = default
    for cond, value in reversed(cases):
        out = "(if %s then %s else %s)" % (cond, value, out)
    return out


def nest(op, xs):
    out = xs[-1]
    for x in reversed(xs[:-1]):
        out = "(%s %s %s)" % (x, op, out)
    return out


def parameters(params):
    # `lexlean fmt` puts one parameter per line when the list passes 100 columns.
    line = "  parameters: [%s]," % params
    if len(line) <= 100:
        return line
    return "  parameters: [\n%s\n  ]," % ",\n".join("    " + p.strip() for p in params.split(","))


def defn(name, params, result, body, axioms=None, rec=None):
    s = "definition{\n  name: %s,\n%s\n  result: %s,\n  body: %s" % (
        name, parameters(params), result, body)
    if axioms:
        s += ",\n  axioms: [%s]" % ", ".join(axioms)
    if rec:
        s += ",\n  recursive_argument: %s" % rec
    return s + "\n}\n"


def structure(name, fields):
    rows = ",\n".join("    {name: %s, type: %s}" % f for f in fields)
    return "structure{\n  name: %s,\n  type_parameters: [],\n  parameters: [],\n  fields: [\n%s\n  ]\n}\n" % (name, rows)


IDENTITY_ANSWERS = [("identityServe", 40), ("identityMint", 41), ("identityRefuse", 42)]
IDENTITY_DECISION = (
    "(if ((project pull minted) =? 1) then (if ((pullBlake3Holds pull) && ((pullSizeHolds pull) && "
    "((project pull tensorsHold) =? 1))) then (identityServe) else (identityRefuse)) else "
    "(if ((pullNameHolds pull) && ((pullSizeHolds pull) && ((project pull tensorsHold) =? 1))) "
    "then (identityMint) else (identityRefuse)))")


def kernel_module():
    k = []
    for n, v in ANSWERS:
        k.append("definition{name: %s, parameters: [], result: Nat, body: %d}\n" % (n, v))
    k.append(structure("Facts", [(f, "Nat") for f in FIELDS]))
    k.append(structure("Digest", [("w%d" % i, "Nat") for i in range(4)]))
    k.append(structure("Check", [("expected", "Digest"), ("observed", "Digest"),
                                 ("expectedSize", "Nat"), ("observedSize", "Nat")]))
    k.append(defn("eligible", "runner : Nat, holds : Nat, vetted : Nat, failed : Nat, addressed : Nat", "Bool",
                  "(((holds =? 1) && (failed =? 0)) && ((vetted =? 1) || ((runner =? 1) && (addressed =? 1))))"))
    for i in range(4):
        k.append(defn("eligible%d" % i, "facts : Facts", "Bool", "(eligible %s %s %s %s %s)" % (
            pf("runner"), pf("holds%d" % i), pf("vetted%d" % i), pf("failed%d" % i), pf("addressed"))))
    for i in range(4):
        k.append(defn("usable%d" % i, "facts : Facts", "Bool",
                      "((eligible%d facts) && (%s =? 1))" % (i, pf("healthy%d" % i))))
    k.append(defn("selectFree", "facts : Facts", "Nat", chain(
        [("(usable%d facts)" % i, str(i)) for i in range(4)]
        + [("(eligible%d facts)" % i, str(i)) for i in range(4)], "4")))
    k.append(defn("selectPinned", "facts : Facts", "Nat", chain(
        [("(%s =? %d)" % (pf("pin"), i + 1), "(if (eligible%d facts) then %d else 4)" % (i, i))
         for i in range(4)], "4")))
    k.append(defn("select", "facts : Facts", "Nat",
                  "(if (%s =? 0) then (selectFree facts) else (selectPinned facts))" % pf("pin")))
    # Every condition below is a flat Boolean formula over the facts: Lean's
    # `linear_arithmetic` splits an `if` in the goal but not an `if` buried in
    # another `if`'s condition, so no decision tests the result of `select`.
    k.append(defn("pinnedHolds", "facts : Facts", "Bool", nest("||", [
        "((%s =? %d) && (%s =? 1))" % (pf("pin"), i + 1, pf("holds%d" % i)) for i in range(4)])))
    # Every `if` condition is positive: `omega` loses a negated fact that an
    # `if` condition introduces, so the happy path nests in the `then` branches.
    # `answer` tests `select` as a whole: a proof about the answer leaves it
    # folded, and `omega` reads it as one number, so no proof has to carry both
    # decision chains at once (Lean's `split` runs out of `simp` steps if it does).
    found = "(if ((select facts) =? 4) then (answerNoSource) else (if (%s =? 1) then (answerServe) else (answerRedirect)))" % pf("runner")
    sourced = chain([
        ("(4 <? %s)" % pf("pin"), "(answerUnknownSource)"),
        ("(%s =? 0)" % pf("pin"), found),
        ("(pinnedHolds facts)", found),
    ], "(answerSourceLacksFile)")
    exists = chain([
        ("(%s =? 0)" % pf("entry"), "(answerEntryNotFound)"),
        ("((%s =? 1) || (%s =? 2))" % (pf("entry"), pf("entry")), sourced),
    ], "(answerInvalid)")
    resolved = "(if (%s =? 1) then %s else (answerRevisionNotFound))" % (pf("revision"), exists)
    k.append(defn("answer", "facts : Facts", "Nat", chain([
        ("((%s =? 1) || (%s =? 2))" % (pf("repo"), pf("repo")), "(answerRepoNotFound)"),
        ("(%s =? 3)" % pf("repo"), "(answerGatedRepo)"),
        ("(%s =? 4)" % pf("repo"), "(answerDisabledRepo)"),
        ("(%s =? 0)" % pf("repo"), resolved),
    ], "(answerInvalid)")))
    # Delivering means the answer is a redirect or a serve, by definition, so
    # `plan` names a source and an ETag exactly when the answer delivers.
    k.append(defn("delivers", "facts : Facts", "Bool",
                  "(((answer facts) =? (answerRedirect)) || ((answer facts) =? (answerServe)))"))
    k.append(defn("etagKind", "facts : Facts", "Nat", "(if (%s =? 1) then 1 else 2)" % pf("entry")))
    k.append(defn("revisionDecision", "kind : Nat, refFound : Nat, length : Nat, matched : Nat", "Nat",
                  "(if (kind =? 0) then (if (refFound =? 1) then 1 else 0) else (if (kind =? 1) then "
                  "(if (length <? 7) then 0 else (if (40 <? length) then 0 else (if (matched =? 1) then 1 else 0))) else 0))"))
    k.append(defn("sameDigest", "left : Digest, right : Digest", "Bool", nest("&&", [
        "((project left w%d) =? (project right w%d))" % (i, i) for i in range(4)])))
    k.append(defn("SameDigest", "left : Digest, right : Digest", "Prop", nest("/\\", [
        "((project left w%d) = (project right w%d))" % (i, i) for i in range(4)])))
    k.append(defn("accepts", "check : Check", "Bool",
                  "((sameDigest (project check expected) (project check observed)) && "
                  "((project check expectedSize) =? (project check observedSize)))"))
    k.append(defn("Accepts", "check : Check", "Prop",
                  "((SameDigest (project check expected) (project check observed)) /\\ "
                  "((project check expectedSize) = (project check observedSize)))"))
    # Identity: whether the bytes of one pulled file may be used. A file with
    # a BLAKE3 address is held to it alone; a file with none is minted only
    # from bytes that match the SHA-256 Hugging Face names it by. Hugging
    # Face's name vouches once, for the first mint (HK-45 to HK-49).
    for n, v in IDENTITY_ANSWERS:
        k.append("definition{name: %s, parameters: [], result: Nat, body: %d}\n" % (n, v))
    k.append(structure("Pull", [("minted", "Nat"), ("axis", "Nat"), ("address", "Digest"),
                                ("observed", "Digest"), ("named", "Nat"), ("name", "Digest"),
                                ("observedName", "Digest"), ("expectedSize", "Nat"),
                                ("observedSize", "Nat"), ("tensorsHold", "Nat")]))
    k.append(defn("pullSizeHolds", "pull : Pull", "Bool",
                  "((project pull expectedSize) =? (project pull observedSize))"))
    k.append(defn("pullBlake3Holds", "pull : Pull", "Bool",
                  "(((project pull axis) =? 1) && (sameDigest (project pull observed) (project pull address)))"))
    k.append(defn("pullNameHolds", "pull : Pull", "Bool",
                  "(((project pull named) =? 1) && (sameDigest (project pull observedName) (project pull name)))"))
    k.append(defn("identityDecision", "pull : Pull", "Nat", IDENTITY_DECISION))
    k.append(defn("byteNat", "value : Bytes, offset : Nat", "Nat",
                  "(match (Foundation.Bytes::byteAt value offset)\n    | Option.none => 255\n"
                  "    | Option.some byte => (prim to_nat byte : Nat))", AX))
    k.append(defn("natFrom", "value : Bytes, offset : Nat, remaining : Nat, accumulated : Nat", "Nat",
                  "(match remaining\n    | Nat.zero => accumulated\n    | Nat.succ rest => "
                  "(match (Foundation.Bytes::byteAt value offset)\n      | Option.none => accumulated\n"
                  "      | Option.some byte => (natFrom value (offset + 1) rest "
                  "((prim multiply accumulated 256 : Nat) + (prim to_nat byte : Nat)))))", AX, "remaining"))
    k.append(defn("prefixEqual", "value : Bytes, left : Nat, right : Nat, remaining : Nat", "Nat",
                  "(match remaining\n    | Nat.zero => 1\n    | Nat.succ rest => "
                  "(if ((byteNat value left) =? (byteNat value right)) then "
                  "(prefixEqual value (left + 1) (right + 1) rest) else 0))", AX, "remaining"))
    k.append(defn("digestAt", "value : Bytes, offset : Nat", "Digest",
                  "(record Digest {%s})" % ", ".join(
                      "w%d := (natFrom value %s 8 0)" % (i, "offset" if i == 0 else "(offset + %d)" % (8 * i))
                      for i in range(4)), AX))
    k.append(defn("observePull", "value : Bytes", "Pull",
                  "(record Pull {minted := (byteNat value 1), axis := (byteNat value 2), "
                  "address := (digestAt value 3), observed := (digestAt value 35), named := (byteNat value 67), "
                  "name := (digestAt value 68), observedName := (digestAt value 100), "
                  "expectedSize := (natFrom value 132 8 0), observedSize := (natFrom value 140 8 0), "
                  "tensorsHold := (byteNat value 148)})", AX))
    k.append(defn("encodeIdentity", "code : Nat", "Bytes", chain(
        [("(code =? %d)" % v, hx(bytes([v, 4, 0]))) for _, v in IDENTITY_ANSWERS], "0x000400")))
    k.append(defn("observeCheck", "value : Bytes", "Check",
                  "(record Check {expected := (digestAt value 1), observed := (digestAt value 33), "
                  "expectedSize := (natFrom value 65 8 0), observedSize := (natFrom value 73 8 0)})", AX))
    obs = [
        "runner := (byteNat value 1)",
        "repo := (byteNat value 2)",
        "revision := (revisionDecision (byteNat value 3) (byteNat value 4) (byteNat value 5) "
        "(prefixEqual value 24 64 (byteNat value 5)))",
        "entry := (byteNat value 6)",
        "addressed := (byteNat value 104)",
        "pin := (byteNat value 7)",
    ]
    o = 8
    for i in range(4):
        for f in SOURCE_FIELDS:
            obs.append("%s%d := (byteNat value %d)" % (f, i, o))
            o += 1
    k.append(defn("observeFacts", "value : Bytes", "Facts", "(record Facts {%s})" % ", ".join(obs), AX))
    k.append(defn("encodeAnswer", "code : Nat", "Bytes", chain(
        [("(code =? (%s))" % n, hx(bytes([v]))) for n, v in ANSWERS[1:]], "0x00")))
    k.append(defn("encodeSlot", "index : Nat", "Bytes", chain(
        [("(index =? %d)" % i, hx(bytes([i]))) for i in range(4)], "0x04")))
    k.append(defn("encodeEtag", "kind : Nat", "Bytes", chain(
        [("(kind =? 1)", "0x01"), ("(kind =? 2)", "0x02")], "0x00")))
    # The verdict a page shows after checking up to four sources. Every
    # condition is a positive formula over the four results (see `answer`).
    rs = ["r0", "r1", "r2", "r3"]
    params = "r0 : Nat, r1 : Nat, r2 : Nat, r3 : Nat"
    k.append(defn("resultValid", "r : Nat", "Bool", "(((r =? 0) || (r =? 20)) || (r =? 21))"))
    k.append(defn("verdict", params, "Nat", chain([
        (nest("&&", ["(resultValid %s)" % r for r in rs]), chain([
            (nest("||", ["(%s =? 21)" % r for r in rs]), "2"),
            (nest("||", ["(%s =? 20)" % r for r in rs]), "1"),
        ], "3")),
    ], "0")))
    # The label a page shows for a model's signature. The checks are facts the
    # page measured; the kernel decides what they add up to.
    tparams = ", ".join("%s : Nat" % n for n in TRUST_NAMES)
    k.append(defn("trustChecks", tparams, "Bool", nest("&&", ["(%s =? 1)" % n for n in TRUST_NAMES[:8]])))
    k.append(defn("trust", tparams, "Nat", chain([
        ("(present =? 0)", "0"),
        ("(trustChecks %s)" % " ".join(TRUST_NAMES), chain([
            ("((kind =? 2) && (owner =? 1))", "2"),
            ("(kind =? 1)", "1"),
        ], "3")),
    ], "3")))
    # Whether an answer may be built from the record the index holds. Every
    # field is a fact the runner measured about its own record; the kernel
    # decides, so the page and the edge cannot differ about what counts as
    # complete.
    cparams = ", ".join("%s : Nat" % f for f in RECORD_FIELDS) + ", passthrough : Nat"
    k.append(defn("recordHolds", ", ".join("%s : Nat" % f for f in RECORD_FIELDS), "Bool",
                  nest("&&", ["(%s =? 1)" % f for f in RECORD_FIELDS])))
    k.append(defn("complete", cparams, "Nat", chain([
        ("(recordHolds %s)" % " ".join(RECORD_FIELDS), "1"),
        ("(passthrough =? 1)", "2"),
    ], "3")))
    # Two witnesses and one file. The runner measures who named an address and
    # whether the two are the same; the kernel decides whether the address may
    # be used, and says when only one witness named it.
    k.append(defn("concur", "ours : Nat, theirs : Nat, same : Nat", "Nat", chain([
        ("((ours =? 1) && (theirs =? 1))", chain([("(same =? 1)", "1")], "3")),
        ("((ours =? 1) || (theirs =? 1))", "2"),
    ], "0")))
    # How the hub answers a request, from the surface table alone: refused
    # unless it is a read Hugging Face answers a client with no token, and
    # then the row's answer. Built in that shape so each proof needs only one
    # table: HK-32 follows from `route` itself, and HK-31 only from the
    # answers never being a refusal. Nested `if`s by operation, kind and
    # method, never a chain over conjunctions: each `&&` in a condition
    # compiles to join points, and 92 of them made the kernel too large to
    # export (measured: PrismPM refused it, TooLarge).
    k.append(read_answer())
    k.append(defn("route", "method : Nat, kind : Nat, op : Nat", "Nat",
                  "(if ((readAnswer method kind op) =? 0) then %d else (if ((readAnswer method kind op) <? %d) "
                  "then (readAnswer method kind op) else 3))" % (OWNER, OWNER)))
    k.append(defn("encodeRoute", "code : Nat", "Bytes", chain(
        [("(code =? %d)" % i, hx(bytes([i]))) for i in range(1, len(site_spec.DISPOSITIONS))], "0x00")))
    k.append(defn("encodeClaim", "code : Nat", "Bytes", chain(
        [("(code =? %d)" % i, hx(bytes([i]))) for i in (1, 2, 3)], "0x00")))
    # The claim's request: opcode 10 and four small fields, judged by the claim module. Its own definition keeps the
    # dispatch's nesting within what the linker reads.
    k.append(defn("claimShaped", "value : Bytes", "Bool",
                  "(((Foundation.Bytes::byteLength value) =? 5) && (((byteNat value 0) =? 10) && "
                  "(((byteNat value 1) <? 2) && (((byteNat value 2) <? 2) && (((byteNat value 3) <? 3) && ((byteNat value 4) <? 3))))))", AX))
    k.append(defn("claimAnswer", "value : Bytes", "Bytes",
                  "(encodeClaim (HolospaceHubClaim::hubClaimJudge (record HolospaceHubClaim::HubClaimRequest "
                  "{signed := (byteNat value 1), source := (byteNat value 2), bytes := (byteNat value 3), witness := (byteNat value 4)})))", AX))
    k.append(defn("encodeVerdict", "code : Nat", "Bytes", chain(
        [("(code =? %d)" % i, hx(bytes([i]))) for i in (1, 2, 3)], "0x00")))
    # A source and an ETag are named only when the file is delivered, so every
    # refusal is the answer byte followed by `04 00`, whatever the sources hold.
    k.append(defn("plan", "facts : Facts", "Bytes",
                  "(if (delivers facts) then (prim append (encodeAnswer (answer facts)) "
                  "(prim append (encodeSlot (select facts)) (encodeEtag (etagKind facts)) : Bytes) : Bytes) "
                  "else (prim append (encodeAnswer (answer facts)) 0x0400 : Bytes))"))
    # The later opcodes are their own definition: one chain of every opcode nests deeper than the linker reads.
    k.append(defn("dispatchLate", "value : Bytes", "Bytes",
                  "(if (((Foundation.Bytes::byteLength value) =? 4) && ((byteNat value 0) =? 8)) then "
                  "(encodeRoute (route (byteNat value 1) (byteNat value 2) (byteNat value 3))) "
                  "else (if (((Foundation.Bytes::byteLength value) =? 149) && ((byteNat value 0) =? 9)) then "
                  "(encodeIdentity (identityDecision (observePull value))) "
                  "else (if (claimShaped value) then (claimAnswer value) "
                  "else 0x000400)))", AX))
    k.append(defn("dispatch", "value : Bytes", "Bytes",
                  "(if (((Foundation.Bytes::byteLength value) =? 105) && ((byteNat value 0) =? 1)) then "
                  "(plan (observeFacts value)) else (if (((Foundation.Bytes::byteLength value) =? 81) && "
                  "((byteNat value 0) =? 2)) then (if (accepts (observeCheck value)) then 0x140400 else 0x150400) "
                  "else (if (((Foundation.Bytes::byteLength value) =? 2) && ((byteNat value 0) =? 3)) then "
                  "(Site::screen (byteNat value 1)) else (if (((Foundation.Bytes::byteLength value) =? 5) && "
                  "((byteNat value 0) =? 4)) then (encodeVerdict (verdict (byteNat value 1) (byteNat value 2) "
                  "(byteNat value 3) (byteNat value 4))) else (if (((Foundation.Bytes::byteLength value) =? 11) && "
                  "((byteNat value 0) =? 5)) then (encodeVerdict (trust %s)) else "
                  "(if (((Foundation.Bytes::byteLength value) =? 12) && ((byteNat value 0) =? 6)) then "
                  "(encodeVerdict (complete %s)) else "
                  "(if (((Foundation.Bytes::byteLength value) =? 4) && ((byteNat value 0) =? 7)) then "
                  "(encodeVerdict (concur (byteNat value 1) (byteNat value 2) (byteNat value 3))) "
                  "else (dispatchLate value))))))))"
                  % (" ".join("(byteNat value %d)" % i for i in range(1, 11)),
                     " ".join("(byteNat value %d)" % i for i in range(1, 12))), AX))
    vec = "(nil %sAcceptanceVector)" % T
    for r, e in reversed(list(zip(VECTORS, EXPECTED))):
        vec = "(cons (record %sAcceptanceVector {request := %s, response := %s}) %s)" % (T, hx(r), hx(e), vec)
    app = (
        '(record %sTextApplication {profile := "prismpm/text-application/1", name := "Hub kernel", '
        'cargoName := "hologram-hub-kernel", cargoVersion := "0.1.0", '
        'cargoDescription := "Decides how a model hub answers one file request and whether received bytes may be delivered.", '
        'cargoRepository := "https://github.com/Hologram-Technologies/hub", '
        'cargoHomepage := "https://github.com/Hologram-Technologies/hub", '
        'libraryRoots := (cons "%s.Kernel.dispatch" (nil String)), acceptanceVectors := %s, '
        'entryRoot := "%s.Kernel.dispatch", coreContract := "hologram:guest/core-wasm@1", '
        'requestMaximum := (149 : UInt32), responseMaximum := (%d : UInt32), guestAllocationMaximum := (256 : UInt32), '
        'capabilitiesEmpty := true, fatArchive := true, primaryLayer := (0 : UInt8), viewLayer := (1 : UInt8), '
        'view := (record %sTextView {title := "Hub kernel", heading := "Hub kernel", inputLabel := "Request facts", '
        'submitLabel := "Decide", outputLabel := "Plan", inputError := "Invalid request", '
        'responseError := "Invalid response"})})' % (T, PREFIX, vec, PREFIX, RESPONSE_MAXIMUM, T))
    k.append(defn("application", "", "%sTextApplication" % T, app))
    return ("\\begin{lexlean}{Kernel}\n" + HEAD
            + "\\importmodule{Foundation.Bytes}\n\\importmodule{Foundation.View.Text.V1.Model}\n"
            + "\\importmodule{Site}\n\\importmodule{HolospaceHubClaim}\n"
            + "\\title{Text application model}\n\\begin{semanticmodule}\n"
            + "\n".join(k) + "\\end{semanticmodule}\n\\end{lexlean}\n")


# ------------------------------------------------------------------ proofs
def q(n):
    return "Kernel::" + n


def kf(n):
    return "(project facts %s)" % n


ANSWER_NAMES = [q(n) for n, _ in ANSWERS]
SELECT_DEFS = ([q("eligible%d" % i) for i in range(4)] + [q("eligible")]
               + [q("usable%d" % i) for i in range(4)]
               + [q("select"), q("selectFree"), q("selectPinned")])
ELIGIBLE_DEFS = [q("eligible%d" % i) for i in range(4)] + [q("eligible")]
# `select` and `pinnedHolds` stay folded in proofs about the answer.
ANSWER_DEFS = ANSWER_NAMES + [q("answer")]
DELIVERS_DEFS = ANSWER_DEFS + [q("delivers")]
ANSWER_DELIVERS = "(((Kernel::answer facts) =? (Kernel::answerRedirect)) || ((Kernel::answer facts) =? (Kernel::answerServe)))"
FACTS = "facts : Kernel::Facts"

# (module, breaks, holds, parameters, arguments, the condition no input may
# meet, definitions). One module per theorem, so a proof Lean rejects is named
# by its module, and no theorem unfolds more than its claim is about.
INVARIANTS = [
    # Missing and private repositories get the same answer and never deliver,
    # so `plan` answers both with the same three bytes.
    ("Privacy", "breaksPrivacy", "privacyHolds", FACTS, "facts",
     "(((%s =? 1) || (%s =? 2)) && ((not ((Kernel::answer facts) =? (Kernel::answerRepoNotFound))) || "
     "(Kernel::delivers facts)))" % (kf("repo"), kf("repo")), DELIVERS_DEFS),
    ("Delivery", "breaksDelivery", "deliveryHolds", FACTS, "facts",
     # Stated over the answer itself, which `delivers` is by definition.
     "(%s && (not (((%s =? 0) && (%s =? 1)) && ((%s =? 1) || (%s =? 2)))))"
     % (ANSWER_DELIVERS, kf("repo"), kf("revision"), kf("entry"), kf("entry")), ANSWER_DEFS),
    ("Runner", "breaksRunner", "runnerHolds", FACTS, "facts",
     "(((not (%s =? 1)) && ((Kernel::answer facts) =? (Kernel::answerServe))) || "
     "((%s =? 1) && ((Kernel::answer facts) =? (Kernel::answerRedirect))))" % (kf("runner"), kf("runner")),
     ANSWER_DEFS),
    ("Vetted", "breaksVetted", "vettedHolds", FACTS, "facts",
     "((not (%s =? 1)) && %s)" % (kf("runner"), nest("||", [
         "(((Kernel::select facts) =? %d) && (not (%s =? 1)))" % (i, kf("vetted%d" % i)) for i in range(4)])),
     SELECT_DEFS),
    # A source nobody vetted is chosen only for a file the record addresses, so
    # bytes from an untrusted source are always checkable before they are
    # served.
    ("Addressed", "breaksAddressed", "addressedHolds", FACTS, "facts", nest("||", [
        "(((Kernel::select facts) =? %d) && ((not (%s =? 1)) && (not (%s =? 1))))"
        % (i, kf("vetted%d" % i), kf("addressed")) for i in range(4)]), SELECT_DEFS),
    # And the other side of the same separation: a file whose address is known
    # may be served from a source nobody vetted, even where the source dialect
    # published no address of its own. This was false for every small file while
    # eligibility read `entry`, however well a second witness addressed it.
    ("Servable", "breaksServable", "servableHolds", FACTS, "facts", nest("||", [
        "((((%s =? 1) && (%s =? 1)) && ((%s =? 1) && (%s =? 0))) && (not (Kernel::eligible%d facts)))"
        % (kf("runner"), kf("addressed"), kf("holds%d" % i), kf("failed%d" % i), i)
        for i in range(4)]), ELIGIBLE_DEFS),
    # A delivered file always has a source ...
    ("Sourced", "breaksSourced", "sourcedHolds", FACTS, "facts",
     "((Kernel::delivers facts) && ((Kernel::select facts) =? 4))", DELIVERS_DEFS),
    # ... and the chosen source holds it and has not failed verification for it.
    ("Sound", "breaksSound", "soundHolds", FACTS, "facts", nest("||", [
        "(((Kernel::select facts) =? %d) && (not ((%s =? 1) && (%s =? 0))))" % (i, kf("holds%d" % i), kf("failed%d" % i))
        for i in range(4)]), SELECT_DEFS),
    ("Pin", "breaksPin", "pinHolds", FACTS, "facts",
     "(((0 <? %s) && ((Kernel::select facts) <? 4)) && (not (((Kernel::select facts) + 1) =? %s)))"
     % (kf("pin"), kf("pin")), SELECT_DEFS),
    ("Healthy", "breaksHealthy", "healthyHolds", FACTS, "facts",
     "(((%s =? 0) && %s) && %s)" % (
         kf("pin"),
         nest("||", ["(Kernel::usable%d facts)" % i for i in range(4)]),
         nest("||", ["((Kernel::select facts) =? 4)"] + [
             "(((Kernel::select facts) =? %d) && (not (%s =? 1)))" % (i, kf("healthy%d" % i)) for i in range(4)])),
     SELECT_DEFS),
    ("Etag", "breaksEtag", "etagHolds", FACTS, "facts",
     "((Kernel::delivers facts) && (not (((%s =? 1) && ((Kernel::etagKind facts) =? 1)) || "
     "((%s =? 2) && ((Kernel::etagKind facts) =? 2)))))" % (kf("entry"), kf("entry")),
     DELIVERS_DEFS + [q("etagKind")]),
    ("Revision", "breaksRevision", "revisionHolds", "kind : Nat, refFound : Nat, length : Nat, matched : Nat",
     "kind refFound length matched",
     "((((kind =? 1) && ((length <? 7) || (40 <? length))) || ((kind =? 1) && (not (matched =? 1)))) && "
     "((Kernel::revisionDecision kind refFound length matched) =? 1))", [q("revisionDecision")]),
    # Verified needs at least one source that delivered and none that sent other
    # bytes; and any source that sent other bytes makes the verdict a mismatch.
    ("Verdict", "breaksVerdict", "verdictHolds", "r0 : Nat, r1 : Nat, r2 : Nat, r3 : Nat", "r0 r1 r2 r3",
     "((((Kernel::verdict r0 r1 r2 r3) =? 1) && ((((r0 =? 21) || (r1 =? 21)) || ((r2 =? 21) || (r3 =? 21))) || "
     "(not (((r0 =? 20) || (r1 =? 20)) || ((r2 =? 20) || (r3 =? 20)))))) || "
     "((((r0 =? 21) || (r1 =? 21)) || ((r2 =? 21) || (r3 =? 21))) && "
     "(not (((Kernel::verdict r0 r1 r2 r3) =? 2) || ((Kernel::verdict r0 r1 r2 r3) =? 0)))))",
     [q("verdict"), q("resultValid")]),
    # An address with two witnesses is used only when they agree: the kernel
    # never says use it while both named one and the two differed, never says
    # use it while neither named one, and never says one witness alone while
    # both or neither did.
    ("Concur", "breaksConcur", "concurHolds", "ours : Nat, theirs : Nat, same : Nat", "ours theirs same",
     "(((((Kernel::concur ours theirs same) =? 1) && (((ours =? 1) && (theirs =? 1)) && (not (same =? 1)))) || "
     "(((Kernel::concur ours theirs same) =? 1) && (not ((ours =? 1) && (theirs =? 1))))) || "
     "((((Kernel::concur ours theirs same) =? 2) && (((ours =? 1) && (theirs =? 1)) || "
     "((not (ours =? 1)) && (not (theirs =? 1))))) || "
     "(((Kernel::concur ours theirs same) =? 0) && ((ours =? 1) || (theirs =? 1)))))",
     [q("concur")]),
    # An answer is built from the record only when the record holds every
    # field that answer names; where a field is missing the source dialect is
    # asked, and where it cannot be asked the answer says it is partial.
    ("Complete", "breaksComplete", "completeHolds",
     ", ".join("%s : Nat" % f for f in RECORD_FIELDS) + ", passthrough : Nat",
     " ".join(RECORD_FIELDS) + " passthrough",
     "((((Kernel::complete {a}) =? 1) && (not (Kernel::recordHolds {b}))) || "
     "((((Kernel::complete {a}) =? 2) && (not (passthrough =? 1))) || "
     "((((Kernel::complete {a}) =? 3) && (passthrough =? 1)) || "
     "(not ((((Kernel::complete {a}) =? 1) || ((Kernel::complete {a}) =? 2)) || "
     "((Kernel::complete {a}) =? 3))))))".format(
         a=" ".join(RECORD_FIELDS) + " passthrough", b=" ".join(RECORD_FIELDS)),
     [q("complete"), q("recordHolds")]),
    # A label of witnessed or published needs every check to pass; published
    # needs a publisher's signature from the namespace owner; a witness's
    # signature is never shown as a publisher's.
    ("Trust", "breaksTrust", "trustHolds", ", ".join("%s : Nat" % n for n in TRUST_NAMES), " ".join(TRUST_NAMES),
     "((((((Kernel::trust %s) =? 1) || ((Kernel::trust %s) =? 2)) && (not %s)) || "
     "(((Kernel::trust %s) =? 2) && (not ((kind =? 2) && (owner =? 1))))) || "
     "((kind =? 1) && ((Kernel::trust %s) =? 2)))"
     % ((" ".join(TRUST_NAMES),) * 2 + (nest("&&", ["(%s =? 1)" % n for n in TRUST_NAMES[:8]]),) + (" ".join(TRUST_NAMES),) * 2),
     [q("trust"), q("trustChecks")]),
]


def theorem(name, params, statement, form, defs, axioms):
    # The two forms order differently (lexlean `ir/semantic.rs`): `simplify`
    # compares (module, name) with no module first, so Lean's own bridges such
    # as `Bool.and_eq_true` lead; `linear_arithmetic` compares the spelled key.
    if form == "simplify":
        key = lambda d: ("::" in d, d.split("::")[0] if "::" in d else "", d.split("::")[-1])
    else:
        key = lambda d: d
    ordered = sorted(set(defs), key=key)
    # `lexlean fmt` keeps a proof on one line when it fits in 100 columns;
    # past that it opens the brace and keeps the list on one line while that
    # fits; past that again it gives each definition a line of its own.
    proof = "  proof: %s{definitions: [%s]}," % (form, ", ".join(ordered))
    if len(proof) > 100:
        inner = "    definitions: [%s]" % ", ".join(ordered)
        if len(inner) <= 100:
            proof = "  proof: %s{\n%s\n  }," % (form, inner)
        else:
            rows = ",\n".join("      " + d for d in ordered)
            proof = "  proof: %s{\n    definitions: [\n%s\n    ]\n  }," % (form, rows)
    return ("theorem{\n  name: %s,\n%s\n  statement: %s,\n%s\n"
            "  axioms: [%s]\n}\n" % (name, parameters(params), statement, proof, ", ".join(axioms)))


def proof_module(name, declarations, imports="Kernel"):
    return ("\\begin{lexlean}{Proofs.%s}\n" % name + HEAD + "\\importmodule{%s}\n" % imports
            + "\\title{Text application model}\n\\begin{semanticmodule}\n"
            + "\n".join(declarations) + "\\end{semanticmodule}\n\\end{lexlean}\n")


# The axioms Lean observes for each proof (`#print axioms`, measured): `omega`
# reaches `Classical.choice` when a split leaves an `if` over a disjunction.
# LexLean refuses a proof whose declared set differs (LLV7005).
INVARIANTS += [
    # HK-31: every read Hugging Face answers a client with no token is answered,
    # never refused.
    ("Surface", "breaksSurface", "surfaceHolds", ROUTE_PARAMS, "method kind op",
     "((not ((Kernel::readAnswer method kind op) =? 0)) && ((Kernel::route method kind op) =? %d))" % OWNER,
     # The table is not opened: route answers a read with its answer, kept
     # below a refusal, so the proof is arithmetic over one number.
     [q("route")]),
    # HK-32: anything else is refused, as Hugging Face refuses a client with no
    # token.
    ("Anonymous", "breaksAnonymous", "anonymousHolds", ROUTE_PARAMS, "method kind op",
     "(((Kernel::readAnswer method kind op) =? 0) && (not ((Kernel::route method kind op) =? %d)))" % OWNER,
     # Only route is unfolded: a request with no answer is a refusal.
     [q("route")]),
]
ROUTE_MODULES = {"Surface", "Anonymous"}

# HK-45 to HK-49: the identity of a pulled file. `identityDecision` is unfolded
# with the three facts it reads and `sameDigest`, and nothing else.
PULL = "pull : Kernel::Pull"
IDENTITY_DEFS = [q(n) for n, _ in IDENTITY_ANSWERS] + [
    q("identityDecision"), q("pullBlake3Holds"), q("pullNameHolds"), q("pullSizeHolds"), q("sameDigest")]
ID = "(Kernel::identityDecision pull)"
SERVES_OR_MINTS = "((%s =? (Kernel::identityServe)) || (%s =? (Kernel::identityMint)))" % (ID, ID)
INVARIANTS += [
    # HK-45: bytes are used only when they match the file's BLAKE3 address,
    # or, for a file with none, the SHA-256 Hugging Face names it by.
    ("IdentityVerified", "breaksIdentityVerified", "identityVerifiedHolds", PULL, "pull",
     "(%s && (not ((Kernel::pullSizeHolds pull) && (((project pull tensorsHold) =? 1) && "
     "((((project pull minted) =? 1) && (Kernel::pullBlake3Holds pull)) || "
     "((not ((project pull minted) =? 1)) && (Kernel::pullNameHolds pull)))))))" % SERVES_OR_MINTS, IDENTITY_DEFS),
    # HK-46: once a file has a BLAKE3 address, bytes that differ from it are
    # refused, whatever Hugging Face's SHA-256 says.
    ("IdentityDecides", "breaksIdentityDecides", "identityDecidesHolds", PULL, "pull",
     "((((project pull minted) =? 1) && (not (Kernel::pullBlake3Holds pull))) && "
     "(not (%s =? (Kernel::identityRefuse))))" % ID, IDENTITY_DEFS),
    # HK-47: an address is minted only for a file that has none.
    ("IdentityMintOnce", "breaksIdentityMintOnce", "identityMintOnceHolds", PULL, "pull",
     "((%s =? (Kernel::identityMint)) && ((project pull minted) =? 1))" % ID, IDENTITY_DEFS),
    # HK-48: a file with an address is served only on the BLAKE3 axis.
    ("IdentityAxis", "breaksIdentityAxis", "identityAxisHolds", PULL, "pull",
     "((%s =? (Kernel::identityServe)) && (not ((project pull axis) =? 1)))" % ID, IDENTITY_DEFS),
    # HK-49: a file is used only when every tensor it declares matched.
    ("IdentityTensors", "breaksIdentityTensors", "identityTensorsHolds", PULL, "pull",
     "(%s && (not ((project pull tensorsHold) =? 1)))" % SERVES_OR_MINTS, IDENTITY_DEFS),
]

# Proof modules written by hand rather than by this generator: the piece rule
# (app/src/Pieces.lex.tex, HK-39 to HK-42). They are entrypoints all the same,
# so the list printed below names them, and pasting it never drops them.
# The containers words (HK-79 to HK-83): rule tables in app/tools/specs/, rendered by holospace's kgen.py
# (app/tools/containers_specs.py). Each module's proofs are an entrypoint. The registry word (HK-107) is written the same way
# (app/tools/registry_specs.py), the sequence word (HK-108, app/tools/sequence_specs.py)
# and the route word (HK-112, app/tools/route_specs.py).
CONTAINERS_WORDS = ["HolospaceHubBlock", "HolospaceHubDescriptor", "HolospaceHubFile", "HolospaceHubRange", "HolospaceHubRoute", "HolospaceHubSequence", "HolospaceHubSource",
                    "HolospaceHubTag"]
# The compute words (HK-102, HK-103), written the same way (app/tools/compute_specs.py).
COMPUTE_WORDS = ["HolospaceHubLocal", "HolospaceHubOrder"]
# The count word (HK-105), written the same way (app/tools/count_specs.py).
COUNT_WORDS = ["HolospaceHubCount"]
# The index words (HK-114 on), written the same way (app/tools/claim_specs.py): how far the index takes a claim.
INDEX_WORDS = ["HolospaceHubClaim"]
HAND_WRITTEN = ["PieceCached", "PiecePersists", "PieceReused", "PieceVerified", "PublishOwner", "ClaimFirst"]

CLASSICAL = {"Complete", "Concur", "Delivery", "Etag", "Healthy", "Servable", "Sound", "Trust",
             "IdentityVerified", "IdentityDecides"}


def proof_modules():
    modules = {}
    for module, breaks, holds, params, args, body, defs in INVARIANTS:
        axioms = ["Classical.choice"] + AX if module in CLASSICAL else AX
        modules[module] = proof_module(module, [
            defn(breaks, params, "Bool", body),
            theorem(holds, params, "((%s %s) = false)" % (breaks, args), "linear_arithmetic",
                    defs + [breaks], axioms)])
    modules["Accepts"] = proof_module("Accepts", [theorem(
        "acceptsDecides", "check : Kernel::Check",
        "(((Kernel::accepts check) = true) <-> (Kernel::Accepts check))", "simplify",
        ["Bool.and_eq_true", "Nat.beq_eq", q("Accepts"), q("SameDigest"), q("accepts"), q("sameDigest")],
        ["propext"])])
    for module, breaks, holds, params, args, body, defs in gen_site.SITE_INVARIANTS:
        modules[module] = proof_module(module, [
            defn(breaks, params, "Bool", body),
            theorem(holds, params, "((%s %s) = false)" % (breaks, args), "linear_arithmetic",
                    defs + [breaks], AX)], imports="Site")
    return modules


def main():
    with open(os.path.join(SRC, "Site.lex.tex"), "w", newline="\n") as f:
        f.write(gen_site.site_module(HEAD))
    with open(os.path.join(SRC, "Kernel.lex.tex"), "w", newline="\n") as f:
        f.write(kernel_module())
    # What the apex answers a bare `curl holohub.io` with (HK-33), written from the same model as the home
    # screen so the page and the file cannot say different things.
    with open(os.path.join(HERE, "..", "..", "web", "agent.txt"), "w", newline="\n") as f:
        f.write("\n".join(site_spec.SCREENS["home"]["guide"]) + "\n")
    # The signing policy the server checks a site root against before it publishes the site (HK-57), written from
    # the same model screen 3 pins, so the server and every page hold one policy.
    with open(os.path.join(HERE, "..", "..", "deploy", "publish", "policy.json"), "w", newline="\n") as f:
        json.dump(site_spec.SCREENS["model"]["trust"]["policy"], f, indent=1, sort_keys=True)
        f.write("\n")
    stale =os.path.join(SRC, "KernelProofs.lex.tex")
    if os.path.exists(stale):
        os.remove(stale)
    os.makedirs(os.path.join(SRC, "Proofs"), exist_ok=True)
    modules = proof_modules()
    for name, text in modules.items():
        with open(os.path.join(SRC, "Proofs", name + ".lex.tex"), "w", newline="\n") as f:
            f.write(text)
    # LexLean requires the entrypoints unique and sorted (LLC0101).
    print("entrypoints = [%s]" % ", ".join(sorted(
        ['"src/Kernel.lex.tex"', '"src/Site.lex.tex"']
        + ['"src/Proofs/%s.lex.tex"' % n for n in list(modules) + HAND_WRITTEN]
        + ['"src/%sProofs.lex.tex"' % n for n in CONTAINERS_WORDS + COMPUTE_WORDS + COUNT_WORDS + INDEX_WORDS])))
    with open(os.path.join(HERE, "vectors.json"), "w", newline="\n") as f:
        json.dump([{"request": r.hex(), "response": e.hex()} for r, e in zip(VECTORS, EXPECTED)], f, indent=1)
        f.write("\n")


if __name__ == "__main__":
    main()
