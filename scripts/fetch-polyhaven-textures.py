"""从 Poly Haven 下载实拍风格 PBR 贴图集（Diffuse/nor_gl/ARM，1K JPG，CC0）。"""
import json
import os
import urllib.request

DEST = os.path.join(os.path.dirname(__file__), "..", "apps", "web", "public", "design-studio", "textures")
ASSETS = [
    "painted_plaster_wall",   # 白色涂料内墙
    "brushed_concrete_04",    # 水泥抹面外墙
    "terrazzo_tiles",         # 水磨石地面
    "rectangular_paving",     # 广场石板铺装
    "patterned_paving_02",    # 广场铺装变体
    "leafy_grass",            # 公园草地
    "asphalt_02",             # 沥青路面
    "concrete_block_wall",    # 混凝土砌块挡墙
]

CATEGORY_MAP = {"Diffuse": "diff", "nor_gl": "nor_gl", "arm": "arm"}


def fetch_json(url: str):
    with urllib.request.urlopen(url, timeout=30) as resp:
        return json.load(resp)


def main():
    os.makedirs(DEST, exist_ok=True)
    report = []
    for asset in ASSETS:
        files = fetch_json(f"https://api.polyhaven.com/files/{asset}")
        out_dir = os.path.join(DEST, asset)
        os.makedirs(out_dir, exist_ok=True)
        got = []
        for category, suffix in CATEGORY_MAP.items():
            entry = files.get(category, {}).get("1k", {})
            payload = entry.get("jpg") or entry.get("png")
            if not payload:
                continue
            url = payload["url"]
            filename = f"{asset}_{suffix}_1k{os.path.splitext(url)[1] or '.jpg'}"
            target = os.path.join(out_dir, filename)
            urllib.request.urlretrieve(url, target)
            got.append(filename)
        report.append((asset, got))
        print(asset, "->", len(got), "files")
    missing = [a for a, g in report if not g]
    print("FAILED:", missing if missing else "none")


if __name__ == "__main__":
    main()
