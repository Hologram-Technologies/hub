// Every read huggingface.co answers a client with no token, holohub.io answers
// with huggingface.co's own answer, unchanged (HK-72): users, organizations,
// collections, papers, documentation and its search, kernels, buckets,
// containers, job hardware, provider mappings, agent harnesses, tasks, raw file
// reads, and the documentation and papers as Markdown and llms.txt.
//
//   node tests/edge/public-reads.mjs <holo url> <index url>
//
// Each path is asked of huggingface.co and of the edge running this revision's
// kernel. The edge must answer every one, never refuse it as a write or an
// owner's read, with the same status and the same shape: the same top-level
// keys for JSON, the same leading bytes for text. Before HK-72 each answered
// 401 (`refuse(ANONYMOUS)`), because the kernel's surface named none of them.
import { start, handle } from "../../edge/edge.mjs";

const [holo, indexUrl] = process.argv.slice(2);
if (!holo || !indexUrl) {
  console.error("usage: node tests/edge/public-reads.mjs <holo url> <index url>");
  process.exit(64);
}
const HF = "https://huggingface.co";
await start({ holo, index: indexUrl, huggingFace: true, drain: [] });

const PATHS = [
  "/api/agent-harnesses",
  "/api/users/julien-c/overview",
  "/api/users/julien-c/socials",
  "/api/users/julien-c/followers",
  "/api/users/julien-c/following",
  "/api/users/julien-c/following/orgs",
  "/api/users/julien-c/likes",
  "/api/organizations/huggingface/overview",
  "/api/organizations/huggingface/members",
  "/api/organizations/huggingface/socials",
  "/api/collections?limit=3",
  "/api/papers?limit=3",
  "/api/papers/search?q=attention&limit=3",
  "/api/papers/1706.03762",
  "/api/daily_papers?limit=3",
  "/api/arxiv/1706.03762/repos",
  "/api/docs",
  "/api/docs/search?q=download&limit=3",
  "/api/kernels?limit=3",
  "/api/jobs/hardware",
  "/api/tasks",
  "/openai-community/gpt2/raw/main/config.json",
  "/datasets/stanfordnlp/imdb/raw/main/README.md",
  "/docs/hub/llms.txt",
  "/docs/hub/models-downloading.md",
  "/papers/1706.03762.md",
];

const shape = async (r) => {
  const type = (r.headers.get("content-type") ?? "").split(";")[0];
  const body = await r.text();
  if (type.includes("json")) {
    const j = JSON.parse(body);
    const keys = (o) => (o && typeof o === "object" && !Array.isArray(o) ? Object.keys(o).sort().join(",") : "");
    return { type, shape: Array.isArray(j) ? `array:${keys(j[0])}` : `object:${keys(j)}` };
  }
  return { type, shape: body.slice(0, 40) };
};

const failures = [];
for (const path of PATHS) {
  const hf = await fetch(HF + path, { signal: AbortSignal.timeout(30000) });
  const edge = await handle(new Request(`http://edge${path}`));
  const a = { status: hf.status, ...(await shape(hf)) };
  const b = { status: edge.status, ...(await shape(edge)) };
  const same = a.status === b.status && a.type === b.type && a.shape === b.shape;
  if (same) console.log(`ok   ${path} (${b.status}, ${b.type})`);
  else failures.push(`${path}: huggingface.co ${a.status} ${a.type} ${a.shape.slice(0, 80)} | edge ${b.status} ${b.type} ${b.shape.slice(0, 80)}`);
}
if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`ok   ${PATHS.length} public reads answered as huggingface.co answers them`);
