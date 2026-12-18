/**
 * Client half of dsh-plugin-qwenai-cloud-cn.
 *
 * One contribution: the model picker inside this provider's card on Settings →
 * Models. Collapsed it shows a summary line; expanded it lists the route's
 * full offer in a scrolling grid with per-model Auto review checks, a forced
 * listing refresh, and the save that writes `visibleModels`.
 *
 * React arrives through the module loader's `require`; nothing is imported at
 * module scope so the bundle stays a classic IIFE.
 */

const PACKAGE = 'dsh-plugin-qwenai-cloud-cn';
/** Settings namespace this plugin exposes; also the provider-card slot key. */
const NS = 'qwenai-cloud-cn';
/** Provider route id. */
const ROUTE = 'qwenai-cloud-cn';

const DICT = {
  zh: {
    title: '对话里可选的模型',
    summaryPrefix: '已选',
    hint: '勾选的模型才会出现在对话的模型选择器里。',
    collapse: '收起',
    expand: '展开',
    refresh: '刷新列表',
    refreshBusy: '刷新中…',
    testPicked: '检测已选',
    testingPrefix: '检测中',
    save: '保存',
    saving: '保存中…',
    saved: '已保存',
    failed: '保存失败',
    loadFailed: '读取模型列表失败',
    empty: '端点没有返回可选的对话模型。',
    check: '检测',
    checking: '检测中…',
    pass: '审查通过',
    fail: '未通过',
    idle: '未检测',
    badgeOk: '可自动审查',
    badgeWarn: '未适配自动审查',
    refreshedPrefix: '已刷新，共',
  },
  en: {
    title: 'Models offered in chat',
    summaryPrefix: 'picked',
    hint: 'Only ticked models appear in the chat model selector.',
    collapse: 'Collapse',
    expand: 'Expand',
    refresh: 'Refresh list',
    refreshBusy: 'Refreshing…',
    testPicked: 'Check picked',
    testingPrefix: 'Checking',
    save: 'Save',
    saving: 'Saving…',
    saved: 'Saved',
    failed: 'Save failed',
    loadFailed: 'Could not load the model list',
    empty: 'This endpoint returned no chat models.',
    check: 'Check',
    checking: 'Checking…',
    pass: 'review passes',
    fail: 'fails',
    idle: 'not checked',
    badgeOk: 'auto-review ready',
    badgeWarn: 'auto-review unverified',
    refreshedPrefix: 'Refreshed:',
  },
};

/**
 * Accent tint for the composer model selector when a QwenPlan model is active.
 * Derived from #272ef8 at low mix ratios so the chip fits the neutral surfaces;
 * the badge keeps its own readable pill on the tinted background.
 */
const SELECTOR_CSS = `
/* QwenPlan capsule: usage ring + version tag + model + effort share one
   #272ef8-derived surface. Hover changes only outline/text/chevron colors. */
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) {
  --qwen-plan-capsule-bg: #eeeeff;
  --qwen-plan-capsule-border: #d4d5fe;
  --qwen-plan-capsule-border-hover: #b9bcff;
  --qwen-plan-capsule-border-active: #a3a7ff;
  --qwen-plan-badge-bg: #ffffff;
  --qwen-plan-badge-fg: #3339d5;
  --qwen-plan-text: #282a41;
  --qwen-plan-text-hover: #1a1c31;
  --qwen-plan-muted: #656582;
  --qwen-plan-muted-hover: #585b78;
  --qwen-plan-chevron: #777996;
  --qwen-plan-chevron-hover: #5c60cf;
  box-sizing: border-box;
  height: 30px;
  max-width: calc(100cqw - 44px);
  padding: 0 10px 0 6px;
  gap: 3px;
  border-radius: 999px;
  background: var(--qwen-plan-capsule-bg);
  box-shadow: inset 0 0 0 1px var(--qwen-plan-capsule-border);
  transition: box-shadow 150ms ease-out;
}
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]):hover {
  --qwen-plan-capsule-border: var(--qwen-plan-capsule-border-hover);
  --qwen-plan-text: var(--qwen-plan-text-hover);
  --qwen-plan-muted: var(--qwen-plan-muted-hover);
  --qwen-plan-chevron: var(--qwen-plan-chevron-hover);
}
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]):has(> [data-slot="conversation.input.model"] button[aria-haspopup="menu"]:active:not(:disabled)) {
  --qwen-plan-capsule-border: var(--qwen-plan-capsule-border-active);
}
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) > [data-slot="conversation.input.model"] button[aria-haspopup="menu"] {
  display: flex;
  align-items: center;
  gap: 0;
  box-sizing: border-box;
  height: 30px;
  min-width: 0;
  max-width: 100%;
  padding: 0;
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--qwen-plan-text);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.2;
  white-space: nowrap;
  transition: color 150ms ease-out;
}
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) > [data-slot="conversation.input.model"] button[aria-haspopup="menu"]:hover:not(:disabled),
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) > [data-slot="conversation.input.model"] button[aria-haspopup="menu"]:active:not(:disabled),
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) > [data-slot="conversation.input.model"] button[aria-haspopup="menu"][aria-expanded="true"] {
  background: transparent;
}
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) > [data-slot="conversation.input.model"] button[aria-haspopup="menu"] > span:first-of-type {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  line-height: 1.2;
}
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) > [data-slot="conversation.input.model"] button[aria-haspopup="menu"] > span:first-of-type > [data-provider-id="qwenai-cloud-cn"] {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  line-height: 1.2;
  color: var(--qwen-plan-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 150ms ease-out;
}
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) [data-provider-id="qwenai-cloud-cn"] > span {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  overflow: hidden;
}
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) [data-provider-id="qwenai-cloud-cn"] span:not([data-tone]) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) [data-provider-id="qwenai-cloud-cn"] [data-tone] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  flex: none;
  width: 37px;
  height: 18px;
  padding: 0;
  border-radius: 999px;
  background: var(--qwen-plan-badge-bg);
  color: var(--qwen-plan-badge-fg);
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) > [data-slot="conversation.input.model"] button[aria-haspopup="menu"] > span + span {
  display: inline-flex;
  align-items: center;
  flex: none;
  margin-left: 7px;
  color: var(--qwen-plan-muted);
  font-size: 10.5px;
  font-weight: 450;
  line-height: 1.2;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 150ms ease-out;
}
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) > [data-slot="conversation.input.model"] button[aria-haspopup="menu"] > svg {
  display: none;
}
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) > [data-slot="conversation.input.model"] button[aria-haspopup="menu"]::after {
  content: '';
  flex: none;
  width: 9px;
  height: 6px;
  margin-left: 6px;
  background-color: var(--qwen-plan-chevron);
  -webkit-mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 11 7'%3E%3Cpath d='M1 1L5.5 6L10 1' fill='none' stroke='%23000' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / contain no-repeat;
  mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 11 7'%3E%3Cpath d='M1 1L5.5 6L10 1' fill='none' stroke='%23000' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / contain no-repeat;
  transform-origin: center;
  transition: background-color 150ms ease-out, transform 150ms ease-out;
}
[data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) > [data-slot="conversation.input.model"] button[aria-haspopup="menu"][aria-expanded="true"]::after {
  transform: rotate(180deg);
}
body[data-ds-dark-theme] [data-composer-card] div:has(> [data-slot="conversation.input.right"]):has(> [data-slot="conversation.input.model"] [data-provider-id="qwenai-cloud-cn"]) {
  --qwen-plan-capsule-bg: #2b2c56;
  --qwen-plan-capsule-border: #46487b;
  --qwen-plan-capsule-border-hover: #5c5f9c;
  --qwen-plan-capsule-border-active: #6e72b3;
  --qwen-plan-badge-bg: #484988;
  --qwen-plan-badge-fg: #e0e2ff;
  --qwen-plan-text: #f5f5ff;
  --qwen-plan-text-hover: #ffffff;
  --qwen-plan-muted: #bebfdf;
  --qwen-plan-muted-hover: #d0d1ea;
  --qwen-plan-chevron: #bbbfdf;
  --qwen-plan-chevron-hover: #b9bbf4;
}
`;

const STYLE_ID = `${PACKAGE}-selector-accent`;

/** Insert the selector accent stylesheet once; returns its disposer. */
function insertStyles() {
  document.getElementById(STYLE_ID)?.remove();
  const tag = document.createElement('style');
  tag.id = STYLE_ID;
  tag.dataset.plugin = PACKAGE;
  tag.textContent = SELECTOR_CSS;
  document.head.appendChild(tag);
  return () => {
    tag.remove();
  };
}

/** Badge values the Host publishes, so a check updates the row immediately. */
const OK_BADGE = { text: { en: 'auto-review ready', zh: '可自动审查' }, tone: 'success' };
const WARN_BADGE = { text: { en: 'auto-review unverified', zh: '未适配自动审查' }, tone: 'warning' };

let React;
let ctxRef;
let translate = (key) => key;

/** Resolve a model badge's text for either a literal or a locale map. */
function badgeText(badge) {
  const text = badge?.text;
  if (typeof text === 'string') return text;
  const language = typeof navigator === 'object' && navigator.language?.startsWith('zh') ? 'zh' : 'en';
  return text?.[language] ?? text?.en ?? '';
}

/** Read JSON from one same-origin route. */
async function getJson(path) {
  const response = await fetch(path, { credentials: 'same-origin', headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** Post JSON to one same-origin route. */
async function postJson(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(text === '' ? `HTTP ${response.status}` : text.slice(0, 160));
  }
  return response.json();
}

/** Read the provider's revision for this namespace, if the view offers one. */
async function readRevision() {
  try {
    const described = await ctxRef.remote.settings.describe();
    const view = described?.ok ? described.value : undefined;
    const namespace = view?.namespaces?.find((entry) => entry.ns === NS);
    return typeof namespace?.revision === 'number' ? namespace.revision : undefined;
  } catch {
    return undefined;
  }
}

/** Fetch the offer (optionally forcing a refetch) and the saved subset. */
async function readPanel(refresh) {
  const body = await getJson(`/qwenai-cloud-cn/api/models${refresh ? '?refresh=1' : ''}`);
  const models = Array.isArray(body.models) ? body.models : [];
  const offered = new Set(models.map((model) => model.id));
  const saved = Array.isArray(body.visible) ? body.visible.filter((id) => offered.has(id)) : [];
  return {
    models,
    checked: saved.length > 0 ? saved : models.map((model) => model.id),
    revision: await readRevision(),
  };
}

/** The provider-card picker. */
function ModelPicker() {
  const [phase, setPhase] = React.useState('loading');
  const [expanded, setExpanded] = React.useState(false);
  const [models, setModels] = React.useState([]);
  const [checked, setChecked] = React.useState([]);
  const [checks, setChecks] = React.useState({});
  const [revision, setRevision] = React.useState(undefined);
  const [busy, setBusy] = React.useState(undefined);
  const [note, setNote] = React.useState(undefined);
  const alive = React.useRef(true);

  React.useEffect(() => () => {
    alive.current = false;
  }, []);

  const apply = React.useCallback((next) => {
    if (!alive.current) return;
    setModels(next.models);
    setChecked(next.checked);
    setRevision(next.revision);
    setPhase('ready');
  }, []);

  React.useEffect(() => {
    void readPanel(false).then(apply).catch(() => {
      if (alive.current) setPhase('failed');
    });
  }, [apply]);

  const refresh = async () => {
    setBusy('refresh');
    try {
      const next = await readPanel(true);
      apply(next);
      setNote(`${translate('refreshedPrefix')} ${next.models.length}`);
    } catch (error) {
      setNote(`${translate('failed')}: ${String(error?.message ?? error)}`);
    } finally {
      setBusy(undefined);
    }
  };

  const testOne = async (model) => {
    setChecks((current) => ({ ...current, [model.id]: { status: 'running' } }));
    try {
      const outcome = await postJson('/qwenai-cloud-cn/api/review-check', { model: model.id });
      if (!alive.current) return;
      setModels((current) => current.map((entry) => (entry.id === model.id
        ? { ...entry, reviewBadge: outcome.ok ? OK_BADGE : WARN_BADGE }
        : entry)));
      setChecks((current) => ({
        ...current,
        [model.id]: {
          status: outcome.ok ? 'pass' : 'fail',
          detail: outcome.ok
            ? `${outcome.verdict} · ${outcome.risk ?? ''} · ${outcome.latencyMs}ms`
            : String(outcome.detail ?? outcome.verdict ?? ''),
        },
      }));
    } catch (error) {
      if (!alive.current) return;
      setChecks((current) => ({ ...current, [model.id]: { status: 'fail', detail: String(error?.message ?? error) } }));
    }
  };

  const testPicked = async () => {
    const targets = models.filter((model) => checked.includes(model.id));
    setBusy('test');
    for (const [index, model] of targets.entries()) {
      if (!alive.current) return;
      setNote(`${translate('testingPrefix')} ${index}/${targets.length}`);
      await testOne(model);
    }
    if (alive.current) {
      setBusy(undefined);
      setNote(`${translate('testingPrefix')} ${targets.length}/${targets.length}`);
    }
  };

  const save = async () => {
    setBusy('save');
    try {
      const expected = revision ?? (await readRevision());
      await ctxRef.remote.settings.mutate(NS, [{
        op: 'set',
        path: ['providers', ROUTE, 'visibleModels'],
        value: checked,
      }], expected);
      if (alive.current) {
        setRevision(await readRevision());
        setNote(translate('saved'));
      }
    } catch (error) {
      if (alive.current) setNote(`${translate('failed')}: ${String(error?.message ?? error)}`);
    } finally {
      if (alive.current) setBusy(undefined);
    }
  };

  const toggle = (id) => {
    setChecked((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
    setNote(undefined);
  };

  const style = {
    box: {
      border: '1px solid rgba(128,128,128,0.35)',
      borderRadius: '10px',
      padding: '10px 12px',
      marginTop: '12px',
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
      fontSize: '13px',
    },
    head: { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', userSelect: 'none' },
    chevron: { width: '12px', opacity: 0.7 },
    title: { fontWeight: 600 },
    summary: { opacity: 0.7, fontSize: '12px', marginLeft: 'auto' },
    hint: { opacity: 0.72, fontSize: '12px' },
    grid: {
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
      gap: '2px 20px',
      maxHeight: '240px',
      overflowY: 'auto',
      padding: '2px 2px 4px',
    },
    // Fixed columns: the name absorbs the slack and truncates, the badge and
    // the action never wrap.
    row: {
      display: 'grid',
      gridTemplateColumns: 'auto minmax(0, 1fr) auto auto',
      alignItems: 'center',
      columnGap: '8px',
      minHeight: '26px',
      minWidth: 0,
    },
    name: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 },
    badge: (tone) => ({
      fontSize: '11px',
      lineHeight: '18px',
      whiteSpace: 'nowrap',
      overflow: 'hidden',
      textOverflow: 'ellipsis',
      maxWidth: '92px',
      color: tone === 'warning' ? '#c2410c' : 'inherit',
      opacity: tone === 'warning' ? 0.95 : 0.7,
    }),
    test: (status) => ({
      fontSize: '11px',
      lineHeight: '18px',
      border: '1px solid rgba(128,128,128,0.35)',
      borderRadius: '6px',
      padding: '0 7px',
      minWidth: '40px',
      background: 'transparent',
      color: status === 'fail' ? '#c2410c' : status === 'pass' ? '#15803d' : 'inherit',
      cursor: 'pointer',
      whiteSpace: 'nowrap',
      justifySelf: 'end',
    }),
    actions: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
    button: {
      border: '1px solid rgba(128,128,128,0.45)',
      borderRadius: '8px',
      padding: '3px 10px',
      background: 'transparent',
      color: 'inherit',
      cursor: 'pointer',
      fontSize: '12px',
    },
    note: { opacity: 0.8, fontSize: '12px' },
  };

  if (phase === 'loading') {
    return React.createElement('div', { style: style.box }, translate('title'), ' …');
  }
  if (phase === 'failed') {
    return React.createElement('div', { style: style.box }, translate('loadFailed'));
  }
  if (models.length === 0) {
    return React.createElement('div', { style: style.box }, translate('empty'));
  }

  const picked = checked.length;
  const header = React.createElement('div', {
    style: style.head,
    onClick: () => setExpanded((current) => !current),
    role: 'button',
    'aria-expanded': expanded,
    title: expanded ? translate('collapse') : translate('expand'),
  },
  React.createElement('span', { style: style.chevron }, expanded ? '▾' : '▸'),
  React.createElement('span', { style: style.title }, translate('title')),
  React.createElement('span', { style: style.summary },
    `${translate('summaryPrefix')} ${picked} / ${models.length}`));

  if (!expanded) return React.createElement('div', { style: style.box }, header);

  return React.createElement('div', { style: style.box },
    header,
    React.createElement('div', { style: style.hint }, translate('hint')),
    React.createElement('div', { style: style.grid },
      ...models.map((model) => {
        const check = checks[model.id] ?? { status: 'idle' };
        const badge = model.reviewBadge ?? model.badge;
        return React.createElement('div', { key: model.id, style: style.row },
          React.createElement('input', {
            type: 'checkbox',
            checked: checked.includes(model.id),
            onChange: () => toggle(model.id),
            'aria-label': model.name ?? model.id,
          }),
          React.createElement('span', { style: style.name, title: model.id }, model.name ?? model.id),
          badge === undefined
            ? null
            : React.createElement('span', { style: style.badge(badge.tone) }, badgeText(badge)),
          React.createElement('button', {
            type: 'button',
            style: style.test(check.status),
            title: check.detail ?? translate('check'),
            disabled: busy === 'test' || check.status === 'running',
            onClick: () => void testOne(model),
          }, check.status === 'running'
            ? '…'
            : check.status === 'pass' ? '✓' : check.status === 'fail' ? '✗' : translate('check')),
        );
      })),
    React.createElement('div', { style: style.actions },
      React.createElement('button', {
        type: 'button', style: style.button, disabled: busy !== undefined, onClick: () => void refresh(),
      }, busy === 'refresh' ? translate('refreshBusy') : translate('refresh')),
      React.createElement('button', {
        type: 'button', style: style.button, disabled: busy !== undefined || picked === 0, onClick: () => void testPicked(),
      }, busy === 'test' ? `${translate('testingPrefix')}…` : translate('testPicked')),
      React.createElement('button', {
        type: 'button', style: style.button, disabled: busy !== undefined, onClick: () => void save(),
      }, busy === 'save' ? translate('saving') : translate('save')),
      note === undefined ? null : React.createElement('span', { style: style.note }, note),
    ),
  );
}

/** Activate the Client half. */
function apply(ctx) {
  ctxRef = ctx;
  translate = ctx.locale.bind(NS);
  ctx.effect(() => ctx.locale.register(NS, DICT), 'qwenai-cloud-cn: dictionaries');
  ctx.effect(() => insertStyles(), 'qwenai-cloud-cn: selector accent');
  ctx.slots.inject('settings.models.provider-card', () => ctx.slots.register({
    name: 'settings.models.provider-card',
    key: NS,
    locale: NS,
  }, ModelPicker));
}

window.__ModuleLoader__.load({
  id: PACKAGE,
  factory(require) {
    React = require('react');
    return {
      inject: ['locale', 'slots', 'remote', 'remote.settings'],
      apply,
    };
  },
});
