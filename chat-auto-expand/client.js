window.__ModuleLoader__.load({
  id: '@local/chat-auto-expand',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    // Chat rows render inside a `display: contents` anchor carrying the slot key.
    const FLOW = '[data-slot="conversation.chat.flow"]';
    // Chat-owned toggles only: disclosure rows/buttons, the process-group header, and the
    // Turn control. Listing them explicitly keeps menus and popovers out of the sweep.
    const COLLAPSED = [
      '[data-disclosure-row][aria-expanded="false"]',
      '[data-disclosure-header] button[aria-expanded="false"]',
      '[data-step-process] button[aria-expanded="false"]',
      'button[data-turn-process][aria-expanded="false"]',
    ].join(', ');
    // Toggles the reader closed themselves; everything else stays open, including rows
    // that collapse on their own when a streaming step is replaced or remounted.
    const manual = new WeakSet();

    // Header toggle state: true while the transcript work-details mode keeps every step open.
    let autoExpand = true;
    // Session of the dock this module renders in; the subagent watcher follows it.
    let activeSessionId = null;

    /** Owner row of a leading toggle, so both disclosure variants share one manual flag. */
    function ownerOf(element) {
      return element.closest('[data-disclosure-row]') ?? element;
    }

    /** Scrollable ancestor of the transcript when the Chat shares the conversation scrollport. */
    function scrollport() {
      const flow = document.querySelector(FLOW);
      if (flow === null) return null;
      let node = flow.parentElement;
      while (node !== null && node !== document.body) {
        const style = window.getComputedStyle(node);
        if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && node.scrollHeight > node.clientHeight + 4) return node;
        node = node.parentElement;
      }
      return null;
    }

    function atBottom(element) {
      return element.scrollHeight - element.scrollTop - element.clientHeight <= 80;
    }

    /** Reopen every collapsed chat toggle the reader did not close. */
    function expand() {
      if (!autoExpand) return;
      for (const flow of document.querySelectorAll(FLOW)) {
        for (const toggle of flow.querySelectorAll(COLLAPSED)) {
          if (!toggle.isConnected) continue;
          if (manual.has(ownerOf(toggle))) continue;
          toggle.click();
        }
      }
    }

    const SUBAGENT_RESOURCE = 'dsh-resource://subagentchat/session/';

    /** Same address shape the subagent header builds for its sidebar arrow. */
    function subagentAddress(parentId, childId, mode) {
      const query = new URLSearchParams({
        parent: parentId,
        mode: mode === 'continuable' ? 'continuable' : 'one-shot',
      });
      return `${SUBAGENT_RESOURCE}${encodeURIComponent(childId)}?${query}`;
    }

    const TOGGLE_CSS = [
      '.dsh-ae-proc{display:inline-flex;align-items:center;gap:5px;height:28px;padding:0 8px;border:0;',
      'border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-secondary);',
      'font-family:inherit;font-size:12px;line-height:18px;font-weight:500;white-space:nowrap;cursor:pointer;',
      'transition:background-color 100ms ease,color 100ms ease}',
      '.dsh-ae-proc:hover{background:var(--dsw-alias-interactive-bg-hover,var(--dsw-alias-bg-layer-2));color:var(--dsw-alias-label-primary)}',
      '.dsh-ae-proc:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,currentColor);',
      'outline-offset:var(--dsw-focus-ring-offset,1px)}',
      '.dsh-ae-proc[data-collapsed="true"]{color:var(--dsw-alias-label-tertiary)}',
      '.dsh-ae-proc-caret{font-size:9px;line-height:1}',
      '@media (max-width:1000px){.dsh-ae-proc-label{display:none}}',
    ].join('');

    function isChinese() {
      return typeof navigator !== 'undefined' && /^zh/i.test(navigator.language ?? '');
    }

    /** Invisible dock registration; also the per-session anchor for the subagent watcher. */
    function Marker(props) {
      if (props !== null && typeof props === 'object' && typeof props.sessionId === 'string') {
        activeSessionId = props.sessionId;
      }
      return null;
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // The settings service may arrive after this plugin at boot; resolve it lazily.
        let form;
        let policyStarted = false;
        const resolveForm = () => {
          if (form !== undefined) return form;
          try {
            const forms = ctx.get('configForms');
            if (forms === undefined) return undefined;
            form = forms.get('ui-chat');
          } catch (error) {
            form = undefined;
          }
          return form;
        };
        const readView = () => {
          const current = resolveForm();
          if (current === undefined) return undefined;
          try {
            const value = current.getSnapshot()?.value;
            return typeof value?.transcriptView === 'string' ? value.transcriptView : undefined;
          } catch (error) {
            return undefined;
          }
        };
        const startPolicy = () => {
          const current = resolveForm();
          if (current === undefined || policyStarted) return false;
          policyStarted = true;
          // Unknown until the Host settings document arrives; keep the transcript open meanwhile.
          const initial = readView();
          if (initial !== undefined) autoExpand = initial === 'verbose';
          ctx.effect(() => current.subscribe(() => {
            const view = readView();
            if (view === undefined) return;
            const next = view === 'verbose';
            if (next === autoExpand) return;
            autoExpand = next;
            if (next) expand();
          }));
          return true;
        };
        startPolicy();
        const policyTimer = window.setInterval(() => {
          if (startPolicy()) window.clearInterval(policyTimer);
        }, 800);
        ctx.effect(() => () => window.clearInterval(policyTimer));

        ctx.effect(() => {
          const onClick = (event) => {
            if (!event.isTrusted) return;
            const target = event.target;
            if (!(target instanceof Element)) return;
            const toggle = target.closest('[data-disclosure-row], button[aria-expanded]');
            if (toggle === null) return;

            // The reader's own choice wins until the toggle remounts.
            const owner = ownerOf(toggle);
            manual.add(owner);
            window.setTimeout(() => {
              if (toggle.getAttribute('aria-expanded') !== 'false') manual.delete(owner);
            }, 300);

            // Expanding a row while reading the tail keeps the transcript pinned there.
            const scroller = scrollport();
            if (scroller === null || !atBottom(scroller)) return;
            for (const delay of [150, 450]) {
              window.setTimeout(() => {
                if (scroller.isConnected) scroller.scrollTop = scroller.scrollHeight;
              }, delay);
            }
          };
          document.addEventListener('click', onClick, true);

          const observer = new MutationObserver(expand);
          observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['aria-expanded'],
          });

          // A sweep catches toggles that collapse without a child or attribute mutation.
          const sweep = window.setInterval(expand, 800);
          expand();

          return () => {
            document.removeEventListener('click', onClick, true);
            observer.disconnect();
            window.clearInterval(sweep);
          };
        });

        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'auto-expand',
          order: 9,
        }, Marker));

        /** Everything the reader can fold inside the transcript. */
        const OPEN = [
          '[data-disclosure-row][aria-expanded="true"]',
          '[data-disclosure-header] button[aria-expanded="true"]',
          '[data-step-process] button[aria-expanded="true"]',
          'button[data-turn-process][aria-expanded="true"]',
        ].join(', ');

        /** Fold every Turn and every disclosure row that is still open. */
        const collapseTurns = () => {
          for (const flow of document.querySelectorAll(FLOW)) {
            for (const control of flow.querySelectorAll(OPEN)) {
              if (!control.isConnected || control.disabled === true) continue;
              control.click();
              control.blur();
            }
          }
        };

        /** Drive the work-details mode and make the folds real, not just the control. */
        const applyMode = (collapsedNow) => {
          const current = resolveForm();
          if (current === undefined) return;
          try {
            Promise.resolve(current.set('transcriptView', collapsedNow ? 'standard' : 'verbose')).catch(() => {});
          } catch (error) {
            // A read-only Host document refuses the write; the toggle stays as it was.
          }
          window.setTimeout(collapsedNow ? collapseTurns : expand, 150);
          window.setTimeout(collapsedNow ? collapseTurns : expand, 600);
          window.setTimeout(collapsedNow ? collapseTurns : expand, 1200);
        };

        /** Header control: one click folds every completed Turn, the next reopens every step. */
        function ProcessToggle() {
          const [view, setView] = React.useState(() => readView());
          const [ready, setReady] = React.useState(() => resolveForm() !== undefined);
          React.useEffect(() => {
            const current = resolveForm();
            if (current === undefined) {
              // The settings service may not exist yet; retry until it does.
              const timer = window.setInterval(() => {
                if (resolveForm() === undefined) return;
                window.clearInterval(timer);
                startPolicy();
                setReady(true);
              }, 800);
              return () => window.clearInterval(timer);
            }
            startPolicy();
            const update = () => setView(readView());
            update();
            return current.subscribe(update);
          }, [ready]);
          if (!ready) return null;
          const collapsed = view !== undefined && view !== 'verbose';
          const onClick = () => { applyMode(!collapsed); };
          const label = isChinese() ? '流程' : 'Process';
          const title = collapsed
            ? (isChinese() ? '展开所有流程' : 'Expand all process steps')
            : (isChinese() ? '收起所有流程' : 'Collapse all process steps');
          return h(React.Fragment, null,
            h('style', { key: 'style' }, TOGGLE_CSS),
            h('button', {
              key: 'button',
              type: 'button',
              className: 'dsh-ae-proc',
              title,
              'aria-pressed': collapsed ? 'true' : 'false',
              'data-collapsed': collapsed ? 'true' : 'false',
              onClick,
            },
              h('span', { key: 'label', className: 'dsh-ae-proc-label' }, label),
              h('span', { key: 'caret', className: 'dsh-ae-proc-caret', 'aria-hidden': 'true' }, collapsed ? '▸' : '▾'),
            ),
          );
        }

        const HEADER_KEY = 'conversation.session.header.utilities';
        let headerWaiting = false;
        const headerRegistered = () => {
          try {
            return ctx.slots.entries(HEADER_KEY).some((entry) => entry.options.id === 'chat-auto-expand');
          } catch (error) {
            return false;
          }
        };
        const ensureHeader = () => {
          if (headerWaiting || headerRegistered()) return;
          headerWaiting = true;
          try {
            ctx.slots.inject(HEADER_KEY, () => {
              headerWaiting = false;
              return ctx.slots.register({
                name: HEADER_KEY,
                id: 'chat-auto-expand',
                order: -10,
              }, ProcessToggle);
            });
          } catch (error) {
            headerWaiting = false;
          }
        };
        ensureHeader();
        const headerTimer = window.setInterval(ensureHeader, 2500);
        ctx.effect(() => () => window.clearInterval(headerTimer));

        // Invisible liveness mark so a missing header control can be told apart from a module
        // that never applied at boot.
        try {
          ctx.slots.inject('shell.overlay', () => ctx.slots.register({
            name: 'shell.overlay',
            id: 'chat-auto-expand-alive',
          }, () => null));
        } catch (error) {
          // The overlay slot is optional.
        }

        // Mirror a running subagent into the right Sidebar and remove that tab on completion.

        // Mirror a running subagent into the right Sidebar and remove that tab on completion.
        ctx.effect(() => {
          const sessions = ctx.get('sessions');
          const sidebar = ctx.get('sidebarRight');
          if (sessions === undefined || sidebar === undefined) return () => {};

          const watched = new Map();
          const started = new Set();
          let lastRefresh = 0;

          const tabsOf = (sessionId) => {
            try {
              return sidebar.tabsIn(sessionId) ?? [];
            } catch (error) {
              return [];
            }
          };

          const tick = () => {
            const sessionId = activeSessionId;
            if (typeof sessionId !== 'string' || sessionId === '') return;
            let snapshot;
            try {
              snapshot = sessions.list.getSnapshot();
            } catch (error) {
              return;
            }
            const projection = snapshot.projectionsBySession?.[sessionId];
            const catalog = projection?.values?.subagentCatalog;
            if (!Array.isArray(catalog)) {
              // The cascade is read on demand; ask for it while the parent turn is live.
              if (snapshot.byId?.[sessionId]?.running === true && Date.now() - lastRefresh > 6000) {
                lastRefresh = Date.now();
                Promise.resolve(sessions.refreshProjections(sessionId)).catch(() => {});
              }
              return;
            }
            for (const entry of catalog) {
              if (entry === null || typeof entry !== 'object') continue;
              if (entry.mode === 'external') continue;
              const childId = entry.id;
              const running = snapshot.byId?.[childId]?.running === true;
              if (running && !started.has(childId)) {
                started.add(childId);
                const before = new Set(tabsOf(sessionId).map((tab) => tab.id));
                try {
                  sidebar.openResource(subagentAddress(sessionId, childId, entry.mode), {
                    kind: 'subagentchat',
                    preferNewPane: true,
                  });
                } catch (error) {
                  started.delete(childId);
                  continue;
                }
                window.setTimeout(() => {
                  try {
                    const fresh = tabsOf(sessionId).find((tab) => !before.has(tab.id));
                    if (fresh !== undefined) watched.set(childId, fresh.id);
                  } catch (error) {
                    // The tab list is best effort.
                  }
                }, 150);
              } else if (!running && watched.has(childId)) {
                const tabId = watched.get(childId);
                watched.delete(childId);
                started.delete(childId);
                try {
                  sidebar.closeIn(sessionId, tabId);
                } catch (error) {
                  // The reader may have closed it already.
                }
              }
            }
          };

          const timer = window.setInterval(tick, 2000);
          tick();
          return () => window.clearInterval(timer);
        });
      },
    };
  },
});
