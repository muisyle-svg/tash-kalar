# Paintings for the Mekari cards

3D scenes rendered with Blender's Python module, then turned into paintings (backdrop, smoke, glow, brush strokes).

- `kit.py`: materials, machine parts, bodies, lights, camera. `scenes.py`: one function per card. `paint.py`: render to painting (repainted in bristle strokes, broad to fine; one copper hue and a quiet, loose background, as Alex wanted it closer to the other schools). `frame.py`: title plate and text panel.
- Setup, outside the repo: `python3 -m venv v && v/bin/pip install bpy pillow numpy opencv-python-headless` (bpy 5.3 needs Python 3.13, about 430 MB).
- One card: `v/bin/python scenes.py out 28 75 magnetar` (about 80 s for two at once on 4 cores; `12 34` for a quick look),
  which also writes `magnetar.mask.png` (the subject without the floor), then `v/bin/python paint.py out ../../../img/mekari magnetar`.
- Low machines are raised with `stage(lift)`; then set the far floor edge in `HORIZON` (paint.py), and the side of the formation in `MK_GRID` (assets/mekari.js).
