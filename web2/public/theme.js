// Applies the saved light/dark theme before the first paint (kept in a file so the CSP can forbid inline scripts).
try {
  var t = localStorage.getItem("bugsmith.theme");
  if (t === "dark" || (!t && matchMedia("(prefers-color-scheme: dark)").matches)) document.documentElement.classList.add("dark");
} catch (e) {}
