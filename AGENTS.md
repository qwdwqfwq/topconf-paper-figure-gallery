# Public gallery

Keep this repository limited to the gallery, its data and maintenance tools. Link both FigureForge entry points to https://topconf-paper-figure-gallery.cn/forge/. Keep application code, service configuration and credentials out of the gallery.

The owner's FigureForge workflow freeze remains in force. Its implementation, baseline, tests and release checks are maintained separately. Do not change them as part of gallery work or use this repository to publish over the running application.

Run `python scripts/validate_gallery.py` before submitting gallery changes. Gallery validation does not deploy a site. Any future deployment must preserve the separate FigureForge service and existing downloads.
