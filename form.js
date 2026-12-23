'use strict';
const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children); return e; };
const PHOTO_SIDE = 1600, MAX_PHOTOS = 4;
let link, photos = [], strokes = [], unsaved = false, pdfUrl;

const toBytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
const toBase64 = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); };

/** The link holds only what differs from the built-in forms in forms.js, so it stays short. */
async function readLink() {
  const packed = toBytes(location.hash.slice(1).replace(/-/g, '+').replace(/_/g, '/'));
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const sent = JSON.parse(await new Response(stream).text());
  const base = sent.b ? Object.hasOwn(FORMS, sent.b) && FORMS[sent.b] : {};
  if (sent.v !== 2 || !base) throw new Error('unknown form');
  const rescue = String(sent.r || ''), fill = text => String(text || '').replaceAll('{rescue}', rescue);
  const questions = (sent.q || base.questions).map(q => typeof q === 'number' ? base.questions[q] : q);
  return { rescue, email: String(sent.e || ''), colour: String(sent.c || ''), form: {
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
function keep() { try { sessionStorage.setItem(DRAFT, JSON.stringify([boxes().map(b => /radio|checkbox/.test(b.type) ? b.checked : b.value), strokes])); } catch { /* Private browsing can forbid this. */ } }
function restore() {
  try {
    const [values, lines] = JSON.parse(sessionStorage.getItem(DRAFT)) || [];
    if (!values) return;
    boxes().forEach((b, i) => { if (/radio|checkbox/.test(b.type)) b.checked = !!values[i]; else b.value = values[i] ?? ''; });
    strokes = lines; redraw();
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
  c.getContext('2d').drawImage(image, 0, 0, c.width, c.height);
  return { canvas: c, jpeg: await jpeg(c, .8) };
}
const jpeg = async (c, quality) => new Uint8Array(await (await new Promise(r => c.toBlob(r, 'image/jpeg', quality))).arrayBuffer());
$('photos').onchange = async () => {
  $('error').textContent = '';
  const files = [...$('photos').files];
  photos = [];
  for (const file of files.slice(0, MAX_PHOTOS)) {
    try { photos.push(await shrink(file)); } catch { $('error').textContent = `${file.name} could not be opened as a photo.`; }
  }
  if (files.length > MAX_PHOTOS) $('error').textContent = `Only the first ${MAX_PHOTOS} photos were added.`;
  $('previews').replaceChildren(...photos.map(p => el('img', { src: p.canvas.toDataURL('image/jpeg', .5), alt: 'Photo you added' })));
};

/** Pages are drawn as pictures so that names in any alphabet appear correctly. */
function drawPages(form) {
  const W = 1240, H = 1754, M = 90, pages = [];
  let c, y;
  const page = () => { const canvas = el('canvas', { width: W, height: H }); c = canvas.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, W, H); c.fillStyle = '#111'; c.textBaseline = 'top'; pages.push(canvas); y = M; };
  const text = (value, font, size, gap) => {
    c.font = `${font} ${size}px sans-serif`;
    for (const paragraph of String(value).split('\n')) {
      let line = '';
      const put = () => { if (y + size * 1.4 > H - M) { page(); c.font = `${font} ${size}px sans-serif`; } c.fillText(line, M, y); y += size * 1.4; line = ''; };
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
  room(320); drawStrokes(c, M, y, 1); y += 210;
  text(`Signed by ${form.signedName} on ${new Date(form.signedAt).toLocaleString('en-GB')}`, 'normal', 26, 10);
  for (const p of photos) { const s = Math.min((W - 2 * M) / p.canvas.width, 750 / p.canvas.height); room(p.canvas.height * s + 20); c.drawImage(p.canvas, M, y, p.canvas.width * s, p.canvas.height * s); y += p.canvas.height * s + 20; }
  return pages;
}

async function makePdf(form) {
  const parts = [], offsets = [], ascii = new TextEncoder();
  let size = 0;
  const add = data => { const bytes = typeof data === 'string' ? ascii.encode(data) : data; parts.push(bytes); size += bytes.length; };
  const object = (n, head, stream) => { offsets[n] = size; add(`${n} 0 obj\n${head}\n`); if (stream) { add('stream\n'); add(stream); add('\nendstream\n'); } add('endobj\n'); };
  const pages = drawPages(form);
  add('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  let n = 3; const kids = [];
  for (const canvas of pages) {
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
$('form').onsubmit = async event => {
  event.preventDefault();
  const problem = firstProblem();
  $('error').textContent = problem;
  if (problem) return;
  const { form, rescue, email } = link;
  const button = event.submitter ?? $('form').querySelector('[type=submit]');
  button.disabled = true;
  try {
    const ask = asked(), answers = form.questions.map((q, i) => ({ key: q.key, label: q.label, value: answer(i) })).filter((_, i) => ask[i]);
    const pdf = await makePdf({
      v: 1, id: crypto.randomUUID(), template: form.id, title: form.title, answers, declaration: form.declaration,
      signedName: $('signedName').value.trim(), signature: strokes.map(s => s.map(p => p.join(',')).join(' ')).join(';'), signedAt: new Date().toISOString(),
    });
    const file = new File([pdf], `${form.title}.pdf`.replace(/[^\w .-]/g, ''), { type: 'application/pdf' });
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = URL.createObjectURL(file);
    const canShare = !!navigator.canShare?.({ files: [file] });
    const finished = () => {
      unsaved = false; try { sessionStorage.removeItem(DRAFT); } catch { /* Nothing was kept. */ }
      $('done').hidden = true; $('thanks').hidden = false; $('thanksTitle').focus();
    };
    $('share').hidden = !canShare; $('share').textContent = `Send to ${rescue}`;
    $('share').onclick = async () => { try { await navigator.share({ files: [file], title: file.name }); finished(); } catch { /* The person closed the share window. */ } };
    $('save').href = pdfUrl; $('save').download = file.name; $('save').onclick = () => { unsaved = false; };
    $('save').textContent = canShare ? 'Save a copy for myself' : 'Save my form'; $('save').classList.toggle('quiet', canShare);
    $('email').hidden = !email || canShare;
    if (email) $('email').href = `mailto:${encodeURIComponent(email).replace('%40', '@')}?subject=${encodeURIComponent(file.name)}&body=${encodeURIComponent('My completed form is attached.')}`;
    $('doneText').textContent = canShare
      ? `Press the button below, choose WhatsApp, email or wherever you usually talk to ${rescue}, then press send.${email ? ` Their email is ${email}.` : ''}`
      : `Save your form, then attach it to a message or email to ${rescue}${email ? ` at ${email}` : ''}.`;
    $('thanksText').textContent = `Once your message shows as sent, you are finished. ${rescue} will be in touch.`;
    $('form').hidden = true; $('done').hidden = false; scrollTo(0, 0); $('doneTitle').focus();
  } catch {
    $('error').textContent = 'The form could not be created. Try removing the photos.';
  } finally { button.disabled = false; }
};
$('again').onclick = () => { $('thanks').hidden = true; $('done').hidden = false; };
$('back').onclick = () => { $('done').hidden = true; $('form').hidden = false; };
addEventListener('beforeunload', e => { if (unsaved) e.preventDefault(); });
addEventListener('hashchange', () => location.reload());

readLink().then(data => { link = data; show(); }, () => { $('intro').textContent = 'This link is incomplete or out of date. Please ask the rescue to send it again.'; });
