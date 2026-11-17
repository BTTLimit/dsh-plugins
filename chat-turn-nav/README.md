# Turn shortcuts

Adds a keyboard shortcut to the conversation view: step through the transcript one Turn at a time instead of scrolling.

## Shortcut

| Keys | Result |
| --- | --- |
| Right Ctrl + `←` | Move the view to the previous Turn |
| Right Ctrl + `→` | Move the view to the next Turn |

A Turn is what the turn rail on the right edge of the conversation shows as one mark: one prompt plus the reply that answers it. The view lands with that Turn's prompt row just below the top edge of the transcript, matching where a click on the rail mark lands, and the row is ringed briefly so the landing is visible. While the smooth scroll settles, the next press continues from the Turn just reached, so holding or repeating the shortcut keeps moving in the same direction.

At the newest Turn, `→` scrolls to the end of the conversation; at the oldest loaded Turn, `←` scrolls to the top. Those two ends move without the ring.

## Behavior

- Right Ctrl works even while the composer has focus, because the left Ctrl key keeps the editor's own word-wise caret movement. Left Ctrl also steps through Turns whenever focus is not in a text field.
- The conversation holding the caret is used first, then the one under the pointer, then the main conversation. Chat panes docked in the right Sidebar work the same way, including when their composer has focus.
- The keys are ignored inside a terminal, while an input method is composing, while a modal dialog is open, and when the conversation is too short to scroll.
- The scroll respects the operating system's reduced-motion preference; that also removes the ring.

The Keyboard shortcuts reference in General Settings lists both steps as read-only rows, so they can be found later and their keys are reserved against other commands.

## Limitation

Turns that history paging has not loaded yet have no rows to land on, so the shortcut stops at the oldest loaded Turn and then scrolls to the top. Use the load control at the top of the transcript to bring in earlier Turns first.
