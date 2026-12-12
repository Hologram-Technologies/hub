// kappa-provider-facts.mjs: what a person needs to compare the stores a bucket's blocks can be kept on.
//
// Facts only, for showing. Nothing in the reading or writing code uses a price, a limit or a note to choose a store:
// the order sources are asked in is fixed by kind (kappa-sources.mjs arrange) or set by the person.
//
// Every row was read from the provider's own pricing page (`pricing`) on AS_OF. List prices before tax, in the
// currency the page gives, per TB per month unless the row says otherwise; a figure converted from a per-GB or hourly
// rate says "about". `confirmed: false` marks a row whose page was only partly read. `terms` is the provider's own
// terms page; `termsOpened` says whether it was opened that day or only its link was seen. A page that shows a price
// shows the row's `smallPrint` and AS_OF with it. `via` is the PROVIDERS id that reaches the store
// (kappa-providers.mjs); "custom" means the person gives the endpoint.
export const AS_OF = "2026-12-11";

const row = (label, via, pricing, terms, termsOpened, storage, egress, free, smallPrint, more = {}) =>
  Object.freeze({ label, via, pricing, terms, termsOpened, storage, egress, free, smallPrint: Object.freeze(smallPrint), confirmed: true, ...more });

export const PROVIDER_FACTS = Object.freeze({
  "fil-one": row("Fil One (Filecoin)", "custom", "https://www.filone.com/pricing", "https://www.filone.com/terms", false,
    "$5.99", "free, subject to reasonable use", "trial: 1 TB for 30 days",
    ["Minimum charge $5.99 a month.", "No request or retrieval fees; no minimum storage time.", "Heavy download use may prompt contact from the provider."]),
  "idrive-e2": row("IDrive e2", "custom", "https://www.idrive.com/s3-storage-e2/pricing", "https://www.idrive.com/s3-storage-e2/terms", true,
    "$6", "free up to 3 times what is stored, then $0.01 per GB", "10 GB",
    ["Charged per whole TB even if less is stored.", "No request fees; no minimum storage time.", "Its own page says both \"no egress charges\" and the 3 times limit."]),
  "telnyx": row("Telnyx", "custom", "https://telnyx.com/pricing/storage", "https://telnyx.com/terms-and-conditions-of-service", true,
    "about $6.14 ($0.006 per GiB)", "free", null,
    ["Writes $0.50 per million requests; reads $0.04 per million.", "Minimum storage time is not stated on its page."]),
  "hetzner": row("Hetzner", "hetzner", "https://www.hetzner.com/storage/object-storage/", "https://www.hetzner.com/legal/terms-and-conditions/", true,
    "EUR 6.49 a month including 1 TB, then about EUR 6.47 per TB", "1 TB included, then EUR 1 per TB", null,
    ["The base fee is charged for every hour the account has a bucket, even an empty one.", "Every object is billed as at least 64 KB.", "Prices exclude VAT.", "Requests are free."]),
  "backblaze-b2": row("Backblaze B2", "backblaze-b2", "https://www.backblaze.com/cloud-storage/pricing", "https://www.backblaze.com/company/policy/terms-of-service", false,
    "$6.95", "free up to 3 times what is stored, then $0.01 per GB", "10 GB",
    ["No minimum object size or storage time.", "Most request classes are free; one class is $0.004 per 10,000 after 2,500 a day."]),
  "storj": row("Storj", "custom", "https://www.storj.io/pricing", "https://www.storj.io/legal/terms-of-service/", false,
    "$7", "$7 per TB", "trial: 30 days",
    ["Minimum charge $5 a month.", "Every object is billed as at least 50 KB.", "Anything deleted before 30 days is billed for the full 30 days.", "Pricing changed on 2026-07-01.", "The company has been in Chapter 11 since 2026-07-26 (from court reporting, not its pricing page)."]),
  "wasabi": row("Wasabi", "wasabi", "https://wasabi.com/pricing", "https://wasabi.com/legal/terms-of-use", false,
    "$7.99", "free", "trial: 100 GB for 30 days",
    ["Anything deleted before 90 days is billed for the full 90 days.", "Minimum charge is 1 TB.", "Its fair-use limit on free egress is not on the pricing page and was not read."]),
  "impossible-cloud": row("Impossible Cloud", "custom", "https://www.impossiblecloud.com/pricing", "https://www.impossiblecloud.com/terms-of-service", false,
    "EUR 7.99", "free under a fair-use policy", "trial: 5 TB for 30 days",
    ["Requests are free.", "Minimum storage time and deletion fees are not stated on its page."]),
  "ovhcloud": row("OVHcloud", "custom", "https://www.ovhcloud.com/en/public-cloud/prices/#object-storage", "https://www.ovhcloud.com/en/terms-and-conditions/contracts/", false,
    "about $8.30 one zone, about $16.09 three zones (per TiB)", "free", null,
    ["Which price table is one zone and which is three was read from the page's section order.", "Requests are free; no minimum storage time on the standard class.", "Prices exclude VAT."]),
  "scaleway": row("Scaleway", "scaleway", "https://www.scaleway.com/en/pricing/storage/", "https://www.scaleway.com/en/contracts/", true,
    "about EUR 8.03 one zone, about EUR 16.06 several zones", "75 GB a month free, then EUR 0.01 per GB", null,
    ["Requests are included.", "Whether prices include VAT was not read."]),
  "akave": row("Akave (Filecoin)", "custom", "https://akave.com/pricing", "https://akave.com/terms-of-service", false,
    "$14.99", "free", null,
    ["No request fees; no minimum storage time on the monthly plan.", "Its page writes the same rate per TB and per TiB."]),
  "filebase": row("Filebase", "filebase", "https://filebase.com/pricing/", "https://filebase.com/terms-of-service/", false,
    "$7.50 a month including 500 GB, then $15 per TB", "free over S3; over IPFS 250 GB included, then $0.015 per GB", "5 GB, one bucket",
    ["The free plan cannot buy more than its 5 GB.", "Requests beyond the plan's allowance: $4.50 per million writes, $0.36 per million reads.", "Whether it pins BLAKE3-addressed blocks to IPFS was not tested."]),
  "cloudflare-r2": row("Cloudflare R2", "cloudflare-r2", "https://developers.cloudflare.com/r2/pricing/", "https://www.cloudflare.com/terms/", true,
    "$15, rising to $18.50", "free", "10 GB",
    ["The rise applies to new subscriptions from 2027-01-01 and to existing ones from 2027-03-15.", "Writes $4.50 per million requests; reads $0.36 per million."]),
  "vultr": row("Vultr", "vultr", "https://www.vultr.com/products/object-storage/", "https://www.vultr.com/legal/tos/", true,
    "$18 a month including 1 TB, then $18 per TB", "1 TB included, then $0.01 per GB", null,
    ["The monthly price is the least you pay.", "Its own page gives the extra-transfer price two ways ($0.01 per TB in a footnote, $0.01 per GB elsewhere)."]),
  "digitalocean": row("DigitalOcean Spaces", "digitalocean", "https://www.digitalocean.com/pricing/spaces-object-storage", "https://www.digitalocean.com/legal/terms-of-service-agreement", true,
    "$5 a month including 250 GiB, then about $20.48 per TiB", "1 TiB included, then $0.01 per GiB", null,
    ["$5 a month is the least you pay.", "Request fees are not stated on its page."]),
  "linode": row("Akamai (Linode)", "linode", "https://www.akamai.com/cloud/pricing/object-storage", "https://www.akamai.com/legal/msa", true,
    "$5 a month including 250 GB, then $20 per TB", "1 TB added to the account's pool, then $0.005 per GB in most regions", null,
    ["$5 a month is the least you pay.", "Extra storage price may vary by data centre.", "It rejected the checksums current S3 SDKs send by default (from the survey, not its pricing page)."]),
  "tigris": row("Tigris", "custom", "https://www.tigrisdata.com/pricing/", "https://www.tigrisdata.com/docs/legal/service-terms/", false,
    "about $20.48 per TiB ($0.02 per GB)", "free", "5 GB",
    ["Writes $0.005 per 1,000 requests; reads $0.0005 per 1,000.", "Storage is billed on each day's peak, averaged over the month."]),
  "google-cloud": row("Google Cloud Storage", "google-cloud", "https://cloud.google.com/storage/pricing", "https://cloud.google.com/terms", true,
    "about $20.48 per TiB", "$0.12 per GiB for the first 10 TiB", "5 GB in three US regions",
    ["The page was only partly read, and the region of the storage price was not confirmed.", "Writes $0.005 per 1,000 requests; reads $0.0004 per 1,000.", "Needs its S3-compatible endpoint and HMAC keys, not a service-account file."], { confirmed: false }),
  "aws-s3": row("Amazon S3", "aws-s3", "https://aws.amazon.com/s3/pricing/", "https://aws.amazon.com/agreement/", true,
    "$23 for the first 50 TB", "100 GB a month free, then $0.09 per GB", null,
    ["Writes $0.005 per 1,000 requests; reads $0.0004 per 1,000.", "No minimum storage time on the standard class."]),
  "oracle": row("Oracle Cloud", "custom", "https://www.oracle.com/cloud/price-list/", "https://www.oracle.com/contracts/cloud-services/", true,
    "$25.50", "10 TB a month free, then from $0.0085 per GB by region", "20 GB",
    ["Requests $0.0034 per 10,000.", "If a free trial ends with more than 20 GB stored, all objects are deleted."]),
});

/** What every store here has in common, to show once beside the table. */
export const COMMON_SMALL_PRINT = Object.freeze([
  "You sign up with the provider and accept its terms yourself. Your keys stay in this tab and go only to that provider's own host.",
  "The provider bills you directly. Prices here are list prices read on the date shown and can change.",
  "A file is kept as blocks of at most 256 KiB, one object each. A store that bills a minimum object size or per request charges for each block.",
  "To use a store from a web page, its bucket must allow this site in its cross-origin (CORS) settings.",
  "A store is never trusted for what it returns: every block is checked against its address when read.",
  "A provider can delete or withhold your data under its own terms. Keeping the same blocks on a second store is the protection.",
]);
