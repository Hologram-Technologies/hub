// The catalogues the hub reads by itself, each turned into claims (HK-115). A catalogue here is three things: what it
// is (a source object), where its listing is read one page at a time, and how one page of its answer becomes claims.
// Nothing else differs between them, so a new catalogue is one more entry, and one a person adds is the same three
// things signed by its owner.
//
// Each was read keylessly on 2026-12-12 with a plain User-Agent, and only where the catalogue's robots.txt allows it:
// ModelScope's open API answers 50 models a page and reported 306,580; OpenCSG's 100 a page and 196,852; Kaggle's 50
// a page behind a cursor; NVIDIA NGC's catalogue search 861; Docker Hub's ai namespace 156; Ollama's library page
// 278; PyTorch Hub's repository 51. Civitai and Zenodo are not read: both disallow their API in robots.txt. No page
// names file hashes, so every claim here says only that a model is listed there (no path): the index shows such a
// model as listed, never as checked, until a reader or witness reads its bytes.

const named = (id) => typeof id === "string" && /^[^/\s]+\/[^/\s]+$/.test(id);

export const CATALOGUES = {
  modelscope: {
    source: { name: "ModelScope", kind: "catalogue", address: "https://www.modelscope.cn/openapi/v1/models", hash: "sha256" },
    perPage: 50,
    // The open API answers at most 3,000 models of one query (page number times page size; past it, 403
    // "QuotaLimitExceed"), a limit ModelScope sets: the hub reads its two longest orders to that limit and lists what
    // they hold, short of the total it states.
    pages: 60,
    slices: ["downloads", "last_modified"],
    page: (n, next, sort) => `https://www.modelscope.cn/openapi/v1/models?page_number=${n}&page_size=50&sort=${sort}`,
    // { success, data: { models: [{ id, last_modified, ... }], total_count } }
    read(body) {
      if (body?.success !== true || !Array.isArray(body.data?.models)) return null;
      return {
        total: Number.isSafeInteger(body.data.total_count) ? body.data.total_count : null,
        claims: body.data.models.filter((m) => named(m.id) && m.private !== true && m.gated !== true)
          .map((m) => ({ model: m.id, at: `https://www.modelscope.cn/models/${m.id}` })),
      };
    },
  },
  opencsg: {
    source: { name: "OpenCSG", kind: "catalogue", address: "https://hub.opencsg.com/api/v1/models", hash: "sha256" },
    perPage: 100,
    page: (n) => `https://hub.opencsg.com/api/v1/models?page=${n}&per=100`,
    // { msg: "OK", data: [{ path, private, ... }], total }
    read(body) {
      if (body?.msg !== "OK" || !Array.isArray(body.data)) return null;
      return {
        total: Number.isSafeInteger(body.total) ? body.total : null,
        claims: body.data.filter((m) => named(m.path) && m.private !== true)
          .map((m) => ({ model: m.path, at: `https://opencsg.com/models/${m.path}` })),
      };
    },
  },
  kaggle: {
    source: { name: "Kaggle", kind: "catalogue", address: "https://www.kaggle.com/api/v1/models/list", hash: "none" },
    perPage: 50,
    // One order reaches at most 10,000 models; five orders reach past it.
    slices: ["hotness", "downloadCount", "voteCount", "notebookCount", "createTime"],
    page: (n, next, sort) => `https://www.kaggle.com/api/v1/models/list?pageSize=50&sortBy=${sort}${next ? `&pageToken=${encodeURIComponent(next)}` : ""}`,
    // { models: [{ ref, url, isPrivate }], nextPageToken, totalResults }
    read(body) {
      if (!Array.isArray(body?.models)) return null;
      return {
        total: Number.isSafeInteger(body.totalResults) ? body.totalResults : null,
        next: typeof body.nextPageToken === "string" && body.nextPageToken ? body.nextPageToken : null,
        claims: body.models.filter((m) => named(m.ref) && m.isPrivate !== true)
          .map((m) => ({ model: m.ref, at: `https://www.kaggle.com/models/${m.ref}` })),
      };
    },
  },
  ngc: {
    source: { name: "NVIDIA NGC", kind: "catalogue", address: "https://api.ngc.nvidia.com/v2/search/catalog/resources/MODEL", hash: "none" },
    perPage: 100,
    page: (n) => `https://api.ngc.nvidia.com/v2/search/catalog/resources/MODEL?q=${encodeURIComponent(JSON.stringify({ page: n - 1, pageSize: 100 }))}`,
    // { results: [{ resources: [{ resourceType, orgName, teamName, name }] }], resultTotal, resultPageTotal }
    read(body, n) {
      if (!Array.isArray(body?.results) || !Number.isSafeInteger(body.resultPageTotal)) return null;
      const claims = [];
      for (const r of body.results.flatMap((g) => g.resources ?? [])) {
        if (r.resourceType !== "MODEL" || !/^[\w.-]+$/.test(r.orgName ?? "") || !/^[\w.-]+$/.test(r.name ?? "")) continue;
        const team = /^[\w.-]+$/.test(r.teamName ?? "") ? r.teamName : null;
        claims.push({ model: `${r.orgName}/${team ? `${team}.` : ""}${r.name}`, at: `https://catalog.ngc.nvidia.com/orgs/${r.orgName}${team ? `/teams/${team}` : ""}/models/${r.name}` });
      }
      return { total: Number.isSafeInteger(body.resultTotal) ? body.resultTotal : null, last: n >= body.resultPageTotal, claims };
    },
  },
  docker: {
    source: { name: "Docker Hub", kind: "catalogue", address: "https://hub.docker.com/v2/namespaces/ai/repositories", hash: "sha256" },
    perPage: 100,
    // An anonymous reader is given the first 100 of any order, so the namespace is read from both ends, and refused
    // unless the two reach every repository it counts.
    slices: ["name", "-name"],
    whole: true,
    page: (n, next, order) => `https://hub.docker.com/v2/namespaces/ai/repositories?page=1&page_size=100&ordering=${order}`,
    // { count, next, results: [{ name, namespace }] }
    read(body) {
      if (!Array.isArray(body?.results)) return null;
      return {
        last: true,
        total: Number.isSafeInteger(body.count) ? body.count : null,
        claims: body.results.filter((r) => /^[\w.-]+$/.test(r.name ?? ""))
          .map((r) => ({ model: `ai/${r.name}`, at: `https://hub.docker.com/r/ai/${r.name}` })),
      };
    },
  },
  ollama: {
    source: { name: "Ollama", kind: "catalogue", address: "https://ollama.com/library", hash: "sha256" },
    // The library is one page; its API is disallowed in robots.txt, the page is not.
    text: true,
    perPage: Infinity,
    page: () => "https://ollama.com/library",
    read(html) {
      if (typeof html !== "string") return null;
      const names = [...new Set([...html.matchAll(/href="\/library\/([\w.-]+)"/g)].map((m) => m[1]))];
      if (!names.length) return null;
      return { total: names.length, last: true, claims: names.map((n) => ({ model: `library/${n}`, at: `https://ollama.com/library/${n}` })) };
    },
  },
  pytorch: {
    source: { name: "PyTorch Hub", kind: "catalogue", address: "https://github.com/pytorch/hub", hash: "none" },
    // One file per model in the hub's own repository, named <owner>_<repository>_<model>.md.
    perPage: Infinity,
    page: () => "https://api.github.com/repos/pytorch/hub/contents/",
    // GitHub answers 60 requests an hour to a reader with no token, shared by every job on a hosted runner's address;
    // the workflow's own token, when given, is a reader of its own.
    headers: () => (process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}),
    read(body) {
      if (!Array.isArray(body)) return null;
      const claims = body.filter((f) => f.type === "file" && /^[a-z0-9][\w.-]*_[\w.-]+\.md$/.test(f.name ?? ""))
        .map((f) => { const id = f.name.slice(0, -3), cut = id.indexOf("_"); return { model: `${id.slice(0, cut)}/${id.slice(cut + 1)}`, at: `https://pytorch.org/hub/${id}/` }; });
      return { total: claims.length, last: true, claims };
    },
  },
};
