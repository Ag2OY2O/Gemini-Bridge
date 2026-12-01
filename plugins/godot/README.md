# Gemini Bridge Godot plugin

Install this package into the same Python environment as the core service. From
a checkout, `bash scripts/install.sh --godot` installs both. The core discovers
the installed plugin on the next launch. Use `--no-plugins` to run only the core.

Godot 4 must be available on PATH or selected with `GEMINI_BRIDGE_GODOT_BIN`.
Headless runtime inspection needs Godot only. Interactive runs and capture use
Linux and a private Xvfb display. Install Xvfb, xdotool, xdpyinfo, ImageMagick
and FFmpeg for that mode. On macOS use headless runs.

The application runs under your OS account. Only register and launch Godot
projects you trust. Give the Gemini connection the Godot permission for each
project separately. Captures use private local state and one-use download links.
Runtime inspection incorporates GoPeak code. See the packaged notice.
