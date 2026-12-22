# n8n-nodes-scrupp

An n8n community node for [Scrupp](https://scrupp.com) — export Sales Navigator and LinkedIn searches, run Apollo searches, find decision makers at a company, enrich profiles, and find email addresses.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/reference/license/) workflow automation platform.

[Installation](#installation) · [Operations](#operations) · [Credentials](#credentials) · [How it bills](#how-it-bills) · [Resources](#resources)

## Installation

Follow the [community node installation guide](https://docs.n8n.io/integrations/community-nodes/installation/), or in n8n go to **Settings → Community Nodes → Install** and enter:

```
n8n-nodes-scrupp
```

## Operations

| Operation | What it does |
| --- | --- |
| Export Sales Navigator search | Paste a Sales Navigator search URL, get the people out |
| Export LinkedIn search | The same for a regular LinkedIn people search |
| Run Apollo search | Runs an Apollo search through a connected Apollo account |
| Enrich LinkedIn profiles | Full profile data for a list of profile URLs |
| Find decision makers | Decision makers at a company, by domain, company LinkedIn URL or name |
| Look up company | Company data by domain, LinkedIn URL or name |
| Find emails | Email addresses from first name, last name and domain |

Every operation returns **one n8n item per record**, so the rest of the workflow can map over them directly.

Scrupp jobs are asynchronous. By default the node waits for the job to finish and returns the records; turn **Wait for Results** off to get the `job_id` back immediately and fetch it later.

Retries are safe: the node sends an `Idempotency-Key` derived from the execution, so an n8n retry returns the original job rather than starting — and paying for — a second one.

## Credentials

1. Sign in at [app.scrupp.com](https://app.scrupp.com) and go to **Settings → API Keys**.
2. Create a key and paste it into the Scrupp API credential in n8n.
3. Hit **Test** — it calls `/ping`, which is free and instant.

API access is included on every paid Scrupp plan.

## How it bills

One credit per record requested. Records that come back empty are refunded automatically, and a failed job is refunded in full — you are not charged for a miss. The **Max Records** field sets the upfront hold, not the final price.

Per-credit pricing is on the [docs home](https://scrupp.com/docs).

## Compatibility

Tested against n8n 1.x. Requires Node.js 20.15 or newer.

## Resources

- [Scrupp API docs](https://scrupp.com/docs)
- [Jobs API reference](https://scrupp.com/docs/api/integrations-jobs)
- [OpenAPI spec](https://scrupp.com/api-docs/openapi-v1.yaml)
- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)

## License

[MIT](LICENSE)

## Testing

`scripts/e2e-n8n.sh` runs the node inside a throwaway n8n (2.x, Node ≥ 24) against the
synthetic Scrupp mock from `Wism-Corp/Scrupp` (`integrations/workflows/mock-api`). No key,
no network:

```bash
N8N_BIN=/path/to/node_modules/.bin/n8n MOCK=/path/to/Scrupp/integrations/workflows/mock-api/server.mjs \
  bash scripts/e2e-n8n.sh test_ok      # also: test_flaky, test_broke, test_bad
```

It checks the result items, that n8n's retries reuse one Idempotency-Key (one job, not
three), the usage tag on the job, and that a refusal (no credits, bad key) surfaces with the
API's own message.
