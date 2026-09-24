"""Load Image ALT

A stock-compatible image loader with recursive input-folder discovery.
The frontend companion makes this node the default node created when an
image is pasted onto the ComfyUI canvas.
"""

from __future__ import annotations

import os

import folder_paths
import nodes


class LoadImageALT(nodes.LoadImage):
    """Load images from ComfyUI/input, including nested subfolders."""

    CATEGORY = "image"
    ESSENTIALS_CATEGORY = "Basics"
    SEARCH_ALIASES = [
        "load image alt",
        "load image",
        "open image",
        "import image",
        "image input",
        "upload image",
        "clipboard image",
    ]
    DESCRIPTION = (
        "Loads an image and mask. Images pasted onto the empty canvas create "
        "this node by default and are saved as persistent root-level input files."
    )

    @classmethod
    def INPUT_TYPES(cls):
        input_dir = folder_paths.get_input_directory()
        files, _dirs = folder_paths.recursive_search(input_dir)
        files = folder_paths.filter_files_content_types(files, ["image"])
        # Workflow paths are normalized with forward slashes so they remain
        # consistent with ComfyUI's browser-side media paths on Windows.
        files = sorted(path.replace(os.sep, "/") for path in files)

        # Keep image as a REQUIRED media widget. ComfyUI's native LoadImage
        # preview path is tied to required image_upload inputs; making this
        # optional prevents the inline preview from being created in frontend
        # 1.49.x. The frontend companion handles the bypass/reactivation
        # re-sync instead.
        return {
            "required": {
                "image": (files, {"image_upload": True}),
            }
        }


NODE_CLASS_MAPPINGS = {
    "LoadImageALT": LoadImageALT,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "LoadImageALT": "Comfyui-DHan-Load Image ALT",
}
