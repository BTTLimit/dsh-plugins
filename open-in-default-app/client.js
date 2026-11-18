window.__ModuleLoader__.load({
  id: '@local/open-in-default-app',
  factory() {
    // The cross-plugin right-Sidebar face every conversation file click funnels through.
    // A file reference in chat, a tool row's line reference, a file mention in a prompt,
    // and a skill's file link all end in `openResource(dsh-resource://file/…)`.
    const FILE_ADDRESS_PREFIX = 'dsh-resource://file/';
    // The Conversation body wraps the transcript and the composer; the right Sidebar does not.
    // A click here means the reader asked to open a file *from the conversation*.
    const CONVERSATION_CONTENT = '[data-conversation-content]';

    /**
     * Optional per-extension preferred application, matched against the OS application's
     * display name (exact, then prefix, then substring, case-insensitive). A listed type is
     * opened in that application even when the OS has no default handler for it — the case
     * for `.lua` on a machine where VS Code is only registered as an "Open with" entry.
     * An unlisted type, or a type whose handlers do not include the named application,
     * opens with the operating system default. Edit this map to change the preference.
     */
    const PREFERRED_APPLICATIONS = {
      '.lua': 'Visual Studio Code',
    };

    /** Lower-cased final extension of a Host path; a name without one has no preference. */
    function extensionOf(path) {
      const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
      const dot = name.lastIndexOf('.');
      return dot > 0 && dot < name.length - 1 ? name.slice(dot).toLowerCase() : '';
    }

    // Whether a path is absolute in either spelling the Host accepts: POSIX, Windows drive, or UNC.
    function isWindowsStylePath(value) {
      return /^[A-Za-z]:[/\\]/.test(value) || value.startsWith('\\\\');
    }

    function isAbsolutePath(value) {
      return value.startsWith('/') || isWindowsStylePath(value);
    }

    /** Host-facing absolute spelling of a workspace-relative path; mirrors the path util. */
    function resolveWorkspacePath(cwd, path) {
      if (isAbsolutePath(path)) return path;
      if (cwd === undefined || cwd === null || cwd === '') return path;
      const separator = isWindowsStylePath(cwd) && cwd.includes('\\') ? '\\' : '/';
      const base = cwd.replace(/[/\\]+$/, '');
      const relative = path.replace(/^(?:\.?[/\\])+/, '');
      return base + separator + relative;
    }

    function isDriveSegment(segment) {
      return segment !== undefined && /^[A-Za-z]:$/.test(segment);
    }

    /**
     * Read a `dsh-resource://file/…` address back into its scope, Session, and path.
     * Every id and path segment is component-encoded; query and fragment suffixes are ignored.
     */
    function parseFileAddress(address) {
      try {
        if (!address.startsWith(FILE_ADDRESS_PREFIX)) return undefined;
        const end = address.search(/[?#]/);
        const parts = address.slice(FILE_ADDRESS_PREFIX.length, end === -1 ? undefined : end).split('/');
        const scope = parts[0];
        const rest = parts.slice(1);
        if (scope === 'session') {
          const id = rest[0];
          const segments = rest.slice(1);
          if (id === undefined || id === '' || segments.length === 0) return undefined;
          return {
            scope: 'session',
            sessionId: decodeURIComponent(id),
            path: segments.map(decodeURIComponent).join('/'),
          };
        }
        if (scope === 'absolute') {
          // An empty first segment with more behind it is a UNC path's `//`; alone it is no path.
          const unc = rest[0] === '' && rest.length > 1;
          const segments = (unc ? rest.slice(1) : rest).map(decodeURIComponent);
          if (segments.length === 0 || segments[0] === '') return undefined;
          if (unc) return { scope: 'absolute', path: '//' + segments.join('/') };
          return { scope: 'absolute', path: isDriveSegment(segments[0]) ? segments.join('/') : '/' + segments.join('/') };
        }
        return undefined;
      } catch (error) {
        // A malformed escape in a segment is not a file address.
        return undefined;
      }
    }

    const inject = ['sidebarRight', 'sessions', 'remote', 'remote.session'];

    // A native open that never answers must not leave the click looking dead; the bound is far
    // above a normal open (association queries and the Host's launch watch), so a reachable
    // Host never reaches it.
    const OPEN_TIMEOUT_MS = 10000;

    /** Settle with `undefined` after `ms` when the operation has not settled; rejection also settles as `undefined`. */
    function withTimeout(operation, ms) {
      return new Promise((resolve) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          resolve(undefined);
        }, ms);
        operation.then(
          (value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
          },
          () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(undefined);
          },
        );
      });
    }

    /**
     * Divert conversation file clicks to the Host desktop's default application.
     * The Sidebar service stays the funnel for everything else: the file tree's own
     * tab actions, explicit "open in sidebar" menu items, and non-file addresses
     * never pass through here.
     */
    function apply(ctx) {
      const service = ctx.sidebarRight;
      if (service === undefined || service === null) return;
      const original = service.openResource;
      if (typeof original !== 'function') return;

      // True only while the reader's click inside the conversation is being handled:
      // the Chat's onOpenFile runs synchronously in that same click, so a timer that
      // clears the flag on the next task keeps every later open untouched.
      let armed = false;
      let disarm = 0;

      const onCaptureClick = (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        if (target.closest(CONVERSATION_CONTENT) === null) return;
        armed = true;
        clearTimeout(disarm);
        disarm = setTimeout(() => {
          armed = false;
        }, 0);
      };

      // One OS-application lookup per association class for the page's life; a class that was
      // searched once keeps its answer, including "no listed application".
      const preferred = new Map();

      /** Registered handler id of the preferred application for this path, or null for the default. */
      async function preferredApplication(path) {
        const key = extensionOf(path);
        if (PREFERRED_APPLICATIONS[key] === undefined) return null;
        let answer = preferred.get(key);
        if (answer === undefined) {
          answer = lookupApplication(path, PREFERRED_APPLICATIONS[key]);
          preferred.set(key, answer);
        }
        return answer;
      }

      async function lookupApplication(path, wanted) {
        try {
          if (ctx.remote === undefined || ctx.remote.session === undefined) return null;
          const result = await ctx.remote.session.workspacePathApplications({ path });
          if (result === undefined || result === null || result.ok !== true || !Array.isArray(result.value)) return null;
          const name = String(wanted).toLowerCase();
          const names = result.value.map((application) => String(application.name ?? '').toLowerCase());
          const exact = names.indexOf(name);
          const prefix = names.findIndex((candidate) => candidate.startsWith(name));
          const partial = names.findIndex((candidate) => candidate.includes(name));
          const index = exact !== -1 ? exact : prefix !== -1 ? prefix : partial;
          if (index === -1) return null;
          const application = result.value[index];
          // The default needs no explicit handler: the plain open below reaches the same app.
          return application.default === true ? null : application.id;
        } catch (error) {
          // A failed query leaves the default-application path in charge.
          return null;
        }
      }

      async function openInDefaultApp(parsed) {
        try {
          let path = parsed.path;
          if (parsed.scope === 'session') {
            const row = ctx.sessions.list.getSnapshot().byId[parsed.sessionId];
            path = resolveWorkspacePath(row === undefined ? undefined : row.cwd, path);
          }
          if (path === '' || !isAbsolutePath(path)) return false;
          if (ctx.remote === undefined || ctx.remote.session === undefined) return false;
          const application = await preferredApplication(path);
          if (application !== null) {
            const explicit = await ctx.remote.session.openWorkspacePath({ path, application });
            if (explicit !== undefined && explicit !== null && explicit.ok === true) return true;
          }
          const result = await ctx.remote.session.openWorkspacePath({ path });
          return result !== undefined && result !== null && result.ok === true;
        } catch (error) {
          // An unreachable Host or a path the Host cannot map falls back to the preview.
          return false;
        }
      }

      function patched(address, options) {
        if (armed && typeof address === 'string') {
          const parsed = parseFileAddress(address);
          if (parsed !== undefined) {
            armed = false;
            clearTimeout(disarm);
            void withTimeout(openInDefaultApp(parsed), OPEN_TIMEOUT_MS).then((opened) => {
              if (opened !== true) original.call(service, address, options);
            });
            return;
          }
        }
        return original.call(service, address, options);
      }

      ctx.effect(() => {
        document.addEventListener('click', onCaptureClick, true);
        service.openResource = patched;
        return () => {
          document.removeEventListener('click', onCaptureClick, true);
          clearTimeout(disarm);
          armed = false;
          if (service.openResource === patched) service.openResource = original;
        };
      }, 'open-in-default-app: native file opens');
    }

    return { apply, inject };
  },
});
