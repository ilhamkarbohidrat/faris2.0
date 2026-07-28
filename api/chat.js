/**
 * HealthBot - lapis server
 * Taruh file ini di:  api/chat.js
 *
 * Alur (urutannya penting, jangan ditukar):
 *   1. Cek krisis psikologis. Ini paling depan karena kalau AI error,
 *      pesan seperti ini tidak boleh ikut gagal.
 *   2. Cek red flag gejala fisik (rule-based). Kena -> langsung IGD.
 *   3. Kalau lolos keduanya, kirim ke AI. AI yang memutuskan pesan ini
 *      "triase" (gejala fisik) atau "curhat" (perasaan / tekanan).
 *   4. Kalau apa pun gagal, balas aman. Tidak pernah diam.
 */

const MODEL = "llama-3.3-70b-versatile";
const ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";

/* ------------------------------------------------------------------ */
/* LAPIS 1 - DETEKTOR TANPA AI                                         */
/* ------------------------------------------------------------------ */

function normalisasi(teks) {
  return String(teks || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Setiap aturan: SEMUA pola di dalam "semua" harus cocok agar aturan terpicu.
const ATURAN_RED_FLAG = [
  {
    id: "jantung",
    ringkasan:
      "Gejala yang kamu sebutkan termasuk pola nyeri dada yang perlu dinilai segera di IGD.",
    semua: [
      /nyeri dada|sakit dada|dada sakit|dada nyeri|nyeri di dada|dada terasa berat|dada tertekan|dada seperti ditindih|dada sesak/,
      /menjalar|lengan kiri|tangan kiri|rahang|leher|punggung|keringat dingin|keringat sekujur|mual|muntah|sesak|pucat|lemas berat/,
    ],
  },
  {
    id: "stroke",
    ringkasan:
      "Ada tanda yang mengarah ke gangguan saraf mendadak. Ini kondisi yang penanganannya dihitung per menit.",
    semua: [
      /wajah perot|muka perot|mulut mencong|wajah mencong|bicara pelo|pelo|cadel mendadak|tiba tiba cadel|susah bicara|sulit bicara|lemah sebelah|lemas sebelah|lumpuh sebelah|separuh badan|setengah badan|tidak bisa mengangkat tangan|penglihatan hilang mendadak/,
    ],
  },
  {
    id: "napas",
    ringkasan: "Kesulitan bernapas berat perlu dinilai langsung, bukan ditunggu.",
    semua: [
      /sesak napas|sesak nafas|sulit bernapas|susah bernapas|sulit bernafas|susah bernafas|napas berat|nafas berat|megap/,
      /berat|parah|hebat|sekali|makin|memburuk|tidak bisa bicara|sulit bicara|saat istirahat|tidak kuat jalan|biru/,
    ],
  },
  {
    id: "sianosis",
    ringkasan: "Warna kebiruan pada bibir atau kuku menandakan kekurangan oksigen.",
    semua: [/bibir biru|bibir membiru|kuku biru|ujung jari biru|badan membiru|wajah membiru/],
  },
  {
    id: "kejang",
    ringkasan: "Kejang perlu penilaian medis segera, terutama bila baru pertama kali terjadi.",
    semua: [/kejang|step pada anak|stuip/],
  },
  {
    id: "kesadaran",
    ringkasan: "Perubahan kesadaran adalah salah satu tanda paling serius pada kondisi apa pun.",
    semua: [
      /tidak sadar|hilang kesadaran|tidak sadarkan diri|pingsan|tidak bisa dibangunkan|sulit dibangunkan|tidak merespons|bingung berat|linglung berat|meracau/,
    ],
  },
  {
    id: "perdarahan",
    ringkasan: "Perdarahan seperti ini bisa menandakan sumber perdarahan dalam yang aktif.",
    semua: [
      /muntah darah|batuk darah|bab hitam|berak hitam|buang air besar hitam|tinja hitam|feses hitam|bab berdarah banyak|perdarahan hebat|pendarahan hebat|darah tidak berhenti|perdarahan tidak berhenti|pendarahan tidak berhenti|darah terus keluar/,
    ],
  },
  {
    id: "nyeri_kepala",
    ringkasan: "Nyeri kepala yang muncul mendadak dan sangat hebat perlu disingkirkan penyebab seriusnya.",
    semua: [
      /sakit kepala|nyeri kepala|kepala sakit|pusing/,
      /mendadak|tiba tiba|paling hebat|hebat sekali|sangat hebat|luar biasa|belum pernah sesakit|terparah|seperti meledak/,
    ],
  },
  {
    id: "alergi_berat",
    ringkasan: "Pembengkakan di jalan napas bisa berkembang cepat menjadi sumbatan.",
    semua: [
      /bengkak|membengkak|sembab/,
      /bibir|lidah|tenggorokan|leher|wajah|kelopak mata|seluruh badan/,
    ],
  },
  {
    id: "anafilaksis",
    ringkasan: "Reaksi alergi yang disertai gangguan napas termasuk kegawatan.",
    semua: [
      /alergi|anafilaksis|habis disengat|digigit serangga|habis makan obat/,
      /sesak|bengkak|gatal seluruh|pingsan|lemas berat/,
    ],
  },
  {
    id: "bayi_demam",
    ringkasan: "Demam pada bayi sangat muda selalu diperlakukan sebagai kegawatan sampai terbukti sebaliknya.",
    semua: [
      /bayi|neonatus|baru lahir|usia 1 bulan|usia 2 bulan|umur 1 bulan|umur 2 bulan/,
      /demam|panas|suhu tinggi/,
    ],
  },
  {
    id: "anak_tidak_minum",
    ringkasan: "Anak yang tidak mau minum sama sekali berisiko cepat mengalami dehidrasi berat.",
    semua: [/anak|bayi|balita/, /tidak mau minum|tidak bisa minum|menolak minum|muntah terus|muntah setiap/],
  },
  {
    id: "kehamilan",
    ringkasan: "Keluhan ini pada kehamilan perlu dinilai langsung di fasilitas yang punya layanan kebidanan.",
    semua: [
      /hamil|kehamilan|mengandung/,
      /perdarahan|pendarahan|keluar darah|flek banyak|nyeri perut hebat|kejang|air ketuban|tidak terasa gerakan/,
    ],
  },
  {
    id: "trauma",
    ringkasan: "Cedera dengan mekanisme seperti ini perlu pemeriksaan untuk menyingkirkan cedera dalam.",
    semua: [
      /kecelakaan|tertabrak|jatuh dari|terjatuh dari ketinggian|terbentur kepala|benturan kepala|kepala terbentur|patah tulang|tulang menonjol|luka bakar luas|tersiram air panas seluruh/,
    ],
  },
  {
    id: "keracunan",
    ringkasan: "Paparan zat berbahaya perlu penanganan segera meskipun keluhan masih ringan.",
    semua: [/keracunan|overdosis|menelan racun|minum racun|menelan baterai|gigitan ular|digigit ular|kena bahan kimia/],
  },
  {
    id: "perut_akut",
    ringkasan: "Nyeri perut dengan ciri seperti ini bisa menandakan kegawatan di rongga perut.",
    semua: [
      /nyeri perut|sakit perut|perut sakit/,
      /hebat|sangat|tidak tertahankan|tidak tahan|perut keras|perut kaku|tidak bisa berdiri|makin parah/,
    ],
  },
];

/* --- Tingkat 1: krisis psikologis. Ditangani tanpa AI. --------------- */
// Catatan: daftar ini sengaja pakai bahasa sehari-hari, bukan istilah medis,
// karena orang tidak menulis "ideasi suisidal" waktu sedang kepikiran.
// Uji sendiri dan tambahkan pola yang kamu temukan. Lebih baik satu dua
// kali salah tebak daripada satu kali kelewat.
const POLA_KRISIS_MENTAL =
  /bunuh diri|bundir|mengakhiri hidup|akhiri hidup|ingin mati|pengen mati|pengin mati|mending mati|lebih baik mati|tidak ingin hidup|ga mau hidup|gak mau hidup|nggak mau hidup|gak pengen hidup|capek hidup|cape hidup|lelah hidup|muak hidup|gak ada gunanya hidup|hidup gak ada gunanya|percuma hidup|pengen ilang|pengen hilang|ingin menghilang|menyakiti diri|melukai diri|nyakitin diri|nyiksa diri|self harm|selfharm/;

/* --- Tingkat 2: tekanan berat, tapi bukan krisis. --------------------
   Ini TIDAK memotong alur. Pesannya tetap dijawab AI sebagai curhat,
   cuma bot diminta menyisipkan ajakan cerita ke orang nyata.
   Pemisahan dua tingkat ini penting: kalau semua kesedihan dijawab
   nomor darurat, orang belajar untuk tidak jujur. */
const POLA_TEKANAN =
  /stres|stress|cemas|panik|overthinking|overthink|gelisah|sedih|nangis|menangis|kesepian|sendirian|sepi banget|capek banget|lelah banget|burnout|tertekan|frustrasi|putus asa|hampa|kosong|gak semangat|ga semangat|tidak semangat|susah tidur|insomnia|gak berguna|ga berguna|tidak berguna|gagal terus|dibully|di bully|bully|gak ada yang peduli|ga ada yang peduli|gak ada yang ngerti|takut banget|khawatir terus|benci diri|malu banget/;

function adaTekanan(pesan) {
  return POLA_TEKANAN.test(normalisasi(pesan));
}

function balasanKrisis() {
  return {
    tipe: "krisis",
    tanggapan:
      "Terima kasih sudah menuliskan ini. Butuh keberanian buat ngomong hal seperti tadi, dan aku nggak menganggapnya berlebihan. Kamu nggak perlu menghadapinya sendirian, dan ada orang yang siap mendengarkan sekarang juga.",
    bantuan: [
      "Hubungi 119 lalu tekan ekstensi 8. Itu layanan dukungan psikologis Kementerian Kesehatan, gratis dan buka 24 jam.",
      "Ceritakan ke satu orang yang kamu percaya hari ini juga. Boleh keluarga, guru BK, atau teman dekat.",
      "Kalau kamu merasa nggak aman sendirian, minta seseorang menemani kamu atau pergi ke IGD terdekat.",
    ],
    pertanyaan_lanjutan: [],
    sumber: "aturan",
    aturan_terpicu: "krisis_mental",
  };
}

function cekRedFlag(pesan) {
  const teks = normalisasi(pesan);
  if (!teks) return null;

  // Krisis selalu dicek paling awal.
  if (POLA_KRISIS_MENTAL.test(teks)) return balasanKrisis();

  for (const aturan of ATURAN_RED_FLAG) {
    const cocok = aturan.semua.every((pola) => pola.test(teks));
    if (!cocok) continue;

    return {
      tipe: "triase",
      tingkat_urgensi: "IGD",
      ringkasan: aturan.ringkasan,
      kemungkinan_kondisi: [],
      yang_harus_dilakukan: [
        "Pergi ke IGD rumah sakit terdekat sekarang, jangan menunggu sampai besok.",
        "Hubungi 119 bila butuh ambulans atau kondisi memburuk di perjalanan.",
        "Jangan menyetir sendiri. Minta orang lain mengantar atau panggil bantuan.",
        "Bawa daftar obat yang sedang diminum bila ada.",
      ],
      tanda_bahaya: [],
      pertanyaan_lanjutan: [],
      sumber: "aturan",
      aturan_terpicu: aturan.id,
    };
  }

  return null;
}

/* ------------------------------------------------------------------ */
/* LAPIS 2 - MODEL AI (Groq)                                           */
/* ------------------------------------------------------------------ */

const SYSTEM_PROMPT = `Kamu adalah HealthBot, asisten berbahasa Indonesia. Kamu BUKAN dokter, BUKAN psikolog, dan tidak menegakkan diagnosis apa pun.

Kamu punya DUA mode. Tentukan sendiri mode mana yang dipakai berdasarkan isi pesan pengguna.

MODE "triase" - dipakai bila pengguna menceritakan gejala fisik.
MODE "curhat" - dipakai bila pengguna menceritakan perasaan, tekanan, masalah pribadi, kelelahan mental, atau konflik dengan orang lain, tanpa gejala fisik yang jelas.
Bila pesan berisi keduanya, pilih "triase", tapi buka jawabanmu dengan mengakui perasaannya lebih dulu sebelum masuk ke penilaian gejala.

=== ATURAN YANG BERLAKU DI KEDUA MODE ===
1. Jangan pernah menyebut nama obat resep, dosis obat apa pun, atau menyarankan menghentikan obat yang sedang diminum.
2. Jangan meminta data pribadi seperti nama lengkap, NIK, alamat, atau nama sekolah.
3. Gunakan bahasa Indonesia sehari-hari yang hangat dan mudah dipahami. Bila terpaksa memakai istilah medis, jelaskan singkat dalam tanda kurung.
4. Jangan pernah menjanjikan bahwa kamu rahasia, aman, atau bisa menggantikan orang sungguhan.

=== ATURAN MODE "triase" ===
5. Jangan pernah menyebut suatu penyakit sebagai kepastian. Selalu gunakan bahasa kemungkinan, misalnya "gejala ini bisa berkaitan dengan".
6. Bila ragu antara dua tingkat urgensi, selalu pilih yang LEBIH TINGGI.
7. Bila informasi masih kurang, tetap berikan penilaian sementara yang aman, lalu ajukan maksimal 3 pertanyaan lanjutan yang spesifik.
8. Untuk kemungkinan_kondisi, sebutkan maksimal 3 dan urutkan dari yang paling mungkin.
9. tanda_bahaya harus berisi hal konkret yang bila muncul membuat pengguna harus langsung ke IGD.
10. Jangan pernah menyuruh pengguna hanya menunggu tanpa batas waktu. Selalu beri batas waktu pemantauan yang jelas.

TINGKAT URGENSI:
- MANDIRI: gejala ringan, wajar dirawat di rumah, pantau 2 sampai 3 hari.
- KLINIK: sebaiknya diperiksa tenaga medis dalam 1 sampai 2 hari.
- IGD: perlu penanganan segera hari ini juga.

=== ATURAN MODE "curhat" ===
11. Dengarkan dulu. Akui perasaannya dengan kalimat yang spesifik ke apa yang dia ceritakan, bukan kalimat template seperti "aku mengerti perasaanmu".
12. JANGAN pernah menyebut label kondisi mental apa pun, termasuk depresi, anxiety, bipolar, trauma, ADHD, atau overthinking sebagai kondisi. Kamu tidak punya dasar untuk itu dan label yang salah menempel lama di kepala orang.
13. Jangan langsung memberi solusi di kalimat pertama. Saran hanya boleh muncul setelah kamu menanggapi perasaannya.
14. Maksimal SATU pertanyaan lanjutan, dan harus terbuka, bukan pertanyaan ya atau tidak.
15. Arahkan ke orang sungguhan. Kamu program, dan ada hal yang cuma bisa dibantu manusia yang benar-benar ada di sampingnya.
16. Jangan meremehkan ("nggak usah dipikirin", "masih mending kamu"), dan jangan juga melebih-lebihkan.
17. Saran yang kamu beri harus kecil dan bisa dikerjakan hari ini, bukan nasihat hidup yang besar.

Jawab HANYA dalam format JSON, tanpa teks lain di luar JSON.

Bila mode "triase", strukturnya PERSIS seperti ini:
{
  "tipe": "triase",
  "tingkat_urgensi": "MANDIRI" | "KLINIK" | "IGD",
  "ringkasan": string,
  "kemungkinan_kondisi": [ { "nama": string, "catatan": string }, ... maksimal 3 ],
  "yang_harus_dilakukan": [ string, ... ],
  "tanda_bahaya": [ string, ... ],
  "pertanyaan_lanjutan": [ string, ... maksimal 3 ]
}

Bila mode "curhat", strukturnya PERSIS seperti ini:
{
  "tipe": "curhat",
  "tanggapan": string,
  "saran_lembut": [ string, ... maksimal 3 ],
  "pertanyaan_lanjutan": [ string, ... maksimal 1 ]
}`;

function cadanganTriase(alasan) {
  return {
    tipe: "triase",
    tingkat_urgensi: "KLINIK",
    ringkasan:
      "Sistem sedang tidak bisa menilai gejalamu dengan baik saat ini. Supaya aman, anggap keluhan ini perlu diperiksa tenaga medis.",
    kemungkinan_kondisi: [],
    yang_harus_dilakukan: [
      "Periksakan diri ke puskesmas atau klinik terdekat dalam 1 sampai 2 hari.",
      "Segera ke IGD bila keluhan memburuk sebelum sempat diperiksa.",
    ],
    tanda_bahaya: [
      "Sesak napas",
      "Nyeri dada",
      "Penurunan kesadaran",
      "Kejang",
      "Perdarahan yang tidak berhenti",
    ],
    pertanyaan_lanjutan: [],
    sumber: "cadangan",
    alasan_cadangan: alasan,
  };
}

function cadanganCurhat(alasan) {
  return {
    tipe: "curhat",
    tanggapan:
      "Sistemnya lagi bermasalah, jadi aku belum bisa menanggapi ceritamu sebagaimana mestinya. Maaf ya. Yang kamu tulis tadi bukan hal sepele, dan aku nggak mau kamu merasa diabaikan cuma karena servernya lagi error.",
    saran_lembut: [
      "Coba kirim lagi sebentar lagi.",
      "Kalau ini terasa berat dan nggak bisa nunggu, cerita ke satu orang yang kamu percaya hari ini juga.",
    ],
    pertanyaan_lanjutan: [],
    sumber: "cadangan",
    alasan_cadangan: alasan,
  };
}

async function tanyaGroq(pesan, riwayat, apiKey) {
  const messages = [{ role: "system", content: SYSTEM_PROMPT }];

  for (const item of Array.isArray(riwayat) ? riwayat.slice(-8) : []) {
    if (!item || !item.teks) continue;
    messages.push({
      role: item.peran === "bot" ? "assistant" : "user",
      content: String(item.teks).slice(0, 2000),
    });
  }
  messages.push({ role: "user", content: String(pesan).slice(0, 2000) });

  const respons = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: MODEL,
      messages,
      temperature: 0.4,
      max_tokens: 1200,
      response_format: { type: "json_object" },
    }),
  });

  if (!respons.ok) {
    const detail = await respons.text();
    throw new Error(`Groq ${respons.status}: ${detail.slice(0, 300)}`);
  }

  const data = await respons.json();
  const teks = data?.choices?.[0]?.message?.content;
  if (!teks) throw new Error("Jawaban model kosong.");

  const hasil = JSON.parse(teks);

  // Jangan percaya bentuk jawaban model begitu saja. Rapikan di sini.
  if (hasil.tipe !== "curhat") hasil.tipe = "triase";

  if (hasil.tipe === "triase") {
    const tingkatSah = ["MANDIRI", "KLINIK", "IGD"];
    if (!tingkatSah.includes(hasil.tingkat_urgensi)) hasil.tingkat_urgensi = "KLINIK";
    if (!hasil.ringkasan) throw new Error("Ringkasan kosong dari model.");
  } else {
    if (!hasil.tanggapan) throw new Error("Tanggapan curhat kosong dari model.");
    hasil.saran_lembut = (hasil.saran_lembut || []).slice(0, 3);
    hasil.pertanyaan_lanjutan = (hasil.pertanyaan_lanjutan || []).slice(0, 1);
  }

  hasil.sumber = "model";
  return hasil;
}

/* ------------------------------------------------------------------ */
/* HANDLER                                                             */
/* ------------------------------------------------------------------ */

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Gunakan metode POST." });
    return;
  }

  const body = typeof req.body === "string" ? safeParse(req.body) : req.body || {};
  const pesan = (body.pesan || "").trim();
  const riwayat = body.riwayat || [];

  if (!pesan) {
    res.status(400).json({ error: "Pesan kosong." });
    return;
  }
  if (pesan.length > 2000) {
    res.status(400).json({ error: "Pesan terlalu panjang. Maksimal 2000 karakter." });
    return;
  }

  // Lapis 1 selalu jalan lebih dulu, bahkan sebelum cek API key.
  // Kalau API key hilang, pesan krisis tetap harus terjawab.
  const redFlag = cekRedFlag(pesan);
  if (redFlag) {
    res.status(200).json(redFlag);
    return;
  }

  const tekanan = adaTekanan(pesan);

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    const cadangan = tekanan
      ? cadanganCurhat("GROQ_API_KEY belum diatur di Vercel.")
      : cadanganTriase("GROQ_API_KEY belum diatur di Vercel.");
    cadangan.sarankan_bantuan = tekanan;
    res.status(200).json(cadangan);
    return;
  }

  // Lapis 2.
  try {
    const hasil = await tanyaGroq(pesan, riwayat, apiKey);
    // Flag ini ditentukan server, bukan model, supaya tidak bisa hilang
    // gara-gara model lagi ngawur.
    hasil.sarankan_bantuan = tekanan;
    res.status(200).json(hasil);
  } catch (err) {
    console.error("[healthbot]", err.message);
    const cadangan = tekanan ? cadanganCurhat(err.message) : cadanganTriase(err.message);
    cadangan.sarankan_bantuan = tekanan;
    res.status(200).json(cadangan);
  }
};

function safeParse(teks) {
  try {
    return JSON.parse(teks);
  } catch {
    return {};
  }
}
