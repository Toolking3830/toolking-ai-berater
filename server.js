import express from "express";
import fetch from "node-fetch";
import cors from "cors";
import dotenv from "dotenv";

dotenv.config();

const app = express();
app.use(express.json());
app.use(cors());

// ENV Variablen aus Render
const OPENAI_KEY = process.env.OPENAI_API_KEY;
const ECWID_STORE_ID = process.env.ECWID_STORE_ID;
const ECWID_TOKEN = process.env.ECWID_TOKEN;

if (!ECWID_STORE_ID || !ECWID_TOKEN) {
  console.warn("⚠️ ECWID_STORE_ID oder ECWID_TOKEN ist nicht gesetzt.");
}
if (!OPENAI_KEY) {
  console.warn("⚠️ OPENAI_API_KEY ist nicht gesetzt.");
}

// ======================================================
// Hilfsfunktion: Aus Kundentext ein Ecwid-Keyword bauen
// ======================================================
function buildKeyword(query) {
  const q = (query || "").toLowerCase();

  // Spezialfälle – kannst du jederzeit erweitern
  if (
    q.includes("akkuschrauber") ||
    q.includes("akku schrauber") ||
    q.includes("schrauber")
  ) {
    if (q.includes("18v") || q.includes("18 v")) return "18V Akkuschrauber";
    return "Akkuschrauber";
  }

  if (q.includes("stichsäge") || q.includes("stichsaege")) {
    return "Stichsäge";
  }

  if (q.includes("bohrhammer")) {
    return "Bohrhammer";
  }

  // Generischer Fallback: wichtigste Wörter extrahieren
  const words = q
    .replace(/[^\wäöüÄÖÜß0-9]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2);

  const keyword = words.slice(0, 3).join(" ") || "Werkzeug";
  return keyword;
}

// ======================================================
// Ecwid-Produkte suchen
// ======================================================
async function searchProducts(query) {
  const baseUrl = `https://app.ecwid.com/api/v3/${ECWID_STORE_ID}/products`;
  const keyword = buildKeyword(query);

  console.log("🔍 Ecwid-Suche mit Keyword:", keyword);

  const url =
    `${baseUrl}?token=${ECWID_TOKEN}` +
    `&keyword=${encodeURIComponent(keyword)}` +
    `&enabled=true&inStock=true&limit=30`;

  const res = await fetch(url);
  if (!res.ok) {
    const txt = await res.text();
    console.error("Ecwid API Fehler:", res.status, txt);
    return [];
  }

  const json = await res.json();
  const items = json.items || [];

  console.log(`📦 Ecwid lieferte ${items.length} Produkte.`);

  // Einfaches Ranking: Preis + Marke
  return items.sort((a, b) => {
    const score = (p) => {
      let s = 0;
      if (p.price < 250) s += 1;
      const brand = (p.brand || "").toLowerCase();
      if (brand.includes("milwaukee")) s += 2;
      if (brand.includes("makita")) s += 1;
      return s;
    };
    return score(b) - score(a);
  });
}

// ======================================================
// OpenAI-Abfrage
// ======================================================
async function askOpenAI(userMessage, products) {
  const openaiUrl = "https://api.openai.com/v1/chat/completions";

  if (!OPENAI_KEY) {
    console.error("❌ OPENAI_API_KEY ist nicht gesetzt.");
    throw new Error("OPENAI_API_KEY missing");
  }

  const productSummary = products.slice(0, 8).map((p) => ({
    id: p.id,
    name: p.name,
    price: p.price,
    url: p.url || null,
    brand: p.brand || null,
    sku: p.sku || null,
  }));

  const res = await fetch(openaiUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENAI_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "gpt-4.1-mini",
      messages: [
        {
          role: "system",
          content: `
Du bist der KI-Werkzeugberater von Toolking.at.

REGELN:
- Du empfiehlst NUR Produkte aus der mitgelieferten Produktliste.
- Wenn nichts gut passt, sag das ehrlich und stell Rückfragen (Einsatzgebiet, Budget, Marke, Häufigkeit).
- Keine Fantasieprodukte, keine erfundenen Links.
- Maximal 3 konkrete Empfehlungen pro Antwort.
- Schreibe wie ein erfahrener Werkzeugverkäufer: klar, knapp, ohne Marketing-Blabla.
- Für jede Empfehlung:
  - Produktname
  - kurzer Nutzen in 1–2 Sätzen
  - ca.-Preis in EUR (falls vorhanden)
  - Link (falls vorhanden).
`,
        },
        {
          role: "user",
          content: `Kundenanfrage: ${userMessage}`,
        },
        {
          role: "system",
          content: "Produktliste (JSON): " + JSON.stringify(productSummary),
        },
      ],
      temperature: 0.2,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    console.error("OpenAI API Fehler:", res.status, text);
    throw new Error("OpenAI API Error: " + res.status);
  }

  const json = await res.json();
  if (!json.choices || !json.choices[0]) {
    console.error("OpenAI Antwort ohne choices:", JSON.stringify(json));
    throw new Error("OpenAI Antwort ungültig");
  }

  return json.choices[0].message.content;
}

// ======================================================
// /chat Endpoint
// ======================================================
app.post("/chat", async (req, res) => {
  try {
    const query = req.body.query || "";
    console.log("💬 Neue Anfrage:", query);

    const products = await searchProducts(query);
    const reply = await askOpenAI(query, products);

    res.json({ reply });
  } catch (e) {
    console.error("❌ Fehler im /chat Handler:", e);
    res.status(500).json({ error: "Interner Fehler" });
  }
});

// Healthcheck
app.get("/", (req, res) => {
  res.send("Toolking KI-Berater läuft.");
});

// Serverstart
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("Server läuft auf Port", PORT));
