const app = document.querySelector('#app');
const notice = document.querySelector('#notice');
const shareDialog = document.querySelector('#share-dialog');
const newLink = document.querySelector('#new-link');
const billId = /^\/b\/([a-f0-9-]{36})\/?$/.exec(location.pathname)?.[1];
const guestMode = new URLSearchParams(location.search).get('guest') === '1';
const hostKey = `patungan:host:${billId}`;
const guestKey = `patungan:guest:${billId}`;
const currency = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const money = value => currency.format(value).replace(/\s+/g, '');
const markup = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value).replace(/[&<>"']/g, char => markup[char]);

let token = billId && ((!guestMode && localStorage.getItem(hostKey)) || localStorage.getItem(guestKey));
let state;
let editItem;
let saving = false;
let checking = false;
let toastTimer;
let renderedRevision = -1;

function toast(message, error = false) {
  clearTimeout(toastTimer);
  notice.textContent = message;
  notice.classList.toggle('error', error);
  notice.hidden = false;
  toastTimer = setTimeout(() => { notice.hidden = true; }, error ? 6500 : 2800);
}

async function request(path, body) {
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (body) headers.set('Content-Type', 'application/json');

  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers,
    ...(body && { body: JSON.stringify(body) }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function renderHome() {
  document.title = 'Patungan · Split the bill';
  app.innerHTML = `
    <section class="home">
      <div>
        <h1>Split the bill with friends.</h1>
        <p class="home-intro muted">Enter your receipt, share a link, and let everyone pick what they ate. Patungan works out each share in rupiah.</p>
        <form class="create-form" data-action="create">
          <label>Bill name<input name="title" maxlength="70" placeholder="e.g. Friday dinner" required></label>
          <button class="button primary" type="submit">Create bill</button>
        </form>
        <button class="button tertiary demo-button" type="button" data-action="sample">Try a sample bill</button>
      </div>
      <section class="sample-receipt" aria-labelledby="preview-title">
        <h2 id="preview-title">Friday dinner</h2>
        <div class="sample-ticket">
          <div class="sample-line"><div><b>Nasi Goreng</b><br><span class="muted">Ayu</span></div><strong class="money">Rp45.000</strong></div>
          <div class="sample-line"><div><b>Sate Ayam</b><br><span class="muted">Shared by Ayu and Bima</span></div><strong class="money">Rp62.000</strong></div>
          <div class="sample-line"><div><b>Es Teh Manis</b><br><span class="muted">Bima</span></div><strong class="money">Rp9.000</strong></div>
        </div>
        <p class="sample-foot">Friends can join from their phones without an account.</p>
      </section>
    </section>`;
  app.setAttribute('aria-busy', 'false');
}

function itemMarkup(item, bill, access) {
  const id = escape(item.id);
  if (editItem === item.id && access.host && !bill.finalized) {
    return `<li class="item">
      <form class="edit-form" data-action="editItem" data-item="${id}">
        <label>Item name<input data-focus="edit-name" name="name" maxlength="90" value="${escape(item.name)}" required></label>
        <label>Amount (Rp)<input name="amount" inputmode="numeric" pattern="[0-9]+" maxlength="9" value="${item.amount}" required></label>
        <div class="actions">
          <button type="submit" class="button primary small">Save</button>
          <button type="button" class="button tertiary small" data-action="cancel-edit" data-item="${id}">Cancel</button>
          <button type="button" class="button tertiary small remove" data-action="removeItem" data-item="${id}">Remove</button>
        </div>
      </form>
    </li>`;
  }

  const selected = bill.people.filter(person => item.claimants.includes(person.id));
  const claimedByMe = item.claimants.includes(access.memberId);
  let claims = selected.map(person => `<span class="chip selected">${escape(person.name)}</span>`).join('');
  if (!selected.length && !(access.host && !bill.finalized && bill.people.length)) {
    claims = '<span class="chip unassigned">Unassigned</span>';
  }
  if (access.host && !bill.finalized && bill.people.length) {
    claims = bill.people.map(person => {
      const claimed = item.claimants.includes(person.id);
      return `<button type="button" class="chip ${claimed ? 'selected' : ''}" data-action="claim" data-item="${id}" data-person="${person.id}" data-claimed="${!claimed}" aria-pressed="${claimed}" aria-label="${escape(`${person.name} · ${item.name}`)}">${escape(person.name)}</button>`;
    }).join('');
  }
  if (access.memberId && !bill.finalized) {
    claims += `<button type="button" class="button secondary small" data-action="claim" data-item="${id}" data-claimed="${!claimedByMe}" aria-label="${claimedByMe ? 'Unclaim' : 'Claim'} ${escape(item.name)}">${claimedByMe ? 'Unclaim' : 'Claim item'}</button>`;
  }
  return `<li class="item">
    <div class="item-main">
      <strong class="item-name">${escape(item.name)}</strong>
      <div class="actions">
        <strong class="money">${money(item.amount)}</strong>
        ${access.host && !bill.finalized ? `<button type="button" class="button tertiary small" data-action="edit" data-item="${id}" aria-label="Edit ${escape(item.name)}">Edit</button>` : ''}
      </div>
    </div>
    <div class="item-actions">${claims}</div>
  </li>`;
}

function renderBoard() {
  const { bill, access, totals, revision } = state;
  const editable = access.host && !bill.finalized;
  const name = bill.people.find(person => person.id === access.memberId)?.name;
  const shares = new Map(totals.people.map(person => [person.id, person.total]));
  const breakdown = [
    ['Items subtotal', totals.subtotal],
    ['Tax', bill.charges.tax],
    ['Service', bill.charges.service],
    ['Discount', -bill.charges.discount],
  ].map(([label, value]) => `<div><dt>${label}</dt><dd class="money">${money(value)}</dd></div>`).join('');

  document.title = `${bill.title} · Patungan`;
  newLink.hidden = false;
  app.innerHTML = `
    <header class="board-header">
      <div>
        <h1>${escape(bill.title)}</h1>
        <p class="muted">${bill.finalized ? 'Finalized bill' : bill.sample ? 'Sample bill' : 'Open bill'} · ${bill.people.length} ${bill.people.length === 1 ? 'person' : 'people'}</p>
      </div>
      <div class="actions">
        <button class="button secondary" type="button" data-action="share">Copy guest link</button>
      </div>
    </header>
    <div class="grid">
      <div class="stack receipt-column">
        ${!access.host && !access.memberId && !bill.finalized ? `
          <section class="card join-card" aria-labelledby="join-title">
            <h2 id="join-title">Join the bill</h2>
            <form class="join-form" data-action="join">
              <label>Your name<input name="name" maxlength="35" autocomplete="given-name" required></label>
              <button class="button primary" type="submit">Join as guest</button>
            </form>
          </section>` : ''}
        <section class="card receipt-card" aria-labelledby="items-title">
          <div class="card-header"><div><h2 id="items-title">Receipt items</h2>
          ${editable ? '<p class="muted">Tap a name to assign or share a dish.</p>' : ''}
          ${name && !bill.finalized ? `<p class="muted">Joined as ${escape(name)}. Claim the items you ate.</p>` : ''}
          </div><span class="muted">${bill.items.length} ${bill.items.length === 1 ? 'item' : 'items'}</span></div>
          ${bill.items.length ? `<ul class="item-list">${bill.items.map(item => itemMarkup(item, bill, access)).join('')}</ul>` : '<p class="empty muted">Receipt items will appear here.</p>'}
          ${editable ? `
            <form class="add-form" data-action="addItem">
              <label>Item name<input data-focus="new-item" name="name" maxlength="90" placeholder="e.g. Sate Ayam" required></label>
              <label>Amount (Rp)<input name="amount" inputmode="numeric" pattern="[0-9]+" maxlength="9" placeholder="62000" required></label>
              <button class="button primary" type="submit">Add item</button>
            </form>` : ''}
        </section>
        ${editable ? `
          <section class="card charges-card" aria-labelledby="charges-title">
            <div class="card-header"><div><h2 id="charges-title">Receipt adjustments</h2><p class="muted">Enter the exact rupiah amounts printed on the bill.</p></div></div>
            <form class="charges-form" data-action="charges">
              <label>Tax (Rp)<input name="tax" inputmode="numeric" pattern="[0-9]*" maxlength="9" value="${bill.charges.tax || ''}" placeholder="0"></label>
              <label>Service (Rp)<input name="service" inputmode="numeric" pattern="[0-9]*" maxlength="9" value="${bill.charges.service || ''}" placeholder="0"></label>
              <label>Discount (Rp)<input name="discount" inputmode="numeric" pattern="[0-9]*" maxlength="9" value="${bill.charges.discount || ''}" placeholder="0"></label>
              <button type="submit" class="button secondary">Apply adjustments</button>
            </form>
          </section>` : ''}
      </div>
      <div class="stack summary-column">
        <section class="card summary total-card" aria-labelledby="total-title">
          <h2 id="total-title">Bill total</h2>
          <p class="total money">${money(totals.total)}</p>
          <dl class="breakdown">${breakdown}
            ${totals.unassignedItems ? `<div class="unassigned-total"><dt>Unassigned · ${totals.unassignedItems} ${totals.unassignedItems === 1 ? 'item' : 'items'}</dt><dd class="money">${money(totals.unassigned)}</dd></div>` : ''}
          </dl>
          ${editable ? `<button class="button primary" type="button" data-action="finalize" ${!bill.items.length || totals.unassignedItems ? 'disabled' : ''}>Finalize split</button>` : ''}
          ${bill.finalized ? '<button class="button primary" type="button" data-action="copy-results">Copy final split</button>' : ''}
          ${bill.finalized && access.host ? '<button class="button secondary" type="button" data-action="reopen">Reopen bill</button>' : ''}
        </section>
        <section class="card people-card" aria-labelledby="people-title">
          <div class="card-header"><div><h2 id="people-title">Individual shares</h2></div></div>
          ${bill.people.length ? `<ul class="people-list">${bill.people.map(person => `
            <li>
              <span class="avatar" aria-hidden="true">${escape([...person.name][0].toLocaleUpperCase())}</span>
              <span class="person-name">${escape(person.name)}${access.memberId === person.id ? ' <span class="you">(you)</span>' : ''}</span>
              <strong class="money">${money(shares.get(person.id))}</strong>
            </li>`).join('')}</ul>` : '<p class="empty muted">Add someone here or send the guest link.</p>'}
          ${editable ? `
            <form class="join-form" data-action="addPerson">
              <label>Name<input data-focus="new-person" name="name" maxlength="35" placeholder="e.g. Ayu" required></label>
              <button class="button secondary" type="submit">Add person</button>
            </form>` : ''}
        </section>
      </div>
    </div>`;
  renderedRevision = revision;
  app.setAttribute('aria-busy', 'false');
}

function keepActionFocus({ action, item, person } = {}) {
  if (!action) return;
  [...app.querySelectorAll('button[data-action]')].find(button =>
    button.dataset.action === action && button.dataset.item === item && button.dataset.person === person
  )?.focus({ preventScroll: true });
}

function renderIfAvailable() {
  if (state.revision <= renderedRevision || saving || editItem) return;
  if (app.contains(document.activeElement) && document.activeElement.matches('input, textarea')) return;
  const focus = document.activeElement?.dataset;
  renderBoard();
  keepActionFocus(focus);
}

function setState(result) {
  if (!state || result.revision >= state.revision) state = result;
}

async function refresh() {
  if (saving || checking || document.hidden) return;
  checking = true;
  try {
    setState(await request(`/api/bills/${billId}`));
    renderIfAvailable();
  } catch {
    // The next poll catches up after the browser reconnects.
  } finally {
    checking = false;
  }
}

async function copyText(value, success) {
  try {
    await navigator.clipboard.writeText(value);
    toast(success);
  } catch {
    const field = document.querySelector('#share-text');
    field.value = value;
    shareDialog.showModal();
    field.select();
  }
}

async function mutate(payload, button, nextFocus) {
  if (saving) return;
  saving = true;
  if (button) button.disabled = true;
  try {
    if (payload.action === 'create' || payload.action === 'sample') {
      const result = await request('/api/bills', { title: payload.title, sample: payload.action === 'sample' });
      localStorage.setItem(`patungan:host:${result.bill.id}`, result.token);
      location.assign(`/b/${result.bill.id}`);
      return;
    }
    const result = await request(`/api/bills/${billId}`, payload);
    if (result.token) {
      token = result.token;
      localStorage.setItem(guestKey, token);
    }
    setState(result);
    editItem = undefined;
    renderBoard();
    if (nextFocus) app.querySelector(`[data-focus="${nextFocus}"]`)?.focus({ preventScroll: true });
    else keepActionFocus(button?.dataset);
  } catch (error) {
    toast(error.message || 'Could not save. Check your connection and try again.', true);
  } finally {
    saving = false;
    if (button?.isConnected) button.disabled = false;
  }
}

app.addEventListener('submit', event => {
  const form = event.target;
  const action = form.dataset.action;
  if (!action) return;
  event.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  for (const field of ['amount', 'tax', 'service', 'discount']) {
    if (field in data) data[field] = Number(data[field]);
  }
  const nextFocus = { addItem: 'new-item', addPerson: 'new-person' }[action];
  mutate({ action, itemId: form.dataset.item, ...data }, event.submitter, nextFocus);
});

app.addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button || saving) return;
  const { action, item, person, claimed } = button.dataset;
  if (action === 'share') {
    return copyText(`${location.origin}/b/${billId}?guest=1`, 'Guest link copied.');
  }
  if (action === 'copy-results') {
    const shares = new Map(state.totals.people.map(member => [member.id, member.total]));
    const text = [
      state.bill.title, `Total: ${money(state.totals.total)}`, '',
      ...state.bill.people.map(member => `${member.name}: ${money(shares.get(member.id))}`),
    ].join('\n');
    return copyText(text, 'Final split copied.');
  }
  if (action === 'edit' || action === 'cancel-edit') {
    editItem = action === 'edit' ? item : undefined;
    renderBoard();
    if (editItem) app.querySelector('[data-focus="edit-name"]').focus();
    else keepActionFocus({ action: 'edit', item });
    return;
  }
  mutate({ action, itemId: item, memberId: person, claimed: claimed === 'true' }, button);
});

if (!billId) {
  renderHome();
} else {
  try {
    setState(await request(`/api/bills/${billId}`));
    renderBoard();
    setInterval(refresh, 1600);
    document.addEventListener('visibilitychange', refresh);
  } catch (error) {
    app.innerHTML = `<section class="card"><h1>Couldn’t open this bill</h1><p class="empty muted">${escape(error.message)}</p><a class="button primary" href="/">Back to Patungan</a></section>`;
    app.setAttribute('aria-busy', 'false');
  }
}
