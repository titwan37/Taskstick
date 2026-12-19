"""Generate high-resolution Taskstick v3 app icons, favicons, and SVG logo.

Theme:
  Taskstick v3 — Fanned Post-it Cascade, DAG Lineage Nodes & Emerald Completion Badge
  Palette:
    - Obsidian Slate: #0F172A -> Deep Indigo: #1E1B4B
    - Taskstick Orange: #FF7700
    - Sky Cyan Note: #38BDF8 | Coral Rose Note: #FB7185 | Amber Hero Note: #FBBF24
    - Emerald Done Badge: #10B981
"""

from __future__ import annotations

import argparse
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter

MASTER_SIZE = 1024

# Target PNG outputs relative to public/icons
PNG_SIZES: dict[str, int] = {
    "taskstick-master-1024.png": 1024,
    "icon-512.png": 512,
    "icon-192.png": 192,
    "apple-touch-icon.png": 180,
    "favicon-64.png": 64,
    "favicon-48.png": 48,
    "favicon-32.png": 32,
    "favicon-16.png": 16,
    "favicon.png": 64,
}

ICO_SIZES: list[tuple[int, int]] = [(16, 16), (24, 24), (32, 32), (48, 48), (64, 64)]


def _make_diagonal_gradient(
    size: int,
    start_rgb: tuple[int, int, int],
    end_rgb: tuple[int, int, int],
) -> Image.Image:
    """Fast smooth diagonal gradient via a tiny ramp resized with BICUBIC."""
    ramp = Image.new("RGB", (64, 64))
    px = ramp.load()
    denom = 126.0
    for y in range(64):
        for x in range(64):
            t = (x + y) / denom
            px[x, y] = (
                int(start_rgb[0] + (end_rgb[0] - start_rgb[0]) * t),
                int(start_rgb[1] + (end_rgb[1] - start_rgb[1]) * t),
                int(start_rgb[2] + (end_rgb[2] - start_rgb[2]) * t),
            )
    return ramp.resize((size, size), Image.Resampling.BICUBIC).convert("RGBA")


def _make_radial_glow(
    size: int,
    center: tuple[float, float],
    radius: float,
    color_rgb: tuple[int, int, int],
    peak_alpha: int,
) -> Image.Image:
    """Create a soft radial glow layer cheaply by drawing and blurring a circle."""
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    cx, cy = center
    draw.ellipse([cx - radius, cy - radius, cx + radius, cy + radius], fill=(*color_rgb, peak_alpha))
    return layer.filter(ImageFilter.GaussianBlur(radius * 0.55))


def _render_postit_card(
    width: int,
    height: int,
    body_rgb: tuple[int, int, int],
    strip_rgb: tuple[int, int, int],
    line_rgb: tuple[int, int, int],
    radius: int = 38,
    dog_ear: bool = False,
) -> Image.Image:
    """Render a crisp single Post-it note card with adhesive strip and subtle task lines."""
    pad = 48  # margin for drop shadow
    cw, ch = width + pad * 2, height + pad * 2
    card = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))

    # Drop shadow
    shadow = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    s_draw = ImageDraw.Draw(shadow)
    s_draw.rounded_rectangle(
        [pad, pad + 18, pad + width, pad + height + 18],
        radius=radius,
        fill=(2, 6, 23, 130),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(22))
    card.alpha_composite(shadow)

    # Note mask & body
    body = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
    b_draw = ImageDraw.Draw(body)
    x0, y0, x1, y1 = pad, pad, pad + width, pad + height

    if dog_ear:
        fold = int(min(width, height) * 0.21)
        mask = Image.new("L", (cw, ch), 0)
        m_draw = ImageDraw.Draw(mask)
        m_draw.rounded_rectangle([x0, y0, x1, y1], radius=radius, fill=255)
        # Cut bottom-right corner triangle for fold
        m_draw.polygon([(x1 - fold, y1), (x1, y1 - fold), (x1, y1)], fill=0)

        solid = Image.new("RGBA", (cw, ch), (*body_rgb, 255))
        body.paste(solid, (0, 0), mask)

        # Adhesive strip clipped to note mask
        strip_layer = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
        ImageDraw.Draw(strip_layer).rectangle([x0, y0, x1, y0 + int(height * 0.14)], fill=(*strip_rgb, 230))
        strip_layer.putalpha(ImageChops.multiply(strip_layer.getchannel("A"), mask))
        body.alpha_composite(strip_layer)

        # Dog-ear fold crease shadow & curled flap
        f_draw = ImageDraw.Draw(body)
        f_draw.polygon(
            [(x1 - fold, y1), (x1 - fold + 10, y1 - fold + 10), (x1, y1 - fold)],
            fill=(180, 83, 9, 175),
        )
        f_draw.polygon(
            [(x1 - fold, y1), (x1 - fold, y1 - fold + 6), (x1, y1 - fold)],
            fill=(254, 243, 199, 245),
        )
    else:
        b_draw.rounded_rectangle([x0, y0, x1, y1], radius=radius, fill=(*body_rgb, 255))
        # Top adhesive strip
        strip_h = int(height * 0.14)
        strip_layer = Image.new("RGBA", (cw, ch), (0, 0, 0, 0))
        ImageDraw.Draw(strip_layer).rounded_rectangle(
            [x0, y0, x1, y0 + strip_h + radius],
            radius=radius,
            fill=(*strip_rgb, 210),
        )
        # Crop bottom of strip cleanly
        crop_mask = Image.new("L", (cw, ch), 0)
        ImageDraw.Draw(crop_mask).rectangle([x0, y0, x1, y0 + strip_h], fill=255)
        strip_layer.putalpha(ImageChops.multiply(strip_layer.getchannel("A"), crop_mask))
        body.alpha_composite(strip_layer)

        # Subtle subtask bars
        bar_x = x0 + int(width * 0.14)
        bar_h = 15
        for idx, frac in enumerate((0.68, 0.50, 0.58)):
            by = y0 + int(height * (0.28 + idx * 0.13))
            b_draw.rounded_rectangle(
                [bar_x, by, bar_x + int(width * frac), by + bar_h],
                radius=bar_h // 2,
                fill=(*line_rgb, 85),
            )

    card.alpha_composite(body)
    return card


def _draw_thick_arc_connector(
    layer: Image.Image,
    p0: tuple[float, float],
    p1: tuple[float, float],
    p2: tuple[float, float],
    color_rgba: tuple[int, int, int, int],
    width: int = 10,
) -> None:
    """Draw a smooth quadratic Bezier DAG connector arc with endpoint dots."""
    draw = ImageDraw.Draw(layer)
    pts: list[tuple[float, float]] = []
    steps = 48
    for i in range(steps + 1):
        t = i / steps
        inv = 1.0 - t
        x = inv * inv * p0[0] + 2 * inv * t * p1[0] + t * t * p2[0]
        y = inv * inv * p0[1] + 2 * inv * t * p1[1] + t * t * p2[1]
        pts.append((x, y))
    draw.line(pts, fill=color_rgba, width=width, joint="curve")

    for dot in (p0, p2):
        r = width * 1.45
        draw.ellipse([dot[0] - r, dot[1] - r, dot[0] + r, dot[1] + r], fill=(255, 255, 255, 245))
        r_in = width * 0.85
        draw.ellipse([dot[0] - r_in, dot[1] - r_in, dot[0] + r_in, dot[1] + r_in], fill=color_rgba)


def create_taskstick_icon(size: int = MASTER_SIZE) -> Image.Image:
    """Render the 1024x1024 Taskstick v3 master icon."""
    cx, cy = size // 2, size // 2
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))

    # 1. Rounded squircle mask
    pad = 24
    radius = 220
    sq_mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(sq_mask).rounded_rectangle([pad, pad, size - pad, size - pad], radius=radius, fill=255)

    # 2. Deep Slate -> Indigo gradient background + subtle warm/cool ambient glows
    bg = _make_diagonal_gradient(size, (15, 23, 42), (30, 27, 75))
    bg.alpha_composite(_make_radial_glow(size, (cx - 120, cy - 80), 210, (56, 189, 248), 55))
    bg.alpha_composite(_make_radial_glow(size, (cx + 120, cy + 40), 220, (255, 119, 0), 75))
    img.paste(bg, (0, 0), sq_mask)

    # Subtle outer frame + inner Taskstick orange hairline
    frame = ImageDraw.Draw(img)
    frame.rounded_rectangle(
        [pad, pad, size - pad, size - pad],
        radius=radius,
        outline=(71, 85, 105, 180),
        width=10,
    )
    frame.rounded_rectangle(
        [pad + 18, pad + 18, size - pad - 18, size - pad - 18],
        radius=radius - 18,
        outline=(255, 119, 0, 90),
        width=4,
    )

    # 3. Fanned Post-it Cascade
    left_card = _render_postit_card(
        390, 390,
        body_rgb=(56, 189, 248),   # Sky Cyan #38BDF8
        strip_rgb=(125, 211, 252),
        line_rgb=(3, 105, 161),
    ).rotate(19, resample=Image.Resampling.BICUBIC, expand=True)

    right_card = _render_postit_card(
        390, 390,
        body_rgb=(251, 113, 133),  # Coral Rose #FB7185
        strip_rgb=(253, 164, 175),
        line_rgb=(159, 18, 57),
    ).rotate(-19, resample=Image.Resampling.BICUBIC, expand=True)

    hero_card = _render_postit_card(
        430, 430,
        body_rgb=(251, 191, 36),   # Golden Amber #FBBF24
        strip_rgb=(253, 230, 138),
        line_rgb=(180, 83, 9),
        radius=42,
        dog_ear=True,
    )

    def paste_centered(target: Image.Image, src: Image.Image, ox: int, oy: int) -> None:
        target.alpha_composite(src, (cx - src.width // 2 + ox, cy - src.height // 2 + oy))

    paste_centered(img, left_card, -145, 20)
    paste_centered(img, right_card, 145, 20)

    # 4. Subtle DAG / Lineage orange arc connecting left & right cascade behind hero
    dag_layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    _draw_thick_arc_connector(
        dag_layer,
        (cx - 285, cy - 230),
        (cx, cy - 355),
        (cx + 285, cy - 230),
        (255, 119, 0, 235),
        width=11,
    )
    img.alpha_composite(dag_layer)

    # Hero center note
    paste_centered(img, hero_card, 0, 36)

    # 5. Bold Emerald Completion Badge ("Task")
    badge_cx, badge_cy = cx, cy + 78
    badge_r = 96

    glow = _make_radial_glow(size, (badge_cx, badge_cy + 10), badge_r * 1.15, (16, 185, 129), 155)
    img.alpha_composite(glow)

    b_draw = ImageDraw.Draw(img)
    b_draw.ellipse(
        [badge_cx - badge_r, badge_cy - badge_r, badge_cx + badge_r, badge_cy + badge_r],
        fill=(16, 185, 129, 255),
        outline=(255, 255, 255, 255),
        width=14,
    )

    # Crisp rounded checkmark
    check_pts = [
        (badge_cx - 42, badge_cy + 2),
        (badge_cx - 10, badge_cy + 36),
        (badge_cx + 46, badge_cy - 30),
    ]
    b_draw.line(check_pts, fill=(255, 255, 255, 255), width=22, joint="curve")
    for px, py in check_pts:
        b_draw.ellipse([px - 11, py - 11, px + 11, py + 11], fill=(255, 255, 255, 255))

    return img


def generate_svg_logo() -> str:
    """Return a crisp scalable SVG matching the Taskstick v3 raster icon."""
    return """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="100%" height="100%">
  <defs>
    <linearGradient id="ts-bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0F172A" />
      <stop offset="100%" stop-color="#1E1B4B" />
    </linearGradient>
    <filter id="ts-shadow" x="-20%" y="-20%" width="150%" height="150%">
      <feDropShadow dx="0" dy="10" stdDeviation="11" flood-color="#020617" flood-opacity="0.5" />
    </filter>
    <filter id="ts-glow" x="-30%" y="-30%" width="160%" height="160%">
      <feDropShadow dx="0" dy="5" stdDeviation="7" flood-color="#10B981" flood-opacity="0.55" />
    </filter>
  </defs>
  <rect x="12" y="12" width="488" height="488" rx="110" fill="url(#ts-bg)" stroke="#475569" stroke-width="5" />
  <rect x="21" y="21" width="470" height="470" rx="101" fill="none" stroke="#FF7700" stroke-width="2" stroke-opacity="0.38" />
  <!-- DAG / Lineage Connector Arc -->
  <path d="M 114 142 Q 256 76 398 142" fill="none" stroke="#FF7700" stroke-width="6" stroke-linecap="round" />
  <circle cx="114" cy="142" r="8" fill="#FFFFFF" stroke="#FF7700" stroke-width="4" />
  <circle cx="398" cy="142" r="8" fill="#FFFFFF" stroke="#FF7700" stroke-width="4" />
  <!-- Fanned Notes -->
  <g transform="translate(256, 274)">
    <g transform="translate(-72, -8) rotate(-19) translate(-96, -96)" filter="url(#ts-shadow)">
      <rect x="0" y="0" width="192" height="192" rx="19" fill="#38BDF8" />
      <path d="M 19,0 L 173,0 A 19,19 0 0 1 192,19 L 192,27 L 0,27 L 0,19 A 19,19 0 0 1 19,0 Z" fill="#7DD3FC" fill-opacity="0.82" />
      <rect x="26" y="54" width="130" height="8" rx="4" fill="#0369A1" fill-opacity="0.34" />
      <rect x="26" y="79" width="96" height="8" rx="4" fill="#0369A1" fill-opacity="0.34" />
      <rect x="26" y="104" width="112" height="8" rx="4" fill="#0369A1" fill-opacity="0.34" />
    </g>
    <g transform="translate(72, -8) rotate(19) translate(-96, -96)" filter="url(#ts-shadow)">
      <rect x="0" y="0" width="192" height="192" rx="19" fill="#FB7185" />
      <path d="M 19,0 L 173,0 A 19,19 0 0 1 192,19 L 192,27 L 0,27 L 0,19 A 19,19 0 0 1 19,0 Z" fill="#FDA4AF" fill-opacity="0.82" />
      <rect x="26" y="54" width="130" height="8" rx="4" fill="#9F1239" fill-opacity="0.34" />
      <rect x="26" y="79" width="96" height="8" rx="4" fill="#9F1239" fill-opacity="0.34" />
      <rect x="26" y="104" width="112" height="8" rx="4" fill="#9F1239" fill-opacity="0.34" />
    </g>
    <g transform="translate(-108, -106)" filter="url(#ts-shadow)">
      <path d="M 21,0 L 195,0 A 21,21 0 0 1 216,21 L 216,170 L 170,216 L 21,216 A 21,21 0 0 1 0,195 L 0,21 A 21,21 0 0 1 21,0 Z" fill="#FBBF24" />
      <path d="M 21,0 L 195,0 A 21,21 0 0 1 216,21 L 216,30 L 0,30 L 0,21 A 21,21 0 0 1 21,0 Z" fill="#FDE68A" fill-opacity="0.9" />
      <path d="M 170,216 L 170,178 A 8,8 0 0 1 178,170 L 216,170 Z" fill="#B45309" fill-opacity="0.68" />
      <path d="M 170,216 L 216,170 L 170,170 Z" fill="#FEF3C7" fill-opacity="0.95" />
    </g>
    <!-- Emerald Completion Badge -->
    <g transform="translate(0, 22)" filter="url(#ts-glow)">
      <circle cx="0" cy="0" r="48" fill="#10B981" stroke="#FFFFFF" stroke-width="7" />
      <path d="M -21,1 L -5,18 L 23,-15" fill="none" stroke="#FFFFFF" stroke-width="11" stroke-linecap="round" stroke-linejoin="round" />
    </g>
  </g>
</svg>
"""


def export_icon_suite(master: Image.Image, public_dir: Path, write_svg: bool = True) -> None:
    """Export optimized PNGs, multi-size ICOs, and scalable SVG logo."""
    icons_dir = public_dir / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)

    for filename, dim in PNG_SIZES.items():
        resized = master if dim == master.width else master.resize((dim, dim), Image.Resampling.LANCZOS)
        out_path = icons_dir / filename
        resized.save(out_path, format="PNG", optimize=True)
        print(f"  [OK] icons/{filename} ({dim}x{dim})")

    ico_images = [master.resize(s, Image.Resampling.LANCZOS) for s in ICO_SIZES]
    for ico_path in (public_dir / "favicon.ico", icons_dir / "favicon.ico"):
        ico_images[0].save(
            ico_path,
            format="ICO",
            sizes=ICO_SIZES,
            append_images=ico_images[1:],
        )
        print(f"  [OK] {ico_path.relative_to(public_dir)} {ICO_SIZES}")

    if write_svg:
        svg_path = icons_dir / "taskstick-fan-icon.svg"
        svg_path.write_text(generate_svg_logo(), encoding="utf-8")
        print(f"  [OK] icons/{svg_path.name}")


def main() -> None:
    root = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description="Generate Taskstick v3 icon suite.")
    parser.add_argument("--public-dir", type=Path, default=root / "public", help="Target public/ directory")
    parser.add_argument("--no-svg", action="store_true", help="Skip updating taskstick-fan-icon.svg")
    args = parser.parse_args()

    print("============================================================")
    print("[*] Generating Taskstick v3 Master Icon (1024x1024)")
    print("============================================================")
    master = create_taskstick_icon(MASTER_SIZE)
    export_icon_suite(master, args.public_dir, write_svg=not args.no_svg)
    print(f"\n[OK] All Taskstick v3 icons exported to {args.public_dir}")


if __name__ == "__main__":
    main()
