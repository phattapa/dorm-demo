'use strict';
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const baht = n => Number(n || 0).toLocaleString('th-TH', { maximumFractionDigits:2 });
let token = sessionStorage.getItem('token'), db = null, period = '', meter = [];

// ---------- การเชื่อมต่อและเข้าสู่ระบบ ----------
async function api(action, data) {
  $('#busy').hidden = false;
  try {
    // ส่งเป็น text/plain เพื่อไม่ให้เบราว์เซอร์ส่ง preflight ซึ่ง Apps Script ไม่รองรับ
    const res = await fetch(CONFIG.API_URL, { method:'POST', headers:{ 'Content-Type':'text/plain;charset=utf-8' }, body:JSON.stringify({ action, data, token }) });
    const out = await res.json();
    if (!out.ok) {
      if (out.error.startsWith('AUTH')) showLogin(out.error.replace('AUTH: ', ''));
      throw new Error(out.error);
    }
    return out.data;
  } finally { $('#busy').hidden = true; }
}
function toast(msg, bad) {
  if (bad && $('#dlg').open) return alert(msg);   // ข้อความจะถูก dialog บัง
  const t = $('#toast'); t.textContent = msg; t.className = bad ? 'err' : ''; t.hidden = false;
  clearTimeout(t._h); t._h = setTimeout(() => t.hidden = true, 5000);
}
async function run(fn) { try { await fn(); } catch (e) { toast(e.message.replace('AUTH: ', ''), true); } }
function showLogin(msg) { if (msg) $('#loginMsg').textContent = msg; $('#dlg').close(); $('#login').hidden = false; }
window.initLogin = function () {
  google.accounts.id.initialize({ client_id:CONFIG.CLIENT_ID, callback:r => run(async () => {
    token = r.credential; sessionStorage.setItem('token', token);
    if (db) { await api('bootstrap'); $('#login').hidden = true; toast('เข้าสู่ระบบแล้ว กดบันทึกอีกครั้ง'); }  // ไม่วาดหน้าใหม่ ข้อมูลที่กรอกค้างไว้ไม่หาย
    else await reload();
  }) });
  google.accounts.id.renderButton($('#gbtn'), { theme:'outline', size:'large' });
};
async function reload() {
  db = await api('bootstrap');
  $('#login').hidden = true;
  $('#brand').textContent = db.settings.dorm_name || 'ระบบหอพัก';
  $('#who').innerHTML = esc(db.user.email) + ' <button id="out">ออก</button>';
  $('#out').onclick = () => { sessionStorage.removeItem('token'); location.reload(); };
  period = period || db.today.slice(0, 7);
  render();
}

// ---------- ตัวช่วย ----------
const by = (list, key, id) => list.find(x => x[key] === id) || {};
const roomName = id => by(db.rooms, 'room_id', id).room_name || id;
const custName = id => { const c = by(db.customers, 'customer_id', id); return c.customer_id ? c.title + c.first_name + ' ' + c.last_name : id; };
const fileLink = (id, label) => id ? `<a target="_blank" rel="noopener" href="https://drive.google.com/file/d/${encodeURIComponent(id)}/view">${label}</a>` : '';
function cStatus(c) {
  if (c.is_cancelled === 'TRUE') return 'ยกเลิก';
  if (c.move_out_date && c.move_out_date < db.today) return 'สิ้นสุด';
  if (c.start_date > db.today) return 'จองล่วงหน้า';
  return 'ใช้งาน';
}
function roomState(r) {
  const mine = db.contracts.filter(c => c.room_id === r.room_id);
  if (mine.some(c => cStatus(c) === 'ใช้งาน')) return ['occupied', 'มีผู้เช่า'];
  if (r.room_status === 'Maintenance') return ['maintenance', 'ซ่อม'];
  if (mine.some(c => cStatus(c) === 'จองล่วงหน้า')) return ['reserved', 'จองล่วงหน้า'];
  return ['vacant', 'ว่าง'];
}
const billTag = b => { const s = b.billing_status === 'Issued' && b.due_date < db.today ? 'Overdue' : b.billing_status; return `<span class="tag ${s}">${s === 'Overdue' ? 'เกินกำหนด' : s}</span>`; };
const table = (heads, rows) => `<div class="scroll"><table><thead><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('') || `<tr><td colspan="${heads.length}">ไม่มีข้อมูล</td></tr>`}</tbody></table></div>`;

/* fields: [ชื่อ, ป้าย, ชนิด, ค่าเริ่มต้น, ตัวเลือก] */
function form(title, fields, onSave, extra = '') {
  const d = $('#dlg');
  d.innerHTML = `<form method="dialog"><h2>${title}</h2><div class="form">${fields.map(([n, l, t, v, opts]) => `<label>${l}${
    t === 'select' ? `<select name="${n}">${opts.map(([val, text]) => `<option value="${esc(val)}" ${val === v ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select>`
    : `<input name="${n}" type="${t}" value="${esc(v)}" ${t === 'number' ? 'step="any" min="0"' : ''} ${t === 'file' ? 'accept="image/jpeg,image/png,application/pdf"' : ''} required>`}</label>`).join('')}</div>
    ${extra}<div class="bar" style="margin-top:14px"><button class="primary" value="ok">บันทึก</button><button type="button" id="x">ปิด</button></div></form>`;
  d.querySelector('#x').onclick = () => d.close();
  d.querySelector('form').onsubmit = e => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    run(async () => { await onSave(data); d.close(); await reload(); toast('บันทึกแล้ว'); });
  };
  d.showModal();
  return d;
}

// ย่อรูปก่อนส่ง (ด้านยาวไม่เกิน 1600px)
async function readFile(file) {
  const dataUrl = b => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(b); });
  if (file.type.startsWith('image/')) {
    const img = await createImageBitmap(file), k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return { type:'image/jpeg', data:c.toDataURL('image/jpeg', .85).split(',')[1] };
  }
  return { type:file.type, data:(await dataUrl(file)).split(',')[1] };
}
function upload(action, id, accept) {
  const i = document.createElement('input'); i.type = 'file'; i.accept = accept;
  i.onchange = () => run(async () => { await api(action, { id, file:await readFile(i.files[0]) }); await reload(); toast('อัปโหลดแล้ว'); });
  i.click();
}
async function makePdf(action, id) {
  const w = window.open('', '_blank');           // เปิดแท็บก่อน กันเบราว์เซอร์บล็อกป๊อปอัป
  try { const url = await api(action, { id }); if (w) w.location = url; await reload(); }
  catch (e) { if (w) w.close(); throw e; }
}

// ---------- หน้าต่าง ๆ ----------
const PAGES = { home:'หน้าหลัก', rooms:'ห้องพัก', customers:'ลูกค้า', contracts:'สัญญา', bills:'บิล', settings:'ตั้งค่า' };
const page = () => PAGES[location.hash.slice(1)] ? location.hash.slice(1) : 'home';
window.onhashchange = () => db && render();
function render() {
  $('#nav').innerHTML = Object.entries(PAGES).map(([k, v]) => `<a href="#${k}" class="${k === page() ? 'on' : ''}">${v}</a>`).join('');
  VIEWS[page()]();
}
const VIEWS = {
  home() {
    const count = s => db.rooms.filter(r => roomState(r)[0] === s).length;
    const due = db.billing.filter(b => b.billing_status === 'Issued').sort((a, b) => a.due_date.localeCompare(b.due_date));
    $('#view').innerHTML = `<h2>ภาพรวม</h2><div class="cards">${[['vacant','ว่าง'],['occupied','มีผู้เช่า'],['reserved','จองล่วงหน้า'],['maintenance','ซ่อม']].map(([k, v]) => `<div class="card">${v}<b>${count(k)}</b></div>`).join('')}</div>
      <h2>บิลค้างชำระ</h2>` + table(['บิล','ห้อง','ผู้เช่า','รอบ','ครบกำหนด','ยอดค้าง','สถานะ'], due.map(b => {
        const c = by(db.contracts, 'contract_id', b.contract_id);
        return `<tr><td>${b.billing_id}</td><td>${esc(roomName(c.room_id))}</td><td>${esc(custName(c.customer_id))}</td><td>${b.billing_period}</td><td>${b.due_date}</td><td class="num">${baht(b.total_amount - (b.paid_amount || 0))}</td><td>${billTag(b)}</td></tr>`;
      }));
  },

  rooms() {
    const floors = [...new Set(db.rooms.map(r => r.floor))].sort((a, b) => a - b);
    $('#view').innerHTML = `<div class="bar"><h2>ผังห้อง</h2><button class="primary" id="add">+ เพิ่มห้อง</button></div>` + floors.map(f =>
      `<h3>ชั้น ${f}</h3><div class="cards">${db.rooms.filter(r => r.floor === f).map(r => { const [k, label] = roomState(r);
        return `<div class="card room ${k}" data-id="${r.room_id}"><b>${esc(r.room_name)}</b>${label}<br>${baht(r.rent_cost_month)} บาท/เดือน</div>`; }).join('')}</div>`).join('');
    const edit = (r = {}) => form(r.room_id ? 'แก้ไขห้อง ' + esc(r.room_name) : 'เพิ่มห้อง', [
      ['room_name','ชื่อห้อง','text',r.room_name], ['floor','ชั้น','number',r.floor ?? 1], ['max_occupants','พักได้สูงสุด (คน)','number',r.max_occupants ?? 2],
      ['rent_cost_month','ค่าเช่า/เดือน','number',r.rent_cost_month], ['electric_cost_unit','ค่าไฟ/หน่วย','number',r.electric_cost_unit ?? 8],
      ['water_fee_per_person','ค่าน้ำเหมา/คน','number',r.water_fee_per_person ?? 100], ['water_quota_per_person','โควต้าน้ำ/คน','number',r.water_quota_per_person ?? 6],
      ['extra_water_cost_unit','ค่าน้ำส่วนเกิน/หน่วย','number',r.extra_water_cost_unit ?? 30],
      ['room_status','สถานะ','select',r.room_status || 'Active',[['Active','พร้อมใช้'],['Maintenance','ซ่อม']]]],
      data => api('saveRoom', { ...data, room_id:r.room_id }), '<p>แก้ราคาตรงนี้มีผลกับสัญญาใหม่เท่านั้น</p>');
    $('#add').onclick = () => edit();
    document.querySelectorAll('.room').forEach(el => el.onclick = () => edit(by(db.rooms, 'room_id', el.dataset.id)));
  },

  customers() {
    $('#view').innerHTML = `<div class="bar"><h2>ลูกค้า</h2><input id="q" placeholder="ค้นหาชื่อหรือเบอร์โทร"><button class="primary" id="add">+ เพิ่มลูกค้า</button></div><div id="list"></div>`;
    const edit = (c = {}) => form(c.customer_id ? 'แก้ไขลูกค้า' : 'เพิ่มลูกค้า', [
      ['title','คำนำหน้า','text',c.title], ['first_name','ชื่อ','text',c.first_name], ['last_name','นามสกุล','text',c.last_name],
      ['address','ที่อยู่','text',c.address], ['phone','เบอร์โทร','tel',c.phone],
      ['customer_status','สถานะ','select',c.customer_status || 'Active',[['Active','ใช้งาน'],['Inactive','ปิดการใช้งาน']]]],
      data => api('saveCustomer', { ...data, customer_id:c.customer_id }));
    const draw = () => {
      const q = $('#q').value.trim().toLowerCase();
      $('#list').innerHTML = table(['รหัส','ชื่อ','เบอร์โทร','ที่อยู่','สถานะ',''], db.customers
        .filter(c => (custName(c.customer_id) + c.phone).toLowerCase().includes(q))
        .map(c => `<tr><td>${c.customer_id}</td><td>${esc(custName(c.customer_id))}</td><td>${esc(c.phone)}</td><td>${esc(c.address)}</td><td>${c.customer_status}</td><td><button data-id="${c.customer_id}">แก้ไข</button></td></tr>`));
      document.querySelectorAll('#list button').forEach(b => b.onclick = () => edit(by(db.customers, 'customer_id', b.dataset.id)));
    };
    $('#q').oninput = draw; $('#add').onclick = () => edit(); draw();
  },

  contracts() {
    $('#view').innerHTML = `<div class="bar"><h2>สัญญา</h2><select id="f">${['ทั้งหมด','ใช้งาน','จองล่วงหน้า','สิ้นสุด','ยกเลิก'].map(s => `<option>${s}</option>`).join('')}</select><button class="primary" id="add">+ สร้างสัญญา</button></div><div id="list"></div>`;
    const draw = () => {
      const f = $('#f').value;
      $('#list').innerHTML = table(['สัญญา','ห้อง','ผู้เช่า','เริ่ม','สิ้นสุด','ค่าเช่า','สถานะ','จัดการ'], db.contracts.filter(c => f === 'ทั้งหมด' || cStatus(c) === f).map(c =>
        `<tr data-id="${c.contract_id}"><td>${c.contract_id}</td><td>${esc(roomName(c.room_id))}</td><td>${esc(custName(c.customer_id))}</td><td>${c.start_date}</td><td>${c.move_out_date || c.end_date}</td><td class="num">${baht(c.rent_cost)}</td><td>${cStatus(c)}</td>
        <td><button data-a="pdf">PDF</button> <button data-a="up">อัปโหลดฉบับเซ็น</button> ${fileLink(c.signed_file_id, 'ดูฉบับเซ็น')}
        ${c.is_cancelled !== 'TRUE' && !c.move_out_date ? '<button data-a="out">ย้ายออก</button> <button class="danger" data-a="cancel">ยกเลิก</button>' : ''}</td></tr>`));
      document.querySelectorAll('#list button').forEach(btn => btn.onclick = () => run(async () => {
        const c = by(db.contracts, 'contract_id', btn.closest('tr').dataset.id), a = btn.dataset.a;
        if (a === 'pdf') await makePdf('contractPdf', c.contract_id);
        if (a === 'up') upload('uploadSigned', c.contract_id, 'image/jpeg,image/png,application/pdf');
        if (a === 'cancel' && confirm('ยกเลิกสัญญา ' + c.contract_id + '?')) { await api('cancelContract', { contract_id:c.contract_id }); await reload(); }
        if (a === 'out') moveOutForm(c);
      }));
    };
    $('#f').onchange = draw; $('#add').onclick = contractForm; draw();
  },

  bills() {
    $('#view').innerHTML = `<div class="bar"><h2>บิลประจำเดือน</h2><input type="month" id="period" value="${period}"><button id="save">บันทึก Draft</button><button class="primary" id="issue">Issue ที่เลือก</button></div><div id="list">กำลังโหลด…</div>`;
    $('#period').onchange = e => { period = e.target.value; VIEWS.bills(); };
    $('#save').onclick = () => run(saveDrafts);
    $('#issue').onclick = () => run(async () => {
      const ids = [...document.querySelectorAll('.pick:checked')].map(x => x.value);
      if (!ids.length) return toast('เลือกบิล Draft ก่อน', true);
      if (meter.some(r => r.dirty)) return toast('มีข้อมูลที่แก้แล้วยังไม่บันทึก กดบันทึก Draft ก่อน', true);
    if (!confirm('Issue ' + ids.length + ' บิล? หลังจากนี้แก้ไขไม่ได้')) return;
      await api('issueBills', { ids }); await reload();
    });
    run(async () => {
      const wanted = period, rows = await api('meterSheet', { period:wanted });
      if (wanted !== period || page() !== 'bills') return;
      meter = rows; drawMeter();
    });
  },

  settings() {
    const L = { dorm_name:'ชื่อหอ', lessor_name:'ผู้ให้เช่า', lessor_address:'ที่อยู่ผู้ให้เช่า', lessor_phone:'เบอร์โทร', bank_name:'ธนาคาร', bank_account_name:'ชื่อบัญชี', bank_account_no:'เลขที่บัญชี' };
    $('#view').innerHTML = `<h2>ตั้งค่าหอพัก</h2><div class="card"><form id="s" class="form">${Object.entries(L).map(([k, v]) => `<label>${v}<input name="${k}" value="${esc(db.settings[k])}"></label>`).join('')}<div><button class="primary">บันทึก</button></div></form></div>`;
    $('#s').onsubmit = e => { e.preventDefault(); run(async () => { await api('saveSettings', Object.fromEntries(new FormData(e.target))); await reload(); toast('บันทึกแล้ว'); }); };
  },
};

// ---------- ฟอร์มสัญญา ----------
function contractForm() {
  const rooms = db.rooms.filter(r => r.room_status === 'Active'), custs = db.customers.filter(c => c.customer_status === 'Active');
  if (!rooms.length || !custs.length) return toast('ต้องมีห้องและลูกค้าที่ใช้งานอยู่ก่อน', true);
  const d = form('สร้างสัญญา', [
    ['room_id','ห้อง','select',rooms[0].room_id, rooms.map(r => [r.room_id, r.room_name])],
    ['customer_id','ผู้เช่า','select',custs[0].customer_id, custs.map(c => [c.customer_id, custName(c.customer_id)])],
    ['signed_date','วันทำสัญญา','date',db.today], ['start_date','วันเริ่ม','date',''], ['end_date','วันสิ้นสุด','date',''],
    ['occupant_count','จำนวนผู้พัก','number',1], ['rent_cost','ค่าเช่า/เดือน','number',''], ['deposit_cost','เงินประกัน','number',''],
    ['elec_rate','ค่าไฟ/หน่วย','number',''], ['water_fee_per_person','ค่าน้ำเหมา/คน','number',''], ['water_quota_per_person','โควต้าน้ำ/คน','number',''], ['water_extra_rate','น้ำส่วนเกิน/หน่วย','number',''],
    ['start_electric_meter','เลขมิเตอร์ไฟวันเข้า','number',''], ['start_water_meter','เลขมิเตอร์น้ำวันเข้า','number',''],
    ['due_day','ครบกำหนดวันที่ (1-28)','number',5], ['late_fee_per_day','ค่าปรับล่าช้า/วัน','number',200], ['cleaning_fee','ค่าทำความสะอาด','number',1200], ['notice_days','แจ้งย้ายล่วงหน้า (วัน)','number',30]],
    data => api('createContract', data));
  const f = d.querySelector('form').elements;
  const fill = () => {
    const r = by(db.rooms, 'room_id', f.room_id.value);
    f.rent_cost.value = r.rent_cost_month; f.deposit_cost.value = r.rent_cost_month * 2; f.elec_rate.value = r.electric_cost_unit;
    f.water_fee_per_person.value = r.water_fee_per_person; f.water_quota_per_person.value = r.water_quota_per_person; f.water_extra_rate.value = r.extra_water_cost_unit;
  };
  f.room_id.onchange = fill; fill();
}
function moveOutForm(c) {
  const unpaid = db.billing.filter(b => b.contract_id === c.contract_id && b.billing_status === 'Issued').reduce((s, b) => s + b.total_amount - (b.paid_amount || 0), 0);
  const suggest = Math.min(c.deposit_cost, c.cleaning_fee + unpaid);
  form('ย้ายออก ' + c.contract_id, [['notice_date','วันที่แจ้ง','date',db.today], ['move_out_date','วันย้ายออก','date',''], ['deposit_deduction','หักจากเงินประกัน','number',suggest]],
    async data => {
      const days = (Date.parse(data.move_out_date) - Date.parse(data.notice_date)) / 86400000;
      if (days < c.notice_days && !confirm(`แจ้งล่วงหน้าแค่ ${days} วัน (สัญญากำหนด ${c.notice_days}) บันทึกต่อ?`)) throw new Error('ยังไม่ได้บันทึก');
      await api('moveOut', { ...data, contract_id:c.contract_id });
    },
    `<p>เงินประกัน ${baht(c.deposit_cost)} บาท | ค่าทำความสะอาด ${baht(c.cleaning_fee)} | บิลค้าง ${baht(unpaid)}<br>ค่าน้ำไฟเดือนสุดท้ายออกในรอบบิลถัดไป (ค่าห้อง 0)</p>`);
}

// ---------- ออกบิล ----------
const locked = r => (r.bill && r.bill.billing_status !== 'Draft') || r.later;
function calc(r) {
  const c = r.contract, elec = r.firstMonth ? 0 : (r.elec_curr - r.elec_prev) * c.elec_rate;
  const water = r.firstMonth ? 0 : r.occupant_count * c.water_fee_per_person + Math.max(0, r.water_curr - r.water_prev - r.occupant_count * c.water_quota_per_person) * c.water_extra_rate;
  return Math.round((r.rent_amount + elec + water + r.extra_charges.reduce((s, x) => s + Number(x.amount || 0), 0)) * 100) / 100;
}
const ready = r => r.firstMonth || (r.elec_curr !== '' && r.water_curr !== '');
const totalText = r => locked(r) ? (r.bill ? baht(r.bill.total_amount) : '—') : ready(r) ? baht(calc(r)) : '—';
function drawMeter() {
  $('#list').innerHTML = table(['','ห้อง','ผู้เช่า','ค่าห้อง','ไฟก่อน','ไฟนี้','น้ำก่อน','น้ำนี้','คน','อื่น ๆ','ยอดรวม','สถานะ','จัดการ'], meter.map((r, i) => {
    const b = r.bill, off = locked(r) || r.firstMonth ? 'disabled' : '', st = b && b.billing_status;
    const num = (key, val, cls) => `<td class="${cls}"><input type="number" step="any" min="0" data-k="${key}" value="${esc(r.firstMonth ? r[key.replace('curr','prev')] : val)}" ${off}></td>`;
    let act = '';
    if (st === 'Draft' || st === 'Issued') act += '<button class="danger" data-a="void">Void</button> ';
    if (st === 'Issued') act += '<button data-a="pay">รับเงิน</button> ';
    if (st === 'Issued' || st === 'Paid') act += '<button data-a="pdf">PDF</button> <button data-a="slip">แนบสลิป</button> ' + fileLink(b.slip_file_id, 'ดูสลิป');
    return `<tr data-i="${i}"><td>${st === 'Draft' ? `<input type="checkbox" class="pick" value="${b.billing_id}">` : ''}</td><td>${esc(r.room_name)}</td><td>${esc(r.customer)}</td><td class="num">${baht(r.rent_amount)}</td>
      <td class="elec">${r.elec_prev}</td>${num('elec_curr', r.elec_curr, 'elec')}<td class="water">${r.water_prev}</td>${num('water_curr', r.water_curr, 'water')}
      <td><input type="number" min="0" data-k="occupant_count" value="${r.occupant_count}" ${off} style="width:60px"></td>
      <td><button data-a="extra">${r.extra_charges.length ? r.extra_charges.length + ' รายการ' : '+'}</button></td><td class="num total">${totalText(r)}</td><td>${b ? billTag(b) : r.later ? 'มีบิลรอบหลัง' : 'ยังไม่บันทึก'}</td><td>${act}</td></tr>`;
  }));
  $('#list').oninput = e => {
    const tr = e.target.closest('tr'), k = e.target.dataset.k; if (!k) return;
    const r = meter[tr.dataset.i]; r[k] = e.target.value === '' ? '' : Number(e.target.value); r.dirty = true;
    tr.querySelector('.total').textContent = totalText(r);
  };
  $('#list').onclick = e => {
    const a = e.target.dataset.a; if (!a) return;
    const r = meter[e.target.closest('tr').dataset.i], b = r.bill;
    run(async () => {
      if (a === 'extra') extraForm(r);
      if (a === 'pdf') await makePdf('billPdf', b.billing_id);
      if (a === 'slip') upload('uploadSlip', b.billing_id, 'image/jpeg,image/png');
      if (a === 'void') { const reason = prompt('เหตุผลที่ Void ' + b.billing_id); if (reason) { await api('voidBill', { id:b.billing_id, reason }); await reload(); } }
      if (a === 'pay') form('รับเงิน ' + b.billing_id, [['paid_date','วันที่จ่าย','date',db.today], ['paid_amount','ยอดรับสะสม','number',b.total_amount]],
        data => api('recordPayment', { ...data, id:b.billing_id }), '<p>ตรวจยอดในบัญชีก่อนบันทึก สลิปอย่างเดียวไม่ยืนยันว่าเงินเข้า</p>');
    });
  };
}
function extraForm(r) {
  const d = $('#dlg'), ro = locked(r) ? 'disabled' : '';
  const row = (x = { name:'', amount:'' }) => `<div class="bar x"><input class="n" placeholder="รายการ" value="${esc(x.name)}" ${ro}><input class="a" type="number" step="any" placeholder="บาท (ติดลบ = ส่วนลด)" value="${esc(x.amount)}" ${ro}>${ro ? '' : '<button type="button" class="del">ลบ</button>'}</div>`;
  d.innerHTML = `<h2>ค่าใช้จ่ายเพิ่มเติม ห้อง ${esc(r.room_name)}</h2><div id="xs">${r.extra_charges.map(row).join('')}</div><div class="bar">${ro ? '' : '<button id="more">+ เพิ่ม</button><button class="primary" id="ok">ตกลง</button>'}<button id="x">ปิด</button></div>`;
  d.querySelector('#x').onclick = () => d.close();
  d.querySelector('#xs').onclick = e => { if (e.target.classList.contains('del')) e.target.parentElement.remove(); };
  if (!ro) {
    d.querySelector('#more').onclick = () => d.querySelector('#xs').insertAdjacentHTML('beforeend', row());
    d.querySelector('#ok').onclick = () => {
      const items = [...d.querySelectorAll('.x')].map(x => ({ name:x.querySelector('.n').value.trim(), amount:x.querySelector('.a').value }));
      if (items.some(x => !x.name || x.amount === '')) return alert('กรอกชื่อรายการและจำนวนเงินให้ครบ');
      r.extra_charges = items.map(x => ({ name:x.name, amount:Number(x.amount) })); r.dirty = true; d.close(); drawMeter();
    };
  }
  d.showModal();
}
async function saveDrafts() {
  const rows = meter.filter(r => !locked(r) && ready(r) && (r.dirty || !r.bill));
  if (!rows.length) return toast('ไม่มีแถวที่กรอกครบหรือมีการแก้ไข', true);
  await api('saveDrafts', { period, rows:rows.map(r => ({ contract_id:r.contract.contract_id, elec_curr:r.elec_curr, water_curr:r.water_curr, occupant_count:r.occupant_count, extra_charges:r.extra_charges, due_date:r.due_date })) });
  await reload(); toast('บันทึก Draft ' + rows.length + ' บิล');
}

if (token) run(reload);
