/**
 * Wire constants for the Qwen AI Cloud (China) Token Plan route.
 *
 * The endpoint and the key prefix come from Qwen Code's `qwencloud-token-plan`
 * preset: the plan is a dedicated host, and its keys are issued as `sk-sp-`.
 * This is a different product from the Bailian Token Plan host
 * (`token-plan.cn-beijing.maas.aliyuncs.com`) even though both are sold as
 * "Token Plan"; a Bailian key cannot draw down this subscription and vice
 * versa.
 */

/** China platform, dedicated subscription host. */
export const DEFAULT_BASE_URL = 'https://token-plan.maas.qianwenai.com/compatible-mode/v1';

/** Environment variable Qwen Code documents for this plan; also the default credential ref. */
export const DEFAULT_API_KEY_ENV = 'QWENCLOUD_TOKEN_PLAN_API_KEY';

/** Every built-in model declares this window. */
export const DEFAULT_CONTEXT_WINDOW = 1_000_000;

/** Chat modality vocabulary this route accepts. */
export const MODEL_MODALITIES = Object.freeze(['text', 'image']);

/** Reference Settings → Models derives when a profile names none. */
export const DERIVED_API_KEY_ENV = 'QWENAI_CLOUD_CN_API_KEY';

/** Prefix every Token Plan key carries. */
export const TOKEN_PLAN_KEY_PREFIX = 'sk-sp-';

/**
 * Other Alibaba Token Plan hosts whose keys this plugin can adopt once its own
 * host has no credential. Each key is only ever sent to the host it belongs
 * to, so the pair — not the key alone — is what a route adopts.
 */
export const BAILIAN_CN_BASE_URL = 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1';
export const BAILIAN_CN_ENV = 'QWEN_TOKEN_PLAN_CN_API_KEY';
export const BAILIAN_INTL_BASE_URL = 'https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1';
export const BAILIAN_INTL_ENV = 'QWEN_TOKEN_PLAN_API_KEY';