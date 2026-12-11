Feature: buckets

  Objects this hub publishes, each fetched and checked by its own address.

  @HK-28 @build
  Scenario: The object store holds each object only under the SHA-256 of its bytes, every file a published Space is made of is in it, and the address the Buckets page offers as its example is one the store holds
    Given tools/objects.mjs, deploy/spaces/deploy.sh, deploy/caddy/holohub.io.caddy and the site as generated in app/src/Site.lex.tex
    When the store is built from a release of the Spaces and the page fetches /api/v1/objects/<address>
    Then every object is filed under the SHA-256 its builder computes from its bytes, and under no other name
    And the store is built from every file of the assembled Spaces, after they are assembled, and Caddy answers the page's path from it
    And the example address the Buckets screen offers is the SHA-256 of a Space manifest this repository carries

  @HK-94 @build
  Scenario: A bucket folder that holds SKILL.md is shown as a skill, by the name and description its own front matter gives, and a bucket's skills are listed from its file listing alone: a folder without SKILL.md, or a SKILL.md without a name, is shown as plain files
    Given a bucket listing with folders that hold SKILL.md and folders that do not, and SKILL.md files with front matter, without it, and without a name
    When the bucket page reads them
    Then each folder holding SKILL.md is listed as a skill once, and shown by the name and description its own front matter gives
    And a file without front matter, or with front matter that names nothing, declares no skill and its folder is shown as plain files

  @HK-95 @build
  Scenario: The one search bar in the header finds public buckets and skills beside models and Spaces: a bucket by its name and a skill by the name of its folder, each opening its own page, and never a row that some word of the query does not match
    Given public buckets, the skills in a bucket the hub keeps, and queries of one word, several words, mixed case and no words
    When each query is typed into the header's search bar
    Then a bucket is found by its name and a skill by the name of its folder, each row opening its own page
    And a row that lacks any word of the query is not shown, and an empty query shows nothing

  @HK-96 @build
  Scenario: A read of a file in a bucket the hub keeps that names the ETag the reader already holds is answered 304 with no body and without reading a block; a read that names any other ETag is answered with the file
    Given a bucket the hub keeps, a file in it whose block the node has lost, and a file it holds whole
    When each is read with If-None-Match naming its own ETag, and with one naming another
    Then the read naming its own ETag is answered 304 with no body, even for the file with the lost block
    And the read naming another ETag is answered as a read without the header is
