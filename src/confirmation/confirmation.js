(() => {
  "use strict";

  const api = window.secureConfirmation;
  const titleEl = document.querySelector("#title");
  const scopeEl = document.querySelector("#scope");
  const phraseEl = document.querySelector("#phrase");
  const inputEl = document.querySelector("#input");
  const confirmBtn = document.querySelector("#confirm");
  const cancelBtn = document.querySelector("#cancel");
  const errorEl = document.querySelector("#error");
  const formEl = document.querySelector("#form");

  let expectedPhrase = "";

  async function init() {
    try {
      const config = await api.load();
      expectedPhrase = config.phrase;
      titleEl.textContent = config.title;
      scopeEl.textContent = config.scope;
      phraseEl.textContent = config.phrase;
      inputEl.disabled = false;
      inputEl.focus();
    } catch (err) {
      errorEl.textContent = err && err.message ? err.message : "Could not load confirmation prompt.";
      errorEl.hidden = false;
    }
  }

  inputEl.addEventListener("input", () => {
    confirmBtn.disabled = inputEl.value !== expectedPhrase;
    errorEl.hidden = true;
  });

  async function handleCancel() {
    try {
      await api.cancel();
    } finally {
      window.close();
    }
  }

  cancelBtn.addEventListener("click", () => {
    void handleCancel();
  });

  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      void handleCancel();
    }
  });

  formEl.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (inputEl.value !== expectedPhrase) return;
    confirmBtn.disabled = true;
    try {
      const accepted = await api.submit(inputEl.value);
      if (accepted) {
        window.close();
      } else {
        errorEl.textContent = "Confirmation phrase did not match.";
        errorEl.hidden = false;
        confirmBtn.disabled = false;
      }
    } catch (err) {
      errorEl.textContent = err && err.message ? err.message : "Confirmation failed.";
      errorEl.hidden = false;
      confirmBtn.disabled = false;
    }
  });

  void init();
})();
