import { createServerFn } from "@tanstack/react-start";

type Palette = { name: string; colors: string[] };

const HEX = /^#[0-9a-fA-F]{6}$/;

const FALLBACK: Palette = {
  name: "Desert Sunrise",
  colors: ["#E76F51", "#F4A261", "#E9C46A", "#2A9D8F", "#264653", "#F1FAEE"],
};

async function askAIGrid(prompt: string): Promise<string> {
  const baseUrl = process.env.AIGRID_BASE_URL?.replace(/\/+$/, "");
  const apiKey = process.env.AIGRID_API_KEY;
  const model = process.env.AIGRID_MODEL;
  if (!baseUrl || !apiKey || !model) throw new Error("Missing AIGRID_* env vars");

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.8,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!res.ok) throw new Error(`AI Grid ${res.status}: ${await res.text()}`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content ?? "";
}

function parsePalette(text: string): Palette {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("No JSON in AI response");
  const obj = JSON.parse(match[0]);
  const colors = Array.isArray(obj.colors) ? obj.colors : [];
  if (colors.length !== 6 || !colors.every((c: string) => HEX.test(c))) {
    throw new Error("Invalid palette shape");
  }
  return { name: String(obj.name ?? "Untitled"), colors };
}

const PROMPT_FORMAT = `Reply with ONLY valid JSON, no markdown, in this exact shape:
{"name": "short palette name", "colors": ["#RRGGBB","#RRGGBB","#RRGGBB","#RRGGBB","#RRGGBB","#RRGGBB"]}
Exactly 6 colors, all 6-digit hex.`;

// Cache so the "color of the day" is generated once per day per server instance
let cache: { date: string; palette: Palette } | null = null;

export const getColorOfTheDay = createServerFn({ method: "GET" }).handler(
  async (): Promise<Palette> => {
    const today = new Date().toISOString().slice(0, 10);
    if (cache?.date === today) return cache.palette;
    try {
      const text = await askAIGrid(
        `Create a beautiful, harmonious color palette of the day for designers. ${PROMPT_FORMAT}`,
      );
      const palette = parsePalette(text);
      cache = { date: today, palette };
      return palette;
    } catch (e) {
      console.error("getColorOfTheDay failed:", e);
      return FALLBACK; // UI never breaks
    }
  },
);

export const generatePalette = createServerFn({ method: "POST" })
  .inputValidator((d: { baseColor: string; category: string }) => {
    if (!HEX.test(d.baseColor)) throw new Error("Invalid base color");
    if (!d.category || d.category.length > 40) throw new Error("Invalid category");
    return d;
  })
  .handler(async ({ data }): Promise<Palette> => {
    const text = await askAIGrid(
      `Create a 6-color palette for the design category "${data.category}", built around the dominant color ${data.baseColor}. ${PROMPT_FORMAT}`,
    );
    return parsePalette(text);
  });