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

// -------------------------------------------------------------
// PRODUKT-SUCHE IN ECWID
// -------------------------------------------------------------
async function searchProducts(query) {
  const baseUrl = `https://app.ecwid.com/api/v3/${ECWID_STORE_ID}/products`;
  const url = `${baseUrl}?token=${ECWID_TOKEN}&keyword=${encodeURIComponent(query)}&enabled=true&inStock=true&limit=30`;

  const res = await fetch(url);
  const json = await res.json();
  const items = json.items || [];

  // kleines Ranking: billig + Milwaukee > Makita
  return items.sort((a, b) => {
    const score = p => {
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

// -------------------------------------------------------------
// OPENAI ABFRAGE
// -------------------------------------------------------------
async function askOpenAI(userMessage, products) {
  const openaiUrl = "https://api.openai.com/v1/chat/completions";

  const productSummary = products.slice(0, 8).map(p => ({
    id: p.id,
    name: p.name,
    price: p.price,
    url: p.url || null,
    brand: p.brand || null,
    sku: p.sku || null
  }));

  const res = await fetch(openaiUrl, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${OPENAI_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      model: "gpt-4.1-mini",
      messages: [
        {
          role: "system",
          content: `
Du bist der KI-Werkzeugberater von Toolking.at.
Regeln:
- Verwende NUR Produkte aus der Produktliste.
- Keine erfundenen Produkte.
- Max. 3 Empfehlungen pro Antwort.
- Immer kurzen Nutzen + Preis + Link angeben.
`
        },
        { role: "user", content: userMessage },
        { role: "system", content: "Produktliste: " + JSON.stringify(productSummary) }
      ],
      temperature: 0.2
    })
  });

  const json = await res.json();
  return json.choices[0].message.content;
}

// -------------------------------------------------------------
// API ENDPOINT: /chat
// -------------------------------------------------------------
app.post("/chat", async (req, res) => {
  try {
    const query = req.body.query;
    const products = await searchProducts(query);
    const reply = await askOpenAI(query, products);
    res.json({ reply });

  } catch (e) {
    console.error("Fehler:", e);
    res.status(500).json({ error: "Interner Fehler" });
  }
});

// -------------------------------------------------------------
// HEALTHCHECK
// -------------------------------------------------------------
app.get("/", (req, res) => {
  res.send("Toolking KI-Berater läuft.");
});

// -------------------------------------------------------------
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log("Server läuft auf Port", PORT));
