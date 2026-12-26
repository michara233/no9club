const SECRET_ALGORITHM = "AES-256-GCM";
const SECRET_KDF = "PBKDF2-SHA256";
const SECRET_ITERATIONS = 310000;
const SECRET_TAG = "redefine:page:refresh";
const composingSecretInputs = new WeakSet();

function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);

  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }

  return bytes;
}

function isValidPayload(payload) {
  return (
    payload?.v === 1 &&
    payload.alg === SECRET_ALGORITHM &&
    payload.kdf === SECRET_KDF &&
    payload.iterations === SECRET_ITERATIONS &&
    typeof payload.salt === "string" &&
    typeof payload.iv === "string" &&
    typeof payload.data === "string"
  );
}

async function decryptRegion(payload, password) {
  const subtle = globalThis.crypto?.subtle;

  if (!subtle) {
    throw new Error("SECRET_CRYPTO_UNAVAILABLE");
  }

  const passwordKey = await subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const key = await subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: base64ToBytes(payload.salt),
      iterations: payload.iterations,
      hash: "SHA-256",
    },
    passwordKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const plainBytes = await subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(payload.iv) },
    key,
    base64ToBytes(payload.data),
  );

  return new TextDecoder().decode(plainBytes);
}

function showSecretError(errorElement, input, message) {
  if (errorElement) {
    errorElement.textContent = message;
  }

  if (input) {
    input.setAttribute("aria-invalid", "true");
  }
}

function clearSecretError(box) {
  const errorElement = box.querySelector("[data-secret-error]");

  if (errorElement) {
    errorElement.textContent = "";
  }
}

async function handleSecretSubmit(event) {
  const form =
    event.target instanceof Element
      ? event.target.closest("[data-secret-form]")
      : null;

  if (!form) {
    return;
  }

  event.preventDefault();

  const input = form.querySelector("[data-secret-input]");

  // Enter is also used to pick a candidate in Chinese/Japanese/Korean IMEs.
  // Ignore a premature submit without cancelling or disabling the input.
  if (input && composingSecretInputs.has(input)) {
    return;
  }

  const box = form.closest("[data-secret-box]");

  if (!box || box.dataset.secretBusy === "true") {
    return;
  }

  const gate = box.querySelector("[data-secret-gate]");
  const content = box.querySelector("[data-secret-content]");
  const payloadElement = box.querySelector("[data-secret-payload]");
  const submitButton = form.querySelector("[data-secret-submit]");
  const errorElement = box.querySelector("[data-secret-error]");

  if (!gate || !content || !payloadElement || !input || !submitButton) {
    return;
  }

  let payload;

  try {
    payload = JSON.parse(payloadElement.textContent || "");
  } catch {
    payload = null;
  }

  if (!isValidPayload(payload)) {
    showSecretError(errorElement, input, "加密内容无法读取，请联系作者。");
    return;
  }

  if (!input.value) {
    showSecretError(errorElement, input, "请输入密码。");
    input.focus();
    return;
  }

  box.dataset.secretBusy = "true";
  input.disabled = true;
  submitButton.disabled = true;
  submitButton.textContent = "解锁中…";
  clearSecretError(box);

  try {
    content.innerHTML = await decryptRegion(payload, input.value);
    gate.hidden = true;
    content.hidden = false;
    input.value = "";
    content.focus({ preventScroll: true });
    window.dispatchEvent(new CustomEvent(SECRET_TAG));
  } catch (error) {
    if (error?.message === "SECRET_CRYPTO_UNAVAILABLE") {
      showSecretError(
        errorElement,
        input,
        "当前浏览器无法解密，请使用支持 Web Crypto 的浏览器并通过 HTTPS 访问。",
      );
    } else {
      showSecretError(errorElement, input, "密码不正确，请再试一次。");
    }
  } finally {
    delete box.dataset.secretBusy;
    input.disabled = false;
    submitButton.disabled = false;
    submitButton.textContent = "解锁";
  }
}

function handleSecretInput(event) {
  const input =
    event.target instanceof Element
      ? event.target.closest("[data-secret-input]")
      : null;

  if (!input) {
    return;
  }

  const box = input.closest("[data-secret-box]");

  if (!box) {
    return;
  }

  input.removeAttribute("aria-invalid");
  clearSecretError(box);
}

function handleSecretCompositionStart(event) {
  const input =
    event.target instanceof Element
      ? event.target.closest("[data-secret-input]")
      : null;

  if (input) {
    composingSecretInputs.add(input);
  }
}

function handleSecretCompositionEnd(event) {
  const input =
    event.target instanceof Element
      ? event.target.closest("[data-secret-input]")
      : null;

  if (input) {
    composingSecretInputs.delete(input);
  }
}

export function initSecretBox({ signal } = {}) {
  document.addEventListener("submit", handleSecretSubmit, { signal });
  document.addEventListener("input", handleSecretInput, { signal });
  document.addEventListener("compositionstart", handleSecretCompositionStart, {
    signal,
  });
  document.addEventListener("compositionend", handleSecretCompositionEnd, {
    signal,
  });
}

export default initSecretBox;
