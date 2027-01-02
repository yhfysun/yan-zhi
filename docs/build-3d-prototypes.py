"""将内联 Three.js、anima3d 骨骼动画库、RoomEnvironment 与共享 3D 场景引擎
打包进桌面端 / 移动端单文件原型（离线可开）。"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
BUILD = ROOT / "node_modules/.pnpm/three@0.185.1/node_modules/three/build"
ROOM = ROOT / "node_modules/.pnpm/three@0.185.1/node_modules/three/examples/jsm/environments/RoomEnvironment.js"
ANIMA = ROOT / "tmp-fix/anima3d/package/dist/index.js"

core = (BUILD / "three.core.min.js").read_text("utf-8")
mod = (BUILD / "three.module.min.js").read_text("utf-8")
room = ROOM.read_text("utf-8")
anima = ANIMA.read_text("utf-8")
scene = (DOCS / "AI员工大厦-3D场景.js").read_text("utf-8")

for name, src in [("three.core", core), ("three.module", mod), ("RoomEnvironment", room), ("anima3d", anima), ("scene", scene)]:
    assert "</script" not in src.lower(), f"script tag in {name}"

for tpl, out in [
    ("AI员工大厦-3D原型-模板.html", "AI员工大厦-3D原型-2027-01-01.html"),
    ("移动端布局重构原型-模板.html", "移动端布局重构原型-2027-01-01.html"),
]:
    text = (DOCS / tpl).read_text("utf-8")
    text = (
        text.replace("/*__THREE_CORE__*/", core)
        .replace("/*__THREE_MODULE__*/", mod)
        .replace("/*__ROOM_ENV__*/", room)
        .replace("/*__ANIMA__*/", anima)
        .replace("/*__SCENE__*/", scene)
    )
    (DOCS / out).write_text(text, "utf-8")
    print(f"built {out} ({len(text.encode('utf-8'))} bytes)")
