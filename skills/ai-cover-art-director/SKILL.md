---
name: ai-cover-art-director
description: Production AI cover image, event poster, and promotional flyer art-direction skill for EventTicket.id. Synthesizes proven methodologies from top-starred GitHub and skills.sh repositories (anthropics/skills canvas-design, openai/skills imagegen, Leonxlnx/taste-skill, and coreyhaines31/marketingskills ad-creative) into structured, model-aware prompts.
---

# EventTicket.id AI Cover & Poster Art Director Skill

## Verified Upstream Sources (Scraped from GitHub & skills.sh)

| Skill & Repository | GitHub Stars | GitHub Forks | `skills.sh` Installs | Core Methodology Integrated |
| :--- | ---: | ---: | ---: | :--- |
| `anthropics/skills` (`canvas-design`) | 206,118 | 24,143 | 149,708 | Two-stage Design Philosophy -> Visual Execution, spatial rhythm, museum/print craft, zero overlapping clutter, subtle conceptual DNA |
| `Leonxlnx/taste-skill` (`high-end-visual-design`) | 127,361 | 8,650 | 458,954 | High-taste anti-AI-slop art direction, authentic lighting & materiality, banning generic stock-AI plastic gradients and cliché templates |
| `nexu-io/open-design` (`poster-hero` / `creative-director`) | 111,640 | 12,569 | 3,245 | Multi-zone poster hierarchy, strong visual focal anchor, real-data grounding (zero placeholder lorem ipsum) |
| `coreyhaines31/marketingskills` (`ad-creative`) | 65,307 | 9,708 | - | Commercial conversion hierarchy: single focal hook, scannable value badge, clear urgency CTA |
| `openai/skills` (`imagegen` + `references/prompting.md`) | 29,397 | 2,096 | - | Canonical 7-layer prompt anatomy (`Scene -> Subject -> Style/Medium -> Composition -> Lighting/Palette -> Verbatim Quoted Text -> Constraints & Avoid`), specificity preservation |

## 7-Layer Prompt Engineering Architecture (Enforced in Runtime)

1. **Intended Use & Aesthetic Philosophy (`canvas-design`):** Establish the exact commercial artifact type (e.g. square IG event flyer, 3:4 concert key-art poster, 16:9 widescreen hero banner) and its cohesive visual movement before describing individual objects.
2. **Scene & Backdrop (`imagegen`):** Specify tactile surface materiality (textured cotton paper, volcanic stone, brushed aluminum, sunlit marble, volumetric stage haze) rather than generic flat colors.
3. **Focal Subject & Authentic Action (`taste-skill`):** Anchor 1 unmistakable focal subject grounded in the real event context with natural anatomy, believable lighting interaction, and subtle conceptual cues.
4. **Composition, Margin Containment & Visual Hierarchy (`canvas-design` + `ad-creative`):** Enforce clear figure-ground separation, deliberate negative space, clean canvas margins, zero overlapping graphic chaos, and a clear top-to-bottom visual reading path.
5. **Lighting, Color Harmony & Materiality:** Name concrete lighting setups (softbox studio key + rim fill, golden-hour diffused light, chiaroscuro spotlight, risograph ink grain) and disciplined color contrast.
6. **Verbatim Typography Policy (`imagegen/prompting.md`):**
   - When `includePosterText` is enabled on poster/flyer presets (`POP_PASTEL_FLYER`, `BOLD_PROMO_POSTER`, `CUSTOM_GLOBAL_POSTER`), quote every real event string verbatim in double quotes, assign its exact visual zone & typographic treatment, and forbid unrequested filler text or hallucinated phone/sponsor details.
   - When `includePosterText` is disabled or on clean editorial photography presets, strictly forbid embedded text, letters, logos, or watermarks so web/mobile UI overlays remain unobstructed.
7. **Model-Aware Prompt Shaping & Anti-Artifact Guardrails:**
   - Adapt density cleanly for fast diffusion models (`FLUX.1 Schnell`, `SDXL`) vs rich typographic multimodal models (`GPT Image 1`, `Gemini Image`, `Leonardo Lucid Origin`, `Muse Image`).
   - Always forbid deformed hands/faces, garbled gibberish lettering, plastic AI-slop over-saturation, and accidental third-party watermarks (EventTicket.id applies its own verified adaptive legal watermark server-side).

## Runtime Implementation

Directly implemented and executed by [ai-image-design-skill.ts](file:///c:/Users/it.prog.3/Pictures/Project_AI/EventTicket.id/apps/api/src/cms/ai-image-design-skill.ts) and invoked on every `POST /api/v1/cms/gallery/ai/draft-brief` and `POST /api/v1/cms/gallery/ai/generate` call inside [product-gallery.service.ts](file:///c:/Users/it.prog.3/Pictures/Project_AI/EventTicket.id/apps/api/src/cms/product-gallery.service.ts).
