window.__ModuleLoader__.load({
  id: '@local/chat-turn-nav',
  factory() {
    // Chat rows render inside a `display: contents` anchor carrying the slot key.
    const FLOW = '[data-slot="conversation.chat.flow"]';
    // One Chat plus its composer: the composer and rail sit outside the flow, inside this.
    const CHAT = '[data-conversation-content]';
    // Shared scrollport the Chat binds to; a docked pane without it scrolls its own box.
    const SCROLL = '[data-conversation-scroll]';
    // Depth under the scrollport top where the Chat decides which Turn is being read.
    const READ_LINE_MAX = 96;
    // Gap a jumped-to Turn keeps under the scrollport top, matching the Turn rail's landing.
    const ALIGN_INSET = 24;
    // Distance from the floor that counts as following the tail, where the rail's last mark is active.
    const FLOOR_BAND = 25;
    // How long a landed Turn keeps the next step relative to it while the smooth scroll settles.
    const LATCH_MS = 1600;
    // Composer, dialog fields, and terminals keep their own caret and readline keys.
    const FOREIGN_INPUT = '.xterm';

    const reduceMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

    /** Whether the shortcut would collide with text editing in this element. */
    function isEditable(element) {
      if (!(element instanceof Element)) return false;
      if (element.isContentEditable) return true;
      return element.tagName === 'INPUT' || element.tagName === 'TEXTAREA' || element.tagName === 'SELECT';
    }

    /** Painted box, so rows that fold to zero height drop out of the ladder. */
    function painted(element) {
      if (element.hasAttribute('hidden')) return false;
      const rect = element.getBoundingClientRect();
      return rect.height > 0 && rect.width > 0;
    }

    /** Scrollport that actually moves this Chat flow. */
    function scrollport(flow) {
      const shared = flow.closest(SCROLL);
      if (shared !== null && shared.scrollHeight > shared.clientHeight + 4) return shared;
      let node = flow.parentElement;
      while (node !== null && node !== document.body) {
        const style = getComputedStyle(node);
        if (/(auto|scroll|overlay)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 4) return node;
        node = node.parentElement;
      }
      return null;
    }

    /**
     * Rows of one flow in document order, with their Turn number. Only the outermost row of a
     * Turn counts: a collapsed work group nests its own rows.
     */
    function flowRows(flow) {
      const rows = [];
      for (const row of flow.querySelectorAll('[data-chat-turn]')) {
        const parent = row.parentElement?.closest('[data-chat-turn]');
        if (parent !== null && parent !== undefined && flow.contains(parent)) continue;
        const turn = Number(row.dataset.chatTurn);
        if (!Number.isSafeInteger(turn)) continue;
        if (!painted(row)) continue;
        rows.push({ row, turn });
      }
      return rows;
    }

    /** One stop per Turn — the same step the Turn rail shows as a mark. */
    function stops(flow) {
      const order = [];
      const byTurn = new Map();
      for (const { row, turn } of flowRows(flow)) {
        const current = byTurn.get(turn);
        if (current === undefined) {
          byTurn.set(turn, row);
          order.push(turn);
        } else if (row.dataset.chatFlowKind === 'user' && current.dataset.chatFlowKind !== 'user') {
          // A Turn is anchored on its prompt, not on a Turn control that may paint first.
          byTurn.set(turn, row);
        }
      }
      return order.map((turn) => ({ turn, row: byTurn.get(turn) }));
    }

    /** Index of the stop holding the reading line; the last Turn above it. */
    function readingIndex(ladder, scroller) {
      const frame = scroller.getBoundingClientRect();
      const line = frame.top + Math.min(READ_LINE_MAX, scroller.clientHeight * 0.2);
      let index = 0;
      for (let position = 0; position < ladder.length; position += 1) {
        if (ladder[position].row.getBoundingClientRect().top > line) break;
        index = position;
      }
      return index;
    }

    /** One flash of the Turn ring; returns its animation for disposal. */
    function ring(row) {
      if (reduceMotion() || typeof row.animate !== 'function') return null;
      const colour = 'var(--dsw-alias-state-business-primary, currentColor)';
      try {
        return row.animate([
          { outline: `1px solid ${colour}`, outlineOffset: '-1px' },
          { outline: '1px solid transparent', outlineOffset: '-1px' },
        ], { duration: 1100, easing: 'ease-out' });
      } catch (error) {
        return null;
      }
    }

    /** A Chat surface the shortcut may drive. */
    function surfaceOf(flow) {
      if (flow === null || !flow.isConnected || flow.childElementCount === 0) return null;
      const scroller = scrollport(flow);
      if (scroller === null) return null;
      const frame = scroller.getBoundingClientRect();
      if (frame.width < 1 || frame.height < 1) return null;
      if (frame.bottom < 0 || frame.top > window.innerHeight) return null;
      return { flow, scroller };
    }

    /** The Chat whose flow is visible from a node, either the row's own or its composer's. */
    function flowNear(node) {
      if (!(node instanceof Element)) return null;
      const container = node.closest(CHAT);
      if (container !== null) {
        const flow = container.querySelector(FLOW);
        if (flow !== null) return flow;
      }
      return node.closest(FLOW);
    }

    /** Prefer the Chat holding the caret, then the one under the pointer, then any visible one. */
    function resolveSurface(target, pointer) {
      const candidates = [];
      const push = (node) => {
        const flow = flowNear(node);
        if (flow !== null) candidates.push(flow);
      };
      push(target);
      push(document.activeElement);
      if (pointer.x >= 0 && pointer.y >= 0 && typeof document.elementFromPoint === 'function') {
        try {
          push(document.elementFromPoint(pointer.x, pointer.y));
        } catch (error) {
          // An off-document pointer has no hit target.
        }
      }
      for (const flow of document.querySelectorAll(FLOW)) candidates.push(flow);

      const seen = new Set();
      for (const flow of candidates) {
        if (seen.has(flow)) continue;
        seen.add(flow);
        const surface = surfaceOf(flow);
        if (surface !== null) return surface;
      }
      return null;
    }

    /** Scroll one landing into place and confirm it. */
    function land(surface, top, marked) {
      const { scroller } = surface;
      const floor = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const target = Math.max(0, Math.min(floor, top));
      scroller.scrollTo({ top: target, behavior: reduceMotion() ? 'auto' : 'smooth' });
      return marked === null ? null : ring(marked);
    }

    /** Scroll position that puts a row ALIGN_INSET below the scrollport top. */
    function offsetOf(surface, row) {
      const frame = surface.scroller.getBoundingClientRect();
      return surface.scroller.scrollTop + row.getBoundingClientRect().top - frame.top - ALIGN_INSET;
    }

    /**
     * Move one Turn in `direction`; returns false when the Chat has no Turns to move between.
     * A landed Turn stays the reference for the next step while its smooth scroll settles, so
     * repeated presses keep their direction instead of re-reading a stale position.
     */
    function step(surface, direction, state) {
      const ladder = stops(surface.flow);
      if (ladder.length === 0) return false;
      const { scroller } = surface;
      const floor = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const now = performance.now();
      const latched = state.latch !== null && state.latch.scroller === scroller && now < state.latch.until;
      const index = latched
        ? state.latch.index
        : scroller.scrollTop >= floor - FLOOR_BAND
          ? ladder.length - 1
          : readingIndex(ladder, scroller);

      const target = index + direction;
      let animation = null;
      if (target < 0) {
        animation = land(surface, 0, null);
        state.latch = { scroller, index: 0, until: now + LATCH_MS };
      } else if (target >= ladder.length) {
        animation = land(surface, floor, null);
        state.latch = { scroller, index: ladder.length - 1, until: now + LATCH_MS };
      } else {
        animation = land(surface, offsetOf(surface, ladder[target].row), ladder[target].row);
        state.latch = { scroller, index: target, until: now + LATCH_MS };
      }

      if (animation !== null) {
        const effects = state.effects;
        effects.add(animation);
        const settle = () => effects.delete(animation);
        animation.finished.then(settle, settle);
      }
      return true;
    }

    /** The two read-only rows the Keyboard shortcuts reference lists as Ctrl+Left / Ctrl+Right. */
    function contributeRows(ctx, state) {
      const shortcuts = ctx.get('shortcuts');
      if (shortcuts === undefined || shortcuts === null) return () => {};

      const chinese = typeof navigator !== 'undefined' && /^zh/i.test(navigator.language ?? '');
      const modifier = shortcuts.platform === 'macos' ? 'Cmd' : 'Ctrl';
      const rows = [
        ['chat-turn-nav.previous', chinese ? '上一个轮次' : 'Previous turn', 'ArrowLeft', '←'],
        ['chat-turn-nav.next', chinese ? '下一个轮次' : 'Next turn', 'ArrowRight', '→'],
      ];
      const offs = [];
      for (const [id, label, code, glyph] of rows) {
        const binding = { code, modifiers: ['primary'] };
        try {
          // Only reserve a combination the service already accepts and nobody else holds.
          const probe = shortcuts.describeBinding(binding);
          if (probe.issue !== null) continue;
          const taken = probe.conflicts.some((conflict) => !String(conflict).startsWith('chat-turn-nav.'));
          if (taken) continue;
          offs.push(shortcuts.registerFixed({
            id,
            label: () => label,
            keys: [modifier, glyph],
            bindings: [binding],
            group: 'application',
          }));
        } catch (error) {
          // A rejected reservation must not cost the shortcut itself.
        }
      }
      return () => {
        for (const off of offs) off();
      };
    }

    return {
      apply(ctx) {
        const state = { latch: null, effects: new Set() };

        ctx.effect(() => {
          const pointer = { x: -1, y: -1 };
          let rightControl = false;

          const onPointerMove = (event) => {
            pointer.x = event.clientX;
            pointer.y = event.clientY;
          };

          // Any interaction that is not this shortcut retires the landed-Turn reference.
          const release = () => {
            state.latch = null;
            rightControl = false;
          };

          const onKeyDown = (event) => {
            if (event.code === 'ControlRight') {
              rightControl = true;
              return;
            }
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
              state.latch = null;
              return;
            }
            if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
              state.latch = null;
              return;
            }
            if (event.isComposing || event.keyCode === 229) return;

            const target = event.target instanceof Element ? event.target : document.activeElement;
            if (target instanceof Element && target.closest(FOREIGN_INPUT) !== null) return;
            // Right Ctrl always reaches the transcript; the left one stays with the text editor.
            if (!rightControl && (isEditable(target) || isEditable(document.activeElement))) return;
            if (document.querySelector('[role="dialog"][aria-modal="true"]') !== null) return;

            const surface = resolveSurface(target, pointer);
            if (surface === null) return;
            if (!step(surface, event.key === 'ArrowRight' ? 1 : -1, state)) return;

            event.preventDefault();
            event.stopPropagation();
          };

          const onKeyUp = (event) => {
            if (event.code === 'ControlRight') rightControl = false;
          };

          const onIntent = () => {
            state.latch = null;
          };

          window.addEventListener('keydown', onKeyDown, true);
          window.addEventListener('keyup', onKeyUp, true);
          window.addEventListener('mousemove', onPointerMove, { capture: true, passive: true });
          window.addEventListener('wheel', onIntent, { capture: true, passive: true });
          window.addEventListener('touchstart', onIntent, { capture: true, passive: true });
          window.addEventListener('pointerdown', onIntent, true);
          window.addEventListener('blur', release);
          document.addEventListener('visibilitychange', release);

          return () => {
            window.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('keyup', onKeyUp, true);
            window.removeEventListener('mousemove', onPointerMove, { capture: true, passive: true });
            window.removeEventListener('wheel', onIntent, { capture: true, passive: true });
            window.removeEventListener('touchstart', onIntent, { capture: true, passive: true });
            window.removeEventListener('pointerdown', onIntent, true);
            window.removeEventListener('blur', release);
            document.removeEventListener('visibilitychange', release);
            for (const animation of state.effects) {
              try {
                animation.cancel();
              } catch (error) {
                // A settled animation needs no cancellation.
              }
            }
            state.effects.clear();
            state.latch = null;
          };
        }, 'chat-turn-nav: turn shortcut');

        ctx.effect(() => contributeRows(ctx, state), 'chat-turn-nav: shortcut reference rows');
      },
    };
  },
});
