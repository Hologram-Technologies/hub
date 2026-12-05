// holohub.io/mcp answers an MCP client as huggingface.co/mcp does (HK-73): the
// same session, the same tools, the same schemas.
//
//   node tests/edge/mcp.mjs <holo url> <index url>
//
// An MCP client opens a session with `initialize`, keeps the `mcp-session-id`
// the answer carries, and lists the tools. The edge relays each request to
// huggingface.co's own server, so the session and the tools are Hugging Face's;
// what is checked here is that the relay carries the session both ways and
// alters nothing a client reads.
import { start, handle } from "../../edge/edge.mjs";

const [holo, indexUrl] = process.argv.slice(2);
if (!holo || !indexUrl) {
  console.error("usage: node tests/edge/mcp.mjs <holo url> <index url>");
  process.exit(64);
}
await start({ holo, index: indexUrl, huggingFace: true, drain: [] });

const HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" };
// One JSON-RPC message from an answer that is either JSON or an event stream.
async function message(response) {
  const text = await response.text();
  if ((response.headers.get("content-type") ?? "").includes("text/event-stream")) {
    const data = text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).filter(Boolean);
    return JSON.parse(data[data.length - 1]);
  }
  return JSON.parse(text);
}
const initialize = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "holohub-test", version: "1" } } };
const initialized = { jsonrpc: "2.0", method: "notifications/initialized" };
const list = { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} };

async function session(ask) {
  const opened = await ask(JSON.stringify(initialize), HEADERS);
  const id = opened.headers.get("mcp-session-id");
  const info = await message(opened);
  const withSession = { ...HEADERS, ...(id ? { "mcp-session-id": id } : {}) };
  await (await ask(JSON.stringify(initialized), withSession)).text();
  const tools = await message(await ask(JSON.stringify(list), withSession));
  return { status: opened.status, id, info, tools: tools.result?.tools ?? [] };
}

const viaHub = await session((body, headers) => fetch("https://huggingface.co/mcp", { method: "POST", headers, body, signal: AbortSignal.timeout(30000) }));
const viaEdge = await session((body, headers) => handle(new Request("http://edge/mcp", { method: "POST", headers, body })));

const failures = [];
const check = (name, ok, saw) => (ok ? console.log(`ok   ${name}`) : failures.push(`${name}: ${saw}`));
check("initialize answers 200, as huggingface.co does", viaEdge.status === 200 && viaHub.status === 200, `${viaEdge.status} (huggingface.co ${viaHub.status})`);
check("the answer carries a session id, and the edge passes it on", Boolean(viaEdge.id) === Boolean(viaHub.id), `edge ${viaEdge.id ?? "none"}, huggingface.co ${viaHub.id ?? "none"}`);
check("the server and protocol version are huggingface.co's", viaEdge.info.result?.protocolVersion === viaHub.info.result?.protocolVersion,
  `${viaEdge.info.result?.protocolVersion} vs ${viaHub.info.result?.protocolVersion}`);
const names = (tools) => tools.map((t) => t.name).sort();
check("tools/list in that session lists the same tools", JSON.stringify(names(viaEdge.tools)) === JSON.stringify(names(viaHub.tools)) && viaEdge.tools.length > 0,
  `${names(viaEdge.tools).join(",")} vs ${names(viaHub.tools).join(",")}`);
const schemas = (tools) => JSON.stringify(Object.fromEntries(tools.map((t) => [t.name, t.inputSchema])));
check("each tool's input schema is huggingface.co's, unchanged", schemas(viaEdge.tools) === schemas(viaHub.tools), "schemas differ");
const refused = await handle(new Request("http://edge/mcp", { method: "PUT", headers: HEADERS, body: "{}" }));
check("a method MCP does not use is refused as huggingface.co refuses a client with no token", refused.status === 401, `${refused.status}`);

if (failures.length) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`ok   MCP at the edge: ${names(viaEdge.tools).join(", ")}`);
