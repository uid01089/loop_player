/**
 * Accessible native `<dialog>`-based replacements for `window.prompt()` and
 * `window.alert()`. Both helpers open modal dialogs (`showModal()` provides
 * focus trapping) and resolve once the dialog is closed.
 */

/**
 * Builds a dialog form containing the given body element and action buttons.
 *
 * @param body - The element rendered above the action buttons.
 * @param actions - The buttons rendered in the dialog footer.
 * @returns The prepared form with dialog submit method.
 */
function buildDialogForm(
  body: HTMLElement,
  actions: HTMLButtonElement[],
): HTMLFormElement {
  const form = document.createElement("form");
  form.method = "dialog";
  form.className = "lp-dialog-form";
  form.append(body);

  const footer = document.createElement("div");
  footer.className = "lp-dialog-actions";
  footer.append(...actions);
  form.append(footer);

  return form;
}

/**
 * Wraps the given form in a styled `<dialog>` element.
 *
 * @param form - The form making up the dialog body.
 * @returns The not-yet-shown dialog element.
 */
function createDialog(form: HTMLFormElement): HTMLDialogElement {
  const dialog = document.createElement("dialog");
  dialog.className = "lp-dialog";
  dialog.append(form);
  return dialog;
}

/**
 * Appends the dialog to the document and shows it modally, resolving when it
 * is closed. `showModal()` keeps the focus trapped inside the dialog.
 *
 * @param dialog - The dialog element to show.
 * @param initialFocus - The element to focus when the dialog opens.
 * @returns A promise that resolves when the dialog is closed.
 */
function showDialog(
  dialog: HTMLDialogElement,
  initialFocus: HTMLElement,
): Promise<void> {
  return new Promise((resolve) => {
    dialog.addEventListener(
      "close",
      () => {
        dialog.remove();
        resolve();
      },
      { once: true },
    );

    document.body.append(dialog);
    dialog.showModal();
    initialFocus.focus();
  });
}

/**
 * Lets the user edit a single line of text in a modal dialog.
 *
 * @param message - The German prompt shown above the input.
 * @param defaultValue - The pre-filled input value.
 * @returns A promise resolving to the entered text, or `null` if the dialog
 *   was cancelled (Abbrechen button or Escape key).
 */
export async function askText(
  message: string,
  defaultValue: string,
): Promise<string | null> {
  let confirmed = false;

  const label = document.createElement("label");
  label.className = "lp-dialog-message";
  label.textContent = message;

  const input = document.createElement("input");
  input.type = "text";
  input.value = defaultValue;
  input.className = "form-control";
  input.autocomplete = "off";
  label.append(input);

  const confirmButton = document.createElement("button");
  confirmButton.type = "submit";
  confirmButton.textContent = "Übernehmen";
  confirmButton.className = "btn btn-primary";

  const cancelButton = document.createElement("button");
  cancelButton.type = "button";
  cancelButton.textContent = "Abbrechen";
  cancelButton.className = "btn btn-outline-secondary";

  const form = buildDialogForm(label, [cancelButton, confirmButton]);
  const dialog = createDialog(form);

  cancelButton.addEventListener("click", () => dialog.close());

  // The submit event fires before the dialog closes, for both the
  // Übernehmen button and implicit submission via the Enter key.
  form.addEventListener("submit", () => {
    confirmed = true;
  });

  await showDialog(dialog, input);

  return confirmed ? input.value : null;
}

/**
 * Shows a message in a modal dialog with a single OK button.
 *
 * @param message - The German message to display.
 * @returns A promise that resolves when the dialog is closed.
 */
export async function showMessage(message: string): Promise<void> {
  const text = document.createElement("p");
  text.className = "lp-dialog-message mb-0";
  text.textContent = message;

  const okButton = document.createElement("button");
  okButton.type = "submit";
  okButton.textContent = "OK";
  okButton.className = "btn btn-primary";

  await showDialog(createDialog(buildDialogForm(text, [okButton])), okButton);
}
