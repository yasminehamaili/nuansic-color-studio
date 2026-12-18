import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  extractDominantColors,
  fetchGenerationCredits,
  generatePalette,
  generateTintRamp,
  nextHoverColor,
  readableTextOn,
  rgbToHex,
  QuotaExceededError,
  warmUpBackend,
  type Category,
  type PaletteColor,
  type PaletteCredits,
} from "@/lib/color-ai";
import { supabase } from "@/lib/supabase-client";
import { SelectImageModal } from "./SelectImageModal";
 
const CATEGORIES: { label: Category }[] = [
  { label: "Graphic Design" },
  { label: "UI/UX" },
  { label: "fashion" },
  { label: "Interior home design" },
];
 
export type WorkspaceHandle = { openPicker: () => void };
 
export function Workspace({
  registerOpenPicker,
}: {
  registerOpenPicker: (fn: () => void) => void;
}) {
  const navigate = useNavigate();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [extracted, setExtracted] = useState<string[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [variation, setVariation] = useState(0);
 
  // Picking a genuinely new color always starts fresh at variation 0 —
  // only the "Generate another" button advances it from there.
  const pickColor = (hex: string) => {
    setVariation(0);
    setPicked(hex);
  };
  const [count, setCount] = useState(6);
  const [category, setCategory] = useState<Category | null>(null);
  const [dragging, setDragging] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved" | "error" | "not-logged-in" | "no-credits">("idle");
  const [saveColor, setSaveColor] = useState("#E87323");
  const [output, setOutput] = useState<PaletteColor[] | null>(null);
  const [loadingPalette, setLoadingPalette] = useState(false);
  const [genError, setGenError] = useState(false);
  const [quotaError, setQuotaError] = useState<string | null>(null);
  // True while the (free-tier) backend is asleep and requests are being retried.
  const [waking, setWaking] = useState(false);

  // Start waking the backend as soon as the page opens, so it is usually
  // ready by the time the visitor has picked an image.
  useEffect(() => {
    warmUpBackend();
  }, []);
  const [credits, setCredits] = useState<PaletteCredits | null>(null);
  const [isSignedIn, setIsSignedIn] = useState(false);

  // Tracks whether there's a session so the "3 credits" / "10 credits"
  // badge can flip immediately on login/logout, even before the next
  // generation call comes back with a real count from the server.
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setIsSignedIn(!!data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      setIsSignedIn(!!session);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // Load today's real remaining count from the server on page load and
  // whenever the identity changes (login/logout). Without this the badge
  // can only learn the count from a generation, so after a reload it fell
  // back to "full" even when the daily limit was already used up.
  useEffect(() => {
    let cancelled = false;
    setCredits(null); // stale count from the other identity -- drop it
    fetchGenerationCredits()
      .then((c) => {
        if (!cancelled) setCredits(c);
      })
      .catch((err) => console.error("Could not load generation credits", err));
    return () => {
      cancelled = true;
    };
  }, [isSignedIn]);

  const creditsMax = credits?.max ?? (isSignedIn ? 10 : 3);
  const creditsRemaining = credits?.remaining ?? creditsMax;
 
  // Hovering/focusing the Save button rerolls its color, same pool and
  // sticky behavior as the hero cards — it doesn't revert on mouse-leave.
  const rerollSaveColor = () => setSaveColor((c) => nextHoverColor(c));
 
  useEffect(() => {
    registerOpenPicker(() => setModalOpen(true));
  }, [registerOpenPicker]);
 
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
 
  const drawToCanvas = () => {
    const canvas = canvasRef.current;
    const img = loadedImageRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
 
    // Match the backing pixel buffer to the canvas's actual rendered CSS
    // size — otherwise the browser stretches whatever we draw to fill the
    // element, distorting the image and undoing the letterbox math below.
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;
    if (cw === 0 || ch === 0) return;
    canvas.width = cw;
    canvas.height = ch;
 
    const scale = Math.min(cw / img.naturalWidth, ch / img.naturalHeight);
    const drawW = img.naturalWidth * scale;
    const drawH = img.naturalHeight * scale;
    const dx = (cw - drawW) / 2;
    const dy = (ch - drawH) / 2;
 
    ctx.clearRect(0, 0, cw, ch);
    ctx.fillStyle = "#D9D9D9"; // letterbox fill, matches the dropzone background
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, dx, dy, drawW, drawH);
  };
 
  // Draw the uploaded image onto the picker canvas, scaled to fit entirely
  // inside the box (letterboxed if the aspect ratio doesn't match) — so a
  // tall or wide image is always shown in full, never cropped. Redraws on
  // window resize too, since the box's height is flexible (matches the
  // right column) and can change.
  useEffect(() => {
    if (!preview) return;
    const img = new Image();
    img.onload = () => {
      loadedImageRef.current = img;
      drawToCanvas();
    };
    img.src = preview;
 
    window.addEventListener("resize", drawToCanvas);
    return () => window.removeEventListener("resize", drawToCanvas);
  }, [preview]);
 
  const handlePickFromCanvas = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.floor(((e.clientX - rect.left) / rect.width) * canvas.width);
    const y = Math.floor(((e.clientY - rect.top) / rect.height) * canvas.height);
    const [r, g, b] = ctx.getImageData(x, y, 1, 1).data;
    pickColor(rgbToHex(r, g, b));
  };
 
  const handleFile = async (file?: File | null) => {
    if (!file || !file.type.startsWith("image/")) return;
    setPreview(URL.createObjectURL(file));
    setPicked(null);
    setVariation(0);
    setOutput(null);
    try {
      const colors = await extractDominantColors(file, 6, {
        onWaking: () => setWaking(true),
      });
      setExtracted(colors);
    } catch (err) {
      // Was previously a silent no-op -- the color swatches would just
      // never appear with no indication why. This is almost always either
      // the backend being unreachable (wrong/missing VITE_PALETTE_API_URL)
      // or a CORS rejection (ALLOWED_ORIGINS not matching this site's
      // origin) -- both show up clearly in the browser console now.
      console.error("Color extraction failed -- is the backend reachable?", err);
      setExtracted([]);
    } finally {
      setWaking(false);
    }
  };
 
  // Generate the palette whenever a color + category are both picked, or
  // when "Generate another" bumps the variation.
  useEffect(() => {
    if (!picked || !category) {
      setOutput(null);
      return;
    }
    let cancelled = false;
    setLoadingPalette(true);
    setGenError(false);
    setQuotaError(null);
    generatePalette(picked, category, variation, {
      onWaking: () => {
        if (!cancelled) setWaking(true);
      },
    })
      .then((result) => {
        if (!cancelled) {
          setOutput(result.palette);
          setCredits(result.credits);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setOutput(null);
          if (err instanceof QuotaExceededError) {
            setQuotaError(err.message);
            // The server says we're out: make the badge say so too.
            setCredits({ remaining: 0, max: creditsMax });
          } else {
            console.error("Palette generation failed -- is the backend reachable?", err);
            setGenError(true);
          }
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoadingPalette(false);
          setWaking(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [picked, category, variation]);
 
  const ramp = picked ? generateTintRamp(picked, count) : [];
 
  const copy = (hex: string) => {
    navigator.clipboard?.writeText(hex);
    setCopied(hex);
    setTimeout(() => setCopied(null), 1200);
  };
 
  const savePalette = async () => {
    const toSave = output ?? ramp.map((hex) => ({ hex, label: "Shade" }));
    if (toSave.length === 0) return;

    setSaveState("saving");
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      setSaveState("not-logged-in");
      setTimeout(() => setSaveState("idle"), 2200);
      return;
    }

    // Goes through create_palette() (a SECURITY DEFINER RPC), NOT a plain
    // insert. That function is what atomically checks + deducts 1 credit
    // and saves the palette in the same transaction -- a direct insert here
    // would save the palette for free and never touch ai_credits at all.
    const { data: saved, error } = await supabase.rpc("create_palette", { colors: toSave });

    if (error) {
      console.error("create_palette failed", error);
      const outOfCredits = error.message.includes("no ai credits remaining");
      setSaveState(outOfCredits ? "no-credits" : "error");
      // "no-credits" stays put (it doubles as a button to /upgrade) instead
      // of quietly reverting to "Save palette" like the other transient states.
      if (!outOfCredits) {
        setTimeout(() => setSaveState("idle"), 2200);
      }
      return;
    }

    // The function returns the inserted row. No row back means nothing was
    // really saved, so don't show "saved".
    if (!saved || !(saved as { id?: string }).id) {
      console.error("create_palette returned no row", saved);
      setSaveState("error");
      setTimeout(() => setSaveState("idle"), 2200);
      return;
    }

    setSaveState("saved");
    setTimeout(() => setSaveState("idle"), 1500);
  };return (
    <section id="workspace" className="flex w-full min-h-screen items-center justify-center py-12">
      <div className="mx-auto grid w-full max-w-[1250px] items-stretch gap-16 px-6 lg:grid-cols-[minmax(0,600px)_minmax(0,460px)]">
        {/* LEFT */}
        <div className="mx-auto flex w-full max-w-[600px] flex-col">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFile(e.dataTransfer.files?.[0]);
            }}
            className="relative flex w-full flex-1 min-h-[320px] items-center justify-center overflow-hidden rounded-[16px] border-2 border-dashed transition-colors duration-200"
            style={{
              borderColor: dragging ? "#E87323" : "#6B6863",
              backgroundColor: "#D9D9D9",
            }}
          >
            {preview ? (
              <>
                <canvas
                  ref={canvasRef}
                  onClick={handlePickFromCanvas}
                  className="h-full w-full cursor-crosshair"
                  title="click anywhere on the image to pick that color"
                />
                <button
                  type="button"
                  onClick={() => setModalOpen(true)}
                  className="absolute right-3 top-3 rounded-[8px] px-3 py-1.5 font-display text-[13px] font-semibold"
                  style={{ backgroundColor: "#0B0B0B", color: "#F5F5F5" }}
                >
                  change image
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setModalOpen(true)}
                className="flex h-full w-full items-center justify-center"
              >
                <span
                  className="font-display text-[18px] leading-relaxed md:text-[22px]"
                  style={{ color: "#6B6863" }}
                >
                  Upload an image
                  <br />
                  or
                  <br />
                  drag and drop
                </span>
              </button>
            )}
          </div>

          <p className="mt-5 font-display text-[14px] text-foreground md:text-[16px]">
            click anywhere on the image, or pick a swatch below
          </p>
          <div className="mt-3 grid grid-cols-6 gap-2 sm:gap-[14px]">
            {Array.from({ length: 6 }, (_, i) => extracted[i]).map((hex, i) => (
              <button
                key={i}
                type="button"
                disabled={!hex}
                onClick={() => hex && pickColor(hex)}
                aria-label={hex ? `pick ${hex}` : "no extracted color yet"}
                className="aspect-square rounded-[8px] transition-transform duration-200 hover:scale-105 active:scale-95 sm:rounded-[10px] lg:h-[84px] lg:aspect-auto"
                style={{
                  backgroundColor: hex ?? "#D9D9D9",
                  outline:
                    hex && picked?.toLowerCase() === hex.toLowerCase()
                      ? "3px solid #0B0B0B"
                      : "none",
                  outlineOffset: "3px",
                }}
              />
            ))}
          </div>
        </div>

        {/* RIGHT */}
        <div className="mx-auto w-full max-w-[460px]">
          <div
            className="flex h-[56px] w-full items-center justify-between rounded-[14px] px-4 font-display text-[15px] font-bold transition-colors duration-300"
            style={
              picked
                ? { backgroundColor: picked, color: readableTextOn(picked) }
                : { backgroundColor: "#D9D9D9", color: "#6B6863" }
            }
          >
            <span className="flex-1 text-center">
              {picked ? (copied === picked ? "copied!" : picked.toUpperCase()) : "Color Picked"}
            </span>
            {picked && (
              <button
                type="button"
                onClick={() => copy(picked)}
                aria-label="copy hex code"
                title="copy hex code"
                className="shrink-0 opacity-80 transition-opacity hover:opacity-100"
              >
                <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                  <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.3" />
                  <path d="M3 10.5V3.5C3 2.67157 3.67157 2 4.5 2H10.5" stroke="currentColor" strokeWidth="1.3" />
                </svg>
              </button>
            )}
          </div>
          <p className="mt-7 font-display text-[20px] font-bold text-foreground">
            What are you designing?
          </p>
          <div className="mt-3 flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:gap-3 sm:overflow-visible sm:pb-0">
            {CATEGORIES.map((c) => {
              const active = category === c.label;
              return (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => setCategory(active ? null : c.label)}
                  className="h-[38px] shrink-0 whitespace-nowrap rounded-[10px] px-3 font-display text-[13px] transition-all duration-200 hover:scale-105 active:scale-95 sm:h-[44px] sm:px-4 sm:text-[15px] md:text-[17px]"
                  style={{
                    backgroundColor: active ? "#E87323" : "#0B0B0B",
                    color: "#F5F5F5",
                  }}
                >
                  {c.label}
                </button>
              );
            })}
          </div>

          <p className="mt-7 font-display text-[20px] font-bold text-foreground">
            Generated color palette
          </p>
          <div
            className="mt-3 flex h-[130px] w-full max-w-[460px] items-center justify-center gap-2 rounded-[10px] p-3 sm:h-[180px] sm:p-4 lg:h-[320px]">
            {loadingPalette ? (
              <span className="px-4 text-center font-display text-[14px]" style={{ color: "#6B6863" }}>
                {waking ? "waking up the server, this can take up to a minute..." : "generating..."}
              </span>
            ) : output ? (
              output.map((c, i) => (
                <button
                  key={`${c.hex}-${i}`}
                  type="button"
                  onClick={() => {
                    copy(c.hex);
                    pickColor(c.hex);
                  }}
                  title={`${c.label}${c.note ? " — " + c.note : ""}\nclick to pick this color`}
                  className="flex h-full flex-1 items-center justify-center rounded-[12px] transition-transform duration-200 hover:-translate-y-1 active:scale-95"
                  style={{ backgroundColor: c.hex, color: readableTextOn(c.hex) }}
                >
                  <span className="font-display text-[13px] font-bold" style={{ writingMode: "vertical-rl" }}>
                    {copied === c.hex ? "copied!" : c.hex.toUpperCase()}
                  </span>
                </button>
              ))
            ) : quotaError ? (
              <span className="px-4 text-center font-display text-[13px]" style={{ color: "#B3261E" }}>
                {quotaError}
              </span>
            ) : genError ? (
              <span className="px-4 text-center font-display text-[13px]" style={{ color: "#B3261E" }}>
                Couldn't reach the palette generator. Check your connection and try again.
              </span>
            ) : (
              Array.from({ length: 6 }, (_, i) => (
                <div
                  key={i}
                  className="h-full flex-1 rounded-2xl"
                  style={{ backgroundColor: "#C9C9C9" }}
                />
              ))
            )}
          </div>

          <p className="mt-3 text-center font-display text-[12px]" style={{ color: "#6B6863" }}>
            {credits ? creditsRemaining : "–"} / {creditsMax} credits today
            {!isSignedIn && creditsRemaining <= 0 && " — log in for more"}
          </p>

          <div className="mt-2 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={() => setVariation((v) => v + 1)}
              disabled={!picked || !category || loadingPalette || creditsRemaining <= 0}
              className="h-[44px] rounded-[10px] px-5 font-display text-[15px] font-semibold transition-transform duration-150 hover:scale-105 active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:scale-100"
              style={{ backgroundColor: "#0B0B0B", color: "#F5F5F5" }}
            >
              Generate another
            </button>
            <button
              type="button"
              onClick={() => {
                if (saveState === "no-credits") {
                  navigate({ to: "/upgrade" });
                  return;
                }
                savePalette();
              }}
              onMouseEnter={rerollSaveColor}
              onFocus={rerollSaveColor}
              disabled={saveState === "saving"}
              className="h-[44px] w-[170px] rounded-[10px] font-display text-[15px] font-semibold transition-colors duration-200 active:scale-95 disabled:cursor-not-allowed disabled:opacity-70"
              style={{ backgroundColor: saveColor, color: readableTextOn(saveColor) }}
            >
              {saveState === "saving" && "Saving..."}
              {saveState === "saved" && "Saved!"}
              {saveState === "error" && "Couldn't save"}
              {saveState === "not-logged-in" && "Log in to save"}
              {saveState === "no-credits" && "Out of credits"}
              {saveState === "idle" && "Save palette"}
            </button>
            {saveState === "no-credits" && (
              <p className="mt-2 w-full text-center font-display text-[12px]" style={{ color: "#6B6863" }}>
                Click again to buy more credits.
              </p>
            )}
          </div>
        </div>
      </div>

      <SelectImageModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onImageSelected={handleFile}
      />
    </section>
  );
}