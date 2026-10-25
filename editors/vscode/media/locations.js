(() => {
	const api = acquireVsCodeApi();
	const get = id => document.getElementById(id);
	const list = get('locations'), owners = get('owners'), position = get('position'), status = get('status');
	const reader = get('note-reader'), noteText = get('note-text'), warning = get('note-warning');
	const reply = get('reply'), text = get('reply-text'), sendButton = get('reply-send'), cancelButton = get('reply-cancel');
	let state, rendering = false, frame, timer, restored = false;
	const send = (action, id, owner = state?.owner) => { if (owner) api.postMessage({ action, owner, ...(id ? { id } : {}) }); };
	const open = group => { if (state?.owner) api.postMessage({ action: 'open', owner: state.owner, group }); };
	const listed = () => state?.screen === 'requests';
	const sendReply = action => { if (state?.reply) api.postMessage({ action, draft: state.reply.token, text: text.value }); };
	const label = (tag, value, parent) => { const node = document.createElement(tag); node.textContent = value; parent.append(node); return node; };
	const setText = (node, value) => { if (node.textContent !== value) node.textContent = value; };
	const range = row => row.start === row.end ? String(row.start) : `${row.start}–${row.end}`;
	const updateSend = () => { sendButton.disabled = !state?.reply?.enabled || state.reply.busy || !state.reply.canSend || !text.value.trim(); };
	function render(message) {
		const prior = state, listFocused = document.hasFocus() && document.activeElement === list;
		const replyFocused = document.hasFocus() && reply.contains(document.activeElement);
		state = message; rendering = true;
		const sameOwner = prior?.owner === state.owner;
		if (!sameOwner) restored = false;
		const top = sameOwner && restored ? list.scrollTop : state.scroll;
		const changedNote = prior?.owner !== state.owner || prior?.selected !== state.selected;
		owners.replaceChildren();
		for (const owner of state.owners) { const option = label('option', owner.label, owners); option.value = owner.id; option.selected = owner.id === state.owner; }
		get('session-picker').hidden = state.owners.length < 2;
		owners.disabled = !!state.reply;
		list.replaceChildren(); list.removeAttribute('aria-activedescendant');
		document.body.classList.toggle('requests', listed());
		list.setAttribute('aria-label', listed() ? 'Requests that left notes' : 'Annotated code locations');
		if (listed()) for (const [index, request] of state.requests.entries()) {
			const item = document.createElement('div'); item.className = 'location request'; item.setAttribute('role', 'option'); item.id = `request-${index}`;
			const counts = `${request.notes} note${request.notes === 1 ? '' : 's'}${!request.done ? '' : request.done === request.notes ? ' · done' : ` · ${request.done} done`}`;
			item.setAttribute('aria-selected', String(request.selected)); item.setAttribute('aria-label', `${request.prompt}, ${counts}`);
			if (request.selected) list.setAttribute('aria-activedescendant', item.id);
			if (request.done === request.notes) item.classList.add('done');
			label('span', `"${request.prompt}"`, item).className = 'preview';
			label('span', counts, item).className = 'counts';
			item.addEventListener('click', () => { if (!state.reply) open(request.group); });
			list.append(item);
		}
		const groups = new Map();
		for (const row of listed() ? [] : state.rows) {
			let group = groups.get(row.path);
			if (!group) {
				group = document.createElement('section'); group.setAttribute('role', 'group'); group.setAttribute('aria-label', row.path);
				groups.set(row.path, group); list.append(group); label('h2', row.path, group);
			}
			const item = document.createElement('div'); item.className = 'location'; item.setAttribute('role', 'option'); item.id = `note-${row.position}`;
			item.setAttribute('aria-selected', String(row.id === state.selected));
			item.setAttribute('aria-label', `${row.path}, lines ${range(row)}, ${row.preview}${row.error ? `, unavailable: ${row.error}` : ''}`);
			item.title = row.error ?? row.preview;
			if (row.id === state.selected) list.setAttribute('aria-activedescendant', item.id);
			label('span', range(row), item).className = 'range';
			label('span', row.preview, item).className = 'preview';
			if (row.error) item.classList.add('unavailable');
			if (row.done) { item.classList.add('done'); item.setAttribute('aria-label', `Done: ${item.getAttribute('aria-label')}`); }
			item.addEventListener('click', () => { if (!state.reply) { list.focus(); send('select', row.id); } });
			item.addEventListener('dblclick', () => { if (!state.reply) send('keep', row.id); });
			group.append(item);
		}
		const selected = state.rows.find(row => row.id === state.selected);
		const request = listed() ? state.requests.find(item => item.selected) : state.request;
		position.textContent = listed() ? `${state.requests.length} request${state.requests.length === 1 ? '' : 's'}`
			: state.rows.length ? `"${state.request?.prompt ?? 'Notes'}" · ${selected?.position ?? 0} / ${state.rows.length}` : 'Reply draft';
		position.title = listed() ? 'Requests that left notes, oldest first' : `${state.rows.length} notes in ${groups.size} files`;
		for (const button of document.querySelectorAll('header button')) {
			const action = button.dataset.action;
			button.disabled = !!state.reply || (listed() ? !request || (action === 'checkRequest' && !request.checkable)
				: !selected || (action === 'reply' && selected.unavailable) || (action === 'check' && !selected.guidance) || (action === 'checkRequest' && !request?.checkable));
		}
		setText(document.querySelector('[data-action="done"]'), selected?.done ? 'Not done' : 'Done');
		status.textContent = ''; status.hidden = true;
		setText(get('note-location'), state.note ? `${state.note.path}:${range(state.note)}` : 'Select a location');
		setText(noteText, state.note?.text ?? '');
		setText(warning, state.note?.error ? `Not verified: ${state.note.error}` : ''); warning.hidden = !state.note?.error;
		if (changedNote) reader.scrollTop = 0;
		reply.hidden = !state.reply;
		document.body.classList.toggle('composing', !!state.reply);
		get('reply-context').textContent = state.reply?.prompt ?? '';
		get('reply-error').textContent = state.reply?.error ?? ''; get('reply-error').hidden = !state.reply?.error;
		if (state.reply) {
			text.readOnly = !state.reply.enabled || state.reply.busy;
			text.setAttribute('aria-busy', String(state.reply.busy));
			cancelButton.disabled = state.reply.busy;
			if (prior?.reply?.token !== state.reply.token) {
				text.value = state.reply.value;
				text.focus(); text.setSelectionRange(text.value.length, text.value.length);
			}
			updateSend();
		} else if (prior?.reply) {
			text.value = '';
			if (replyFocused) list.focus({ preventScroll: true });
		}
		document.querySelector('footer').hidden = !!state.reply;
		list.scrollTop = top ?? 0;
		if (list.scrollHeight > list.clientHeight) restored = true;
		if (listFocused && !state.reply) list.focus({ preventScroll: true });
		if (changedNote) get(list.getAttribute('aria-activedescendant'))?.scrollIntoView({ block: 'nearest' });
		cancelAnimationFrame(frame); clearTimeout(timer);
		frame = requestAnimationFrame(() => {
			rendering = false;
			// A fresh panel can render before the stylesheet constrains the list; never report a position the layout cannot hold yet.
			if (state.rows.length && restored) api.postMessage({ action: 'scroll', owner: state.owner, scroll: list.scrollTop });
		});
	}
	window.addEventListener('message', ({ data }) => {
		if (data.type === 'locations') render(data);
		else if (data.type === 'error') { status.textContent = data.text; status.hidden = false; }
	});
	owners.addEventListener('change', () => send('owner', undefined, owners.value));
	const forNote = ['keep', 'dismiss', 'reply', 'check', 'done'];
	const act = action => {
		if (action === 'open') open(state?.requests.find(item => item.selected)?.group);
		else send(action, forNote.includes(action) ? state?.selected : undefined);
	};
	for (const button of document.querySelectorAll('header button')) button.addEventListener('click', () => act(button.dataset.action));
	// Entering the panel aims keys at the list; presenting notes never steals focus from the editor or terminal.
	window.addEventListener('focus', () => { if (!state?.reply && document.activeElement === document.body) list.focus({ preventScroll: true }); });
	// One handler for the whole panel: navigation works from the list and the note reader alike, never from form controls.
	document.addEventListener('keydown', event => {
		if (event.isComposing || event.defaultPrevented) return;
		if (event.key === 'Escape') {
			if (event.target === owners) return;
			event.preventDefault();
			if (state?.reply) { if (!cancelButton.disabled) sendReply('replyCancel'); }
			else send('clear');
			return;
		}
		const tag = event.target instanceof Element ? event.target.tagName : '';
		if (state?.reply || event.altKey || event.ctrlKey || event.metaKey || ['TEXTAREA', 'SELECT', 'INPUT', 'BUTTON'].includes(tag)) return;
		const action = (listed() ? { ArrowDown: 'next', n: 'next', ArrowUp: 'previous', p: 'previous', Enter: 'open', ArrowRight: 'open', c: 'checkRequest' }
			: { ArrowDown: 'next', n: 'next', ArrowUp: 'previous', p: 'previous', Enter: 'keep', d: 'dismiss', r: 'reply', c: 'check', C: 'checkRequest', x: 'done', ArrowLeft: 'requests', Backspace: 'requests' })[event.key];
		if (!action) return;
		event.preventDefault(); act(action);
	});
	text.addEventListener('input', () => { updateSend(); sendReply('replyChange'); });
	text.addEventListener('keydown', event => {
		if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !event.isComposing) {
			event.preventDefault(); if (!sendButton.disabled) sendReply('replySend');
		}
	});
	sendButton.addEventListener('click', () => sendReply('replySend'));
	cancelButton.addEventListener('click', () => sendReply('replyCancel'));
	list.addEventListener('scroll', () => {
		if (rendering || !state?.rows.length) return;
		clearTimeout(timer);
		const owner = state.owner, scroll = list.scrollTop;
		timer = setTimeout(() => api.postMessage({ action: 'scroll', owner, scroll }), 60);
	});
	api.postMessage({ action: 'ready', width: window.innerWidth });
})();
