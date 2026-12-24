'use strict';
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
const PHOTO_SIDE = 1600, MAX_PHOTOS = 4;
let link, photos = [], strokes = [], unsaved = false, pdfUrl, finished;

const toBytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
const toBase64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); };

const fromLink = text => toBytes(text.replace(/-/g, '+').replace(/_/g, '/'));
const join = (...parts) => {
  const all = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) { all.set(ArrayBuffer.isView(p) ? new Uint8Array(p.buffer, p.byteOffset, p.byteLength) : new Uint8Array(p), at); at += p.byteLength; }
  return all;
};
const words = text => new TextEncoder().encode(text);

/** Asks the letterbox for something. The only place this page sends anything. */
async function post(what, values, seconds) {
  const reply = await fetch(`${POST.address}/rest/v1/rpc/${what}`, {
    method: 'POST', headers: { apikey: POST.key, 'content-type': 'application/json' }, body: JSON.stringify(values), signal: AbortSignal.timeout(seconds * 1000),
  });
  if (!reply.ok) throw Object.assign(new Error('refused'), { status: reply.status });
  return reply.status === 204 ? null : reply.json();
}

async function aesKey(from, salt, purpose, use) {
  const base = await crypto.subtle.importKey('raw', from, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: words(purpose) }, base, { name: 'AES-GCM', length: 256 }, false, [use]);
}

/** Links hold half of the rescue's public key, because the other half can be worked out from it. */
function wholeKey(half) {
  const p = 2n ** 256n - 2n ** 224n + 2n ** 192n + 2n ** 96n - 1n, b = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
  const hex = bytes => [...bytes].map(v => v.toString(16).padStart(2, '0')).join('');
  const x = BigInt('0x' + hex(half.subarray(1)));
  let y = 1n, square = (x ** 3n - 3n * x + b) % p;
  if (square < 0n) square += p;
  for (let power = (p + 1n) / 4n; power; power >>= 1n) { if (power & 1n) y = y * square % p; square = square * square % p; }
  if ((y & 1n) !== BigInt(half[0] & 1)) y = p - y;
  return join(new Uint8Array([4]), half.subarray(1), Uint8Array.from(y.toString(16).padStart(64, '0').match(/../g), h => parseInt(h, 16)));
}

/** Locks a form so that only the rescue can open it. The app has the other side of this in Letterbox.kt. */
async function lock(data, rescueKey) {
  const kind = { name: 'ECDH', namedCurve: 'P-256' };
  const theirs = await crypto.subtle.importKey('raw', wholeKey(rescueKey), kind, false, []);
  const mine = await crypto.subtle.generateKey(kind, false, ['deriveBits']);
  const from = new Uint8Array(await crypto.subtle.exportKey('raw', mine.publicKey));
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, mine.privateKey, 256);
  // Each form has a key of its own, so the starting value can always be zero.
  return join(from, await crypto.subtle.encrypt({ name: 'AES-GCM', iv: new Uint8Array(12) }, await aesKey(shared, join(from, rescueKey), 'Database4Rescue letter', 'encrypt'), data));
}

/**
 * A link names the rescue's key and a form, and the newest questions are fetched. Everything after "#" stays in the browser.
 * Older links, and previews, hold the questions themselves. They have nowhere to send to.
 */
async function readLink() {
  const [first, id] = location.hash.slice(1).split('.');
  let packed = fromLink(first), to;
  if (id) {
    const box = toBase64(new Uint8Array(await crypto.subtle.digest('SHA-256', packed))).replace(/\+/g, '-').replace(/\//g, '_').slice(0, 22);
    const locked = await post('form_get', { box, id }, 30).catch(() => { throw Object.assign(new Error('not reached'), { offline: true }); });
    if (!locked) throw Object.assign(new Error('closed'), { closed: true });
    const bytes = toBytes(locked);
    to = { box, key: packed };
    packed = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, await aesKey(packed, new Uint8Array(32), 'Database4Rescue form', 'decrypt'), bytes.subarray(12));
  }
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const sent = JSON.parse(await new Response(stream).text());
  if (sent.v === 2 && sent.closed) throw Object.assign(new Error('closed'), { closed: true });
  const base = sent.b ? Object.hasOwn(FORMS, sent.b) && FORMS[sent.b] : {};
  if (sent.v !== 2 || !base) throw new Error('unknown form');
  const rescue = String(sent.r || ''), fill = text => String(text || '').replaceAll('{rescue}', rescue);
  const questions = (sent.q || base.questions).map(q => typeof q === 'number' ? base.questions[q] : q);
  return { rescue, to, preview: !!sent.p, email: String(sent.e || ''), colour: String(sent.c || ''), form: {
    id: String(sent.id || base.id), title: String(sent.t ?? base.title), intro: fill(sent.i ?? base.intro), declaration: fill(sent.d ?? base.declaration),
    questions: questions.map(q => ({ ...q, options: q.options || [], label: fill(q.label), help: fill(q.help) })),
  } };
}

const star = q => q.required ? [' ', el('span', { className: 'star', textContent: '*', title: 'Needed' })] : [];
const OTHER = '\u0000other';

/** One question in a card of its own. Short lists become boxes to tap, so nothing is hidden in a menu. */
function card(q, id) {
  const many = q.type === 'CHOICES', options = q.type === 'YES_NO' ? ['Yes', 'No'] : many || q.type === 'CHOICE' || q.type === 'SUGGEST' ? q.options : [];
  const help = q.help ? [el('p', { className: 'help', id: id + 'help', textContent: q.help })] : [];
  const one = many || options.length === 1, common = { id, name: q.key, required: !!q.required };
  if (options.length > 0 && (many || options.length <= 12 || q.type === 'SUGGEST')) {
    const other = el('input', { type: 'text', id: id + 'other', className: 'other', hidden: true, maxLength: 200, ariaLabel: `${q.label}: other` });
    const clear = el('button', { type: 'button', className: 'text', textContent: 'Clear choice', hidden: true });
    const box = el('fieldset', { className: 'card' }, el('legend', {}, q.label, ...star(q)), ...help,
      el('div', { className: options.length > 4 && options.every(o => o.length < 15) ? 'options short' : 'options' }, ...[...options, ...(q.type === 'SUGGEST' ? [OTHER] : [])].map((o, i) => el('label', { className: 'option' },
        el('input', { type: one ? 'checkbox' : 'radio', name: id, id: i ? `${id}o${i}` : id, value: o, required: !!q.required }), el('span', { textContent: o === OTHER ? 'Something else' : o })))),
      other, clear);
    box.onchange = () => {
      const chosen = box.querySelector('.option :checked');
      if (other.hidden === (chosen?.value === OTHER)) { other.hidden = chosen?.value !== OTHER; if (!other.hidden) other.focus(); }
      clear.hidden = one || q.required || !chosen;
    };
    clear.onclick = () => { for (const o of box.querySelectorAll('.option :checked')) o.checked = false; other.value = ''; box.onchange(); update(); keep(); };
    return box;
  }
  let input;
  if (options.length) input = el('select', common, el('option', { value: '', textContent: 'Choose…' }), ...options.map(o => el('option', { value: o, textContent: o })));
  else if (q.type === 'LONG_TEXT') input = el('textarea', { ...common, maxLength: 5000 });
  else {
    const type = { NUMBER: 'number', DATE: 'date', PHONE: 'tel', EMAIL: 'email' }[q.type] || 'text';
    input = el('input', { ...common, type, maxLength: 500 });
    if (type === 'number') { input.min = 0; input.step = 'any'; }
    if (type === 'date') { input.min = '1900-01-01'; input.max = '2100-12-31'; } // Years are easily typed wrong.
    if (type === 'email') { input.autocapitalize = 'none'; input.spellcheck = false; }
  }
  const fill = { 'person.name': 'name', 'person.phone': 'tel', 'person.email': 'email', 'person.address': 'street-address' }[q.key];
  if (fill) input.autocomplete = fill;
  if (q.help) input.setAttribute('aria-describedby', id + 'help');
  return el('div', { className: 'card' }, el('label', { htmlFor: id }, q.label, ...star(q)), ...help, input);
}

/** Which questions apply, given the answers so far. The app follows the same rule. */
function asked() {
  const { questions } = link.form, shown = new Set();
  return questions.map((q, i) => {
    const cut = (q.onlyIf || '').lastIndexOf('='), on = questions.findIndex(o => cut > 0 && o.key === q.onlyIf.slice(0, cut));
    const ask = on < 0 || shown.has(on) && answer(on).split('\n').includes(q.onlyIf.slice(cut + 1));
    if (ask) shown.add(i);
    return ask;
  });
}

/** Hides questions that do not apply, and any heading left with nothing under it. */
function update() {
  asked().forEach((ask, i) => { $('q' + i).closest('.card').hidden = !ask; });
  let heading;
  for (const part of $('questions').children) {
    if (part.tagName === 'H2') { heading = part; heading.hidden = true; } else if (heading && !part.hidden) heading.hidden = false;
  }
}

function show() {
  const { rescue, form, colour } = link;
  if (/^[A-Z][a-z]+$/.test(colour)) document.documentElement.dataset.colour = colour;
  document.title = `${form.title}: ${rescue}`;
  $('rescue').textContent = rescue; $('title').textContent = form.title; $('intro').textContent = form.intro; $('declaration').textContent = form.declaration;
  $('needed').hidden = false;
  $('footer').textContent = link.to ? `Your answers are locked on this device before they are sent, so only ${rescue} can open them.` : 'Your answers stay on this device until you send them.';
  let section = '';
  form.questions.forEach((q, i) => {
    if (q.section && q.section !== section) $('questions').append(el('h2', { textContent: q.section }));
    section = q.section;
    $('questions').append(card(q, 'q' + i));
  });
  $('form').hidden = false;
  restore();
  update();
}

/** What someone chose or wrote for one question. */
function answer(i) {
  const first = $('q' + i);
  if (first.type !== 'radio' && first.type !== 'checkbox') return first.value.trim();
  const all = [...first.closest('fieldset').querySelectorAll('.option :checked')], [chosen] = all;
  return all.length > 1 ? all.map(o => o.value).join('\n') : !chosen ? '' : chosen.value === OTHER ? $(`q${i}other`).value.trim() : chosen.value;
}

// Choosing a photo can make a phone reload the page, so written answers are kept until this tab is closed or the form is sent.
const DRAFT = 'draft' + location.hash;
const boxes = () => [...$('form').querySelectorAll('input:not([type=file]), select, textarea')];
function keep() { try { sessionStorage.setItem(DRAFT, JSON.stringify([boxes().map(b => /radio|checkbox/.test(b.type) ? b.checked : b.value), strokes, JSON.stringify(link.form), photos.length])); } catch { /* Private browsing can forbid this. */ } }
function restore() {
  try {
    const [values, lines, form, pictures] = JSON.parse(sessionStorage.getItem(DRAFT)) || [];
    if (form !== JSON.stringify(link.form)) return; // Nothing kept, or the rescue has changed the questions since.
    boxes().forEach((b, i) => { if (/radio|checkbox/.test(b.type)) b.checked = !!values[i]; else b.value = values[i] ?? ''; });
    strokes = lines; redraw();
    if (pictures) $('photoNote').textContent = `Please add your ${pictures > 1 ? 'photos' : 'photo'} again. ${pictures > 1 ? 'They were' : 'It was'} lost when this page was loaded again.`;
    for (const box of $('form').querySelectorAll('fieldset')) box.onchange?.();
    document.activeElement?.blur(); scrollTo(0, 0);
  } catch { /* Start afresh. */ }
}

const pad = $('pad'), pen = pad.getContext('2d');
function drawStrokes(c, x, y, scale) {
  c.save(); c.translate(x, y); c.scale(scale, scale);
  c.lineWidth = 4; c.lineCap = c.lineJoin = 'round'; c.strokeStyle = '#111';
  for (const s of strokes) { c.beginPath(); s.forEach(([px, py], i) => i ? c.lineTo(px, py) : c.moveTo(px, py)); if (s.length === 1) c.lineTo(s[0][0] + .1, s[0][1]); c.stroke(); }
  c.restore();
}
const redraw = () => { pen.clearRect(0, 0, 600, 200); drawStrokes(pen, 0, 0, 1); };
const point = e => { const r = pad.getBoundingClientRect(); return [Math.round((e.clientX - r.left) / r.width * 600), Math.round((e.clientY - r.top) / r.height * 200)].map((v, i) => Math.max(0, Math.min(i ? 200 : 600, v))); };
let drawing = false;
pad.onpointerdown = e => { drawing = true; pad.setPointerCapture(e.pointerId); strokes.push([point(e)]); unsaved = true; redraw(); };
pad.onpointermove = e => { if (drawing) { strokes.at(-1).push(point(e)); redraw(); } };
pad.onpointerup = pad.onpointercancel = () => { drawing = false; keep(); };
$('clear').onclick = () => { strokes = []; redraw(); keep(); };

/** Redrawing the photo makes it smaller and leaves out where it was taken. */
async function shrink(file) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, PHOTO_SIDE / Math.max(image.width, image.height));
  const c = el('canvas', { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
  c.getContext('2d').drawImage(image, 0, 0, c.width, c.height); image.close();
  let small = await jpeg(c, .8);
  for (let quality = .6; small.length > 1_000_000 && quality > .2; quality -= .15) small = await jpeg(c, quality);
  return { canvas: c, jpeg: small };
}
const jpeg = async (c, quality) => new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', quality))).arrayBuffer());
$('photos').onchange = async () => {
  $('error').textContent = $('photoNote').textContent = '';
  const files = [...$('photos').files];
  photos = [];
  for (const file of files.slice(0, MAX_PHOTOS)) {
    try { photos.push(await shrink(file)); } catch { $('error').textContent = `${file.name} could not be opened as a photo.`; }
  }
  if (files.length > MAX_PHOTOS) $('error').textContent = `Only the first ${MAX_PHOTOS} photos were added.`;
  $('previews').replaceChildren(...photos.map(p => el('img', { src: p.canvas.toDataURL('image/jpeg', .5), alt: 'Photo you added' })));
  keep();
};

const W = 1240, H = 1754;
/**
 * Works out what goes where, as a list of things to draw for each page. Pages become pictures, so that names in any alphabet appear correctly.
 * They are drawn one at a time, because a long form would not fit in a small phone's memory all at once.
 */
function layOut(form) {
  const M = 90, pages = [], c = el('canvas').getContext('2d');
  let y;
  const page = () => { pages.push([]); y = M; }, draw = what => { const at = y; pages.at(-1).push(c => what(c, at)); };
  const text = (value, weight, size, gap) => {
    const font = c.font = `${weight} ${size}px sans-serif`;
    for (const paragraph of String(value).split('\n')) {
      let line = '';
      const put = () => { if (y + size * 1.4 > H - M) page(); const said = line; draw((c, y) => { c.font = font; c.fillText(said, M, y); }); y += size * 1.4; line = ''; };
      for (let word of paragraph.split(' ')) {
        if (line && c.measureText(line + ' ' + word).width > W - 2 * M) put();
        while (c.measureText(word).width > W - 2 * M) { // A single word wider than the page
          let n = word.length; while (n > 1 && c.measureText(word.slice(0, n)).width > W - 2 * M) n--;
          line = word.slice(0, n); word = word.slice(n); put();
        }
        line = line ? line + ' ' + word : word;
      }
      put();
    }
    y += gap;
  };
  const room = height => { if (y + height > H - M) page(); };
  page();
  text(link.rescue, 'bold', 28, 4); text(form.title, 'bold', 44, 24);
  for (const a of form.answers) { room(80); text(a.label, 'bold', 24, 0); text(a.value || 'Not answered', 'normal', 26, 14); }
  room(200); text('Declaration', 'bold', 30, 6); text(form.declaration, 'normal', 26, 16);
  room(320); draw((c, y) => drawStrokes(c, M, y, 1)); y += 210;
  text(`Signed by ${form.signedName} on ${new Date(form.signedAt).toLocaleString('en-GB')}`, 'normal', 26, 10);
  for (const p of photos) { const s = Math.min((W - 2 * M) / p.canvas.width, 750 / p.canvas.height); room(p.canvas.height * s + 20); draw((c, y) => c.drawImage(p.canvas, M, y, p.canvas.width * s, p.canvas.height * s)); y += p.canvas.height * s + 20; }
  return pages;
}

async function makePdf(form) {
  const parts = [], offsets = [], ascii = new TextEncoder();
  let size = 0;
  const add = data => { const bytes = typeof data === 'string' ? ascii.encode(data) : data; parts.push(bytes); size += bytes.length; };
  const object = (n, head, stream) => { offsets[n] = size; add(`${n} 0 obj\n${head}\n`); if (stream) { add('stream\n'); add(stream); add('\nendstream\n'); } add('endobj\n'); };
  const canvas = el('canvas', { width: W, height: H }), c = canvas.getContext('2d');
  add('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  let n = 3; const kids = [];
  for (const page of layOut(form)) {
    c.fillStyle = '#fff'; c.fillRect(0, 0, W, H); c.fillStyle = '#111'; c.textBaseline = 'top';
    for (const draw of page) draw(c);
    const image = await jpeg(canvas, .75), draw = ascii.encode('q 595 0 0 842 0 0 cm /I Do Q');
    kids.push(n);
    object(n, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /I ${n + 1} 0 R >> >> /Contents ${n + 2} 0 R >>`);
    object(n + 1, `<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.length} >>`, image);
    object(n + 2, `<< /Length ${draw.length} >>`, draw);
    n += 3;
  }
  for (const p of photos) object(n++, `<< /D4RPhoto ${p.jpeg.length} /Length ${p.jpeg.length} >>`, p.jpeg);
  const data = ascii.encode('D4RFORM1:' + toBase64(ascii.encode(JSON.stringify(form))));
  object(n++, `<< /Length ${data.length} >>`, data);
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`);
  const start = size;
  add(`xref\n0 ${n}\n0000000000 65535 f \n`);
  for (let i = 1; i < n; i++) add(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
  add(`trailer\n<< /Size ${n} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

function firstProblem() {
  for (const input of $('form').querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid');
  const wrong = (input, message) => { input.setAttribute('aria-invalid', 'true'); input.focus(); input.closest('.card').scrollIntoView({ block: 'center' }); return message; };
  const ask = asked();
  for (const [i, q] of link.form.questions.entries()) {
    if (!ask[i]) continue;
    const input = $('q' + i), value = answer(i), choice = /radio|checkbox/.test(input.type);
    if (q.required && !value) return wrong(choice && input.closest('fieldset').querySelector('.option :checked')?.value === OTHER ? $(`q${i}other`) : input, `Please answer: ${q.label}`);
    if (!choice && !input.checkValidity()) return wrong(input, `Please check: ${q.label}`);
  }
  if (!$('agree').checked) return wrong($('agree'), 'Please tick the box to agree with the declaration.');
  if (!$('signedName').value.trim()) return wrong($('signedName'), 'Please write your full name.');
  return '';
}

$('form').oninput = e => { unsaved = true; for (const i of e.target.closest('.card').querySelectorAll('[aria-invalid]')) i.removeAttribute('aria-invalid'); $('error').textContent = ''; update(); keep(); };
/** Everything they wrote, to look over before it goes. */
function review(form) {
  const parts = [];
  let section, list;
  for (const [i, q] of link.form.questions.entries()) {
    const said = form.answers.find(a => a.key === q.key);
    if (!said) continue;
    if (!list || q.section !== section) { list = el('dl', { className: 'card' }); if (q.section) parts.push(el('h2', { textContent: q.section })); parts.push(list); section = q.section; }
    list.append(el('dt', { textContent: q.label }), el('dd', { textContent: said.value || 'Not answered', className: said.value ? '' : 'none' }));
  }
  if (photos.length) parts.push(el('h2', { textContent: 'Photos' }), el('div', { className: 'card photos' }, ...photos.map(p => el('img', { src: p.canvas.toDataURL('image/jpeg', .5), alt: 'Photo you added' }))));
  const signed = el('div', { className: 'card' }, el('p', { textContent: form.declaration }), el('p', { className: 'label', textContent: `Agreed and signed by ${form.signedName}` }));
  if (strokes.length) { const c = el('canvas', { width: 600, height: 200 }); drawStrokes(c.getContext('2d'), 0, 0, 1); signed.append(c); }
  $('review').replaceChildren(...parts, el('h2', { textContent: 'Declaration' }), signed);
}

const only = shown => { for (const id of ['form', 'done', 'thanks']) $(id).hidden = id !== shown; $('intro').hidden = $('needed').hidden = shown !== 'form'; scrollTo(0, 0); };

function thank(title, message, again) {
  unsaved = false; try { sessionStorage.removeItem(DRAFT); } catch { /* Nothing was kept. */ }
  $('thanksTitle').textContent = title; $('thanksText').textContent = message; $('again').hidden = !again;
  only('thanks'); $('thanksTitle').focus();
}

/** The old way, for links made before the letterbox and for when it cannot be reached: the person sends the PDF themselves. */
function offerMessage() {
  const { rescue, email } = link, { file } = finished, canShare = !!navigator.canShare?.({ files: [file] });
  $('share').hidden = !canShare; $('share').textContent = link.to ? 'Send it as a message instead' : `Send to ${rescue}`;
  $('share').onclick = async () => { try { await navigator.share({ files: [file], title: file.name }); thank('Thank you', `Once your message shows as sent, you are finished. ${rescue} will be in touch.`, true); } catch { /* The person closed the share window. */ } };
  $('email').hidden = !email || canShare;
  if (email) $('email').href = `mailto:${encodeURIComponent(email).replace('%40', '@')}?subject=${encodeURIComponent(file.name)}&body=${encodeURIComponent('My completed form is attached.')}`;
  for (const id of ['share', 'email']) $(id).classList.toggle('quiet', !!link.to);
  return canShare ? `Then press Send, choose WhatsApp, email or wherever you usually talk to ${rescue}, and press send there.` : `Then save a copy and attach it to a message or email to ${rescue}${email ? ` at ${email}` : ''}.`;
}

$('form').onsubmit = async event => {
  event.preventDefault();
  const problem = firstProblem();
  $('error').textContent = problem;
  if (problem) return;
  const { form, rescue } = link;
  const button = event.submitter ?? $('form').querySelector('[type=submit]');
  button.disabled = true;
  try {
    const ask = asked(), answers = form.questions.map((q, i) => ({ key: q.key, label: q.label, value: answer(i) })).filter((_, i) => ask[i]);
    const done = {
      v: 1, id: crypto.randomUUID(), template: form.id, title: form.title, answers, declaration: form.declaration,
      signedName: $('signedName').value.trim(), signature: strokes.map(s => s.map(p => p.join(',')).join(' ')).join(';'), signedAt: new Date().toISOString(),
    };
    const file = new File([await makePdf(done)], `${form.title}.pdf`.replace(/[^\w .-]/g, ''), { type: 'application/pdf' });
    finished = { form: done, file };
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = URL.createObjectURL(file);
    for (const id of ['save', 'saveAfter']) { $(id).href = pdfUrl; $(id).download = file.name; }
    review(done);
    const direct = !!link.to || link.preview;
    $('sendError').textContent = ''; $('send').hidden = !direct; $('send').textContent = `Send to ${rescue}`; $('share').hidden = $('email').hidden = true;
    $('doneText').textContent = `Nothing has been sent yet. Please look through your answers. ${direct ? 'If you are happy with them, press Send.' : offerMessage()}`;
    only('done'); $('doneTitle').focus({ preventScroll: true });
    // The phone's own Back button then goes back to the answers, not away from the form.
    if (!history.state) history.pushState('review', '');
  } catch {
    $('error').textContent = 'The form could not be created. Try removing the photos.';
  } finally { button.disabled = false; }
};

$('send').onclick = async () => {
  const { rescue, to, preview } = link, button = $('send');
  if (preview) { $('sendError').textContent = 'This is a preview, so nothing was sent.'; return; }
  button.disabled = $('back').disabled = true; button.textContent = 'Sending…'; $('sendError').textContent = '';
  try {
    const parts = [words(JSON.stringify(finished.form)), ...photos.map(p => p.jpeg)];
    const letter = join(...parts.flatMap(p => { const size = new DataView(new ArrayBuffer(4)); size.setUint32(0, p.length); return [size, p]; }));
    await post('letter_send', { box: to.box, id: finished.form.id, body: toBase64(await lock(letter, to.key)) }, 240); // Four photos take a while in the countryside.
    thank('Sent', `Your form has been sent to ${rescue}. There is nothing else you need to do. They will be in touch.`);
  } catch (e) {
    $('sendError').textContent = e.status === 404 ? `${rescue} is no longer taking this form. Please ask them for a new link.`
      : e.status ? 'Your form could not be sent just now. Your answers are still here. Try again in a little while.'
      : 'Your form could not be sent. Your answers are still here. Check your internet connection, then try again.';
    button.textContent = 'Try again'; offerMessage();
  } finally { button.disabled = $('back').disabled = false; }
};
$('again').onclick = () => only('done');
$('back').onclick = () => only('form');
addEventListener('popstate', () => { if (!$('done').hidden && !$('send').disabled) only('form'); });
addEventListener('beforeunload', e => { if (unsaved) e.preventDefault(); });
addEventListener('hashchange', () => location.reload());
$('retry').onclick = () => location.reload();

if (!window.tooOld) readLink().then(data => { link = data; show(); }, e => {
  $('intro').textContent = e.closed ? 'This form is closed. Please ask the rescue for a new link.' : e.offline ? 'The form could not be loaded. Check your internet connection, then try again.' : 'This link is incomplete or out of date. Please ask the rescue to send it again.';
  $('retry').hidden = !e.offline;
});
