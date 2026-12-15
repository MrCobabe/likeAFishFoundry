let dialog;
let image;
let heading;

function createViewer() {
    dialog = document.createElement("dialog");
    dialog.className = "thumbnail-viewer";

    const panel = document.createElement("div");
    panel.className = "thumbnail-viewer-panel";

    const header = document.createElement("div");
    header.className = "thumbnail-viewer-header";

    heading = document.createElement("strong");
    heading.id = "thumbnail-viewer-title";

    dialog.setAttribute(
        "aria-labelledby",
        heading.id
    );

    const close = document.createElement("button");
    close.type = "button";
    close.className = "thumbnail-viewer-close";
    close.textContent = "×";
    close.setAttribute("aria-label", "Close preview");

    close.addEventListener("click", () => {
        dialog.close();
    });

    image = document.createElement("img");

    const note = document.createElement("small");
    note.textContent =
        "Digital model preview — actual casting finish may vary.";

    header.append(heading, close);
    panel.append(header, image, note);
    dialog.append(panel);

    dialog.addEventListener("click", event => {
        if (event.target === dialog) {
            dialog.close();
        }
    });

    dialog.addEventListener("close", () => {
        image.removeAttribute("src");
    });

    document.body.append(dialog);
}

export function openThumbnailViewer(url, filename) {
    if (!dialog) {
        createViewer();
    }

    heading.textContent = filename;
    image.src = url;
    image.alt = `Bronze preview of ${filename}`;

    if (!dialog.open) {
        dialog.showModal();
    }
}
