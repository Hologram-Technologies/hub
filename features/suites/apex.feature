Feature: apex

  @HK-30 @build
  Scenario: Every command the model page gives a tool is one whose requests the apex routes to this repository, so the site never offers a command that reaches nothing
    Given the route record in deploy/caddy/holohub.io.caddy, with its comments removed, and the site's model as generated
    When every command the site prints is read: each command, each entry of commands and each tool row
    Then the record sends the Hugging Face dialect to this repository's edge and routes nothing to /v2
    And every server the record proxies to is this repository's edge, Spaces, site or publish service
    And no command needs /v2, as an OCI or Ollama client does
    And every curl the site prints at the apex asks for a path the edge or the object store answers

  @HK-33 @build
  Scenario: A tool that asks the apex for its bare name, curl holohub.io over http or https, gets a plain-text guide published as a static file and written from the home screen's model, every curl in it reaches a route the apex answers, and the home page prints that command
    Given the route record in deploy/caddy/holohub.io.caddy, with its comments removed, the site's model as generated, and web/agent.txt
    When the home screen's command and guide are read from the model
    Then the home screen's command is curl holohub.io
    And web/agent.txt is the guide's lines exactly, none wider than 100 columns
    And every curl in the guide asks for a path the edge or the object store answers
    And both the https and the http site blocks send a curl, Wget, HTTPie or xh request for / to the guide the site publishes on IPFS, and vary on User-Agent
    And the http block sends every other request to https

  @HK-34 @build
  Scenario: The landing hero fits every screen from 320 pixels wide: no part of it is wider than the window, so nothing is cut off and the page never scrolls sideways
    Given web/hub.css with its comments removed, and the published-site check in tools/smoke.mjs
    When the landing hero's layout rules are read
    Then the landing and its copy lay out in one column bounded by the window, minmax(0, 1fr)
    And every child of the hero, and the command line, is at most the width of that column
    And the published-site check opens the landing at 320 pixels wide and at desktop widths, and fails if any part of the hero or the page is wider than the window

  @HK-57 @build
  Scenario: holohub.io is published only from this repository: every build of main lists each file of the site with its SHA-256, adds the site to IPFS and signs its root as main's workflow, and the server publishes under the site IPNS name only a root signed later than the one it serves whose every file is the bytes that list names, fetched over IPFS
    Given pages.yml, tools/site-manifest.mjs, tools/site-publish.mjs, the publish service and the route record
    When main's build assembles the site, adds it to IPFS, signs its root and asks the publish service
    Then the build writes site-manifest.json listing every other file of the site with its size and SHA-256, before the site is added to IPFS
    And the service refuses a root whose signature is not main's workflow's under the policy the model pins, or that is signed no later than the root it serves
    And it fetches the root over IPFS, and refuses it unless every file under it is listed and is the size and SHA-256 listed, with the disk left above its floor
    And only then publishes the root under the key the route record's IPNS name belongs to, and unpins the root it replaces

  @HK-64 @build
  Scenario: Serving holohub.io takes nothing from GitHub: the edge as deployed loads the kernel and the signed index from the site's IPNS name through the server's own IPFS node, and the runner by default reads them from holohub.io first, and from another mirror only when holohub.io does not answer (HK-118)
    Given the edge as deployed, the runner and the edge sources, and the route record
    When the edge starts on the server and the runner starts with no URL set
    Then the edge loads the kernel and the signed index from the site IPNS name through the server own IPFS node
    And the edge reads them from holohub.io by default, naming no GitHub host, and the runner asks holohub.io first
    And the route record proxies nothing to GitHub

  @HK-72 @build
  Scenario: Every read huggingface.co answers a client with no token for users, organizations, collections, papers, daily papers, documentation and its search, kernels, buckets, containers, job hardware, provider mappings, agent harnesses and tasks, raw file reads, and the documentation and papers as Markdown and llms.txt, holohub.io answers with huggingface.co's own answer, unchanged
    Given the edge running this revision's kernel, and huggingface.co
    When each public read is asked of both: users, organizations, collections, papers and their search, daily papers, documentation and its search, kernels, job hardware, tasks, raw file reads, and the documentation and papers as Markdown and llms.txt
    Then the edge answers every one with huggingface.co's own status and the same shape, and refuses none as an owner's read
    And the kernel's surface relays each read, appended after every earlier row so no operation number moves
    And the route record sends raw reads and that text to the edge, and never a documentation page asked for as HTML

  @HK-73 @build
  Scenario: holohub.io/mcp answers an MCP client as huggingface.co/mcp does: over streamable HTTP, initialize opens a session whose mcp-session-id the edge carries both ways, and tools/list in that session lists huggingface.co's tools with their input schemas unchanged
    Given the edge running this revision's kernel, and huggingface.co's MCP server
    When an MCP client sends initialize, then notifications/initialized and tools/list with the session it was given, to each
    Then both answer initialize with 200 and the same protocol version, and the edge passes the session id on
    And tools/list in that session lists the same tools with the same input schemas through the edge as from huggingface.co
    And a method MCP does not use is refused as huggingface.co refuses a client with no token
