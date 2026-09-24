import { app } from "../../scripts/app.js";

const EXTENSION_NAME = "LoadImageALT.DefaultPaste";
const NODE_TYPE = "LoadImageALT";

function isEditableTarget(target) {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      'input, textarea, select, [contenteditable="true"], [contenteditable=""], .cm-editor, .monaco-editor'
    )
  );
}

function clipboardImageFile(event) {
  const items = Array.from(event.clipboardData?.items ?? []);
  const imageItem = items.find(
    (item) => item.kind === "file" && item.type.startsWith("image/")
  );
  return imageItem?.getAsFile() ?? null;
}

function timestampName(mimeType) {
  const now = new Date();
  const pad = (value, length = 2) => String(value).padStart(length, "0");
  const stamp = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    "_",
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds()),
    "_",
    pad(now.getMilliseconds(), 3),
  ].join("");

  const extension =
    mimeType === "image/jpeg" ? "jpg" :
    mimeType === "image/webp" ? "webp" :
    mimeType === "image/gif" ? "gif" : "png";

  return `clipboard_${stamp}.${extension}`;
}

function graphPosition() {
  const mouse = app.canvas?.graph_mouse;
  if (Array.isArray(mouse) && mouse.length >= 2) return [mouse[0], mouse[1]];

  const canvas = app.canvas;
  const ds = canvas?.ds;
  const element = canvas?.canvas;
  if (ds && element) {
    return [
      (element.width * 0.5) / ds.scale - ds.offset[0],
      (element.height * 0.5) / ds.scale - ds.offset[1],
    ];
  }
  return [100, 100];
}

function selectedNodes() {
  const selected = app.canvas?.selected_nodes;
  return selected ? Object.values(selected).filter(Boolean) : [];
}

function selectedLoadImageALT(nodes = selectedNodes()) {
  if (nodes.length !== 1) return null;
  const node = nodes[0];
  return node?.type === NODE_TYPE ? node : null;
}

async function uploadClipboardImage(file) {
  const uploadFile = new File([file], timestampName(file.type), {
    type: file.type || "image/png",
    lastModified: Date.now(),
  });

  const body = new FormData();
  body.append("image", uploadFile);
  body.append("type", "input");
  body.append("subfolder", "");
  body.append("overwrite", "false");

  const response = await fetch("/upload/image", {
    method: "POST",
    body,
  });

  if (!response.ok) {
    throw new Error(`Image upload failed (${response.status} ${response.statusText})`);
  }

  return await response.json();
}

function registerImageValue(widget, value) {
  // Clipboard uploads happen after the backend generated this combo widget's
  // initial file list. Register the freshly-uploaded filename locally so
  // frontend media/combo validation still considers it a legitimate value
  // after Bypass -> Always. This mirrors the important part of ComfyUI's
  // stock upload-widget behavior.
  if (!widget?.options) return;

  const values = widget.options.values;

  if (Array.isArray(values)) {
    if (!values.includes(value)) values.push(value);
    return;
  }

  // Be defensive for frontends/custom widget wrappers that expose no array.
  // Do not replace a function-backed dynamic values provider.
  if (values == null) {
    widget.options.values = [value];
  }
}

function applyUploadedImage(node, result) {
  const value = result.subfolder
    ? `${result.subfolder}/${result.name}`
    : result.name;

  const widget = node.widgets?.find((entry) => entry.name === "image");
  if (!widget) throw new Error("Load Image ALT image widget was not created.");

  // IMPORTANT: register first, then assign. Frontend 1.49.x can revalidate
  // combo/media values when a node leaves bypass. A clipboard filename that
  // was assigned without being added to options.values is otherwise treated
  // as stale/missing even though the uploaded file exists.
  registerImageValue(widget, value);

  widget.value = value;
  widget.callback?.(value);

  // Match the stock loader's visual refresh behavior.
  node.imgs = null;
  node.setDirtyCanvas?.(true, true);
  app.graph?.setDirtyCanvas?.(true, true);
  app.graph?.change?.();
}


function refreshMediaWidget(node) {
  if (!node || node.type !== NODE_TYPE) return;

  const widget = node.widgets?.find((entry) => entry.name === "image");
  if (!widget) return;

  const value = widget.value;
  if (typeof value !== "string" || !value) return;

  // PATCH4: bypass/reactivation can cause ComfyUI's frontend media scanner
  // to validate the current value against the combo options again. Clipboard
  // images were uploaded after object_info created that option list, so make
  // sure the serialized filename is present BEFORE every reassertion.
  const reassert = () => {
    if (!node.graph) return;
    registerImageValue(widget, value);
    widget.value = value;
    widget.callback?.(value);
    node.imgs = null;
    node.setDirtyCanvas?.(true, true);
    app.graph?.setDirtyCanvas?.(true, true);
  };

  // Reassert across the frontend's async mode-change/media-scan window.
  reassert();
  queueMicrotask(reassert);
  requestAnimationFrame(() => requestAnimationFrame(reassert));
}

function prepareMediaWidgetForModeChange(node) {
  if (!node || node.type !== NODE_TYPE) return;
  const widget = node.widgets?.find((entry) => entry.name === "image");
  if (!widget) return;
  const value = widget.value;
  if (typeof value !== "string" || !value) return;

  // Critical ordering fix: ComfyUI may run its missing-media validation from
  // inside the original mode-change handler. Register the current filename
  // before that handler gets a chance to scan it.
  registerImageValue(widget, value);
}

async function pasteIntoNode(node, file) {
  const result = await uploadClipboardImage(file);
  applyUploadedImage(node, result);
}

async function createNodeFromPaste(file) {
  const node = LiteGraph.createNode(NODE_TYPE);
  if (!node) throw new Error(`Unable to create node type: ${NODE_TYPE}`);

  node.pos = graphPosition();
  app.graph.add(node);
  app.canvas?.selectNode?.(node);

  try {
    await pasteIntoNode(node, file);
  } catch (error) {
    app.graph.remove(node);
    throw error;
  }
}

app.registerExtension({
  name: EXTENSION_NAME,

  beforeRegisterNodeDef(nodeType, nodeData) {
    if (nodeData?.name !== NODE_TYPE) return;

    const originalOnConfigure = nodeType.prototype.onConfigure;
    nodeType.prototype.onConfigure = function (...args) {
      const result = originalOnConfigure?.apply(this, args);
      refreshMediaWidget(this);
      return result;
    };

    const originalOnModeChange = nodeType.prototype.onModeChange;
    nodeType.prototype.onModeChange = function (...args) {
      prepareMediaWidgetForModeChange(this);
      const result = originalOnModeChange?.apply(this, args);
      refreshMediaWidget(this);
      return result;
    };
  },

  setup() {
    window.addEventListener(
      "paste",
      (event) => {
        if (event.defaultPrevented || isEditableTarget(event.target)) return;

        const file = clipboardImageFile(event);
        if (!file) return;

        const nodes = selectedNodes();
        const targetNode = selectedLoadImageALT(nodes);

        // Respect other nodes/extensions that implement their own clipboard handling.
        // If any other node is selected (for example InlineMask), do not consume
        // the event; let that node's paste handler receive it normally.
        if (nodes.length > 0 && !targetNode) return;

        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();

        // One selected Load Image ALT: replace it. No selected nodes: create one.
        const action = targetNode
          ? pasteIntoNode(targetNode, file)
          : createNodeFromPaste(file);

        void action.catch((error) => {
          console.error(`[${EXTENSION_NAME}]`, error);
          app.extensionManager?.toast?.add?.({
            severity: "error",
            summary: "Load Image ALT",
            detail: error instanceof Error ? error.message : String(error),
            life: 5000,
          });
        });
      },
      true
    );
  },
});
