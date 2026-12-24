// Written in the oldest way, so that a browser too old for the form can still say so. Otherwise the person would think their link was wrong.
(function () {
  function say() {
    var intro = document.getElementById('intro');
    if (intro.textContent === 'Loading…') intro.textContent = 'This web browser is too old for this form. Please update it, or open the link on a newer phone, tablet or computer.';
  }
  window.addEventListener('error', say);
  try {
    new DecompressionStream('deflate-raw');
    window.tooOld = !(window.crypto && crypto.subtle && crypto.randomUUID && AbortSignal.timeout && Object.hasOwn && [].at);
  } catch (e) { window.tooOld = true; }
  if (window.tooOld) say();
})();
