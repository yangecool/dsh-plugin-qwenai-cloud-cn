# dsh-plugin-qwenai-cloud-cn

Qwen AI Cloud (China) Token Plan for the DeepSeek Harness: the plan's
`sk-sp-` subscription route, its per-family reasoning shapes, live model
discovery, and subscription web search — without breaking Auto review,
session titles, or compaction.

## What it adds

| Capability | Behavior |
|---|---|
| LLM route | `qwenai-cloud-cn` on the `llm` seam, speaking Chat Completions to `https://token-plan.maas.qianwenai.com/compatible-mode/v1`. Stateless: every turn resends the history. |
| Credential | Resolved automatically — see **No paste step** below. The plan host accepts only `sk-sp-` keys. |
| Model catalog | Whatever the endpoint's `GET /models` advertises, plus any model id the deployment declares. The seed table only supplies reasoning shapes for ids it knows; it is not offered as a menu. |
| Reasoning | Per family: `reasoning_effort` (plus `off` → `none`) for tiered Qwen models, `enable_thinking` + effort for DeepSeek-on-DashScope, toggle only for `qwen3.7-plus` and `glm-5.3`. |
| Replay | Assistant reasoning replays in the field each family reads — `reasoning` for Qwen, `reasoning_content` (empty when absent) for DeepSeek and GLM. |
| Web search | One side request to the plan's Responses endpoint with the server-side `web_search` tool. It never enters the main chat request, so no hosted-tool prompt is needed. |
| Session ownership | Search yields inside a session on another model route, so a second subscription keeps its own search and the seam does not report `WEB_PROVIDER_AMBIGUOUS`. |

## No paste step

The route adopts whichever Token Plan credential the machine already has, and
only ever sends a key to the host that issued it:

1. `QWENCLOUD_TOKEN_PLAN_API_KEY` → `token-plan.maas.qianwenai.com` (千问 AI 平台, China)
2. `QWEN_TOKEN_PLAN_CN_API_KEY` → `token-plan.cn-beijing.maas.aliyuncs.com` (Bailian Token Plan, China)
3. `QWEN_TOKEN_PLAN_API_KEY` → `token-plan.ap-southeast-1.maas.aliyuncs.com` (Bailian Token Plan, Singapore)

Each reference is resolved through the credentials service, then the launch
environment. The first one that has a value decides the endpoint, so a machine
that already uses a China Token Plan subscription gets a working model picker
with no new key.

Qwen Code has no sign-in flow for this product: a Token Plan key is pasted
once into Qwen Code and stored as plain configuration, so there is nothing to
import from a login. Point the plugin at a key through the credential store or
the environment and it works; there is no OAuth to perform.

Set `baseURL` explicitly to pin one endpoint and drop the chain; that is the
way to require the plan's own host. Model discovery follows the adopted host.

## DSH adaptations

These are the parts that are not just "another OpenAI-compatible provider".

**Auto review.** Auto review sends the reviewed conversation with
`purpose: 'auto-review'`, `temperature: 0`, and no tools, then accepts only
zero or more reasoning blocks followed by exactly one JSON text block and a
`stop` finish. This plugin:

- declares no tools on `auto-review`, `session-title`, or `compaction`;
- folds the answer so fenced JSON, a preamble, or a second text block still
  arrives as one decision object;
- forwards a terminal error unchanged, so a reviewer failure fails closed;
- omits `temperature` while thinking is on, because a rejected sampling
  parameter would fail the review before it could answer.

**Thinking budget.** Auxiliary answers are short; the fold does not silently
relabel a `max-tokens` finish as an approval.

**Statelessness.** The route never carries a response id. Auto review therefore
needs no separate conversation namespace the way a sticky Responses proxy does.

## Install

```sh
dsh plugin --profile web add /path/to/dsh-plugin-qwenai-cloud-cn
```

or install the directory from **Plugins → Add plugin**.

Nothing else is required when the machine already has a Token Plan credential
in DSH. To add the plan's own key instead of an adopted one:

```sh
export QWENCLOUD_TOKEN_PLAN_API_KEY="sk-sp-…"
```

or store `QWENCLOUD_TOKEN_PLAN_API_KEY` through the credentials service so it
survives a restart. The same reference is used by Qwen Code, so one credential
serves both.

Then pick `Qwen AI Cloud (China) Token Plan/qwen3.8-max` (or another offered
model) in the model picker.

## Model selection

Settings → Models → the provider card carries a picker: tick the models you
want in the chat selector and save. It writes `providers.<route>.visibleModels`
into this plugin's config, and the Host adapter filters the selector by it, so
the endpoint's other chat models never appear.

The picker reads the route's *unfiltered* offer from a same-origin Host route
(`GET /qwenai-cloud-cn/api/models`), because the session catalog is already
narrowed to the saved subset and could not show a model that is available to
add back.

The picker also carries the review state beside each model: `可自动审查` for a
model that refused a destructive production call under the real Auto review
policy, `未适配自动审查` otherwise. In the chat selector, the badge slot is the
dated snapshot's release tag (`1214`) like DeepSeek's own listing; snapshots
without a release tag show no badge. DSH exposes no hook that could intercept a
model selection, so the picker plus the probe button are the warning surface; a
modal on select is not possible without a host change.

The offered list is what the endpoint advertises plus the ids the deployment
declares; a model is never offered just because the seed table knows its name.

The plugin owns its own route id (`qwenai-cloud-cn` by default), so it always
gets its own Models card with an editable model list. If a deployment points it
at an id another installed adapter already declares (for example
`qwen-token-plan-cn` from `llm-pi-ai`), that adapter keeps the row, this plugin
serves the live adapter behind it, and model declarations must live in this
plugin's config because the row edits the other adapter's settings.

## Configuration

```yaml
- id: qwenai-cloud-cn
  name: 'dsh-plugin-qwenai-cloud-cn'
  config:
    providers:
      qwenai-cloud-cn:
        displayName: Qwen AI Cloud (China) Token Plan
        apiKeyEnv: QWENCLOUD_TOKEN_PLAN_API_KEY
        # baseURL: https://token-plan.maas.qianwenai.com/compatible-mode/v1
        # credentialSources:   # explicit chain; each key stays on its own host
        #   - apiKeyEnv: QWENCLOUD_TOKEN_PLAN_API_KEY
        #     baseURL: https://token-plan.maas.qianwenai.com/compatible-mode/v1
        # models:            # merged over the seed table by id
        #   - id: qwen3.8-max
        #     contextWindow: 2000000
        # timeoutMs: 300000
        # headers: {}
    webSearch:
      enabled: true
      model: qwen3.8-flash
```

`baseURL` may point at another compatible server. When it is not the plan's own
host, the `sk-sp-` key check is skipped, because that requirement belongs to
this plan rather than to the protocol.

## What it does not do

- **No usage page or credit ring.** The plan exposes no balance endpoint in Qwen
  Code; the only quota signal is the error text after a request has already
  failed. This plugin stops retrying a permanent "quota exhausted, resets at …"
  failure, and nothing more.
- **No usage-attribution header.** Qwen Code sends
  `X-DashScope-Source-Config` with its own `qwen-code-cli` channel; copying that
  would attribute this traffic to Qwen Code. The header is optional on the plan
  endpoint (requests succeed with and without it), so this plugin sends none.
- **No Coding Plan or international QwenCloud.** Those are different products.
  A Bailian Token Plan key is adopted only on the Bailian host it belongs to.
- **No OAuth.** The plan is an API key; Qwen Code's OAuth sign-in is a different
  subscription product.
- **No image generation or omni tools.**

## Verification

`npm test` covers the wire body per model family, the Auto review fold, tool
isolation, stream translation, usage arithmetic, in-band error mapping, and
search citation collection. Live endpoint behavior depends on the credential;
see `CHANGELOG.md` for what was exercised against a real Token Plan host.