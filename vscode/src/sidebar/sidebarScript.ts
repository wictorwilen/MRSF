/** Script of the sidebar webview. */
export function sidebarScript(documentUri = ""): string {
  return /* js */ `
  const vscode = acquireVsCodeApi();

  function postMessage(msg) {
    vscode.postMessage({ ...msg, documentUri: ${JSON.stringify(documentUri).replace(/</g, "\\u003c")} });
  }

  function restoreFilterFocus() {
    if (document.body.dataset.refocusFilter !== 'true') {
      return;
    }

    const input = document.querySelector('.filter-input');
    if (!(input instanceof HTMLInputElement)) {
      return;
    }

    const start = Number.parseInt(document.body.dataset.filterSelectionStart || '', 10);
    const end = Number.parseInt(document.body.dataset.filterSelectionEnd || '', 10);

    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(
        Number.isFinite(start) ? start : input.value.length,
        Number.isFinite(end) ? end : input.value.length,
      );
    });
  }

  // The selected thread and the collapsed sections survive the re-rendering
  // of the view: VS Code keeps the state of the webview.
  function getState() {
    return { selected: undefined, collapsed: ['resolved'], ...vscode.getState() };
  }

  function setState(change) {
    vscode.setState({ ...getState(), ...change });
    applyState();
  }

  function findThread(commentId) {
    return document.querySelector('[data-id="' + CSS.escape(commentId) + '"]')?.closest('.thread');
  }

  function applyState() {
    const { selected, collapsed } = getState();
    const selectedThread = selected ? findThread(selected) : undefined;
    document.querySelectorAll('.thread').forEach(el => {
      el.classList.toggle('selected', el === selectedThread);
      el.querySelector('.row')?.setAttribute('aria-expanded', String(el === selectedThread));
    });

    // A filter must not leave its matches in a collapsed section
    const filtering = document.body.dataset.filtering === 'true';
    document.querySelectorAll('.section').forEach(el => {
      const isCollapsed = !filtering && collapsed.includes(el.dataset.section);
      el.classList.toggle('collapsed', isCollapsed);
      el.querySelector('.section-header').setAttribute('aria-expanded', String(!isCollapsed));
    });
  }

  function toggleSection(name) {
    const { collapsed } = getState();
    setState({
      collapsed: collapsed.includes(name)
        ? collapsed.filter(item => item !== name)
        : [...collapsed, name],
    });
  }

  function openComment(commentId) {
    setState({ selected: commentId });
    postMessage({ type: 'navigate', commentId });
  }

  function toggleRow(commentId) {
    if (getState().selected === commentId) {
      setState({ selected: undefined });
    } else {
      openComment(commentId);
    }
  }

  function handleCommentKeydown(event, commentId) {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return;
    }

    event.preventDefault();
    openComment(commentId);
  }

  function handleReplyKeydown(event, parentId) {
    if (event.key !== 'Enter' || (!event.ctrlKey && !event.metaKey)) {
      return;
    }

    event.preventDefault();
    sendReply(parentId);
  }

  function handleEditKeydown(event, commentId) {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelEdit(commentId);
      return;
    }

    if (event.key !== 'Enter' || (!event.ctrlKey && !event.metaKey)) {
      return;
    }

    event.preventDefault();
    saveEdit(commentId);
  }

  function highlightCommentThread(commentId) {
    if (!commentId) {
      return;
    }

    document.querySelectorAll('.thread.highlighted').forEach(el => {
      el.classList.remove('highlighted');
    });

    const threadEl = findThread(commentId);
    if (!threadEl) {
      return;
    }

    const section = threadEl.closest('.section')?.dataset.section;
    setState({
      selected: threadEl.querySelector('.comment.root').dataset.id,
      collapsed: getState().collapsed.filter(name => name !== section),
    });

    void threadEl.offsetWidth;
    threadEl.classList.add('highlighted');
    threadEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function toggleReply(parentId) {
    const el = document.getElementById('reply-' + parentId);
    const editEl = document.getElementById('edit-' + parentId);
    if (editEl) {
      editEl.style.display = 'none';
    }
    if (el) {
      el.style.display = el.style.display === 'none' ? 'flex' : 'none';
      if (el.style.display === 'flex') {
        el.querySelector('textarea').focus();
      }
    }
  }

  function toggleEdit(commentId) {
    const el = document.getElementById('edit-' + commentId);
    const replyEl = document.getElementById('reply-' + commentId);
    if (replyEl) {
      replyEl.style.display = 'none';
    }
    if (!el) {
      return;
    }

    const textarea = el.querySelector('textarea');
    const commentText = document.querySelector('.comment[data-id="' + CSS.escape(commentId) + '"] .comment-text');
    if (el.style.display === 'none') {
      if (textarea) {
        textarea.value = commentText ? commentText.textContent || '' : '';
        el.style.display = 'flex';
        textarea.focus();
        textarea.selectionStart = textarea.value.length;
        textarea.selectionEnd = textarea.value.length;
      }
      return;
    }

    el.style.display = 'none';
  }

  function cancelEdit(commentId) {
    const el = document.getElementById('edit-' + commentId);
    if (el) {
      el.style.display = 'none';
    }
  }

  function saveEdit(commentId) {
    const el = document.getElementById('edit-' + commentId);
    const textarea = el?.querySelector('textarea');
    if (textarea && textarea.value.trim()) {
      postMessage({
        type: 'edit',
        commentId,
        text: textarea.value.trim(),
      });
      el.style.display = 'none';
    }
  }

  function sendReply(parentId) {
    const el = document.getElementById('reply-' + parentId);
    const textarea = el?.querySelector('textarea');
    if (textarea && textarea.value.trim()) {
      postMessage({
        type: 'reply',
        parentId: parentId,
        text: textarea.value.trim(),
      });
      textarea.value = '';
      el.style.display = 'none';
    }
  }

  // Listen for messages from the extension (e.g., highlight)
  window.addEventListener('message', (event) => {
    const msg = event.data;
    if (msg.type === 'highlightComment' && msg.commentId) {
      highlightCommentThread(msg.commentId);
    }
  });

  applyState();

  const initialHighlightCommentId = document.body.dataset.highlightCommentId;
  if (initialHighlightCommentId) {
    requestAnimationFrame(() => {
      highlightCommentThread(initialHighlightCommentId);
    });
  }
  restoreFilterFocus();
`;
}
