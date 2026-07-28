/**
 * HealthBot - lapis frontend (jalan di browser)
 * Taruh file ini di root repo, sejajar dengan index.html.
 *
 * Tugasnya: ambil input pengguna, kirim ke /api/chat, lalu render balasan
 * sesuai tipenya. Backend yang menentukan tipe: "triase", "curhat", atau
 * "krisis". Frontend tidak menebak-nebak sendiri.
 */

const stream = document.getElementById('stream');
const input  = document.getElementById('input');
const send   = document.getElementById('send');

// Riwayat percakapan, dikirim ke backend supaya AI punya konteks.
let riwayat = [];

const LEVELS = {
  MANDIRI: { label: 'Bisa rawat mandiri', color: 'var(--leaf)',  pos: 8  },
  KLINIK:  { label: 'Sebaiknya ke klinik', color: 'var(--amber)', pos: 50 },
  IGD:     { label: 'Segera ke IGD',       color: 'var(--coral)', pos: 92 }
};

function el(html){ const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstElementChild; }
function scroll(){ window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' }); }
function esc(s){ return String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }

function addUser(text){
  stream.append(el('<div class="row me"><div class="bubble">' + esc(text) + '</div></div>'));
  scroll();
}

function addBot(html){
  const row = el('<div class="row"><div class="pip"></div><div class="bubble">' + html + '</div></div>');
  stream.append(row);
  scroll();
  const knob = row.querySelector('.knob');
  if (knob) requestAnimationFrame(() => { knob.style.left = knob.dataset.pos + '%'; });
}

function typing(on){
  const t = document.getElementById('typing');
  if (on && !t){
    stream.append(el('<div class="row" id="typing"><div class="pip"></div><div class="bubble typing"><i></i><i></i><i></i></div></div>'));
    scroll();
  }
  if (!on && t) t.remove();
}

/* =====================================================================
   RENDER - satu fungsi per tipe balasan
   ===================================================================== */

// Kotak yang muncul kalau server mendeteksi tekanan berat.
// Sengaja tidak berwarna merah: ini ajakan, bukan alarm.
function kotakDukungan(){
  return '<div class="support">'
    + '<div class="eyebrow">Kalau terasa makin berat</div>'
    + '<ul>'
    + '<li>Cerita ke satu orang yang kamu percaya. Boleh keluarga, guru BK, atau teman dekat.</li>'
    + '<li>Layanan dukungan psikologis Kemenkes: telepon <strong>119</strong> lalu tekan ekstensi <strong>8</strong>. Gratis, 24 jam.</li>'
    + '</ul></div>';
}

function renderTriase(d){
  const L = LEVELS[d.tingkat_urgensi] || LEVELS.KLINIK;
  let html = '<p>' + esc(d.ringkasan) + '</p>';

  html += '<div class="triage">'
    + '<span class="level" style="background:' + L.color + '">'
    + '<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round"><path d="M4 12h4l2-5 3 10 2-5h5"/></svg>'
    + L.label + '</span>'
    + '<div class="meter">'
    + '<div class="track"></div>'
    + '<div class="knob" data-pos="' + L.pos + '" style="left:8%;border-color:' + L.color + '"></div>'
    + '<div class="stops"><span>Rawat mandiri</span><span>Klinik</span><span>IGD</span></div>'
    + '</div>';

  if (d.kemungkinan_kondisi && d.kemungkinan_kondisi.length){
    html += '<div class="eyebrow">Kemungkinan kaitan</div><ul class="conds">'
      + d.kemungkinan_kondisi.map(k => '<li><b>' + esc(k.nama) + '</b> — ' + esc(k.catatan) + '</li>').join('')
      + '</ul>';
  }

  if (d.yang_harus_dilakukan && d.yang_harus_dilakukan.length){
    html += '<ul class="advice">'
      + d.yang_harus_dilakukan.map(a => '<li>' + esc(a) + '</li>').join('')
      + '</ul>';
  }

  if (d.tanda_bahaya && d.tanda_bahaya.length){
    html += '<div class="redflag"><strong>Segera ke IGD kalau muncul:</strong> '
      + d.tanda_bahaya.map(esc).join(', ') + '.</div>';
  }

  if (d.pertanyaan_lanjutan && d.pertanyaan_lanjutan.length){
    html += '<div class="asks">Boleh dijawab supaya penilaiannya lebih tepat:<ul>'
      + d.pertanyaan_lanjutan.map(q => '<li>' + esc(q) + '</li>').join('')
      + '</ul></div>';
  }

  if (d.sarankan_bantuan) html += kotakDukungan();

  return html + '</div>';
}

function renderCurhat(d){
  let html = '<p>' + esc(d.tanggapan) + '</p>';

  if (d.saran_lembut && d.saran_lembut.length){
    html += '<ul class="advice">'
      + d.saran_lembut.map(s => '<li>' + esc(s) + '</li>').join('')
      + '</ul>';
  }

  if (d.pertanyaan_lanjutan && d.pertanyaan_lanjutan.length){
    html += '<p style="margin-top:10px">' + esc(d.pertanyaan_lanjutan[0]) + '</p>';
  }

  if (d.sarankan_bantuan) html += kotakDukungan();

  return html;
}

function renderKrisis(d){
  let html = '<p>' + esc(d.tanggapan) + '</p>'
    + '<div class="support"><div class="eyebrow">Yang bisa kamu lakukan sekarang</div><ul>';
  html += (d.bantuan || []).map(b => '<li>' + esc(b) + '</li>').join('');
  return html + '</ul></div>';
}

function render(d){
  if (d.tipe === 'krisis') return renderKrisis(d);
  if (d.tipe === 'curhat') return renderCurhat(d);
  return renderTriase(d);
}

/* =====================================================================
   ALUR
   ===================================================================== */

async function submit(text){
  const pesan = (text || '').trim();
  if (!pesan) return;

  addUser(pesan);
  input.value = '';
  input.style.height = 'auto';
  send.disabled = true;
  typing(true);

  try {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pesan, riwayat })
    });

    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal memproses permintaan');

    typing(false);
    addBot(render(data));

    // Simpan konteks buat pesan berikutnya.
    riwayat.push({ peran: 'user', teks: pesan });
    riwayat.push({ peran: 'bot',  teks: data.ringkasan || data.tanggapan || '' });

  } catch (err) {
    console.error('Gagal fetch:', err);
    typing(false);
    addBot('<p>Koneksi ke server gagal, jadi aku belum bisa menanggapi. Coba kirim lagi sebentar lagi.</p>'
      + '<p>Kalau ini soal keluhan fisik yang terasa berat, jangan tunggu aku, langsung periksa ke puskesmas atau klinik.</p>');
  } finally {
    send.disabled = false;
    input.focus();
    scroll();
  }
}

send.onclick = () => submit(input.value);

input.addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey){ e.preventDefault(); submit(input.value); }
});

input.addEventListener('input', () => {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 120) + 'px';
});

/* ---- chip saran ---- */
const SUGGESTIONS = [
  'Demam 3 hari, batuk kering, badan pegal',
  'Sakit kepala sebelah sejak kemarin, mual',
  'Anak 5 tahun diare 4 kali sejak pagi',
  'Lagi capek banget sama sekolah'
];

const chips = document.getElementById('chips');
SUGGESTIONS.forEach(s => {
  const b = el('<button class="chip">' + esc(s) + '</button>');
  b.onclick = () => submit(s);
  chips.append(b);
});

/* ---- sapaan awal ---- */
addBot('<p>Halo. Aku <strong>HealthBot</strong>.</p>'
  + '<p>Kalau kamu punya keluhan fisik, ceritakan sedetail mungkin: sejak kapan, seberapa berat, ada keluhan lain apa. Nanti aku perkirakan seberapa mendesak dan sebaiknya kamu ke mana.</p>'
  + '<p>Kalau yang lagi berat itu perasaanmu, boleh juga cerita di sini. Aku cuma program, jadi aku nggak bisa menggantikan orang yang beneran ada di sampingmu, tapi aku bisa dengerin dulu.</p>');
