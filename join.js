'use strict';
// The Google Play address of the app. Fill it in once the app is published there, and the page offers it.
const STORE = '';

const show = id => { document.getElementById(id).hidden = false; };

function start() {
  const letters = location.hash.slice(1).toUpperCase().replace(/[^A-Z0-9]/g, '');
  // The same letters and numbers as in core/Team.kt.
  const whole = /^[A-HJ-NP-Z2-9]{16}$/.test(letters);
  document.getElementById('steps').hidden = !whole;
  if (!whole) {
    document.getElementById('title').textContent = 'This invite is not complete';
    document.getElementById('intro').textContent = 'Part of the link is missing. Go back to the message and press the whole link, or ask for a new invite.';
    return;
  }
  const code = letters.match(/.{4}/g).join('-');
  document.getElementById('code').textContent = code;
  document.getElementById('open').href = 'database4rescue://join/' + code;
}

document.getElementById('open').addEventListener('click', () => {
  // If the app opened, this page is hidden by now.
  setTimeout(() => { if (!document.hidden) show('stuck'); }, 2500);
});
if (STORE) {
  document.getElementById('store').href = STORE;
  document.getElementById('get').textContent = 'If Database4Rescue is not on this device yet, get it here first.';
  show('store');
}
addEventListener('hashchange', () => location.reload());
start();
