#!/usr/bin/env python3
"""把 promo_w10.html 渲染成 1080p 视频。

用法：
    python3 render.py                 # 出 out/promo.mp4（无配乐）
    python3 render.py bgm.m4a 70      # 从 bgm 第 70 秒起取 30 秒混音

依赖：chromium（系统包）、playwright、ffmpeg
"""
import os, sys, shutil, subprocess, time

HERE = os.path.dirname(os.path.abspath(__file__))
FPS, DUR = 30, 30
FRAMES = os.path.join(HERE, "frames")
OUT = os.path.join(HERE, "out")

def render_frames():
    from playwright.sync_api import sync_playwright
    shutil.rmtree(FRAMES, ignore_errors=True)
    os.makedirs(FRAMES, exist_ok=True)
    t0 = time.time()
    with sync_playwright() as p:
        b = p.chromium.launch(executable_path="/usr/local/bin/chromium",
                              args=["--no-sandbox", "--disable-dev-shm-usage",
                                    "--allow-file-access-from-files",
                                    "--force-color-profile=srgb", "--hide-scrollbars"])
        pg = b.new_page(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
        pg.goto("file://" + os.path.join(HERE, "promo_w10.html"))
        pg.wait_for_timeout(1500)
        for i in range(FPS * DUR):
            pg.evaluate(f"renderFrame({i / FPS})")
            pg.screenshot(path=f"{FRAMES}/f{i:04d}.jpg", type="jpeg", quality=93)
        b.close()
    print(f"frames: {FPS*DUR} in {time.time()-t0:.0f}s")

def encode(bgm=None, start=0):
    os.makedirs(OUT, exist_ok=True)
    silent = os.path.join(OUT, "_silent.mp4")
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(FPS),
                    "-i", f"{FRAMES}/f%04d.jpg", "-c:v", "libx264", "-preset", "slow",
                    "-crf", "18", "-pix_fmt", "yuv420p", "-movflags", "+faststart", silent], check=True)
    dst = os.path.join(OUT, "promo.mp4")
    if bgm:
        cut = os.path.join(OUT, "_bgm.m4a")
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", bgm, "-ss", str(start),
                        "-t", str(DUR), "-af",
                        "afade=t=in:st=0:d=0.9,afade=t=out:st=%.1f:d=2.4,volume=0.95" % (DUR - 2.4),
                        "-c:a", "aac", "-b:a", "192k", cut], check=True)
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", silent, "-i", cut,
                        "-map", "0:v", "-map", "1:a", "-c", "copy", "-shortest",
                        "-movflags", "+faststart", dst], check=True)
        os.remove(cut)
    else:
        shutil.move(silent, dst)
    if os.path.exists(silent):
        os.remove(silent)
    print("out:", dst)

if __name__ == "__main__":
    render_frames()
    encode(*(sys.argv[1:3] if len(sys.argv) > 1 else (None, 0)))
