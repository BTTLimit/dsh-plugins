window.__ModuleLoader__.load({
  id: '@local/content-search',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const PANEL_ID = 'content-search'
    const HIGHLIGHT = 'dsh-content-search'
    const STYLE_ID = 'dsh-content-search-style'
    const TOAST_ID = 'dsh-content-search-toast'
    const SCROLL = '[data-conversation-scroll]'
    const SESSION_ROOT = '[data-conversation-session]'
    const SEARCH_DEBOUNCE_MS = 220
    const SESSION_WAIT_MS = 4000
    const HIGHLIGHT_POLL_MS = 150
    const MAX_RANGES = 400
    const MAX_HISTORY_PAGES = 8
    const HISTORY_PAGE_WAIT_MS = 350
    const KEEPALIVE_TICKS = 6
    const KEEPALIVE_MS = 600

    const isZh = (ctx) => {
      try {
        return /^zh/i.test(ctx.locale?.getLocale?.().id ?? navigator.language ?? '')
      } catch (error) {
        return /^zh/i.test(navigator.language ?? '')
      }
    }

    const strings = (ctx) => (isZh(ctx)
      ? {
        title: '内容搜索',
        placeholder: '搜索所有会话的消息内容…',
        idle: '输入关键词，检索所有会话的正文',
        searching: '搜索中…',
        empty: '没有命中',
        error: '搜索失败：',
        working: '已打开会话，正在定位…',
        hit: (n) => `已高亮 ${String(n)} 处命中`,
        hitAfterLoad: (page, n) => `命中在更早的历史里：已加载 ${String(page)} 轮，高亮 ${String(n)} 处`,
        none: '已打开会话，但没在已渲染的历史里找到这段文字（可向上滚动加载后再搜一次）',
        unsupported: '当前浏览器不支持高亮 API（CSS Custom Highlight）',
        clear: '清除高亮',
        more: '（结果已截断，试试更具体的关键词）',
        open: '打开',
        archivedBadge: '已归档',
        showArchived: (n) => `显示已归档（${String(n)}）`,
        hideArchived: '隐藏已归档',
        archivedBlocked: '这是已归档会话，先用「取消归档并打开」恢复它',
        unarchiveOpen: '取消归档并打开',
        unarchiveFailed: '取消归档失败：',
        results: (n) => `${String(n)} 条命中`,
        loadFailed: '加载更早历史失败：',
      }
      : {
        title: 'Content search',
        placeholder: 'Search message content across sessions…',
        idle: 'Type a keyword to search message bodies in every session',
        searching: 'Searching…',
        empty: 'No matches',
        error: 'Search failed: ',
        working: 'Opening the session and locating the match…',
        hit: (n) => `Highlighted ${String(n)} match(es)`,
        hitAfterLoad: (page, n) => `Match was in older history — loaded ${String(page)} more turn page(s), highlighted ${String(n)}`,
        none: 'The session opened, but the text is not in the rendered history yet — scroll up to load older turns and search again',
        unsupported: 'This browser has no CSS Custom Highlight support',
        clear: 'Clear highlight',
        more: '(results truncated — try a narrower keyword)',
        open: 'Open',
        archivedBadge: 'archived',
        showArchived: (n) => `Show archived (${String(n)})`,
        hideArchived: 'Hide archived',
        archivedBlocked: 'This session is archived — use "Unarchive and open" first',
        unarchiveOpen: 'Unarchive and open',
        unarchiveFailed: 'Unarchive failed: ',
        results: (n) => `${String(n)} match(es)`,
        loadFailed: 'Loading older history failed: ',
      })

    /** Literal text as a regular expression. */
    function escapeRegExp(value) {
      return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    }

    const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms) })

    function clearHighlight() {
      try {
        CSS.highlights?.delete(HIGHLIGHT)
      } catch (error) {
        // An absent Highlight API leaves nothing to clear.
      }
    }

    /** One painted transcript scrollport per open conversation. */
    function transcriptRoots() {
      const roots = []
      for (const element of document.querySelectorAll(SCROLL)) {
        const rect = element.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0) roots.push(element)
      }
      return roots
    }

    /** Every literal occurrence of `query` inside the rendered transcript. */
    function collectRanges(query) {
      const ranges = []
      const expression = new RegExp(escapeRegExp(query), 'gi')
      for (const root of transcriptRoots()) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
          acceptNode(node) {
            if (ranges.length >= MAX_RANGES) return NodeFilter.FILTER_REJECT
            const parent = node.parentElement
            if (parent === null) return NodeFilter.FILTER_REJECT
            if (parent.closest('script, style, textarea, input, .xterm') !== null) return NodeFilter.FILTER_REJECT
            if ((node.nodeValue ?? '').trim() === '') return NodeFilter.FILTER_REJECT
            return NodeFilter.FILTER_ACCEPT
          },
        })
        let node = walker.nextNode()
        while (node !== null && ranges.length < MAX_RANGES) {
          const value = node.nodeValue ?? ''
          expression.lastIndex = 0
          let match = expression.exec(value)
          while (match !== null && ranges.length < MAX_RANGES) {
            const range = document.createRange()
            range.setStart(node, match.index)
            range.setEnd(node, match.index + match[0].length)
            ranges.push(range)
            if (match[0].length === 0) expression.lastIndex += 1
            match = expression.exec(value)
          }
          node = walker.nextNode()
        }
        if (ranges.length >= MAX_RANGES) break
      }
      return ranges
    }

    function paint(ranges, scroll) {
      if (typeof Highlight === 'undefined' || typeof CSS === 'undefined' || CSS.highlights === null) return false
      try {
        CSS.highlights.set(HIGHLIGHT, new Highlight(...ranges.slice(0, MAX_RANGES)))
      } catch (error) {
        console.warn('[content-search] highlight registration failed:', error)
        return false
      }
      if (scroll) {
        const anchor = ranges[0]?.startContainer?.parentElement
        if (anchor !== null && anchor !== undefined && typeof anchor.scrollIntoView === 'function') {
          anchor.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' })
        }
      }
      return true
    }

    let toastTimer = null

    /** Short report near the composer, because the panel unmounts on navigation. */
    function showToast(text) {
      try {
        let node = document.getElementById(TOAST_ID)
        if (node === null) {
          node = document.createElement('div')
          node.id = TOAST_ID
          node.setAttribute('role', 'status')
          node.style.cssText = [
            'position: fixed',
            'left: 50%',
            'bottom: 88px',
            'transform: translateX(-50%)',
            'z-index: 2147483000',
            'max-width: 72vw',
            'padding: 8px 12px',
            'border-radius: 8px',
            'border: 1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,0.35))',
            'background: var(--dsw-alias-bg-elevated, rgba(32,32,32,0.94))',
            'color: var(--dsw-alias-text-primary, inherit)',
            'font-size: 12px',
            'line-height: 1.5',
            'box-shadow: 0 6px 20px rgba(0,0,0,0.22)',
            'pointer-events: none',
            'opacity: 0',
            'transition: opacity 160ms ease',
          ].join(';')
          document.body.appendChild(node)
        }
        node.textContent = text
        node.style.opacity = '1'
        clearTimeout(toastTimer)
        toastTimer = setTimeout(() => { node.style.opacity = '0' }, 4200)
      } catch (error) {
        // Reporting must never break the navigation the user asked for.
      }
    }

    function hideToast() {
      try {
        const node = document.getElementById(TOAST_ID)
        if (node !== null) node.style.opacity = '0'
      } catch (error) {
        // Nothing to hide.
      }
    }

    /** Whether the main view currently shows the Session we opened. */
    function showsSession(sessionId) {
      for (const element of document.querySelectorAll(SESSION_ROOT)) {
        const rect = element.getBoundingClientRect()
        if (rect.width <= 0 || rect.height <= 0) continue
        if (element.getAttribute('data-conversation-session') === sessionId) return true
      }
      return false
    }

    function installStyle() {
      if (document.getElementById(STYLE_ID) !== null) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = [
        `::highlight(${HIGHLIGHT}) {`,
        '  background-color: rgba(255, 199, 0, 0.55);',
        '  color: inherit;',
        '  text-decoration: underline;',
        '  text-decoration-color: rgba(196, 132, 0, 0.95);',
        '}',
      ].join('\n')
      document.head.appendChild(style)
    }

    /** Snapshot of one Client observable, re-read whenever it notifies. */
    function useSnapshot(observable) {
      const [, bump] = React.useState(0)
      React.useEffect(() => {
        if (observable === undefined || observable === null || typeof observable.subscribe !== 'function') return undefined
        return observable.subscribe(() => { bump((value) => value + 1) })
      }, [observable])
      if (observable === undefined || observable === null || typeof observable.getSnapshot !== 'function') return undefined
      try {
        return observable.getSnapshot()
      } catch (error) {
        return undefined
      }
    }

    function createIcon(ctx) {
      function ContentSearchIcon({ size = 16, active = false }) {
        return h(
          'svg',
          {
            viewBox: '0 0 24 24',
            width: size,
            height: size,
            fill: 'none',
            'aria-hidden': true,
            style: { display: 'block', opacity: active ? 1 : 0.9 },
          },
          h('circle', { cx: 10.5, cy: 10.5, r: 6.5, stroke: 'currentColor', strokeWidth: 1.8 }),
          h('path', { d: 'M15.6 15.6 L20 20', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' }),
        )
      }
      ContentSearchIcon.displayName = 'ContentSearchIcon'
      return ContentSearchIcon
    }

    function createPanel(ctx) {
      // The main panel unmounts whenever another panel is selected, so the last
      // query and its results live here and are restored on the way back.
      const store = {
        query: '',
        showArchived: false,
        view: { items: [], hasMore: false, status: 'idle', error: null, notice: null },
      }
      let keeper = null

      function ContentSearchPanel() {
        const labels = strings(ctx)
        const [query, setQuery] = React.useState(store.query)
        const [view, setView] = React.useState(store.view)
        const [showArchived, setShowArchived] = React.useState(store.showArchived)

        const workspaceList = useSnapshot(ctx.workspaces?.list)
        const sessionList = useSnapshot(ctx.sessions?.list)
        const archived = new Set(Array.isArray(workspaceList?.archivedSessionIds) ? workspaceList.archivedSessionIds : [])
        const byId = sessionList?.byId ?? {}

        React.useEffect(() => { store.query = query }, [query])
        React.useEffect(() => { store.view = view }, [view])
        React.useEffect(() => { store.showArchived = showArchived }, [showArchived])
        React.useEffect(() => () => {
          if (keeper !== null) { clearInterval(keeper); keeper = null }
        }, [])

        React.useEffect(() => {
          const controller = new AbortController()
          const trimmed = query.trim()

          if (trimmed === '') {
            setView((current) => ({ ...current, items: [], hasMore: false, status: 'idle', error: null }))
            return () => { controller.abort() }
          }

          setView((current) => ({ ...current, status: 'searching', error: null }))
          const timer = setTimeout(() => {
            ctx.sessions.search(trimmed, controller.signal).then((outcome) => {
              if (controller.signal.aborted) return
              if (outcome !== null && typeof outcome === 'object' && outcome.ok === false) {
                throw new Error(outcome.error?.message ?? 'search failed')
              }
              const value = outcome !== null && typeof outcome === 'object' && 'value' in outcome ? outcome.value : outcome
              const items = Array.isArray(value?.items) ? value.items : []
              setView((current) => ({
                ...current,
                status: 'ready',
                items,
                hasMore: Boolean(value?.hasMore),
                error: null,
              }))
            }).catch((error) => {
              if (controller.signal.aborted) return
              setView((current) => ({ ...current, status: 'error', error: String(error?.message ?? error) }))
            })
          }, SEARCH_DEBOUNCE_MS)

          return () => {
            clearTimeout(timer)
            controller.abort()
          }
        }, [query])

        /** Keep the mark alive while React re-renders the transcript. */
        const keepAlive = (sessionId, keyword) => {
          if (keeper !== null) clearInterval(keeper)
          let tick = 0
          keeper = setInterval(() => {
            tick += 1
            if (tick > KEEPALIVE_TICKS) {
              clearInterval(keeper)
              keeper = null
              return
            }
            const ranges = collectRanges(keyword)
            if (ranges.length > 0) paint(ranges, false)
          }, KEEPALIVE_MS)
        }

        const locate = async (sessionId, keyword) => {
          const labelsNow = labels
          if (typeof Highlight === 'undefined' || typeof CSS === 'undefined' || CSS.highlights === null) {
            showToast(labelsNow.unsupported)
            return
          }
          const deadline = Date.now() + SESSION_WAIT_MS
          while (!showsSession(sessionId) && Date.now() < deadline) await sleep(HIGHLIGHT_POLL_MS)

          // The transcript paints progressively after the Session switches in, so
          // give the freshly loaded window a moment before touching history.
          let ranges = []
          for (let attempt = 0; attempt < 12; attempt++) {
            ranges = collectRanges(keyword)
            if (ranges.length > 0) break
            await sleep(HIGHLIGHT_POLL_MS)
          }
          if (ranges.length > 0) {
            paint(ranges, true)
            showToast(labelsNow.hit(ranges.length))
            keepAlive(sessionId, keyword)
            return
          }

          const binding = ctx.sessions?.binding?.(sessionId)
          const session = binding?.session
          if (session !== undefined && typeof session.loadOlder === 'function') {
            for (let page = 1; page <= MAX_HISTORY_PAGES; page++) {
              try {
                await session.loadOlder()
              } catch (error) {
                showToast(labelsNow.loadFailed + String(error?.message ?? error))
                return
              }
              await sleep(HISTORY_PAGE_WAIT_MS)
              ranges = collectRanges(keyword)
              if (ranges.length > 0) {
                paint(ranges, true)
                showToast(labelsNow.hitAfterLoad(page, ranges.length))
                keepAlive(sessionId, keyword)
                return
              }
            }
          }
          showToast(labelsNow.none)
          console.warn('[content-search] no rendered occurrence for', JSON.stringify(keyword), 'in', sessionId)
        }

        const open = React.useCallback((item) => {
          const keyword = query.trim()
          if (keyword === '' || item === undefined) return
          if (archived.has(item.sessionId)) {
            setView((current) => ({ ...current, notice: labels.archivedBlocked }))
            return
          }
          clearHighlight()
          hideToast()
          showToast(labels.working)
          setView((current) => ({ ...current, notice: labels.working }))
          ctx.uiWorkspace.openSession(item.sessionId)
          void locate(item.sessionId, keyword)
        }, [archived, labels, query])

        const restoreAndOpen = React.useCallback((item) => {
          const keyword = query.trim()
          if (item === undefined) return
          ctx.uiWorkspace.unarchiveSession(item.sessionId).then(() => {
            clearHighlight()
            setView((current) => ({ ...current, notice: labels.working }))
            ctx.uiWorkspace.openSession(item.sessionId)
            void locate(item.sessionId, keyword)
          }).catch((error) => {
            setView((current) => ({ ...current, notice: labels.unarchiveFailed + String(error?.message ?? error) }))
          })
        }, [labels])

        const openable = []
        const archivedHits = []
        for (const item of view.items) {
          const summary = byId[item.sessionId]
          if (summary !== undefined && summary.origin === 'subagent') continue
          if (archived.has(item.sessionId)) archivedHits.push(item)
          else openable.push(item)
        }
        const visible = showArchived ? openable.concat(archivedHits) : openable

        const titleOf = (sessionId) => {
          const summary = byId[sessionId]
          const candidate = summary?.title ?? summary?.displayTitle ?? summary?.projectionValues?.title
          return typeof candidate === 'string' && candidate.trim() !== '' ? candidate : undefined
        }

        const rowOf = (item, isArchived) => {
          const title = titleOf(item.sessionId)
          return h(
            'li',
            { key: `${item.sessionId}-${isArchived ? 'a' : 'o'}`, style: { margin: '0 0 6px' } },
            h('button', {
              type: 'button',
              onClick: () => { if (isArchived) restoreAndOpen(item); else open(item) },
              title: `${labels.open} ${item.sessionId}`,
              style: {
                display: 'block',
                width: '100%',
                boxSizing: 'border-box',
                textAlign: 'left',
                cursor: 'pointer',
                padding: '8px 10px',
                borderRadius: '8px',
                border: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,0.28))',
                background: 'var(--dsw-alias-bg-elevated, transparent)',
                color: 'inherit',
                font: 'inherit',
                lineHeight: 1.45,
                opacity: isArchived ? 0.85 : 1,
              },
            },
            title !== undefined ? h('div', { style: { fontWeight: 600, marginBottom: '3px' } }, title) : null,
            h('div', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, item.snippet),
            h('div', {
              style: {
                marginTop: '4px',
                display: 'flex',
                gap: '6px',
                alignItems: 'center',
                fontSize: '11px',
                opacity: 0.6,
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              },
            },
            h('span', null, item.sessionId.slice(0, 8)),
            isArchived
              ? h('span', {
                style: {
                  fontFamily: 'inherit',
                  padding: '0 5px',
                  borderRadius: '4px',
                  border: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,0.4))',
                },
              }, labels.archivedBadge)
              : null,
            ),
            ),
          )
        }

        const line = (() => {
          if (view.status === 'error') return labels.error + String(view.error)
          if (view.status === 'searching') return labels.searching
          if (view.status === 'ready') {
            if (visible.length === 0) {
              if (view.items.length > 0 && !showArchived) return labels.showArchived(archivedHits.length)
              return labels.empty
            }
            return view.hasMore ? labels.more : labels.results(visible.length)
          }
          return labels.idle
        })()

        return h(
          'div',
          {
            style: {
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              height: '100%',
              boxSizing: 'border-box',
              padding: '14px 16px 16px',
              overflow: 'hidden',
            },
          },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '8px' } },
            h('div', { style: { fontWeight: 600, fontSize: '13px' } }, labels.title),
            view.notice !== null
              ? h('button', {
                type: 'button',
                onClick: () => { clearHighlight(); setView((current) => ({ ...current, notice: null })) },
                style: {
                  marginLeft: 'auto',
                  cursor: 'pointer',
                  background: 'transparent',
                  border: 'none',
                  color: 'inherit',
                  opacity: 0.65,
                  font: 'inherit',
                  fontSize: '11px',
                  textDecoration: 'underline',
                },
              }, labels.clear)
              : null,
          ),
          h('input', {
            autoFocus: true,
            value: query,
            placeholder: labels.placeholder,
            onChange: (event) => { setQuery(event.target.value) },
            onKeyDown: (event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              open(openable[0])
            },
            style: {
              boxSizing: 'border-box',
              width: '100%',
              padding: '7px 10px',
              borderRadius: '8px',
              border: '1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,0.35))',
              background: 'var(--dsw-alias-bg-base, transparent)',
              color: 'inherit',
              font: 'inherit',
              outline: 'none',
            },
          }),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', fontSize: '11px', opacity: 0.65, minHeight: '14px' } },
            h('span', { style: { flex: '1 1 auto' } }, view.notice ?? line),
            archivedHits.length > 0
              ? h('button', {
                type: 'button',
                onClick: () => { setShowArchived((value) => !value) },
                style: {
                  flex: '0 0 auto',
                  cursor: 'pointer',
                  background: 'transparent',
                  border: 'none',
                  color: 'inherit',
                  opacity: 0.9,
                  font: 'inherit',
                  fontSize: '11px',
                  textDecoration: 'underline',
                },
              }, showArchived ? labels.hideArchived : labels.showArchived(archivedHits.length))
              : null,
          ),
          h('ol', {
            style: {
              listStyle: 'none',
              margin: 0,
              padding: 0,
              overflowY: 'auto',
              flex: '1 1 auto',
              minHeight: 0,
            },
          }, visible.map((item) => rowOf(item, archived.has(item.sessionId)))),
        )
      }
      ContentSearchPanel.displayName = 'ContentSearchPanel'
      return ContentSearchPanel
    }

    return {
      inject: ['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace'],
      apply(ctx) {
        const Icon = createIcon(ctx)
        const Panel = createPanel(ctx)

        ctx.effect(() => {
          installStyle()
          return () => {
            const style = document.getElementById(STYLE_ID)
            if (style !== null) style.remove()
            const toast = document.getElementById(TOAST_ID)
            if (toast !== null) toast.remove()
            clearHighlight()
          }
        }, 'content-search: highlight style')

        ctx.effect(() => ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 20,
          label: () => strings(ctx).title,
        }, Icon)), 'content-search: sidebar panel row')

        ctx.effect(() => ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
        }, Panel)), 'content-search: main panel')
      },
    }
  },
})
