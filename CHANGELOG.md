# Changelog

All notable changes to this plugin are documented here. Version numbers follow
[SemVer](https://semver.org/).

## [Unreleased]

### Added

- **Model picker in Settings → Models**: the provider card lists the route's
  chat models with checkboxes and saves `visibleModels`, which is what the chat
  selector is filtered by.
- **Review badges**: every offered model is marked `auto-review ready` or
  `auto-review unverified`, based on whether it refused a destructive
  production call under the real Auto review policy.

### Fixed

- **Auto review never received its policy**: `GenerateOptions.system` was
  dropped, so reviewers answered as ordinary chat models and every reviewed
  tool call was denied. All 13 chat models now return a valid decision.
- A declared model now keeps the seed's review readiness instead of losing it.

### Changed

- A route id already declared by another adapter (such as `llm-pi-ai`'s
  catalog) keeps that adapter's Models row; this plugin serves the live adapter
  and waits briefly for the previous owner to release the id instead of
  registering a duplicate directory entry.

### Added

- **No paste step**: the route adopts whichever Token Plan credential the
  machine already holds (`QWENCLOUD_TOKEN_PLAN_API_KEY`, then
  `QWEN_TOKEN_PLAN_CN_API_KEY`, then `QWEN_TOKEN_PLAN_API_KEY`), pairing each
  key with the host that issued it. Model discovery follows the adopted host.
- **Settings namespace**: the plugin config is exposed to Settings → Models, so
  the provider row shows its credential reference and an editable model list.
- **Discovery-only menu**: only models the endpoint advertises (plus ids the
  deployment declares) are offered; the seed table is capability reference
  only.

## [0.1.0] - 2026-11-30

First release: the Qwen AI Cloud (China) Token Plan route for DeepSeek Harness.

### Added

- **Token Plan route**: `qwenai-cloud-cn` on the `llm` seam, Chat Completions
  against `https://token-plan.maas.qianwenai.com/compatible-mode/v1`, with the
  `sk-sp-` credential requirement and `QWENCLOUD_TOKEN_PLAN_API_KEY` as the
  default reference.
- **Per-family reasoning**: `reasoning_effort` (and `none` to disable) for the
  tiered Qwen models, `enable_thinking` plus effort for DeepSeek-on-DashScope,
  toggle only for `qwen3.7-plus` and `glm-5.3`; `off` is offered wherever the
  family can disable thinking.
- **Per-family replay**: Qwen assistant turns replay `reasoning`, DeepSeek and
  GLM replay `reasoning_content` (empty when the turn carried none).
- **Seed catalog and discovery**: the Qwen Code seed table without `kimi-k3`,
  merged with the live `GET /models` listing behind a five-minute cache.
- **Auto review-safe answers**: auxiliary requests declare no tools, and the
  review answer is folded to reasoning blocks plus one JSON text block.
- **Subscription web search**: one Responses side request with the server-side
  `web_search` tool, citations from `url_citation` annotations and
  `web_search_call` sources, owned per session route.
- **Display resources**: localized plugin title and description, original icon.

### Known limits

- No usage/credit surface: the plan exposes no balance endpoint.
- No usage-attribution header: `X-DashScope-Source-Config` belongs to Qwen
  Code's own channel and is optional on this endpoint.
- Live verification against the plan host requires an `sk-sp-` key for
  `platform.qianwenai.com`; the wire path was exercised against a Token Plan
  host during development, and the plan host differs only in URL and headers.