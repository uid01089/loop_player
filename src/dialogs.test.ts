// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { askChoice, askText, showMessage } from "./dialogs";

afterEach(() => {
  document.body.innerHTML = "";
});

function actionButtons(): HTMLButtonElement[] {
  return [
    ...document.querySelectorAll<HTMLButtonElement>(
      "dialog.lp-dialog .lp-dialog-actions button",
    ),
  ];
}

describe("askText", () => {
  it("resolves the entered value on confirm", async () => {
    const pending = askText("Frage", "Standard");
    const input = document.querySelector<HTMLInputElement>(
      "dialog.lp-dialog input",
    );
    expect(input?.value).toBe("Standard");
    input!.value = "Neu";
    const confirm = actionButtons().find((b) => b.type === "submit")!;
    confirm.click();
    await expect(pending).resolves.toBe("Neu");
  });

  it("resolves null on cancel", async () => {
    const pending = askText("Frage", "Standard");
    const cancel = actionButtons().find((b) => b.type === "button")!;
    cancel.click();
    await expect(pending).resolves.toBeNull();
  });

  it("removes the dialog after closing", async () => {
    const pending = askText("Frage", "Standard");
    actionButtons()
      .find((b) => b.type === "button")!
      .click();
    await pending;
    expect(document.querySelector("dialog.lp-dialog")).toBeNull();
  });
});

describe("askChoice", () => {
  const choices = [
    { value: "full", label: "Komplett importieren", description: "Alles" },
    {
      value: "settings",
      label: "Nur Einstellungen übernehmen",
      description: "Nur die Einstellungen",
    },
  ] as const;

  it("resolves the selected value and removes the dialog", async () => {
    const pending = askChoice("Wahl", choices);
    const button = actionButtons().find(
      (b) => b.textContent === "Nur Einstellungen übernehmen",
    )!;
    button.click();

    await expect(pending).resolves.toBe("settings");
    expect(document.querySelector("dialog.lp-dialog")).toBeNull();
  });

  it("resolves null on cancel", async () => {
    const pending = askChoice("Wahl", choices);
    actionButtons()
      .find((b) => b.type === "button")!
      .click();

    await expect(pending).resolves.toBeNull();
  });
});

describe("showMessage", () => {
  it("resolves when OK is pressed", async () => {
    const pending = showMessage("Hallo");
    actionButtons()[0].click();
    await expect(pending).resolves.toBeUndefined();
  });
});
