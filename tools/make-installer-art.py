#!/usr/bin/env python3
"""生成 NSIS 安装器要用的三张位图（改文案/配色后重跑即可）。

    python3 tools/make-installer-art.py

产出（都在 src-tauri/nsis/ 下）：
    header.bmp    150x57   安装页顶部横幅（白底 + 小标 + Milayer）
    sidebar.bmp   164x314  欢迎/完成页左侧的深色标识块
    welcome.bmp   498x314  自绘欢迎页的整页图（左标识区 + 右标题/界面预览）

依赖 Pillow 和 Noto Sans CJK；Windows 上把字体路径换成 msyh.ttc 也行。
"""
import os
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "src-tauri", "nsis")
SHOT = os.path.join(ROOT, "screenshots", "desktop-home.jpg")

REG = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
BOLD = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
VERSION = "v2.79.0"


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def icon_block(size, radius_ratio=0.30):
    """渐变圆角方块 + 白色八分音符。"""
    s = size * 4
    lay = Image.new("RGB", (s, s), (0, 0, 0))
    px = lay.load()
    for y in range(s):
        for x in range(s):
            px[x, y] = lerp((124, 92, 255), (224, 92, 200), min(1, max(0, x / s * 0.55 + y / s * 0.45)))
    mask = Image.new("L", (s, s), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * radius_ratio), fill=255)
    out = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    out.paste(lay, (0, 0), mask)
    d = ImageDraw.Draw(out)
    u = s / 100.0
    d.ellipse([26 * u, 66 * u, 50 * u, 86 * u], fill=(255, 255, 255, 255))
    d.polygon([(46 * u, 74 * u), (46 * u, 26 * u), (74 * u, 20 * u), (74 * u, 34 * u),
               (52 * u, 39 * u), (52 * u, 74 * u)], fill=(255, 255, 255, 255))
    return out.resize((size, size), Image.LANCZOS)


def dark_panel(draw, w, h, s):
    """左上角带冷光的深色底。"""
    for y in range(h * s):
        t = y / (h * s)
        c = lerp((23, 17, 31), (8, 8, 12), t)
        for x in range(w * s):
            gx, gy = x / (w * s), y / (h * s)
            glow = max(0, 1 - ((gx - 0.18) ** 2 + (gy - 0.10) ** 2) ** 0.5 / 0.8)
            b = int(26 * glow * glow)
            draw.point((x, y), (min(255, c[0] + b), min(255, c[1] + b), min(255, c[2] + int(b * 1.35))))


def make_header():
    w, h, s = 150, 57, 4
    img = Image.new("RGB", (w * s, h * s), (255, 255, 255))
    blk = icon_block(24 * s)
    img.paste(blk, (12 * s, int((h / 2 - 12) * s)), blk)
    d = ImageDraw.Draw(img)
    d.text((42 * s, int(h / 2 * s)), "Milayer",
           font=ImageFont.truetype(BOLD, 13 * s), fill=(22, 22, 26), anchor="lm")
    img.resize((w, h), Image.LANCZOS).save(os.path.join(OUT, "header.bmp"))


def make_sidebar():
    w, h, s = 164, 314, 4
    img = Image.new("RGB", (w * s, h * s), (10, 10, 14))
    dark_panel(ImageDraw.Draw(img), w, h, s)
    d = ImageDraw.Draw(img)
    blk = icon_block(46 * s, 0.28)
    img.paste(blk, (int((w / 2 - 23) * s), 104 * s), blk)
    d.text((w / 2 * s, 174 * s), "Milayer", font=ImageFont.truetype(BOLD, 21 * s),
           fill=(255, 255, 255), anchor="mm")
    d.text((w / 2 * s, 194 * s), "本地 + 网易云 双音源",
           font=ImageFont.truetype(REG, 9 * s), fill=(150, 146, 162), anchor="mm")
    for i in range(34 * s):
        d.line([(int((w / 2 - 17) * s) + i, 268 * s), (int((w / 2 - 17) * s) + i, 269 * s)],
               fill=lerp((124, 92, 255), (224, 92, 200), i / (34 * s)))
    d.text((w / 2 * s, 280 * s), VERSION, font=ImageFont.truetype(REG, 7 * s),
           fill=(92, 90, 102), anchor="mm")
    img.resize((w, h), Image.LANCZOS).save(os.path.join(OUT, "sidebar.bmp"))


def make_welcome():
    w, h, s = 498, 314, 3
    img = Image.new("RGB", (w * s, h * s), (255, 255, 255))
    d = ImageDraw.Draw(img)
    dark_panel(d, 164, 314, s)
    blk = icon_block(46 * s)
    img.paste(blk, (int((164 / 2 - 23) * s), 104 * s), blk)
    d.text((82 * s, 174 * s), "Milayer", font=ImageFont.truetype(BOLD, 21 * s),
           fill=(255, 255, 255), anchor="mm")
    d.text((82 * s, 192 * s), "本地 + 网易云 双音源",
           font=ImageFont.truetype(REG, 8 * s), fill=(150, 146, 162), anchor="mm")
    for i in range(34 * s):
        d.line([(int((82 - 17) * s) + i, 268 * s), (int((82 - 17) * s) + i, 269 * s)],
               fill=lerp((124, 92, 255), (224, 92, 200), i / (34 * s)))
    d.text((82 * s, 280 * s), VERSION, font=ImageFont.truetype(REG, 7 * s),
           fill=(92, 90, 102), anchor="mm")

    x = 196 * s
    d.text((x, 40 * s), "安装 Milayer", font=ImageFont.truetype(BOLD, 22 * s),
           fill=(20, 20, 22), anchor="lm")
    d.text((x, 68 * s), "本地 + 网易云双音源，一个界面听完两边",
           font=ImageFont.truetype(REG, 12 * s), fill=(110, 110, 120), anchor="lm")

    if os.path.exists(SHOT):
        shot = Image.open(SHOT).convert("RGB").resize((280 * s, 145 * s), Image.LANCZOS)
        mask = Image.new("L", (280 * s, 145 * s), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, 280 * s - 1, 145 * s - 1], radius=9 * s, fill=255)
        card = Image.new("RGB", (280 * s, 145 * s), (255, 255, 255))
        card.paste(shot, (0, 0), mask)
        ImageDraw.Draw(card).rounded_rectangle([0, 0, 280 * s - 1, 145 * s - 1],
                                               radius=9 * s, outline=(229, 229, 234), width=s)
        img.paste(card, (x, 96 * s))

    d.text((x, 262 * s), "约 28 MB · 只装给当前用户，不需要管理员权限",
           font=ImageFont.truetype(REG, 10 * s), fill=(150, 150, 160), anchor="lm")
    img.resize((w, h), Image.LANCZOS).save(os.path.join(OUT, "welcome.bmp"))


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    make_header()
    make_sidebar()
    make_welcome()
    print("wrote header.bmp / sidebar.bmp / welcome.bmp ->", OUT)
