# Stoiq — Manual Screening Criteria
## Versi 1.0 | Untuk Validasi Sebelum Otomasi

> **Cara pakai:** Jalankan setiap saham melalui gate secara berurutan.
> Gate gagal = berhenti, tidak lanjut ke gate berikutnya.
> Catat semua nilai — ini yang akan jadi dataset backtest kamu.

---

## Alur Keputusan

```
GATE 0: Universe Filter          → Kurangi 900 → ~100 kandidat
    ↓
GATE 1: Pre-Gate Governance      → Buang yang strukturnya bermasalah
    ↓
GATE 2: Business Quality         → Hanya bisnis yang benar-benar bagus
    ↓
GATE 3: Valuation                → Harga harus di bawah nilai intrinsik
    ↓
GATE 4: Macro Sanity Check       → Kondisi IDR & BI rate saat ini
    ↓
KEPUTUSAN: BUY / WATCH / AVOID
```

---

## GATE 0 — Universe Filter
**Tujuan:** Potong 900 saham IDX menjadi ~80–100 kandidat yang layak dianalisis.
**Tools:** Investing.com Screener atau Stockbit

### Kriteria Mekanis (semua harus terpenuhi)

| Kriteria | Threshold | Alasan |
|----------|-----------|--------|
| Market Cap | > Rp 1 Triliun | Likuiditas minimum, data lebih lengkap |
| Avg Daily Volume | > Rp 1 Miliar/hari | Bisa masuk dan keluar tanpa market impact |
| Listed | ≥ 5 tahun | Butuh track record minimum |
| Laporan keuangan | Tersedia 5 tahun | Tidak bisa hitung tren tanpa data historis |

### Cara Input di Investing.com Screener
```
Country     : Indonesia
Exchange    : IDX
Market Cap  : > 1,000,000,000,000 IDR
Volume      : > 1,000,000,000 IDR
```

**Output Gate 0:** Daftar ~80–100 ticker. Catat semua ke spreadsheet.

---

## GATE 1 — Pre-Gate Governance
**Tujuan:** Eliminasi saham yang strukturnya merugikan minority shareholder.
**Sifat:** BINARY — Pass atau Exclude. Tidak ada nilai tengah.
**Tools:** Annual Report (idx.co.id), Stockbit, berita

### 1A — Automatic Exclude (satu saja cukup untuk eliminate)

| No | Check | Threshold | Cara Cek |
|----|-------|-----------|---------|
| G1 | Opini audit | Qualified / Adverse / Disclaimer | Annual Report → halaman pertama Laporan Auditor |
| G2 | Pergantian auditor | Big-4 → non-Big-4 tanpa alasan jelas | Bandingkan auditor 3 tahun terakhir di AR |
| G3 | RPT % Revenue | > 25% | AR → Catatan "Transaksi Pihak Berelasi" ÷ Total Revenue |
| G4 | Saham dijaminkan | > 30% saham pengendali dijadikan agunan | KSEI / pengumuman IDX |
| G5 | Investigasi aktif | Sedang disanksi OJK / KPK | Google: "[nama perusahaan] OJK sanksi 2023 2024 2025" |
| G6 | Akuisisi dari pihak berelasi | Beli aset dari pemegang saham pengendali di atas harga pasar | AR → seksi akuisisi dan RPT |

### 1B — Flag (2 flag atau lebih = Exclude)

| No | Check | Threshold | Cara Cek |
|----|-------|-----------|---------|
| G7 | Konsentrasi kepemilikan | > 70% oleh satu pihak | AR → Struktur Pemegang Saham |
| G8 | RPT % Revenue | 15–25% | Sama dengan G3 |
| G9 | Goodwill / Total Aset | > 40% | Balance Sheet |
| G10 | Komisaris independen | < 30% atau nominal (ex-karyawan) | AR → profil Dewan Komisaris |
| G11 | Grup berisiko tinggi | Bakrie, Lippo, MNC, beberapa Sinar Mas | Cek nama induk perusahaan |

### Keputusan Gate 1
```
1 atau lebih G1–G6 terpenuhi    → EXCLUDE (catat alasan)
2 atau lebih G7–G11 terpenuhi   → EXCLUDE
1 G7–G11 terpenuhi              → PASS WITH FLAG (catat, lanjut dengan catatan)
Semua bersih                    → CLEAN PASS
```

**Waktu per saham:** ~20–30 menit untuk pertama kali, ~10 menit setelah terbiasa.

---

## GATE 2 — Business Quality
**Tujuan:** Hanya masukkan bisnis yang secara fundamental superior.
**Tools:** Stockbit Pro (5 tahun data), atau hitung manual dari laporan keuangan

### Data yang Dibutuhkan (isi dari Stockbit/Laporan Keuangan)

Sebelum menghitung, kumpulkan dulu data 5 tahun:

| Item | Y-4 | Y-3 | Y-2 | Y-1 | Y0 (terbaru) |
|------|-----|-----|-----|-----|--------------|
| Revenue | | | | | |
| Gross Profit | | | | | |
| EBIT | | | | | |
| Net Income | | | | | |
| Operating CF | | | | | |
| CapEx | | | | | |
| Total Assets | | | | | |
| Total Debt | | | | | |
| Cash | | | | | |
| Equity | | | | | |
| EBITDA | | | | | |

### Kalkulasi Wajib

**Q1 — ROIC (Return on Invested Capital)**
```
NOPAT          = EBIT × (1 − Effective Tax Rate)
Invested Capital = Total Assets − Non-interest bearing current liabilities
                 ≈ Total Assets − (Current Liabilities − Short-term Debt)
ROIC           = NOPAT ÷ Invested Capital

Target  : > 15% rata-rata 5 tahun
Minimum : > 10% (di bawah ini = destroying value)
```

**Q2 — FCF Margin**
```
FCF        = Operating Cash Flow − CapEx
FCF Margin = FCF ÷ Revenue

Target  : > 10%
Minimum : > 5%
```

**Q3 — Earnings Quality (FCF / Net Income)**
```
Rasio = FCF ÷ Net Income

Target  : > 0.8 (FCF mengikuti laba — sehat)
Warning : 0.5–0.8 (ada divergensi, perlu investigasi)
Bahaya  : < 0.5 selama 3 tahun berturut → Hard Disqualifier
```

**Q4 — DuPont ROE Decomposition**
```
Net Margin      = Net Income ÷ Revenue
Asset Turnover  = Revenue ÷ Total Assets
Equity Multiplier = Total Assets ÷ Equity
ROE             = Net Margin × Asset Turnover × Equity Multiplier

Target ROE: > 15%
PENTING: ROE tinggi karena Equity Multiplier tinggi = leverage, BUKAN kualitas
Yang diterima: ROE didorong Net Margin atau Asset Turnover
```

**Q5 — Net Debt / EBITDA**
```
Net Debt = Total Debt − Cash
Rasio    = Net Debt ÷ EBITDA

Target  : < 1.5×
Batas   : < 2.5×
Bahaya  : > 3.5× → Hard Disqualifier
```

**Q6 — Gross Margin Trend**
```
Gross Margin = Gross Profit ÷ Revenue (hitung tiap tahun 5Y)

Expanding   : Margin tumbuh >100bps per tahun rata-rata → Positif
Stable      : Variasi < 100bps per tahun → Netral
Declining   : Turun >300bps per tahun selama 2+ tahun → Hard Disqualifier
```

**Q7 — Revenue CAGR 5 Tahun**
```
CAGR = (Revenue_Y0 ÷ Revenue_Y-4)^(1/4) − 1

Target  : > 10%
Minimum : > 5%
```

### Hard Disqualifiers — Langsung EXCLUDE

- [ ] FCF / Net Income < 0.5 selama 3 tahun berturut-turut
- [ ] Gross Margin turun > 300bps/tahun selama 2+ tahun
- [ ] Net Debt/EBITDA > 3.5×
- [ ] CapEx > Operating CF secara konsisten (bisnis tidak bisa biayai dirinya sendiri)
- [ ] Goodwill > 40% Total Aset
- [ ] Piutang tumbuh lebih cepat dari Revenue selama 2+ kuartal berturut-turut

### Scoring Quality (0–100)

| Metrik | Bobot | Excellent (100) | Good (70) | Weak (30) | Fail (0) |
|--------|-------|----------------|-----------|-----------|----------|
| ROIC 5Y avg | 25% | >20% | 15–20% | 10–15% | <10% |
| FCF Margin | 20% | >15% | 10–15% | 5–10% | <5% |
| FCF/NI Ratio | 20% | >0.9 | 0.7–0.9 | 0.5–0.7 | <0.5 |
| Net Debt/EBITDA | 20% | <1× | 1–2× | 2–3× | >3× |
| Gross Margin Trend | 15% | Expanding | Stable | Slight decline | Declining |

```
Quality Score = (ROIC×25 + FCF_Margin×20 + FCF_NI×20 + Debt×20 + GM_Trend×15) ÷ 100
```

**Minimum lolos Gate 2:** Quality Score ≥ 60 dan tidak ada Hard Disqualifier

---

## GATE 3 — Valuation
**Tujuan:** Hanya beli ketika harga memberikan margin of safety yang cukup.
**Tools:** Calculator / spreadsheet, data dari Stockbit

### Step 1 — DCF Sederhana (3 Skenario)

**Input yang dibutuhkan:**
```
FCF terbaru (TTM)     : Rp ___________
WACC                  : ___% (lihat tabel di bawah)
Proyeksi tahun        : 10 tahun
Terminal growth rate  : ___% (tidak boleh > GDP = ~5%)
```

**Tabel WACC IDX (estimasi, sesuaikan dengan kondisi BI rate saat ini):**
```
Sektor Perbankan/Keuangan : 11–13%
Consumer Staples          : 10–12%
Consumer Cyclical         : 11–13%
Energi/Batubara           : 12–14%
Properti                  : 13–15%
Infrastruktur/Toll        : 10–12%
Tambang/Nikel             : 13–15%
Telekomunikasi            : 10–12%
```

**Penyesuaian Macro Regime (tambahkan ke WACC base):**
```
Macro GREEN  : +0%
Macro YELLOW : +0.5%
Macro ORANGE : +1%
Macro RED    : +2%
```

**Formula DCF per skenario:**
```
Skenario    | FCF Growth | Terminal Growth | Bobot
------------|------------|-----------------|------
Bear        | 3%         | 0%              | 25%
Base        | 8%         | 2.5%            | 50%
Bull        | 15%        | 4%              | 25%

Untuk setiap skenario:
  TV (Terminal Value) = FCF_tahun10 × (1 + g) ÷ (WACC − g)
  IV = Σ [FCF_t ÷ (1+WACC)^t] + TV ÷ (1+WACC)^10

Weighted IV = (Bear × 0.25) + (Base × 0.50) + (Bull × 0.25)
IV per share = Weighted IV ÷ Shares Outstanding
MOS = (IV per share − Harga Saat Ini) ÷ IV per share × 100%
```

**Template Cepat DCF (untuk spreadsheet):**

| | Bear | Base | Bull |
|-|------|------|------|
| FCF Tahun 0 | | | |
| Growth Rate | 3% | 8% | 15% |
| FCF Tahun 1 | | | |
| FCF Tahun 2 | | | |
| ... | | | |
| FCF Tahun 10 | | | |
| Terminal Value | | | |
| Present Value Total | | | |
| IV per Share | | | |
| **Weighted IV per Share** | | | |
| Harga Saat Ini | | | |
| **MOS** | | | |

### Step 2 — Relative Valuation (Sanity Check)

Hitung dan bandingkan dengan rata-rata 5 tahun perusahaan sendiri:

| Multiple | Rumus | Nilai Saat Ini | 5Y Avg Sendiri | Posisi |
|----------|-------|---------------|----------------|--------|
| P/E | Harga ÷ EPS | | | Discount/Premium? |
| EV/EBITDA | (Market Cap + Net Debt) ÷ EBITDA | | | |
| P/FCF | Harga ÷ (FCF ÷ Shares) | | | |
| PEG | P/E ÷ EPS Growth | | | |
| P/Book | Harga ÷ (Equity ÷ Shares) | | | |

**Signal:**
- Current multiple < 5Y avg sendiri lebih dari 20% → relatif murah vs dirinya sendiri
- DCF dan relative valuation keduanya menunjukkan discount → high conviction

### Step 3 — MOS Decision

| MOS | Macro GREEN | Macro YELLOW | Macro ORANGE | Macro RED |
|-----|-------------|-------------|-------------|----------|
| ≥ 40% | STRONG BUY | BUY | BUY | WATCH |
| 30–39% | BUY | WATCH | WATCH | AVOID |
| 20–29% | WATCH | WATCH | AVOID | AVOID |
| < 20% | AVOID | AVOID | AVOID | AVOID |

---

## GATE 4 — Macro Sanity Check
**Tujuan:** Pastikan kondisi makro tidak mengubah kelayakan entry.
**Waktu update:** Setiap bulan, atau setelah ada event BI/IDR signifikan.

### Cek 5 Indikator (data dari Bank Indonesia + Google Finance)

| Indikator | Cara Cek | GREEN | YELLOW | ORANGE | RED |
|-----------|---------|-------|--------|--------|-----|
| IDR/USD 3 bulan | Google Finance: USDIDR | Stabil ±2% | Melemah 3–7% | Melemah 7–15% | Melemah >15% |
| Arah BI Rate | bi.go.id | Cut/Hold | Hike +100bps | Hike +200bps | Hike darurat |
| CPI Indonesia | bps.go.id | < 4% | 4–6% | > 6% | > 8% |
| IHSG vs 200-day MA | TradingView | Di atas | Sedikit di bawah | Jauh di bawah | Crash |
| Geopolitik aktif | Berita | Tenang | 1 risiko aktif | 2+ risiko aktif | Eskalasi akut |

### Tentukan Macro Regime Hari Ini

```
Semua GREEN atau 1 YELLOW        → Regime: GREEN
2–3 YELLOW atau 1 ORANGE         → Regime: YELLOW
2+ ORANGE atau 1 RED             → Regime: ORANGE
2+ RED                           → Regime: RED
```

**Catat regime ini** — dipakai untuk penyesuaian WACC di Gate 3 dan threshold MOS di tabel keputusan.

---

## Output Akhir per Saham

Setelah semua gate selesai, isi ringkasan ini:

```
=================================
STOIQ SCREENING RESULT
=================================
Ticker          : ________
Nama            : ________
Tanggal         : ________
Screener        : ________

GATE 0          : PASS / FAIL
GATE 1          : CLEAN PASS / PASS WITH FLAG / EXCLUDE
  Flag notes    : ________

GATE 2 Quality
  ROIC 5Y       : ____%
  FCF Margin    : ____%
  FCF/NI        : ____
  Net Debt/EBITDA: ____×
  GM Trend      : Expanding / Stable / Declining
  Quality Score : ____ / 100
  Gate 2        : PASS / FAIL

GATE 3 Valuation
  FCF TTM       : Rp ________
  WACC Used     : ____%
  IV Bear       : Rp ____/share
  IV Base       : Rp ____/share
  IV Bull       : Rp ____/share
  Weighted IV   : Rp ____/share
  Harga saat ini: Rp ____/share
  MOS           : ____%
  P/E saat ini  : ____× (5Y avg: ____×)
  EV/EBITDA     : ____× (5Y avg: ____×)
  Gate 3        : BUY / WATCH / AVOID

GATE 4 Macro
  IDR trend     : ________
  BI Rate arah  : ________
  Regime        : GREEN / YELLOW / ORANGE / RED

FINAL SIGNAL    : STRONG BUY / BUY / WATCH / AVOID

Thesis (wajib diisi jika BUY/STRONG BUY):
  Mengapa bisnis ini bagus    : ________
  Katalis yang diharapkan     : ________
  3 kondisi yang akan membuatku jual segera:
    1. ________
    2. ________
    3. ________
  PT1 (Fair Value)            : Rp ____
  PT2 (FV × 1.2)              : Rp ____
  PT3 (FV × 1.4)              : Rp ____
  Max holding period          : ____ tahun
=================================
```

---

## Panduan Backtest

Sebelum pakai di uang sungguhan, validasi formula ini:

### Metode Backtest Manual

1. **Pilih 10 saham** yang sudah punya data lengkap 5 tahun ke belakang
2. **Pura-pura kamu sedang di tahun 2020** — pakai data 2015–2019 saja
3. Jalankan semua gate dengan data 2015–2019
4. Lihat sinyal yang dihasilkan (BUY/WATCH/AVOID)
5. **Bandingkan dengan apa yang terjadi 2020–2024**
6. Ukur:
   - Berapa % saham BUY yang outperform IHSG dalam 3 tahun?
   - Berapa % saham AVOID yang underperform atau kolaps?
   - Di mana formula salah? Threshold mana yang perlu dikalibrasi?

### Saham Rekomen untuk Backtest Pertama

Pilih yang datanya lengkap dan mudah diverifikasi:

| Kategori | Ticker | Ekspektasi Signal |
|----------|--------|-----------------|
| Blue chip quality | BBCA | Harus BUY di harga 2020 |
| Consumer compounder | ICBP | Harus BUY di harga 2020 |
| Quality mid-cap | SIDO | Harus BUY/WATCH |
| Governance merah | Entitas Bakrie | Harus EXCLUDE di Pre-Gate |
| Overvalued saat itu | BUKA (2021) | Harus AVOID |
| Cyclical trough | PTBA (2020) | BUY dengan MOS tinggi |
| Thesis broken mid-hold | UNVR post-2019 | Awalnya BUY, kemudian sell signal muncul |

### Metrik Validasi

Formula dianggap **reliable** jika dari 10 backtest:
- ≥ 7 dari 10 BUY signal outperform IHSG dalam 3 tahun
- ≥ 8 dari 10 EXCLUDE signal menghindari saham yang kemudian bermasalah
- Semua Hard Disqualifier berhasil menangkap perusahaan yang kemudian gagal

Jika belum mencapai ini — **jangan otomasi dulu.** Kalibrasi threshold-nya terlebih dahulu.

---

## Checklist Sebelum Mulai Screening Pertama

- [ ] Buat spreadsheet dengan kolom sesuai template di atas
- [ ] Tentukan Macro Regime hari ini (update setiap bulan)
- [ ] Siapkan akses: Stockbit Pro, idx.co.id, bi.go.id
- [ ] Pilih 5 saham yang sudah kamu kenal untuk kalibrasi awal
- [ ] Jalankan manual dulu — jangan percaya hasilnya sampai 10 saham selesai divalidasi

---

*Stoiq Manual Screening v1.0 — Untuk divalidasi sebelum otomasi*
