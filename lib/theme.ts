export const THEME_STORAGE_KEY = "progectkz-theme";

export const themeScript = `
  try {
    document.documentElement.classList.toggle(
      "dark", localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)}) === "dark"
    );
  } catch {}
`;
