const storageKey = 't360-return-url';

// This handoff is only for provider sign-in, which leaves the current document.
export function rememberReturnDestination(url: string | null) {
  try {
    if (url) sessionStorage.setItem(storageKey, url);
    else sessionStorage.removeItem(storageKey);
  } catch {
    // The default destination still works when tab storage is disabled.
  }
}

export function takeReturnDestination(): string | null {
  try {
    const url = sessionStorage.getItem(storageKey);
    sessionStorage.removeItem(storageKey);
    return url;
  } catch {
    return null;
  }
}
