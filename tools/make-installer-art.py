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

if os.name == "nt":
    _REG = "C:/Windows/Fonts/msyh.ttc"
    _BOLD = "C:/Windows/Fonts/msyhbd.ttc"
else:
    _REG = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
    _BOLD = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
REG = _REG if os.path.exists(_REG) else _BOLD
BOLD = _BOLD if os.path.exists(_BOLD) else _REG
VERSION = "v2.79.0"


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


ICON_SRC = os.path.join(ROOT, "src-tauri", "icons", "icon.png")


def icon_block(size, halo=False):
    """把应用图标缩到目标尺寸。halo=True 时垫一圈极淡的环，用在深色底上。"""
    src = Image.open(ICON_SRC).convert("RGBA").resize((size, size), Image.LANCZOS)
    if not halo:
        return src
    pad = max(2, size // 18)
    out = Image.new("RGBA", (size + pad * 2, size + pad * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(out)
    d.rounded_rectangle([0, 0, size + pad * 2 - 1, size + pad * 2 - 1],
                        radius=int(size * 0.227) + pad, fill=(255, 255, 255, 14))
    out.paste(src, (pad, pad), src)
    return out


def dark_panel(draw, w, h, s):
    """左上角带冷光的深色底。"""
    for y in range(h * s):
        t = y / (h * s)
        c = lerp((32, 30, 41), (11, 11, 15), t)
        for x in range(w * s):
            gx, gy = x / (w * s), y / (h * s)
            # 光打在图标后面，别让深色图标糊进深色底
            glow = max(0, 1 - ((gx - 0.5) ** 2 + (gy - 0.40) ** 2) ** 0.5 / 0.85)
            b = int(34 * glow * glow)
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
    blk = icon_block(46 * s, halo=True)
    img.paste(blk, (int((w / 2 - 23) * s) - 2 * s, 104 * s - 2 * s), blk)
    d.text((w / 2 * s, 174 * s), "Milayer", font=ImageFont.truetype(BOLD, 21 * s),
           fill=(255, 255, 255), anchor="mm")
    d.text((w / 2 * s, 194 * s), "本地 + 网易云 双音源",
           font=ImageFont.truetype(REG, 9 * s), fill=(150, 146, 162), anchor="mm")
    d.line([(int((w / 2 - 17) * s), 268 * s), (int((w / 2 + 17) * s), 268 * s)],
           fill=(255, 255, 255, 34), width=max(1, s))
    d.text((w / 2 * s, 280 * s), VERSION, font=ImageFont.truetype(REG, 7 * s),
           fill=(92, 90, 102), anchor="mm")
    img.resize((w, h), Image.LANCZOS).save(os.path.join(OUT, "sidebar.bmp"))


def make_welcome():
    """整页欢迎图。

    MUI 只要定义了 headerImage，就会在所有页面顶部画一条 57px 的 header，
    自定义页也不例外——所以内容整体下移 HDR，画布仍是 498x314，被 header
    盖住的那一条正好是深色底，看不出来。
    """
    w, h, s = 498, 314, 3
    HDR = 57
    img = Image.new("RGB", (w * s, h * s), (255, 255, 255))
    d = ImageDraw.Draw(img)
    dark_panel(d, 164, 314, s)

    blk = icon_block(44 * s, halo=True)
    img.paste(blk, (int((164 / 2 - 22) * s) - 2 * s, (HDR + 60) * s - 2 * s), blk)
    d.text((82 * s, (HDR + 122) * s), "Milayer", font=ImageFont.truetype(BOLD, 19 * s),
           fill=(255, 255, 255), anchor="mm")
    d.text((82 * s, (HDR + 141) * s), "本地 + 网易云 双音源",
           font=ImageFont.truetype(REG, 8 * s), fill=(150, 146, 162), anchor="mm")
    d.line([(int((82 - 16) * s), (HDR + 204) * s), (int((82 + 16) * s), (HDR + 204) * s)],
           fill=(255, 255, 255, 34), width=max(1, s))
    d.text((82 * s, (HDR + 215) * s), VERSION, font=ImageFont.truetype(REG, 6 * s),
           fill=(92, 90, 102), anchor="mm")

    x = 196 * s
    d.text((x, (HDR + 28) * s), "安装 Milayer", font=ImageFont.truetype(BOLD, 20 * s),
           fill=(20, 20, 22), anchor="lm")
    d.text((x, (HDR + 52) * s), "本地 + 网易云双音源，一个界面听完两边",
           font=ImageFont.truetype(REG, 11 * s), fill=(110, 110, 120), anchor="lm")

    if os.path.exists(SHOT):
        shot = Image.open(SHOT).convert("RGB").resize((250 * s, 129 * s), Image.LANCZOS)
        mask = Image.new("L", (250 * s, 129 * s), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, 250 * s - 1, 129 * s - 1], radius=8 * s, fill=255)
        card = Image.new("RGB", (250 * s, 129 * s), (255, 255, 255))
        card.paste(shot, (0, 0), mask)
        ImageDraw.Draw(card).rounded_rectangle([0, 0, 250 * s - 1, 129 * s - 1],
                                               radius=8 * s, outline=(229, 229, 234), width=s)
        img.paste(card, (x, (HDR + 66) * s))

    d.text((x, (HDR + 215) * s), "约 28 MB · 只装给当前用户，不需要管理员权限",
           font=ImageFont.truetype(REG, 9 * s), fill=(150, 150, 160), anchor="lm")
    img.resize((w, h), Image.LANCZOS).save(os.path.join(OUT, "welcome.bmp"))


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    make_header()
    make_sidebar()
    make_welcome()
    print("wrote header.bmp / sidebar.bmp / welcome.bmp ->", OUT)
