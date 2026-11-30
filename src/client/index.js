/**
 * Client half of dsh-plugin-qwenai-cloud-cn.
 *
 * One contribution: a model picker inside the provider card on Settings →
 * Models. It lists what the route currently offers and writes the chosen
 * subset into this plugin's config (`providers.<route>.visibleModels`), which
 * is what the Host adapter filters the chat selector by.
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
    hint: '只勾选你真正想在模型选择器里看到的模型。保存后立即生效。',
    all: '全部',
    save: '保存',
    saving: '保存中…',
    saved: '已保存',
    failed: '保存失败',
    loadFailed: '读取模型列表失败',
    empty: '这个端点没有返回可选的对话模型。',
    ready: '可自动审查',
    unverified: '未适配自动审查',
  },
  en: {
    title: 'Models offered in chat',
    hint: 'Tick only the models you want in the model selector. Saving applies immediately.',
    all: 'All',
    save: 'Save',
    saving: 'Saving…',
    saved: 'Saved',
    failed: 'Save failed',
    loadFailed: 'Could not load the model list',
    empty: 'This endpoint returned no chat models.',
    ready: 'auto-review ready',
    unverified: 'auto-review unverified',
  },
};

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

/**
 * Read the route's unfiltered offer and the saved subset.
 *
 * The session catalog is already narrowed to the saved subset, so it cannot
 * show a model that is available to add back; the Host route carries the full
 * offer. `settings.describe` supplies the revision a write must echo.
 */
async function readPanel() {
  const response = await fetch('/qwenai-cloud-cn/api/models', {
    credentials: 'same-origin',
    headers: { accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body = await response.json();
  const models = Array.isArray(body.models) ? body.models : [];
  const offered = new Set(models.map((model) => model.id));
  const saved = Array.isArray(body.visible) ? body.visible.filter((id) => offered.has(id)) : [];
  let selected = saved.length > 0 ? saved : models.map((model) => model.id);
  let revision;
  try {
    const described = await ctxRef.remote.settings.describe();
    const view = described?.ok ? described.value : undefined;
    const namespace = view?.namespaces?.find((entry) => entry.ns === NS);
    if (typeof namespace?.revision === 'number') revision = namespace.revision;
    const current = namespace?.value?.providers?.[ROUTE]?.visibleModels;
    if (Array.isArray(current) && current.length > 0) {
      selected = current.filter((id) => offered.has(id));
    }
  } catch {
    // Without a readable settings view the write still needs a revision, so
    // one is re-read immediately before saving.
  }
  return { models, selected, revision };
}

/** The provider-card picker. */
function ModelPicker() {
  const [phase, setPhase] = React.useState('loading');
  const [models, setModels] = React.useState([]);
  const [checked, setChecked] = React.useState([]);
  const [revision, setRevision] = React.useState(undefined);
  const [note, setNote] = React.useState(undefined);

  const refresh = React.useCallback(async () => {
    setPhase('loading');
    try {
      const next = await readPanel();
      setModels(next.models);
      setChecked(next.selected);
      setRevision(next.revision);
      setPhase('ready');
    } catch {
      setPhase('failed');
    }
  }, []);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const toggle = (id) => {
    setChecked((current) => (current.includes(id)
      ? current.filter((value) => value !== id)
      : models.map((model) => model.id).filter((value) => value === id || current.includes(value))));
    setNote(undefined);
  };

  const save = async () => {
    setPhase('saving');
    try {
      // The write requires the revision it is based on; re-read when the first
      // read could not supply one.
      const expected = revision ?? (await readPanel()).revision;
      await ctxRef.remote.settings.mutate(NS, [{
        op: 'set',
        path: ['providers', ROUTE, 'visibleModels'],
        value: checked,
      }], expected);
      setPhase('ready');
      setNote(translate('saved'));
    } catch (error) {
      setPhase('ready');
      setNote(`${translate('failed')}: ${String(error?.message ?? error)}`);
    }
  };

  const style = {
    box: {
      border: '1px solid rgba(128,128,128,0.35)',
      borderRadius: '10px',
      padding: '12px 14px',
      marginTop: '12px',
      display: 'flex',
      flexDirection: 'column',
      gap: '8px',
      fontSize: '13px',
    },
    head: { fontWeight: 600 },
    hint: { opacity: 0.72, fontSize: '12px' },
    row: { display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' },
    badge: (tone) => ({
      marginLeft: 'auto',
      fontSize: '11px',
      opacity: tone === 'warning' ? 0.95 : 0.72,
      color: tone === 'warning' ? '#c2410c' : 'inherit',
    }),
    actions: { display: 'flex', alignItems: 'center', gap: '10px', marginTop: '4px' },
    button: {
      border: '1px solid rgba(128,128,128,0.45)',
      borderRadius: '8px',
      padding: '4px 12px',
      background: 'transparent',
      color: 'inherit',
      cursor: 'pointer',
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

  return React.createElement('div', { style: style.box },
    React.createElement('div', { style: style.head }, translate('title')),
    React.createElement('div', { style: style.hint }, translate('hint')),
    ...models.map((model) => React.createElement(
      'label',
      { key: model.id, style: style.row },
      React.createElement('input', {
        type: 'checkbox',
        checked: checked.includes(model.id),
        onChange: () => toggle(model.id),
      }),
      React.createElement('span', null, model.name ?? model.id),
      model.badge === undefined
        ? null
        : React.createElement('span', { style: style.badge(model.badge.tone) }, badgeText(model.badge)),
    )),
    React.createElement('div', { style: style.actions },
      React.createElement('button', {
        type: 'button',
        style: style.button,
        disabled: phase === 'saving',
        onClick: () => void save(),
      }, phase === 'saving' ? translate('saving') : translate('save')),
      note === undefined ? null : React.createElement('span', { style: style.note }, note),
    ),
  );
}

/** Activate the Client half. */
function apply(ctx) {
  ctxRef = ctx;
  translate = ctx.locale.bind(NS);
  ctx.effect(() => ctx.locale.register(NS, DICT), 'qwenai-cloud-cn: dictionaries');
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
      inject: ['locale', 'slots', 'remote', 'remote.settings', 'remote.session'],
      apply,
    };
  },
});