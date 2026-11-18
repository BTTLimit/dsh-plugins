// Logic self-test for @local/open-in-default-app/client.js with stubbed browser/Host surfaces.
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const bundle = 'C:\\Users\\22710\\Documents\\deepseek-harness\\default-workspace\\open-in-default-app';
const source = fs.readFileSync(path.join(bundle, 'client.js'), 'utf8');

const listeners = [];
let definition;

class Element {
  constructor(inConversation) {
    this.inConversation = inConversation;
  }
  closest(selector) {
    return this.inConversation ? { selector } : null;
  }
}

const fakeWindow = { __ModuleLoader__: { load: (def) => { definition = def; } } };
const fakeDocument = {
  addEventListener: (type, listener, capture) => listeners.push({ type, listener, capture }),
  removeEventListener: () => {},
};

const sandbox = { window: fakeWindow, document: fakeDocument, Element, setTimeout, clearTimeout, decodeURIComponent, Promise, console };
vm.createContext(sandbox);
vm.runInContext(source, sandbox, { filename: 'client.js' });

if (definition === undefined) throw new Error('client module never registered');
if (definition.id !== '@local/open-in-default-app') throw new Error('unexpected module id: ' + definition.id);

const { apply, inject } = definition.factory();
if (typeof apply !== 'function') throw new Error('factory did not return apply');
if (!Array.isArray(inject)) throw new Error('factory did not return inject');

const results = [];
function check(label, condition, detail) {
  results.push({ label, ok: Boolean(condition), detail });
  console.log((condition ? 'PASS ' : 'FAIL ') + label + (detail === undefined ? '' : ' — ' + detail));
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

function harness(options = {}) {
  const calls = [];
  const service = {
    openResource(address, openOptions) {
      calls.push({ kind: 'sidebar', address, openOptions });
    },
  };
  const remote = {
    session: {
      async workspacePathApplications(request) {
        calls.push({ kind: 'list', path: request.path });
        if (options.listFails) return { ok: false };
        const applications = options.applications === undefined
          ? [{ id: 'VSCode.lua', name: 'Visual Studio Code', default: options.vsCodeDefault === true, icon: null }]
          : options.applications;
        return { ok: true, value: applications };
      },
      async openWorkspacePath(request) {
        calls.push({ kind: 'native', path: request.path, application: request.application });
        if (request.application !== undefined && options.explicitFails) return { ok: false };
        if (options.rejectNative) throw new Error('host refused');
        return { ok: options.nativeFails ? false : true };
      },
    },
  };
  const sessions = {
    list: { getSnapshot: () => ({ byId: { 'session-a': { cwd: 'C:\\ws' }, 'session-b': {} } }) },
  };
  const effects = [];
  const ctx = {
    sidebarRight: service,
    sessions,
    remote,
    effect: (factory) => {
      const dispose = factory();
      effects.push(dispose);
      return dispose;
    },
  };
  listeners.length = 0;
  apply(ctx);
  const clickInConversation = (inside) => {
    for (const entry of listeners) entry.listener({ target: new Element(inside) });
  };
  const disposeAll = () => { for (const dispose of effects) if (typeof dispose === 'function') dispose(); };
  return { calls, service, disposeAll, clickInConversation };
}

(async () => {
  // 1. A click in the conversation diverts a relative file address to the default app.
  {
    const h = harness({ applications: [] });
    h.clickInConversation(true);
    h.service.openResource('dsh-resource://file/session/session-a/src/app.txt');
    await tick();
    check('conversation click opens natively', h.calls.length === 1 && h.calls[0].kind === 'native', JSON.stringify(h.calls));
    check('relative path resolves against the workspace root', h.calls[0] && h.calls[0].path === 'C:\\ws\\src/app.txt', h.calls[0] && h.calls[0].path);
  }

  // 2. A click outside the conversation keeps the Sidebar preview.
  {
    const h = harness({ applications: [] });
    h.clickInConversation(false);
    h.service.openResource('dsh-resource://file/session/session-a/src/app.txt');
    check('outside click keeps the Sidebar', h.calls.length === 1 && h.calls[0].kind === 'sidebar', JSON.stringify(h.calls));
  }

  // 3. No click at all (programmatic open) keeps the Sidebar.
  {
    const h = harness({ applications: [] });
    h.service.openResource('dsh-resource://file/session/session-a/src/app.txt');
    check('unarmed open keeps the Sidebar', h.calls.length === 1 && h.calls[0].kind === 'sidebar', JSON.stringify(h.calls));
  }

  // 4. Non-file addresses ignore the armed click.
  {
    const h = harness({ applications: [] });
    h.clickInConversation(true);
    h.service.openResource('dsh-resource://plan/session/session-a/call-1');
    check('non-file address keeps the Sidebar', h.calls.length === 1 && h.calls[0].kind === 'sidebar', JSON.stringify(h.calls));
  }

  // 5. Absolute scope addresses pass through unchanged.
  {
    const h = harness({ applications: [] });
    h.clickInConversation(true);
    h.service.openResource('dsh-resource://file/absolute/C:/tools/run.txt');
    await tick();
    check('absolute address opens natively', h.calls[0] && h.calls[0].kind === 'native' && h.calls[0].path === 'C:/tools/run.txt', JSON.stringify(h.calls));
  }

  // 6. An encoded path and a query suffix decode and strip correctly.
  {
    const h = harness({ applications: [] });
    h.clickInConversation(true);
    h.service.openResource('dsh-resource://file/session/session-a/dir%20with%20space/a%23b.txt?x=1');
    await tick();
    check('encoded path decodes', h.calls[0] && h.calls[0].path === 'C:\\ws\\dir with space/a#b.txt', h.calls[0] && h.calls[0].path);
  }

  // 7. A listed preferred application opens the file even without an OS default association.
  {
    const h = harness();
    h.clickInConversation(true);
    h.service.openResource('dsh-resource://file/session/session-a/src/app.lua');
    await tick();
    check('preferred app is looked up for .lua', h.calls[0] && h.calls[0].kind === 'list', JSON.stringify(h.calls));
    check('preferred app opens explicitly', h.calls[1] && h.calls[1].kind === 'native' && h.calls[1].application === 'VSCode.lua', JSON.stringify(h.calls));
    check('no extra default open after a successful explicit open', h.calls.length === 2, JSON.stringify(h.calls));
  }

  // 8. A preferred application that is already the default uses the plain open.
  {
    const h = harness({ vsCodeDefault: true });
    h.clickInConversation(true);
    h.service.openResource('dsh-resource://file/session/session-a/src/app.lua');
    await tick();
    check('default app skips the explicit id', h.calls[1] && h.calls[1].kind === 'native' && h.calls[1].application === undefined, JSON.stringify(h.calls));
  }

  // 9. A handler list without the preferred application uses the plain open.
  {
    const h = harness({ applications: [{ id: 'lua_auto_file', name: 'Lua', default: false, icon: null }] });
    h.clickInConversation(true);
    h.service.openResource('dsh-resource://file/session/session-a/src/app.lua');
    await tick();
    check('missing preferred app uses the default', h.calls[1] && h.calls[1].kind === 'native' && h.calls[1].application === undefined, JSON.stringify(h.calls));
  }

  // 10. A failed explicit open retries the plain open.
  {
    const h = harness({ explicitFails: true });
    h.clickInConversation(true);
    h.service.openResource('dsh-resource://file/session/session-a/src/app.lua');
    await tick();
    const natives = h.calls.filter((call) => call.kind === 'native');
    check('failed explicit open retries the default', natives.length === 2 && natives[1].application === undefined, JSON.stringify(h.calls));
  }

  // 11. The handler list is queried once per extension for the page's life.
  {
    const h = harness();
    h.clickInConversation(true);
    h.service.openResource('dsh-resource://file/session/session-a/src/one.lua');
    await tick();
    h.clickInConversation(true);
    h.service.openResource('dsh-resource://file/session/session-a/src/two.lua');
    await tick();
    const lists = h.calls.filter((call) => call.kind === 'list');
    check('association class queried once', lists.length === 1, JSON.stringify(lists.length));
  }

  // 12. A refused Host falls back to the Sidebar preview, preserving the line parameter.
  {
    const h = harness({ applications: [], rejectNative: true });
    h.clickInConversation(true);
    h.service.openResource('dsh-resource://file/session/session-a/src/app.txt', { params: { line: 3 } });
    await tick();
    check('refused Host falls back', h.calls.length === 2 && h.calls[1].kind === 'sidebar', JSON.stringify(h.calls));
    check('fallback preserves the line parameter', h.calls[1] && h.calls[1].openOptions && h.calls[1].openOptions.params.line === 3, JSON.stringify(h.calls[1] && h.calls[1].openOptions));
  }

  // 13. A Host that reports failure (not throw) also falls back.
  {
    const h = harness({ applications: [], nativeFails: true });
    h.clickInConversation(true);
    h.service.openResource('dsh-resource://file/session/session-a/src/app.txt');
    await tick();
    check('reported failure falls back', h.calls.length === 2 && h.calls[1].kind === 'sidebar', JSON.stringify(h.calls));
  }

  // 14. A session without a known cwd cannot resolve and falls back.
  {
    const h = harness({ applications: [] });
    h.clickInConversation(true);
    h.service.openResource('dsh-resource://file/session/session-b/src/app.txt');
    await tick();
    check('unknown cwd falls back', h.calls.length === 1 && h.calls[0].kind === 'sidebar', JSON.stringify(h.calls));
  }

  // 15. A failing handler query still opens with the default application.
  {
    const h = harness({ listFails: true });
    h.clickInConversation(true);
    h.service.openResource('dsh-resource://file/session/session-a/src/app.lua');
    await tick();
    const natives = h.calls.filter((call) => call.kind === 'native');
    check('failed query uses the default', natives.length === 1 && natives[0].application === undefined, JSON.stringify(h.calls));
  }

  // 16. Disposal restores the original service method and stops listening.
  {
    const h = harness({ applications: [] });
    const patched = h.service.openResource;
    h.disposeAll();
    check('disposal restores openResource', h.service.openResource !== patched && typeof h.service.openResource === 'function', String(h.service.openResource));
    h.service.openResource('dsh-resource://file/session/session-a/src/app.txt');
    check('disposed service opens in the Sidebar', h.calls.length === 1 && h.calls[0].kind === 'sidebar', JSON.stringify(h.calls));
  }

  // 17. The armed flag expires after the click task.
  {
    const h = harness({ applications: [] });
    h.clickInConversation(true);
    await tick();
    h.service.openResource('dsh-resource://file/session/session-a/src/app.txt');
    check('stale click does not divert', h.calls.length === 1 && h.calls[0].kind === 'sidebar', JSON.stringify(h.calls));
  }

  const failed = results.filter((result) => !result.ok);
  console.log('--- ' + (results.length - failed.length) + '/' + results.length + ' passed');
  process.exit(failed.length === 0 ? 0 : 1);
})();
